import { createHash } from 'crypto';
import type { Response } from 'express';
import { CANCELLED_BY_USER, RUN_TIME_LIMIT, superviseRun } from '../agent/activeRuns';
import { acquireWorkspace, latestBuild, newRun, recordEvent, saveRun, type AgentRun, type SavedBuild } from '../agent/store';
import { initSSE, sendSSE } from '../stream';
import type { Blueprint } from '../types';
import { planApp } from './appPlan';
import { modelAsker } from './askModel';
import { BUILD_VERSION, buildApp, type BuildEvent, type BuildPart, type BuildResult } from './builder';
import { compileCheck } from './compileCheck';
import { openProject, type Project } from './project';

const MINUTE = 60_000;
/** Servers that sleep when nobody visits them do so after 15 minutes. */
const RUN_LIMIT_MS = 14.5 * MINUTE;
/** The rest of the time is for the last check and for saving. */
const WRITING_MS = 13 * MINUTE;

/** Finished parts are of use as long as the plan of the app and the texts that they follow stay the same. */
function fingerprintOf(blueprint: Blueprint): string {
  const { appName, description, targetUsers, userStories, layoutParadigm, architecture } = blueprint;
  const relevant = [BUILD_VERSION, planApp(blueprint), appName, description, targetUsers, userStories, layoutParadigm, architecture];
  return createHash('sha256').update(JSON.stringify(relevant)).digest('base64url');
}

/** Where a new generation starts, given what the one before it left behind. */
function startOf(earlier: SavedBuild | undefined, fingerprint: string, restart: boolean): SavedBuild {
  const goesOn = Boolean(earlier?.open && earlier.fingerprint === fingerprint && !restart);
  // What is finished stays until the person accepts something new. In an unfinished app that no
  // longer follows its blueprint, there is nothing to wait for.
  const review = Boolean(earlier && (!earlier.open || earlier.direct === false || restart));
  return {
    fingerprint,
    open: true,
    direct: review ? false : goesOn ? earlier!.direct : undefined,
    parts: goesOn ? { ...earlier!.parts } : {},
    written: structuredClone(earlier?.written ?? {}),
  };
}

const inState = (parts: BuildPart[], state: BuildPart['state']) => parts.filter((part) => part.state === state).map((part) => part.label);

/** What a person has of a generation that ended early, and when they can go on. */
function soFar({ direct, written }: SavedBuild, parts: BuildPart[], when = 'at any time'): string {
  const done = inState(parts, 'done').length;
  const finished = done ? `${done} of ${parts.length} files are finished` : '';
  if (direct && Object.keys(written).length) return `${finished ? `${finished} and saved` : 'The basis of your app is saved'} in your project. You can continue ${when}.`;
  return finished ? `${finished} and kept for when you continue. Your project was not changed.` : 'Your files were not changed.';
}

/** What to know about a generation that ended without an error, but did not write everything. */
function noteOf({ parts, incomplete, retryAfterMs = 0 }: BuildResult, build: SavedBuild): string | undefined {
  if (incomplete === 'time') return `Your app is too large to be written in one go. ${soFar(build, parts)}`;
  if (incomplete) {
    const minutes = Math.ceil(retryAfterMs / 60_000);
    if (minutes <= 10) return `The AI models are busy at the moment. ${soFar(build, parts)}`;
    const time = minutes < 90 ? `${minutes} minutes` : `${Math.round(minutes / 60)} hours`;
    return `The free AI models have reached their limit. The first of them can go on in about ${time}. ${soFar(build, parts, 'then')}`;
  }
  const simple = inState(parts, 'simple');
  if (!simple.length) return undefined;
  return `The AI's code did not work for ${simple.join(', ')}, so ${simple.length > 1 ? 'these have' : 'this has'} a simple version. You can let the AI try again.`;
}

/** Why a generation ended early, for the person who started it. */
function whyEnded(error: unknown, signal: AbortSignal, describe: (error: unknown) => string): string {
  if (!signal.aborted) return describe(error);
  const reason = signal.reason instanceof Error ? signal.reason.message : '';
  if (reason === CANCELLED_BY_USER) return 'You stopped the generation.';
  if (reason === RUN_TIME_LIMIT) return 'The generation took too long and was stopped.';
  return 'The server was interrupted during the generation.';
}

/** Saves again after a short break. One lost connection should not end minutes of work. */
async function saveSurely(run: AgentRun): Promise<void> {
  for (let attempt = 1; ; attempt++) {
    try {
      return await saveRun(run);
    } catch (error) {
      if (attempt === 3) throw error;
      await new Promise((resolve) => setTimeout(resolve, attempt * 1000));
    }
  }
}

