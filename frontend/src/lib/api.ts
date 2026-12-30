import type {
  Blueprint,
  SavedBlueprint,
  AppCover,
  AppPictures,
  BlueprintListItem,
  ApiResponse,
  StackSpec,
  IntakeAnswers,
} from './types';
import { ask, readOn, refusalOf, Refusal, request } from './request';
import type { StagedChange } from './stagedChanges';

/** Asks for something that comes wrapped in `data`. */
const askData = async <T>(path: string, question?: Parameters<typeof ask>[1]): Promise<T> =>
  (await ask<ApiResponse<T>>(path, question)).data;

// ─── Answers that come bit by bit ─────────────────────────

export interface SSEEvent {
  event: string;
  data: unknown;
}

export async function* readSSEStream(
  response: Response,
  signal?: AbortSignal
): AsyncGenerator<SSEEvent> {
  const reader = response.body?.getReader();
  if (!reader) throw new Error('Streaming not supported by browser');

  const decoder = new TextDecoder();
  let buffer = '';
  let currentEvent = '';
  let currentData: string[] = [];

  const flushEvent = (): SSEEvent | null => {
    if (!currentEvent && currentData.length === 0) return null;
    const rawData = currentData.join('\n');
    const eventName = currentEvent || 'message';
    currentEvent = '';
    currentData = [];
    if (!rawData) return null;
    try {
      return { event: eventName, data: JSON.parse(rawData) };
    } catch {
      return { event: eventName, data: rawData };
    }
  };

  while (true) {
    if (signal?.aborted) break;
    const { done, value } = await readOn(reader);
    if (done) {
      buffer += decoder.decode();
    } else {
      buffer += decoder.decode(value, { stream: true });
    }

    const lines = buffer.split('\n');
    buffer = done ? '' : (lines.pop() ?? '');

    for (const rawLine of lines) {
      const line = rawLine.replace(/\r$/, '');
      if (line.startsWith('event:')) {
        currentEvent = line.slice(line.startsWith('event: ') ? 7 : 6).trim();
      } else if (line.startsWith('data:')) {
        currentData.push(line.slice(line.startsWith('data: ') ? 6 : 5));
      } else if (line === '') {
        const evt = flushEvent();
        if (evt) yield evt;
      } else if (line.startsWith(':')) {
        // SSE comment
      }
    }

    if (done) {
      const evt = flushEvent();
      if (evt) yield evt;
      break;
    }
  }
}

/** What the server sends while it works on something. */
async function* stream(path: string, body: unknown, signal?: AbortSignal): AsyncGenerator<SSEEvent> {
  const response = await request(path, { method: 'POST', body: JSON.stringify(body), signal });
  if (!response.ok) throw await refusalOf(response);
  yield* readSSEStream(response, signal);
}

export const generateBlueprintStream = (
  idea: string,
  model: string,
  stack?: StackSpec,
  signal?: AbortSignal,
  intake?: IntakeAnswers,
) => stream('/api/blueprint/generate-stream', { idea, model, stack, ...(intake ? { intake } : {}) }, signal);

export async function* regenerateBlueprintStream(
  blueprintId: string,
  model: string,
  signal?: AbortSignal
): AsyncGenerator<SSEEvent> {
  if (import.meta.env.VITE_AGENT_QUEUE_ENABLED === 'true') {
    const { runSpecJob } = await import('./specJobs');
    const queue: SSEEvent[] = [];
    let notify: (() => void) | null = null;
    let finished = false;
    let failure: unknown = null;
    let resultData: Blueprint | null = null;
    const wake = () => {
      const fn = notify;
      notify = null;
      fn?.();
    };
    void runSpecJob(
      blueprintId,
      'regenerate',
      'Regenerate the saved blueprint',
      model,
      signal,
      (status) => {
        queue.push({
          event: 'agent_event',
          data: { agent: 'pm', status: 'thinking', log: status },
        });
        wake();
      }
    ).then(
      (data) => {
        resultData = data;
        finished = true;
        wake();
      },
      (err) => {
        failure = err;
        finished = true;
        wake();
      }
    );
    while (!finished || queue.length > 0) {
      if (queue.length > 0) {
        yield queue.shift()!;
      } else {
        await new Promise<void>((resolve) => {
          notify = resolve;
        });
      }
    }
    if (failure) throw failure;
    if (resultData) {
      yield { event: 'complete', data: resultData };
      yield { event: 'saved', data: { id: blueprintId } };
    }
    return;
  }
  yield* stream('/api/blueprint/regenerate-stream', { id: blueprintId, model }, signal);
}

