import { Response } from 'express';
import { runEngineeringAgent } from '../agent/engine';
import { acquireWorkspace } from '../agent/store';
import { generateMonorepoFiles } from '../scaffold';
import { getLanguageFromPath } from '../../services/vfsService';
import { getBlueprintFiles, saveBlueprintFilesAtomically } from '../db';
import { initSSE, sendSSE } from '../stream';
import { trimBlueprintForAgent } from '../normalizeBlueprint';
import type { Blueprint } from '../types';

export function cleanModelOutput(output: string): string {
  let cleaned = output.trim();
  // Strip <think>...</think> reasoning blocks emitted by Qwen/Groq models
  cleaned = cleaned.replace(/<think>[\s\S]*?<\/think>/gi, '').trim();
  // Strip markdown code fences
  if (cleaned.startsWith('```')) {
    const nextNewline = cleaned.indexOf('\n');
    if (nextNewline > -1) cleaned = cleaned.substring(nextNewline + 1);
  }
  if (cleaned.endsWith('```')) cleaned = cleaned.substring(0, cleaned.length - 3);
  return cleaned.trim();
}

/**
 * Trims raw stderr / stack-trace strings before injecting them into prompt payloads.
 *
 * Long stack traces (sometimes 500+ lines from Node/webpack/Babel) bloat the prompt,
 * push the token count past model limits, and are the primary cause of AUTO_FIX
 * "Request timed out" failures. This helper:
 *   - Keeps only the last 100 lines (most relevant errors are at the bottom)
 *   - Hard-caps output at 4,000 characters
 *   - Prepends a truncation notice when content was cut
 */
export function sanitizeTerminalError(stderr: string): string {
  if (!stderr || typeof stderr !== 'string') return '';
  const lines = stderr.split('\n');
  const MAX_LINES = 100;
  const MAX_CHARS = 4000;
  const truncatedLines = lines.length > MAX_LINES ? lines.slice(-MAX_LINES) : lines;
  let result = truncatedLines.join('\n').trim();
  if (result.length > MAX_CHARS) {
    result = result.slice(-MAX_CHARS);
    return `[...truncated — showing last ${MAX_CHARS} chars]\n${result}`;
  }
  if (lines.length > MAX_LINES) {
    return `[...truncated — showing last ${MAX_LINES} of ${lines.length} lines]\n${result}`;
  }
  return result;
}