export interface GenerationOptions {
  userId: string;
  blueprintId: string;
  blueprint: Blueprint;
  res: Response;
  model?: string;
  /** Writes every part again instead of going on with an unfinished generation. Its files stay until then. */
  restart?: boolean;
  describeFailure: (error: unknown) => string;
}

/**
 * Generates a project's code as a saved run. Closing the page does not stop it. Every finished part
 * is kept, so after a stop or a failure the next generation goes on from there. Returns whether all
 * parts were written.
 */
export async function generateApplicationCode({ userId, blueprintId, blueprint, res, model, restart = false, describeFailure }: GenerationOptions): Promise<boolean> {
  const controller = new AbortController();
  const { signal } = controller;
  const release = await acquireWorkspace(blueprintId, () => controller.abort(new Error('Workspace lock lost')));
  let endSupervision: (() => void) | undefined;
  try {
    const build = startOf(await latestBuild(userId, blueprintId), fingerprintOf(blueprint), restart);
    const run: AgentRun = { ...newRun(userId, blueprintId, 'Generate app code'), build };
    await saveRun(run);
    // Headers wait for the lock and the run record, so problems with those still return JSON.
    initSSE(res);
    sendSSE(res, 'run_started', { runId: run.id });
    const startedAt = Date.now();
    endSupervision = superviseRun(run, controller, () =>
      sendSSE(res, 'pipeline_heartbeat', { runId: run.id, status: run.status, elapsedMs: Date.now() - startedAt }), RUN_LIMIT_MS);
    const emit = (event: string, data: unknown) => {
      recordEvent(run, event, data);
      sendSSE(res, event, data);
    };

    let parts: BuildPart[] = [];
    let fileCount = 0;
    let project: Project | undefined;
    const onEvent = (event: BuildEvent) => {
      if (event.type === 'pause') emit('codegen_pause', { seconds: event.seconds });
      else if (event.type === 'parts') {
        parts = event.parts;
        emit('codegen_plan', { parts, files: fileCount, direct: build.direct });
      } else {
        parts = parts.map((part) => (part.id === event.id ? { ...part, state: event.state } : part));
        emit('codegen_part', { id: event.id, state: event.state });
      }
    };

    try {
      const result = await buildApp({
        blueprint, finished: build.parts, signal, deadline: startedAt + WRITING_MS, model, ask: modelAsker(), onEvent,
        onFinished: (id, part) => {
          if (part) build.parts[id] = part;
          else delete build.parts[id];
        },
        onFiles: async (app) => {
          fileCount = Object.keys(app).length;
          project ??= await openProject({ userId, blueprintId, blueprint, app, written: build.written, direct: build.direct, remember: () => saveSurely(run) });
          build.direct = project.direct;
          const paths = await project.save(app);
          if (paths.length) emit('codegen_files', { paths });
        },
      });
      const note = noteOf(result, build);
      // Whoever has to decide about files should see the whole app, so an unfinished one waits.
      const { files, review } = result.incomplete ? { files: result.files, review: {} } : await project!.finish(result.files);
      // Their own versions of files have not been compiled with the rest yet.
      const ownVersions = build.direct && Object.entries(result.files).some(([path, content]) => files[path] !== content);
      const report = ownVersions ? await compileCheck(files, undefined, signal) : null;
      const problems = report ? report.problems.map(({ path, line, message }) => `${path}, line ${line}: ${message}`) : result.problems;
      signal.throwIfAborted();

      build.open = note !== undefined;
      if (!build.open) build.parts = {};
      const summary = {
        filesGenerated: Object.keys(result.files).length,
        written: inState(result.parts, 'done').length,
        total: result.parts.length,
        ...(note ? { note } : {}),
        ...(result.incomplete ? { unfinished: true } : {}),
        ...(problems.length ? { problems: problems.slice(0, 20) } : {}),
        ...(Object.keys(review).length ? { requiresReview: true, stagedDiffs: review, editedMeanwhile: build.direct ? Object.keys(review) : [] } : {}),
        checksPassed: result.compiled && !problems.length,
      };
      run.result = summary;
      run.status = 'completed';
      await saveSurely(run);
      sendSSE(res, 'codegen_done', { runId: run.id, ...summary });
      return !result.incomplete;
    } catch (error) {
      const cancelled = signal.aborted && (signal.reason as Error)?.message === CANCELLED_BY_USER;
      console.error('[Codegen] Run ended early:', (error as Error)?.message || error);
      run.status = cancelled ? 'cancelled' : 'failed';
      run.error = `${whyEnded(error, signal, describeFailure)} ${soFar(build, parts)}`;
      emit('error', { error: run.error, message: run.error, runId: run.id, cancelled });
      await saveSurely(run).catch((failure) => console.error('[Codegen] Could not save the run:', (failure as Error).message));
      return false;
    }
  } finally {
    endSupervision?.();
    await release();
  }
}