// ─── Fetch saved blueprint ────────────────────────────────

export const fetchBlueprint = (id: string) =>
  askData<SavedBlueprint>(`/api/blueprint/${id}`).catch((error) => {
    if (error instanceof Refusal && error.status === 404) throw new Error('This project was deleted, is private, or the link is not complete.');
    throw error;
  });

// ─── Blueprint lists ──────────────────────────────────────

/** Whose projects: those that everybody can see, or one's own. */
export type ListScope = 'public' | 'mine';

/** A page of a list, starting with the newest projects. */
export async function fetchProjects(scope: ListScope, page: number): Promise<{ items: BlueprintListItem[]; more: boolean }> {
  const { data, more = false } = await ask<ApiResponse<BlueprintListItem[]> & { more?: boolean }>(
    `${scope === 'mine' ? '/api/auth/my-blueprints' : '/api/blueprint/list'}?page=${page}`,
  );
  return { items: data, more };
}

/** What the cards of such a page are drawn from, by the ids of the projects. */
export const fetchCovers = (scope: ListScope, page: number) =>
  askData<Record<string, AppCover>>(`/api/blueprint/covers?scope=${scope}&page=${page}`);

/** What the pictures on the page of a project are drawn from. Null if there are none. */
export const fetchPictures = (id: string) => askData<AppPictures | null>(`/api/blueprint/${id}/pictures`);

export const setBlueprintVisibility = (blueprintId: string, isPublic: boolean) =>
  ask(`/api/blueprint/${blueprintId}/visibility`, { method: 'PATCH', body: { is_public: isPublic } });

/** Creates a repository for a saved project, or updates the one that it has. */
export const exportBlueprintToGithub = (id: string) =>
  ask<{ success: boolean; repoUrl: string; message: string }>('/api/blueprint/export-github', { method: 'POST', body: { id } });

/**
 * Trigger backend zip scaffold generation and trigger browser download
 */
export async function downloadBlueprintZip(
  blueprintId?: string,
  blueprint?: Blueprint,
  mode: 'full' | 'agent' = 'full',
): Promise<void> {
  const params = new URLSearchParams();
  if (blueprintId) params.set('id', blueprintId);
  if (mode === 'agent') params.set('mode', 'agent');
  const response = await request(`/api/blueprint/export?${params}`, {
    method: 'POST',
    ...(!blueprintId && blueprint && { body: JSON.stringify(blueprint) }),
  });
  if (!response.ok) throw await refusalOf(response);

  const blob = await response.blob();
  const downloadUrl = window.URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = downloadUrl;
  const slug = (blueprint?.appName ?? 'buildx-scaffold').toLowerCase().replace(/[^a-z0-9]+/g, '-');
  a.download = mode === 'agent' ? `${slug}-agent-kit.zip` : `${slug}.zip`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  window.URL.revokeObjectURL(downloadUrl);
}

export async function downloadAgentExportZip(blueprintId?: string, blueprint?: Blueprint): Promise<void> {
  return downloadBlueprintZip(blueprintId, blueprint, 'agent');
}

export interface LlmProviderHealth {
  service: string;
  ready: boolean;
  providers: Record<string, { configured: boolean; label: string }>;
  message?: string;
}

export const fetchLlmProviderHealth = () =>
  ask<LlmProviderHealth>('/api/blueprint/health', { signal: AbortSignal.timeout(5000) });

// ─── Code Generation & Files API ──────────────────────────

export interface VirtualFileFull {
  path: string;
  language: string;
  content: string;
}

/** Fetches all generated files with contents in a single request */
export const fetchBlueprintFilesWithContent = async (blueprintId: string) =>
  (await askData<{ files: VirtualFileFull[] }>(`/api/blueprint/${blueprintId}/files/contents`)).files;

