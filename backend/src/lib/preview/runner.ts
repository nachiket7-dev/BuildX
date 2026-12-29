import { spawn, type ChildProcess } from 'child_process';
import { promises as fs } from 'fs';
import net from 'net';
import os from 'os';
import path from 'path';
import { randomUUID } from 'crypto';
import { isWorkspacePath } from '../agent/validation';
import { neverRan } from '../docker';

export type PreviewRunnerMode = 'docker' | 'local' | 'disabled';

export interface PreviewSessionStatus {
  available: boolean;
  mode: PreviewRunnerMode;
  running: boolean;
  status: 'idle' | 'starting' | 'running' | 'error' | 'unavailable';
  url: string | null;
  port: number | null;
  logs: string[];
  reason?: string;
}

interface ActiveSession {
  blueprintId: string;
  mode: 'docker' | 'local';
  status: 'starting' | 'running' | 'error' | 'unavailable';
  reason?: string;
  port: number;
  url: string;
  tempDir: string;
  containerName?: string;
  process?: ChildProcess;
  logs: string[];
  ttlTimer: NodeJS.Timeout;
}

const sessions = new Map<string, ActiveSession>();
const SESSION_TTL_MS = 15 * 60 * 1000;
const MAX_LOG_LINES = 100;

export function getPreviewRunnerCapabilities(): {
  available: boolean;
  mode: PreviewRunnerMode;
  reason?: string;
} {
  const configured = (process.env.PREVIEW_RUNNER_MODE || '').toLowerCase();
  const image = process.env.AGENT_SANDBOX_IMAGE || process.env.PREVIEW_SANDBOX_IMAGE;

  if (configured === 'disabled') {
    return { available: false, mode: 'disabled', reason: 'Full-Stack preview runner is disabled by PREVIEW_RUNNER_MODE=disabled.' };
  }
  if (configured === 'local') {
    return { available: true, mode: 'local' };
  }
  if (configured === 'docker' || image) {
    if (!image || !/^[a-zA-Z0-9][a-zA-Z0-9_./:@-]+$/.test(image)) {
      return {
        available: false,
        mode: 'disabled',
        reason: 'Docker mode requested, but AGENT_SANDBOX_IMAGE / PREVIEW_SANDBOX_IMAGE is missing or invalid.',
      };
    }
    return { available: true, mode: 'docker' };
  }

  return {
    available: false,
    mode: 'disabled',
    reason: 'Configure AGENT_SANDBOX_IMAGE (Docker) or PREVIEW_RUNNER_MODE=local in backend/.env to run full-stack Node/npm previews.',
  };
}

function allocatePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.unref();
    srv.on('error', reject);
    srv.listen(0, '127.0.0.1', () => {
      const addr = srv.address();
      if (!addr || typeof addr === 'string') {
        srv.close(() => reject(new Error('Failed to allocate port')));
        return;
      }
      const { port } = addr;
      srv.close((err) => (err ? reject(err) : resolve(port)));
    });
  });
}

function appendLog(session: ActiveSession, chunk: Buffer | string): void {
  const lines = String(chunk)
    .split(/\r?\n/)
    .map((l) => l.trimEnd())
    .filter(Boolean);
  if (!lines.length) return;
  session.logs.push(...lines);
  if (session.logs.length > MAX_LOG_LINES) {
    session.logs = session.logs.slice(-MAX_LOG_LINES);
  }
}

async function materializeWorkspace(dir: string, files: Record<string, string>): Promise<void> {
  for (const [name, content] of Object.entries(files)) {
    if (
      !isWorkspacePath(name) ||
      name.split('/').some((p) => p === 'node_modules' || p === '.git') ||
      (/(^|\/)\.env($|\.)/.test(name) && !name.endsWith('.example'))
    ) {
      continue;
    }
    const target = path.join(dir, name);
    await fs.mkdir(path.dirname(target), { recursive: true });
    await fs.writeFile(target, content, 'utf8');
  }
}

export function getPreviewSession(blueprintId: string): PreviewSessionStatus {
  const caps = getPreviewRunnerCapabilities();
  const existing = sessions.get(blueprintId);
  if (!existing) {
    return {
      available: caps.available,
      mode: caps.mode,
      running: false,
      status: caps.available ? 'idle' : 'unavailable',
      url: null,
      port: null,
      logs: [],
      reason: caps.reason,
    };
  }
  return {
    available: true,
    mode: existing.mode,
    running: existing.status === 'running' || existing.status === 'starting',
    status: existing.status,
    url: existing.url,
    port: existing.port,
    logs: [...existing.logs],
    reason: existing.reason,
  };
}

