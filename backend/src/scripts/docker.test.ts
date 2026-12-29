import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { runEngineeringAgent } from '../lib/agent/engine';
import { runSandboxCheck, type CheckKind } from '../lib/agent/sandbox';
import type { ModelTurn } from '../lib/llm/types';
import { getPreviewSession, startPreviewSession, stopPreviewSession } from '../lib/preview/runner';

const NOT_RUNNING = 'failed to connect to the docker API at unix:///var/run/docker.sock; check if the path is correct and if the daemon is running';
/** What Docker does as soon as there is a container. */
const STARTS = 'echo 4f2a > "$ids"';

/** Puts a program in the place of Docker, or none at all, and all temporary files into a folder that has to be empty again. */
async function withDocker(program: string | undefined, action: () => Promise<void>) {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'buildx-docker-'));
  const [programs, temporary] = ['bin', 'tmp'].map((name) => path.join(folder, name));
  for (const one of [programs, temporary]) fs.mkdirSync(one);
  if (program !== undefined)
    fs.writeFileSync(path.join(programs, 'docker'), `#!/bin/sh\n[ "$1" = run ] || exit 0\nfor option; do case "$option" in --cidfile=*) ids="\${option#--cidfile=}";; esac; done\n${program}\n`, { mode: 0o755 });
  const names = ['PATH', 'TMPDIR', 'AGENT_SANDBOX_IMAGE', 'PREVIEW_SANDBOX_IMAGE', 'PREVIEW_RUNNER_MODE'];
  const before = names.map((name) => process.env[name]);
  for (const name of names) delete process.env[name];
  Object.assign(process.env, { PATH: program === undefined ? programs : `${programs}${path.delimiter}${before[0]}`, TMPDIR: temporary, AGENT_SANDBOX_IMAGE: 'buildx-checks:test' });
  try {
    await action();
    assert.deepEqual(fs.readdirSync(temporary), []);
  } finally {
    names.forEach((name, index) => { if (before[index] === undefined) delete process.env[name]; else process.env[name] = before[index]; });
    fs.rmSync(folder, { recursive: true, force: true });
  }
}

test('a check only counts as failed when it has run', async () => {
  const cases: [situation: string, program: string | undefined, status: string][] = [
    ['Docker is not running', `echo "${NOT_RUNNING}" >&2; exit 1`, 'unavailable'],
    ['an older Docker is not running', 'echo "Cannot connect to the Docker daemon." >&2; exit 125', 'unavailable'],
    ['Docker is not installed', undefined, 'unavailable'],
    ['Docker made a container, but cannot start it', `${STARTS}; exit 125`, 'unavailable'],
    ['the code has a mistake', `${STARTS}; echo "main.ts(1,7): error TS2322"; exit 2`, 'failed'],
    ['the code only talks about Docker', `${STARTS}; echo "${NOT_RUNNING}" >&2; exit 1`, 'failed'],
    ['the code is fine', STARTS, 'passed'],
  ];
  for (const [situation, program, status] of cases) await withDocker(program, async () => {
    for (const kind of ['typecheck', 'build', 'test', 'security'] as CheckKind[]) {
      const result = await runSandboxCheck({ 'main.ts': 'export const count = 1;' }, kind, '.', new AbortController().signal);
      assert.equal(result.status, status, `${situation}: ${kind}`);
      assert.equal(result.output.startsWith('Docker could not start this check, so nothing was verified.\n'), status === 'unavailable', situation);
    }
  });
});

test('a check that is stopped before Docker has a container says nothing about the code', () => withDocker('exec sleep 30', async () => {
  const controller = new AbortController();
  setTimeout(() => controller.abort(), 50);
  assert.equal((await runSandboxCheck({ 'main.ts': '' }, 'build', '.', controller.signal)).status, 'unavailable');
}));

test('a change gets finished without a running Docker, and says that it was only compiled', () => withDocker(`echo "${NOT_RUNNING}" >&2; exit 1`, async () => {
  const tool = (name: string, args: unknown): ModelTurn => {
    const calls = [{ id: name, type: 'function' as const, function: { name, arguments: JSON.stringify(args) } }];
    return { message: { role: 'assistant', content: null, tool_calls: calls }, text: '', toolCalls: calls, finishReason: 'tool_calls' };
  };
  const turns = [
    tool('define_acceptance', { criteria: [{ id: 'build', description: 'The changed code builds', project: '.', kind: 'build' }] }),
    tool('read_file', { path: 'main.ts' }),
    tool('apply_patch', { path: 'main.ts', before: 'count = 1', after: 'count = 2' }),
    tool('run_check', { kind: 'build', project: '.' }),
    tool('finish', { summary: 'Changed the count' }),
  ];
  const review = '{"findings":[],"limitations":[]}';
  const result = await runEngineeringAgent('Change count to 2', [{ path: 'main.ts', content: 'export const count = 1;' }], {
    signal: new AbortController().signal,
    call: async (_model, messages) => String(messages[0].content).startsWith('Independently review')
      ? { message: { role: 'assistant', content: review }, text: review, toolCalls: [], finishReason: 'stop' }
      : turns.shift()!,
  }, () => {});
  assert.equal(result.stagedDiffs['main.ts'].modified, 'export const count = 2;');
  assert.deepEqual(result.checks.map(({ kind, status }) => [kind, status]), [['build', 'unavailable'], ['typecheck', 'passed']]);
  assert.equal(result.checksPassed, false);
  assert.match(result.message, /The code compiles\. It was not run/);
}));

test('a preview server that Docker cannot start is told apart from one that breaks', async () => {
  const run = async (program: string | undefined) => {
    let ended = getPreviewSession('docker');
    await withDocker(program, async () => {
      await startPreviewSession('docker', { 'package.json': '{}' });
      while ((ended = getPreviewSession('docker')).status === 'starting') await new Promise((resolve) => setTimeout(resolve, 10));
      await stopPreviewSession('docker');
    });
    return ended;
  };
  for (const program of [`echo "${NOT_RUNNING}" >&2; exit 1`, undefined]) {
    const { status, running, reason, logs } = await run(program);
    assert.deepEqual([status, running], ['unavailable', false]);
    assert.match(reason!, /^Docker could not start the server\. Check that Docker is running/);
    assert.match(logs.join('\n'), program ? /failed to connect to the docker API/ : /ENOENT/);
    assert.doesNotMatch(logs.join('\n'), /exited with code/);
  }
  const { status, reason, logs } = await run(`${STARTS}; echo "npm error" >&2; exit 1`);
  assert.deepEqual([status, reason, logs.slice(1)], ['error', undefined, ['npm error', '[runner] Container exited with code 1']]);
});