/** Streams code generation SSE events */
export const generateCodeStream = (blueprintId: string, options: { model?: string; restart?: boolean }, signal?: AbortSignal) =>
  stream(`/api/blueprint/${blueprintId}/codegen`, options, signal);

// ─── Live Preview API ──────────────────────────────────────

/** An address that opens the preview of a private project for an hour. */
export async function createBlueprintPreviewLink(blueprintId: string): Promise<string> {
  const { path } = await askData<{ path: string }>(`/api/blueprint/${blueprintId}/preview/link`, { method: 'POST' });
  return `${import.meta.env.VITE_API_URL ?? ''}${path}`;
}

export interface PreviewSource {
  appName: string;
  /** The files of the website, and those of the server that answers it in the preview. */
  files: Record<string, string>;
  server: Record<string, string>;
  revision: string;
}

/** The app as it is saved. A token from a shared link opens private projects. */
export const fetchPreviewSource = (blueprintId: string, token: string) =>
  ask<PreviewSource>(`/api/blueprint/${blueprintId}/preview/source${token ? `?token=${encodeURIComponent(token)}` : ''}`);

export interface PreviewScreens extends Omit<PreviewSource, 'revision'> {
  /** The addresses of the screens that the app has, by their names in the blueprint. */
  screens: Record<string, string>;
  /** False if it is not the code of the project, but what is made from its blueprint now. */
  isSaved: boolean;
}

export const fetchPreviewScreens = (blueprintId: string) => ask<PreviewScreens>(`/api/blueprint/${blueprintId}/preview/screens`);

/** The server half for the preview of a project that has none of its own. */
export const fetchPreviewServer = async (blueprintId: string) =>
  (await ask<{ files: Record<string, string> }>(`/api/blueprint/${blueprintId}/preview/server`)).files;

/** What would change if the app was built again from its blueprint. */
export const fetchRebuiltApp = async (blueprintId: string) =>
  (await askData<{ stagedDiffs: Record<string, StagedChange> }>(`/api/blueprints/${blueprintId}/vfs/starter`, { method: 'POST' })).stagedDiffs;

export interface PreviewRuntimeStatus {
  available: boolean;
  mode: 'docker' | 'local' | 'disabled';
  running: boolean;
  status: 'idle' | 'starting' | 'running' | 'error' | 'unavailable';
  url: string | null;
  port: number | null;
  logs: string[];
  reason?: string;
}

export const getPreviewRuntimeStatus = (blueprintId: string) =>
  askData<PreviewRuntimeStatus>(`/api/blueprint/${blueprintId}/runtime`);

export const startPreviewRuntime = (blueprintId: string) =>
  askData<PreviewRuntimeStatus>(`/api/blueprint/${blueprintId}/runtime/start`, { method: 'POST' }).catch((error) => {
    // It comes with the reason why it cannot run.
    if (error instanceof Refusal && error.status === 503 && error.data.data) return error.data.data as PreviewRuntimeStatus;
    throw error;
  });

export const stopPreviewRuntime = (blueprintId: string) =>
  askData<PreviewRuntimeStatus>(`/api/blueprint/${blueprintId}/runtime/stop`, { method: 'POST' });

// ─── Blueprint Version History API ──────────────────────────

export interface BlueprintVersionMeta {
  id: string;
  blueprintId: string;
  versionNumber: number;
  source: string;
  summary: string | null;
  createdAt: string;
}

export interface BlueprintVersionDetail extends BlueprintVersionMeta {
  blueprint: Blueprint;
  rawBlueprint: string;
}

export const fetchBlueprintVersions = (blueprintId: string) =>
  askData<BlueprintVersionMeta[]>(`/api/blueprint/${blueprintId}/versions`);

export const fetchBlueprintVersionDetail = (blueprintId: string, versionId: string) =>
  askData<BlueprintVersionDetail>(`/api/blueprint/${blueprintId}/versions/${versionId}`);

export const restoreBlueprintVersion = (blueprintId: string, versionId: string) =>
  askData<Blueprint>(`/api/blueprint/${blueprintId}/versions/${versionId}/restore`, { method: 'POST' });

export const forkBlueprint = (blueprintId: string) =>
  askData<{ id: string; blueprint: Blueprint }>(`/api/blueprint/${blueprintId}/fork`, { method: 'POST' });