export async function stopPreviewSession(blueprintId: string): Promise<PreviewSessionStatus> {
  const existing = sessions.get(blueprintId);
  if (!existing) {
    return getPreviewSession(blueprintId);
  }
  clearTimeout(existing.ttlTimer);
  sessions.delete(blueprintId);

  try {
    if (existing.process && !existing.process.killed) {
      existing.process.kill('SIGTERM');
    }
    if (existing.containerName) {
      spawn('docker', ['rm', '-f', existing.containerName], { stdio: 'ignore' }).on('error', () => {});
    }
  } finally {
    await fs.rm(existing.tempDir, { recursive: true, force: true }).catch(() => {});
  }

  return getPreviewSession(blueprintId);
}

export async function startPreviewSession(
  blueprintId: string,
  files: Record<string, string>,
): Promise<PreviewSessionStatus> {
  const caps = getPreviewRunnerCapabilities();
  if (!caps.available || caps.mode === 'disabled') {
    return getPreviewSession(blueprintId);
  }

  if (sessions.has(blueprintId)) {
    await stopPreviewSession(blueprintId);
  }

  const port = await allocatePort();
  const tempDir = await fs.mkdtemp(path.join(os.tmpdir(), 'buildx-preview-'));
  const targetProject = files['frontend/package.json'] ? 'frontend' : '.';
  const projectDir = path.join(tempDir, 'project');
  const workDir = path.join(projectDir, targetProject);

  await fs.mkdir(projectDir);
  await materializeWorkspace(projectDir, files);

  const url = `http://127.0.0.1:${port}`;
  const containerName = caps.mode === 'docker' ? `buildx-prev-${randomUUID()}` : undefined;

  const ttlTimer = setTimeout(() => {
    void stopPreviewSession(blueprintId);
  }, SESSION_TTL_MS);
  ttlTimer.unref();

  const session: ActiveSession = {
    blueprintId,
    mode: caps.mode,
    status: 'starting',
    port,
    url,
    tempDir,
    containerName,
    logs: [`[runner] Starting ${caps.mode} preview on ${url}...`],
    ttlTimer,
  };
  sessions.set(blueprintId, session);

  if (caps.mode === 'docker') {
    const image = (process.env.PREVIEW_SANDBOX_IMAGE || process.env.AGENT_SANDBOX_IMAGE)!;
    const idFile = path.join(tempDir, 'container');
    const child = spawn(
      'docker',
      [
        'run',
        '--rm',
        '--name',
        containerName!,
        `--cidfile=${idFile}`,
        '--memory=768m',
        '--cpus=1',
        '--pids-limit=128',
        '-p',
        `127.0.0.1:${port}:5173`,
        '--mount',
        `type=bind,source=${projectDir},target=/workspace`,
        '--workdir',
        `/workspace${targetProject === '.' ? '' : '/' + targetProject}`,
        image,
        'sh',
        '-c',
        'npm install --no-audit --no-fund && npm run dev -- --host 0.0.0.0 --port 5173',
      ],
      { stdio: ['ignore', 'pipe', 'pipe'] },
    );
    session.process = child;
    child.stdout.on('data', (d) => {
      appendLog(session, d);
      if (/ready in|localhost:|http:\/\//i.test(String(d))) {
        session.status = 'running';
      }
    });
    child.stderr.on('data', (d) => appendLog(session, d));
    const notStarted = () => {
      session.status = 'unavailable';
      session.reason = 'Docker could not start the server. Check that Docker is running, then try again.';
    };
    child.on('error', (err) => {
      appendLog(session, `[runner:error] ${err.message}`);
      notStarted();
    });
    child.on('close', async (code) => {
      const hasNotRun = await neverRan(code, idFile);
      if (sessions.get(blueprintId) !== session || code === 0) return;
      if (hasNotRun) return notStarted();
      session.status = 'error';
      appendLog(session, `[runner] Container exited with code ${code}`);
    });
  } else {
    const npmCmd = process.platform === 'win32' ? 'npm.cmd' : 'npm';
    const child = spawn(
      npmCmd,
      ['exec', '--', 'sh', '-c', `npm install --no-audit --no-fund && npm run dev -- --host 127.0.0.1 --port ${port}`],
      { cwd: workDir, stdio: ['ignore', 'pipe', 'pipe'], env: { ...process.env, CI: '1' } },
    );
    session.process = child;
    child.stdout.on('data', (d) => {
      appendLog(session, d);
      if (/ready in|127\.0\.0\.1|localhost:/i.test(String(d))) {
        session.status = 'running';
      }
    });
    child.stderr.on('data', (d) => appendLog(session, d));
    child.on('error', (err) => {
      appendLog(session, `[runner:error] ${err.message}`);
      session.status = 'error';
    });
    child.on('close', (code) => {
      if (sessions.get(blueprintId) === session && code !== 0) {
        session.status = 'error';
        appendLog(session, `[runner] Process exited with code ${code}`);
      }
    });
  }

  return getPreviewSession(blueprintId);
}

export async function stopAllPreviewSessions(): Promise<void> {
  const ids = Array.from(sessions.keys());
  await Promise.all(ids.map((id) => stopPreviewSession(id)));
}