/** Full-code generation shares the same inspect/patch/check/review runtime as chat. */
export async function generateApplicationCode(blueprintId: string, blueprint: Blueprint, res: Response, model?: string): Promise<void> {
  const controller = new AbortController();
  const close = () => { if (!res.writableEnded) controller.abort(); };
  res.once('close', close);
  const timer = setTimeout(() => controller.abort(), 8 * 60_000);
  let release: (() => Promise<void>) | undefined;
  try {
    release = await acquireWorkspace(blueprintId, () => controller.abort());
    const existing = await getBlueprintFiles(blueprintId);
    // Defer SSE headers until workspace locking and snapshot fetch succeed so 409/DB errors return JSON.
    initSSE(res);
    const initial = existing.length ? existing : Object.entries(generateMonorepoFiles(blueprint)).map(([path, content]) => ({ path, content }));
    sendSSE(res, 'codegen_start', { totalFiles: initial.length, appName: blueprint.appName });
    const compactBlueprint = JSON.stringify(trimBlueprintForAgent(blueprint)).slice(0, 16000);
    const hasBackend = initial.some(f => f.path.startsWith('backend/'));
    const hasFrontend = initial.some(f => f.path.startsWith('frontend/'));
    const forwardEvent = (event: string, data: unknown) => sendSSE(res, event, data);

    let result: Awaited<ReturnType<typeof runEngineeringAgent>>;
    if (hasBackend && hasFrontend && existing.length === 0) {
      // Contract-First Stage 1: Backend API, schema, auth, and backend checks
      sendSSE(res, 'thinking', { step: 'Stage 1/2: Implementing backend schema, auth, and API routes' });
      const stage1 = await runEngineeringAgent(
        `Stage 1 (Backend Foundation): Implement the backend services, database schema, authentication, and API endpoints from this blueprint. Focus on backend/ files, keep frontend/ untouched for Stage 2, and run backend checks. Blueprint: ${compactBlueprint}`,
        initial,
        { taskKind: 'codegen', model, signal: controller.signal, allowNoChanges: true },
        forwardEvent,
      );
      controller.signal.throwIfAborted();
      const midMap = Object.fromEntries(initial.map(f => [f.path, f.content]));
      for (const file of stage1.modifiedFiles) midMap[file.path] = file.content;
      const stage1Initial = Object.entries(midMap).map(([path, content]) => ({ path, content }));
      const backendSummary = stage1.modifiedFiles.map(f => f.path).join(', ') || 'scaffolded backend';

      // Contract-First Stage 2: Frontend UI & API integration against Stage 1 contracts
      sendSSE(res, 'thinking', { step: 'Stage 2/2: Wiring frontend screens and API clients to backend contracts' });
      const stage2 = await runEngineeringAgent(
        `Stage 2 (Frontend Integration): Complete the frontend/ application consuming the backend contracts implemented in Stage 1 (${backendSummary}). Connect real API calls, enforce loading/error states, follow clean domain-matched UI design, and run frontend checks. Blueprint: ${compactBlueprint}`,
        stage1Initial,
        { taskKind: 'codegen', model, signal: controller.signal },
        forwardEvent,
      );
      const mergedMap = new Map<string, string>();
      for (const file of stage1.modifiedFiles) mergedMap.set(file.path, file.content);
      for (const file of stage2.modifiedFiles) mergedMap.set(file.path, file.content);
      result = {
        ...stage2,
        modifiedFiles: [...mergedMap.entries()].map(([path, content]) => ({ path, content })),
        checks: [...stage1.checks, ...stage2.checks],
        checksPassed: stage1.checksPassed && stage2.checksPassed,
      };
    } else {
      result = await runEngineeringAgent(
        `Implement this application from its blueprint. Inspect the existing workspace and selected stack. Complete missing behavior without replacing working files. Connect frontend actions to API contracts, enforce real authentication and persist data. Do not claim mock data is working functionality. Run relevant checks. Blueprint: ${compactBlueprint}`,
        initial,
        { taskKind: 'codegen', model, signal: controller.signal },
        forwardEvent,
      );
    }
    controller.signal.throwIfAborted();
    const candidate = Object.fromEntries(initial.map(file => [file.path, file.content]));
    for (const file of result.modifiedFiles) candidate[file.path] = file.content;
    const expected = Object.fromEntries(existing.map(file => [file.path, file.content]));
    for (const path of Object.keys(candidate)) if (!(path in expected)) expected[path] = '';
    if (existing.length === 0) {
      await saveBlueprintFilesAtomically(
        blueprintId,
        Object.entries(candidate).map(([path, content]) => ({ path, content, language: getLanguageFromPath(path) })),
        { expected }
      );
      for (const [path, content] of Object.entries(candidate)) sendSSE(res, 'codegen_file_done', { path, content });
      sendSSE(res, 'codegen_done', {
        filesGenerated: Object.keys(candidate).length,
        checks: result.checks,
        checksPassed: result.checksPassed,
        review: result.review,
      });
    } else {
      const stagedDiffs: Record<string, { original: string; modified: string }> = {};
      for (const file of result.modifiedFiles) {
        const original = expected[file.path] ?? '';
        if (file.content !== original) {
          stagedDiffs[file.path] = { original, modified: file.content };
          sendSSE(res, 'staged_diff', { path: file.path, original, modified: file.content });
        }
      }
      sendSSE(res, 'codegen_done', {
        filesGenerated: Object.keys(stagedDiffs).length,
        stagedDiffs,
        requiresReview: true,
        checks: result.checks,
        checksPassed: result.checksPassed,
        review: result.review,
      });
    }
  } finally {
    clearTimeout(timer); res.removeListener('close', close); await release?.();
  }
}
