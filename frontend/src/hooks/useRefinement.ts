import { useState, useCallback, useEffect, useRef } from 'react';
import { useMutation } from '@tanstack/react-query';
import { refineBlueprint, resumeRefinement, stopRefinement, type RefineRequest } from '../lib/refineRun';
import { useToast } from './useToast';
import type { Blueprint } from '../lib/types';

export interface ChatMessage {
  role: 'user' | 'assistant';
  content: string;
  timestamp: number;
  modelUsed?: string;
  wasFallback?: boolean;
  telemetry?: {
    planner?: { modelUsed: string; executionTimeMs?: number; wasFallback?: boolean };
    patches?: Array<{ filePath: string; modelUsed: string; executionTimeMs?: number; wasFallback?: boolean }>;
  };
}

function listNewItems(before: string[], after: string[]): string[] {
  return after.filter((item) => !before.includes(item));
}

function buildRefineSummary(
  original: Blueprint,
  updated: Blueprint,
  userRequest: string
): string {
  const details: string[] = [];

  const origArch = original.architecture ?? {
    frontend: '', backend: '', database: '', auth: '', hosting: '', flow: '',
  };
  const updArch = updated.architecture ?? origArch;

  const archFields: Array<keyof Blueprint['architecture']> = [
    'frontend',
    'backend',
    'database',
    'auth',
    'hosting',
  ];

  for (const field of archFields) {
    if (updArch[field] !== origArch[field]) {
      details.push(
        `${field} moved from ${origArch[field]} to ${updArch[field]}`
      );
    }
  }

  if (updated.complexity !== original.complexity) {
    details.push(`complexity revised from ${original.complexity} to ${updated.complexity}`);
  }

  const origFeatures = original.features ?? { authentication: [], core: [], admin: [], optional: [] };
  const updFeatures = updated.features ?? origFeatures;

  const featureGroups: Array<keyof Blueprint['features']> = [
    'authentication',
    'core',
    'admin',
    'optional',
  ];

  for (const group of featureGroups) {
    const added = listNewItems(origFeatures[group] ?? [], updFeatures[group] ?? []);
    if (added.length > 0) {
      const label = group === 'core' ? 'core features' : `${group} features`;
      details.push(`added ${label}: ${added.join(', ')}`);
    }
  }

  const origSchema = original.schema ?? [];
  const updSchema = updated.schema ?? [];

  if (updSchema.length !== origSchema.length) {
    details.push(
      `data model now includes ${updSchema.length} table${updSchema.length === 1 ? '' : 's'} (previously ${origSchema.length})`
    );
  } else {
    const renamedTables = updSchema.filter(
      (table, index) => table.table !== origSchema[index]?.table
    );
    if (renamedTables.length > 0) {
      details.push(`schema tables updated (${renamedTables.map((t) => t.table).join(', ')})`);
    }
  }

  const origEndpoints = original.endpoints ?? [];
  const updEndpoints = updated.endpoints ?? [];

  if (updEndpoints.length !== origEndpoints.length) {
    details.push(
      `API expanded to ${updEndpoints.length} endpoint${updEndpoints.length === 1 ? '' : 's'} (was ${origEndpoints.length})`
    );
  }

  const origScreens = (original.screens ?? []).map((s) => s.name);
  const updScreens = (updated.screens ?? []).map((s) => s.name);
  const newScreens = listNewItems(origScreens, updScreens);
  if (newScreens.length > 0) {
    details.push(`new screens added: ${newScreens.join(', ')}`);
  }

  const intro = `Your request for "${updated.appName}" has been applied.`;

  if (details.length === 0) {
    return `${intro} Based on "${userRequest}", the blueprint description, architecture notes, and related sections were refreshed. Open the Architecture, Schema, API, and Screens tabs to review the updated plan in full.`;
  }

  const changeList = details.map((d) => d.charAt(0).toUpperCase() + d.slice(1)).join('. ');
  return `${intro} ${changeList}. Check the updated tabs to explore the full blueprint.`;
}

interface UseRefinementResult {
  messages: ChatMessage[];
  isRefining: boolean;
  progress: string | null;
  refine: (message: string, model: string) => void;
  clearHistory: () => void;
  stop: () => void;
}

function historyStorageKey(blueprintId?: string | null): string {
  return blueprintId ? `buildx_refine_history_${blueprintId}` : 'buildx_refine_history_draft';
}

function loadStoredMessages(key: string): ChatMessage[] {
  try {
    const raw = sessionStorage.getItem(key);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as ChatMessage[];
    return Array.isArray(parsed) ? parsed.filter((m) => m?.content && m?.role) : [];
  } catch {
    return [];
  }
}

function migrateDraftHistory(blueprintId: string): void {
  const draftKey = 'buildx_refine_history_draft';
  const idKey = historyStorageKey(blueprintId);
  const draft = sessionStorage.getItem(draftKey);
  if (!draft || sessionStorage.getItem(idKey)) return;
  sessionStorage.setItem(idKey, draft);
  sessionStorage.removeItem(draftKey);
}

export function useRefinement(
  blueprint: Blueprint | null,
  onBlueprintUpdate: (updated: Blueprint) => void,
  blueprintId?: string | null
): UseRefinementResult {
  const storageKey = historyStorageKey(blueprintId);
  const hasBlueprint = Boolean(blueprint);
  const [recovering, setRecovering] = useState(false);
  const [progress, setProgress] = useState<string | null>(null);
  const activeId = useRef(blueprintId);
  activeId.current = blueprintId;
  const onUpdate = useRef(onBlueprintUpdate);
  onUpdate.current = onBlueprintUpdate;
  const [messages, setMessages] = useState<ChatMessage[]>(() => loadStoredMessages(storageKey));
  const { toast } = useToast();
  const blueprintRef = useRef(blueprint);
  blueprintRef.current = blueprint;
  /** Ends the waiting, not the change: that goes on at the server until it is stopped. */
  const abortControllerRef = useRef<AbortController | null>(null);

  const say = useCallback((role: ChatMessage['role'], content: string) => {
    setMessages((prev) => [...prev, { role, content, timestamp: Date.now() }]);
  }, []);

  useEffect(() => {
    if (blueprintId) migrateDraftHistory(blueprintId);
  }, [blueprintId]);

  useEffect(() => {
    setMessages(loadStoredMessages(storageKey));
  }, [storageKey]);

  useEffect(() => {
    if (messages.length === 0) {
      sessionStorage.removeItem(storageKey);
      return;
    }
    sessionStorage.setItem(storageKey, JSON.stringify(messages));
  }, [storageKey, messages]);

  const mutation = useMutation({
    mutationFn: ({ request, controller }: { request: RefineRequest; original: Blueprint; controller: AbortController }) =>
      refineBlueprint(request, controller.signal, setProgress),
    onMutate: ({ request }) => {
      setProgress(null);
      say('user', request.message);
    },
    onSuccess: (updatedBlueprint, { request, original, controller }) => {
      if (controller.signal.aborted || activeId.current !== request.blueprintId) return;
      say('assistant', buildRefineSummary(original, updatedBlueprint, request.message));
      onBlueprintUpdate(updatedBlueprint);
      toast('Blueprint refined successfully', 'success');
    },
    onError: (err, { request, controller }) => {
      if (controller.signal.aborted || activeId.current !== request.blueprintId) return;
      say('assistant', err instanceof Error ? err.message : 'Refinement failed');
    },
    onSettled: () => setProgress(null),
  });

  // A change goes on without the page. Coming back picks it up again.
  useEffect(() => {
    setRecovering(false);
    if (!blueprintId || !hasBlueprint) return;
    const controller = new AbortController();
    const { signal } = controller;
    void (async () => {
      try {
        const running = resumeRefinement(blueprintId, signal, setProgress);
        if (!running) return;
        setRecovering(true);
        const updated = await running;
        if (signal.aborted) return;
        onUpdate.current(updated);
        say('assistant', 'Your change is ready. The blueprint above includes it.');
      } catch (err) {
        if (!signal.aborted) say('assistant', err instanceof Error ? err.message : 'Refinement failed');
      } finally {
        if (!signal.aborted) {
          setRecovering(false);
          setProgress(null);
        }
      }
    })();
    return () => {
      controller.abort();
      abortControllerRef.current?.abort();
    };
  }, [blueprintId, hasBlueprint, say]);

  const stop = useCallback(() => {
    if (!blueprintId) return;
    setProgress('Stopping…');
    stopRefinement(blueprintId).catch((err) => {
      setProgress(null);
      toast(err.message, 'error');
    });
  }, [blueprintId, toast]);

  const refine = useCallback(
    (message: string, model: string) => {
      if (!blueprintRef.current || !blueprintId || mutation.isPending || recovering) return;
      const controller = new AbortController();
      abortControllerRef.current = controller;
      mutation.mutate({ request: { blueprintId, message, model }, original: blueprintRef.current, controller });
    },
    [mutation, recovering, blueprintId]
  );

  const clearHistory = useCallback(() => {
    setMessages([]);
    sessionStorage.removeItem(storageKey);
  }, [storageKey]);

  return {
    messages,
    isRefining: mutation.isPending || recovering,
    progress,
    stop,
    refine,
    clearHistory,
  };
}
