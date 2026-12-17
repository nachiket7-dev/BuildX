import React, { useState, useEffect, useRef, useCallback, useMemo } from 'react';
import { Link, useParams, useNavigate, useOutletContext } from 'react-router-dom';
import { motion, AnimatePresence, useReducedMotion } from 'framer-motion';
import { Group, Panel, Separator } from 'react-resizable-panels';
import { Drawer } from 'vaul';
import CodeMirror from '@uiw/react-codemirror';
import { javascript } from '@codemirror/lang-javascript';
import { html } from '@codemirror/lang-html';
import { css } from '@codemirror/lang-css';
import { json } from '@codemirror/lang-json';
import { sql } from '@codemirror/lang-sql';
import { EditorView } from '@codemirror/view';
import { EditorSelection, EditorState } from '@codemirror/state';
import { unifiedMergeView } from '@codemirror/merge';
import { buildxEditorTheme, buildxExtensions } from './theme/buildxTheme';
import { AgentRunHistory } from './AgentRunHistory';
import { AgentMessage, AgentRunStatus, type AgentChatMessage as ChatMessage } from './AgentConversation';
import { useEventCallback } from '../hooks/useEventCallback';
import { useFileSave } from '../hooks/useFileSave';
import { useMediaQuery } from '../hooks/useMediaQuery';
import type { AppShellOutletContext } from './AppShell';
import { useAuth } from '../hooks/useAuth';
import { useModel, type ModelId } from '../hooks/useModel';
import { useToast } from '../hooks/useToast';
import { fetchBlueprint, fetchMyBlueprints } from '../lib/api';
import { methodClass } from '../lib/utils';
import type { SavedBlueprint } from '../lib/types';
import {
  copyBlueprintJson,
  downloadBlueprintJsonFile,
  verifyBlueprintInBuildCoach,
} from '../lib/blueprintExport';
import { LivePreview } from './LivePreview';
import { WorkspaceFileTree } from './WorkspaceFileTree';
import { useCodeGeneration } from '../hooks/useCodeGeneration';
import { useVFS } from '../context/VFSContext';
import { queuedJobsEnabled } from '../lib/jobClient';
import { CommandPalette, type PaletteAction } from './CommandPalette';
import { SegmentedControl, Button } from './ui/primitives';
import { Kbd } from './ui/Kbd';
import { FileTypeIcon } from './ui/FileTypeIcon';
import { ModelSelectorPill } from './ModelSelectorPill';
import {
  ArrowDown,
  Cpu,
  FileCode,
  Send,
  Loader2,
  ArrowLeft,
  PlayCircle,
  ChevronRight,
  Terminal,
  GitCompare,
  CheckCircle2,
  XCircle,
  Search,
  FlaskConical,
  Columns,
  Copy,
  FileJson,
  Layers,
  ShieldCheck,
  Sparkles,
  AlertTriangle,
  X,
  Zap,
} from './ui/icons';

function computeLineStats(original: string, modified: string): { added: number; removed: number } {
  const origLines = original ? original.split('\n') : [];
  const modLines = modified ? modified.split('\n') : [];
  const origCounts = new Map<string, number>();
  for (const line of origLines) {
    origCounts.set(line, (origCounts.get(line) ?? 0) + 1);
  }
  let shared = 0;
  for (const line of modLines) {
    const c = origCounts.get(line) ?? 0;
    if (c > 0) {
      shared += 1;
      origCounts.set(line, c - 1);
    }
  }
  return {
    added: Math.max(0, modLines.length - shared),
    removed: Math.max(0, origLines.length - shared),
  };
}

const cursorInlineDiffTheme = EditorView.theme({
  '.cm-insertedLine, .cm-inlineChangedLine, .cm-change-b': {
    backgroundColor: 'rgba(16, 185, 129, 0.18) !important',
    color: '#34D399 !important',
  },
  '.cm-deletedLine, .cm-deletedChunk, .cm-change-a': {
    backgroundColor: 'rgba(239, 68, 68, 0.18) !important',
    color: '#F87171 !important',
    textDecoration: 'line-through !important',
  },
});

function getLanguageExtension(filename: string) {
  const ext = filename.split('.').pop()?.toLowerCase();
  switch (ext) {
    case 'tsx':
      return [javascript({ jsx: true, typescript: true })];
    case 'ts':
      return [javascript({ typescript: true })];
    case 'jsx':
      return [javascript({ jsx: true })];
    case 'js':
      return [javascript()];
    case 'json':
      return [json()];
    case 'html':
      return [html()];
    case 'css':
      return [css()];
    case 'sql':
      return [sql()];
    default:
      return [javascript({ jsx: true, typescript: true })];
  }
}

interface VfsFile {
  path: string;
  content: string;
  language: string;
}

export function AgentPage() {
  const reducedMotion = useReducedMotion();
  const { id } = useParams<{ id: string }>();
  const navigate = useNavigate();
  const { token } = useAuth();
  const { toast } = useToast();
  const { selectedModel, setSelectedModel } = useModel();
  const vfs = useVFS();
  const vfsRef = useRef(vfs);
  vfsRef.current = vfs;
  const { loadVFS } = vfs;
  const { onDeploy } = useOutletContext<AppShellOutletContext>();
  const desktopWorkspace = useMediaQuery('(min-width: 1024px)');
  const isPhoneLayout = useMediaQuery('(max-width: 767px)');
  const fileSave = useFileSave(id, vfs.updateFile);
  const [surface, setSurface] = useState<'files' | 'code' | 'preview' | 'agent'>('code');
  const [phoneSurface, setPhoneSurface] = useState<'blueprint' | 'chat'>('blueprint');
  const [cursorPos, setCursorPos] = useState<{ line: number; col: number }>({ line: 1, col: 1 });
  const [blueprintDrawerOpen, setBlueprintDrawerOpen] = useState(false);

  const [workspaces, setWorkspaces] = useState<any[]>([]);
  const [loadingWorkspaces, setLoadingWorkspaces] = useState(true);

  // Active workspace state — file contents and staged diffs come from VFSContext
  const [workspaceError, setWorkspaceError] = useState('');
  const [loadAttempt, setLoadAttempt] = useState(0);
  const [appName, setAppName] = useState<string>('');
  const [blueprint, setBlueprint] = useState<SavedBlueprint | null>(null);
  const files = vfs.fileList;
  const [loadingWorkspace, setLoadingWorkspace] = useState(true);
  const [selectedFilePath, setSelectedFilePath] = useState<string | null>(null);
  const [draftContents, setDraftContents] = useState<Record<string, string>>({});
  const [activeTab, setActiveTab] = useState<'editor' | 'split' | 'preview'>('editor');
  const effectiveDesktopMode = desktopWorkspace ? activeTab : surface === 'preview' ? 'preview' : 'editor';
  const showEditorPane = effectiveDesktopMode === 'editor' || effectiveDesktopMode === 'split';
  const showPreviewPane = effectiveDesktopMode === 'preview' || effectiveDesktopMode === 'split';

  // Command Palette state
  const [isPaletteOpen, setIsPaletteOpen] = useState(false);
  const chatInputRef = useRef<HTMLTextAreaElement>(null);

  // Multi-tab state: track open file tabs with order
  const [openTabs, setOpenTabs] = useState<string[]>([]);
  const [tabDirtyState, setTabDirtyState] = useState<Record<string, boolean>>({});

  useEffect(() => {
    setTabDirtyState(() => {
      const next: Record<string, boolean> = {};
      for (const [path, state] of Object.entries(fileSave.states)) {
        next[path] = state !== 'saved';
      }
      return next;
    });
  }, [fileSave.states]);

  // Prune saved drafts once VFS committed content matches
  useEffect(() => {
    setDraftContents((prev) => {
      let changed = false;
      const next = { ...prev };
      for (const [path, draft] of Object.entries(next)) {
        if (vfs.files[path] === draft && fileSave.states[path] !== 'pending' && fileSave.states[path] !== 'saving') {
          delete next[path];
          changed = true;
        }
      }
      return changed ? next : prev;
    });
  }, [vfs.files, fileSave.states]);

  const resolveStudioPath = useCallback(
    (rawPath?: string): string => {
      if (!rawPath) return '';
      const clean = rawPath.replace(/^(?:\.\/|\/)+/, '');
      const exact = files.find((f) => f.path === rawPath || f.path === clean);
      if (exact) return exact.path;
      const suffixMatches = files.filter((f) => f.path.endsWith(`/${clean}`));
      if (suffixMatches.length === 1) return suffixMatches[0].path;
      const baseMatches = files.filter((f) => f.path.split('/').pop() === clean);
      if (baseMatches.length === 1) return baseMatches[0].path;
      return clean || rawPath;
    },
    [files]
  );

  const stagedDiffEntries = useMemo(
    () => Object.values(vfs.stagedDiffs || {}),
    [vfs.stagedDiffs]
  );

  const activeFilePath = selectedFilePath || vfs.activeFilePath || null;
  const selectedFile = useMemo<VfsFile | null>(() => {
    if (!activeFilePath) return null;
    const resolved = resolveStudioPath(activeFilePath);
    const existing = files.find((f) => f.path === resolved || f.path === activeFilePath);
    const targetPath = existing?.path || activeFilePath;
    if (existing) {
      const draft = draftContents[targetPath];
      return draft !== undefined && draft !== existing.content
        ? { ...existing, content: draft }
        : existing;
    }
    const staged =
      vfs.stagedDiffs[activeFilePath] ||
      (vfs.pendingDiff?.filePath === activeFilePath ? vfs.pendingDiff : undefined);
    if (staged) {
      return {
        path: activeFilePath,
        content: staged.originalCode ?? '',
        language: activeFilePath.split('.').pop() || 'typescript',
      };
    }
    return null;
  }, [activeFilePath, resolveStudioPath, files, draftContents, vfs.stagedDiffs, vfs.pendingDiff]);

  // Tab management functions
  const openFileTab = useCallback((filePath: string) => {
    setOpenTabs((prev) => {
      if (prev.includes(filePath)) return prev;
      return [...prev, filePath];
    });
  }, []);

  const closeFileTab = useCallback((filePath: string) => {
    setOpenTabs((prev) => {
      const newTabs = prev.filter((t) => t !== filePath);
      if (selectedFile?.path === filePath && newTabs.length > 0) {
        const closingIdx = prev.indexOf(filePath);
        const nextIdx = Math.min(closingIdx, newTabs.length - 1);
        const nextPath = newTabs[nextIdx];
        setSelectedFilePath(nextPath);
        vfsRef.current.setActiveFile(nextPath);
      } else if (newTabs.length === 0) {
        setSelectedFilePath(null);
      }
      return newTabs;
    });
    setTabDirtyState((prev) => {
      const next = { ...prev };
      delete next[filePath];
      return next;
    });
  }, [selectedFile]);

  // Auto-add tab when selecting a file (optionally jump to line)
  const pendingLineJumpRef = useRef<number | null>(null);
  const selectFileAndOpenTab = useCallback((file: VfsFile | string, line?: number) => {
    const rawPath = typeof file === 'string' ? file : file.path;
    const resolved = resolveStudioPath(rawPath) || rawPath;
    setSelectedFilePath(resolved);
    vfsRef.current.setActiveFile(resolved);
    setActiveTab((prev) => (prev === 'preview' ? 'editor' : prev));
    setSurface('code');
    openFileTab(resolved);
    if (line && line > 0) {
      pendingLineJumpRef.current = line;
      setTimeout(() => {
        const view = editorViewRef.current;
        if (!view || pendingLineJumpRef.current !== line) return;
        pendingLineJumpRef.current = null;
        const clamped = Math.min(Math.max(line, 1), view.state.doc.lines);
        const lineObj = view.state.doc.line(clamped);
        view.dispatch({
          selection: { anchor: lineObj.from, head: lineObj.to },
          scrollIntoView: true,
        });
        view.focus();
      }, 90);
    }
  }, [openFileTab, resolveStudioPath]);

  // Subagent Telemetry State
  const runTelemetry = useRef<NonNullable<ChatMessage['telemetry']>>({});

  // AI Diff Review State derived from VFSContext
  const activeDiff = useMemo(() => {
    if (!selectedFile) return null;
    if (vfs.pendingDiff) {
      const resolvedPending = resolveStudioPath(vfs.pendingDiff.filePath);
      if (resolvedPending === selectedFile.path || vfs.pendingDiff.filePath === selectedFile.path) {
        return {
          filePath: vfs.pendingDiff.filePath,
          resolvedPath: resolvedPending,
          original: vfs.pendingDiff.originalCode ?? vfs.pendingDiff.original ?? selectedFile.content,
          modified: vfs.pendingDiff.incomingCode ?? vfs.pendingDiff.modified ?? '',
          summary: vfs.pendingDiff.summary,
        };
      }
    }
    for (const diff of stagedDiffEntries) {
      const resolvedPath = resolveStudioPath(diff.filePath);
      if (resolvedPath === selectedFile.path || diff.filePath === selectedFile.path) {
        return {
          filePath: diff.filePath,
          resolvedPath,
          original: diff.originalCode ?? diff.original ?? selectedFile.content,
          modified: diff.incomingCode ?? diff.incoming ?? '',
          summary: diff.summary,
        };
      }
    }
    return null;
  }, [selectedFile, vfs.pendingDiff, stagedDiffEntries, resolveStudioPath]);

  const [patchFlash, setPatchFlash] = useState(false);
  const patchFlashTimerRef = useRef<ReturnType<typeof setTimeout>>();
  useEffect(() => {
    return () => clearTimeout(patchFlashTimerRef.current);
  }, []);
  const triggerPatchFlash = useCallback(() => {
    setPatchFlash(true);
    clearTimeout(patchFlashTimerRef.current);
    patchFlashTimerRef.current = setTimeout(() => setPatchFlash(false), 600);
  }, []);
  const [diffKey, setDiffKey] = useState(0);
  const editorViewRef = useRef<EditorView | null>(null);
  const diffContainerRef = useRef<HTMLDivElement>(null);
  const diffEditorViewRef = useRef<EditorView | null>(null);

  // Focus active file & editor whenever VFS stages or promotes a diff
  useEffect(() => {
    const diff = vfs.pendingDiff;
    if (!diff?.filePath) return;
    const targetPath = resolveStudioPath(diff.filePath) || diff.filePath;
    setSelectedFilePath(targetPath);
    openFileTab(targetPath);
    setActiveTab((prev) => (prev === 'split' ? 'split' : 'editor'));
    setSurface('code');
    setDiffKey((key) => key + 1);
  }, [vfs.pendingDiff, openFileTab, resolveStudioPath]);

  // Mount raw DOM CodeMirror 6 unifiedMergeView when activeDiff applies to selectedFile
  useEffect(() => {
    if (!showEditorPane) return;
    if (activeDiff && selectedFile && (activeDiff.resolvedPath === selectedFile.path || activeDiff.filePath === selectedFile.path) && diffContainerRef.current) {
      if (diffEditorViewRef.current) {
        diffEditorViewRef.current.destroy();
        diffEditorViewRef.current = null;
      }
      diffContainerRef.current.innerHTML = '';

      const state = EditorState.create({
        doc: activeDiff.modified,
        extensions: [
          ...getLanguageExtension(selectedFile.path),
          unifiedMergeView({
            original: activeDiff.original,
            highlightChanges: true,
            syntaxHighlightDeletions: true,
            mergeControls: false,
            gutter: true,
          }),
          cursorInlineDiffTheme,
          ...buildxExtensions,
          EditorView.lineWrapping,
          EditorState.readOnly.of(true),
        ],
      });

      const view = new EditorView({
        state,
        parent: diffContainerRef.current,
      });

      diffEditorViewRef.current = view;

      return () => {
        if (diffEditorViewRef.current) {
          diffEditorViewRef.current.destroy();
          diffEditorViewRef.current = null;
        }
      };
    }
  }, [activeDiff, selectedFile, diffKey, showEditorPane, effectiveDesktopMode]);

  // Agent states
  const [prompt, setPrompt] = useState('');
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [plan, setPlan] = useState<string>('');
  const [isThinking, setIsThinking] = useState(false);
  const [liveThinkingSteps, setLiveThinkingSteps] = useState<string[]>([]);
  const [agentModel, setAgentModel] = useState<string>(selectedModel || 'pipeline');
  useEffect(() => {
    setAgentModel(selectedModel);
  }, [selectedModel]);
  const [pipelineHeartbeat, setPipelineHeartbeat] = useState<{
    elapsedMs?: number;
    activeStage?: string;
    activeModel?: string;
  } | null>(null);
  const [activePipelineStage, setActivePipelineStage] = useState<string>('INGESTION');
  const codegen = useCodeGeneration();

  const [showScrollToBottom, setShowScrollToBottom] = useState(false);

  // Auto-grow chat composer textarea smoothly with text content
  useEffect(() => {
    const el = chatInputRef.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${Math.min(160, Math.max(40, el.scrollHeight))}px`;
  }, [prompt, isPhoneLayout, phoneSurface, surface]);

  // ── Global Cmd+K + Header palette event listener ──────────────────────────
  useEffect(() => {
    const handleGlobalKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setIsPaletteOpen((prev) => !prev);
      }
    };
    const handleCustomOpen = () => setIsPaletteOpen(true);
    window.addEventListener('keydown', handleGlobalKeyDown);
    window.addEventListener('buildx:open-palette', handleCustomOpen);
    return () => {
      window.removeEventListener('keydown', handleGlobalKeyDown);
      window.removeEventListener('buildx:open-palette', handleCustomOpen);
    };
  }, []);

  const sendMessage = useEventCallback(handleSend);

  // ── Command Palette action handler ────────────────────────────────────────
  const handlePaletteAction = useCallback((action: PaletteAction) => {
    switch (action.type) {
      case 'file': {
        const file = files.find(f => f.path === action.path);
        if (file) {
          selectFileAndOpenTab(file);
        }
        break;
      }
      case 'action': {
        switch (action.id) {
          case 'toggle-preview':
            setActiveTab((prev) => {
              const next = prev === 'editor' ? 'preview' : 'editor';
              setSurface(next === 'preview' ? 'preview' : 'code');
              return next;
            });
            break;
          case 'enhance-ui':
            if (id) {
              vfs.enhanceUi(id).then(() => {
                toast(queuedJobsEnabled ? 'UI candidate prepared. Review the staged changes.' : 'UI enhancement applied!', 'success');
              }).catch((err: any) => toast(err.message || 'Enhancement failed', 'error'));
            }
            break;
          case 'run-autofix': {
            const errorCtx = vfs.runtimeError;
            if (errorCtx) {
              const autoFixPrompt = `Fix runtime preview error: ${errorCtx.message}${errorCtx.path ? ` in file ${errorCtx.path}` : ''}${errorCtx.line ? ` at line ${errorCtx.line}` : ''}`;
              sendMessage(undefined, autoFixPrompt);
            } else {
              toast('No runtime errors detected to fix', 'info');
            }
            break;
          }
          case 'deploy-github':
            onDeploy?.('github');
            break;
          case 'export-zip':
            onDeploy?.('zip');
            break;
          default:
            break;
        }
        break;
      }
      case 'model':
        setAgentModel(action.modelKey);
        setSelectedModel(action.modelKey as ModelId);
        toast(`Model switched to ${action.modelKey}`, 'info');
        break;
      case 'prompt':
        sendMessage(undefined, action.prompt);
        break;
    }
  }, [files, id, vfs, toast, sendMessage, selectFileAndOpenTab, onDeploy, setSelectedModel]);

  // Automatically refresh VFS files when codegen is done
  useEffect(() => {
    if (codegen.progress.status === 'completed' && id) {
      setLoadingWorkspace(true);
      loadVFS(id)
        .then(tree => {
          const keys = Object.keys(tree);
          const firstPath = keys.find(p => p !== 'preview.html' && /\.tsx?$/.test(p))
            || keys.find(p => p !== 'preview.html')
            || null;
          if (firstPath) {
            setSelectedFilePath(firstPath);
            vfsRef.current.setActiveFile(firstPath);
            openFileTab(firstPath);
          }
          toast('Workspace files initialized successfully!', 'success');
        })
        .catch(() => {})
        .finally(() => setLoadingWorkspace(false));
    }
  }, [codegen.progress.status, id, loadVFS, openFileTab, toast]);

  // Load user's blueprints for workspace selector
  useEffect(() => {
    if (!id && token) {
      setLoadingWorkspaces(true);
      fetchMyBlueprints()
        .then(res => setWorkspaces(res || []))
        .catch(() => {})
        .finally(() => setLoadingWorkspaces(false));
    }
  }, [id, token]);

  // Keep a late project response from replacing the current workspace.
  useEffect(() => {
    if (!id || !token) return;
    let cancelled = false;
    const controller = new AbortController();
    const BASE_URL = import.meta.env.VITE_API_URL ?? '';
    setOpenTabs([]);
    setTabDirtyState({});
    setSelectedFilePath(null);
    setDraftContents({});
    setMessages([]);
    setPlan('');
    setLiveThinkingSteps([]);
    setPipelineHeartbeat(null);
    setActiveTab('editor');
    vfsRef.current.clearAllDiffs();
    setLoadingWorkspace(true);
    setWorkspaceError('');
    async function load() {
      try {
        const bp = await fetchBlueprint(id!);
        if (cancelled) return;
        if (!bp.isOwner) throw new Error('Only the project owner can edit this workspace. Open its blueprint from the gallery to view it.');
        setAppName(bp.appName);
        setBlueprint(bp);
        let tree = await vfsRef.current.loadVFS(id!);
        if (cancelled) return;
        if (!Object.keys(tree).length) {
          tree = await vfsRef.current.initVFS(id!);
        }
        if (cancelled) return;
        const paths = Object.keys(tree);
        const firstPath =
          paths.find(path => path !== 'preview.html' && /\.tsx?$/.test(path)) ||
          paths.find(path => path !== 'preview.html') ||
          null;
        setSelectedFilePath(firstPath);
        if (firstPath) {
          vfsRef.current.setActiveFile(firstPath);
          openFileTab(firstPath);
        }
        const chat = await fetch(`${BASE_URL}/api/auth/chat/${id}`, { headers: { Authorization: `Bearer ${token}` }, signal: controller.signal });
        if (chat.ok) {
          const data = await chat.json();
          if (!cancelled && data.success) {
            setMessages(data.data.map((message: any) => {
              const meta = message.metadata && typeof message.metadata === 'object' ? message.metadata : {};
              return {
                role: message.role,
                content: message.content,
                thinkingSteps: message.thinkingSteps ?? meta.thinkingSteps,
                telemetry: message.telemetry ?? meta.telemetry,
                model: message.model ?? meta.model,
                error: message.error ?? meta.error,
              };
            }));
          }
        }
      } catch (error) {
        if (!cancelled) setWorkspaceError(error instanceof Error ? error.message : 'Could not load this workspace.');
      } finally {
        if (!cancelled) setLoadingWorkspace(false);
      }
    }
    void load();
    return () => { cancelled = true; controller.abort(); };
  }, [id, token, loadAttempt, openFileTab]);

  const messagesEndRef = useRef<HTMLDivElement>(null);
  const chatScrollRef = useRef<HTMLDivElement>(null);
  const followConversation = useRef(true);
  const isSendingRef = useRef(false);

  const scrollToBottom = useCallback(() => {
    if (chatScrollRef.current) {
      chatScrollRef.current.scrollTo({
        top: chatScrollRef.current.scrollHeight,
        behavior: 'auto',
      });
      setShowScrollToBottom(false);
    } else {
      messagesEndRef.current?.scrollIntoView({ behavior: 'auto' });
    }
  }, []);

  useEffect(() => {
    if (followConversation.current) scrollToBottom();
  }, [messages, liveThinkingSteps, isThinking, scrollToBottom]);

  useEffect(() => {
    if (surface === 'agent' && followConversation.current) scrollToBottom();
  }, [surface, scrollToBottom]);

  async function handleSend(e?: React.FormEvent, overridePrompt?: string, resumeRunId?: string) {
    if (e) e.preventDefault();
    const userMessage = (overridePrompt ?? prompt).trim();
    if (!userMessage || isThinking || isSendingRef.current || vfs.isAgentExecuting || !id || !token) return;
    if (Object.keys(vfs.stagedDiffs).length > 0) {
      toast('Review or discard staged changes before starting another request.', 'info');
      const firstStaged = Object.values(vfs.stagedDiffs)[0];
      if (firstStaged?.filePath) selectFileAndOpenTab(firstStaged.filePath);
      return;
    }

    isSendingRef.current = true;
    followConversation.current = true;
    setShowScrollToBottom(false);
    runTelemetry.current = {};
    setPlan('');
    setPipelineHeartbeat(null);
    setActivePipelineStage('INGESTION');
    setPrompt('');
    setMessages(prev => [...prev, { role: 'user', content: userMessage }]);
    setIsThinking(true);
    setLiveThinkingSteps([]);

    const collectedSteps: string[] = [];

    try {
      await vfs.streamAgentPrompt(id, userMessage, agentModel, {
        onThinking: (step) => {
          collectedSteps.push(step);
          setLiveThinkingSteps(prev => [...prev, step]);
        },
        onPipelineHeartbeat: (hb) => {
          setPipelineHeartbeat(hb);
          if (hb.activeStage) setActivePipelineStage(hb.activeStage);
        },
        onPipelineStage: (st) => {
          if (st.stage) setActivePipelineStage(st.stage);
        },
        onTelemetry: (payload) => {
          const { stage, modelUsed, executionTimeMs, wasFallback } = payload;
          if (stage === 'PLANNER') {
            runTelemetry.current.planner = { modelUsed, executionTimeMs, wasFallback };
          }
        },
        onPlan: (newPlan) => {
          if (Array.isArray(newPlan)) {
            setPlan(newPlan.map((s: string) => `- [ ] ${s}`).join('\n'));
          }
        },
        onPatch: (payload) => {
          const { filePath, content, modelUsed, executionTimeMs, wasFallback } = payload;
          if (modelUsed && filePath) {
            runTelemetry.current.patches = [
              ...(runTelemetry.current.patches || []).filter(patch => patch.filePath !== filePath),
              { filePath, modelUsed, executionTimeMs, wasFallback },
            ];
          }
          if (filePath && content) {
            const targetPath = resolveStudioPath(filePath) || filePath;
            setSelectedFilePath(targetPath);
            openFileTab(targetPath);
            setActiveTab((prev) => (prev === 'split' ? 'split' : 'editor'));
            setSurface('code');
          }
        },
        onStagedDiff: (payload) => {
          const { path, modified } = payload;
          if (path && modified) {
            const targetPath = resolveStudioPath(path) || path;
            setSelectedFilePath(targetPath);
            openFileTab(targetPath);
            setActiveTab((prev) => (prev === 'split' ? 'split' : 'editor'));
            setSurface('code');
          }
        },
        onDone: (payload) => {
          const { message, plan: newPlan, modifiedFiles, telemetry: doneTelemetry } = payload;
          setLiveThinkingSteps([]);
          setPipelineHeartbeat(null);
          setMessages(prev => [
            ...prev,
            {
              role: 'assistant',
              content: message,
              thinkingSteps: [...collectedSteps],
              model: agentModel,
              telemetry: doneTelemetry || { ...runTelemetry.current },
            },
          ]);
          if (newPlan) setPlan(Array.isArray(newPlan) ? newPlan.join('\n') : newPlan);

          if (modifiedFiles?.length) {
            toast(`${modifiedFiles.length} file(s) modified — review inline diff below`, 'info');
          }
        },
        onError: (errMsg) => {
          setLiveThinkingSteps([]);
          setPipelineHeartbeat(null);
          setMessages(prev => [
            ...prev,
            { role: 'assistant', error: true, content: errMsg, thinkingSteps: [...collectedSteps], model: agentModel },
          ]);
          toast(errMsg, 'error');
        },
      }, resumeRunId);
    } catch (err: any) {
      setLiveThinkingSteps([]);
      setPipelineHeartbeat(null);
      const msg = err.message || 'Failed to connect to agent';
      setMessages(prev => [
        ...prev,
        { role: 'assistant', error: true, content: msg, model: agentModel },
      ]);
      toast(msg, 'error');
    } finally {
      isSendingRef.current = false;
      setIsThinking(false);
    }
  }

  // ─── Bidirectional Element-to-Code Selection & Auto-Fix Message Listener ──
  useEffect(() => {
    const handleInspectJump = (targetFile?: string, targetLine?: number, el?: any) => {
      setSurface('code');
      setActiveTab('editor');
      const resolvedTarget = targetFile ? resolveStudioPath(targetFile) : '';
      const found =
        (resolvedTarget ? files.find((f) => f.path === resolvedTarget || f.path === targetFile) : undefined) ||
        selectedFile ||
        files.find((f) => f.path !== 'preview.html' && /\.tsx?$/.test(f.path)) ||
        null;
      if (found) {
        setSelectedFilePath(found.path);
        vfsRef.current.setActiveFile(found.path);
        openFileTab(found.path);
      }

      setTimeout(() => {
        const view = editorViewRef.current;
        if (!view) return;

        if (targetLine && targetLine > 0) {
          const clampedLine = Math.min(Math.max(targetLine, 1), view.state.doc.lines);
          const line = view.state.doc.line(clampedLine);
          view.dispatch({
            selection: { anchor: line.from, head: line.to },
            scrollIntoView: true,
          });
          view.focus();
          triggerPatchFlash();
          const fname = (found?.path || targetFile || selectedFile?.path || '').split('/').pop() || 'file';
          toast(`Inspected component: jumped to line ${clampedLine} in ${fname}`, 'info');
          return;
        }

        if (el) {
          const doc = view.state.doc.toString();
          const candidates = [
            el.textContent,
            el.placeholder ? `placeholder="${el.placeholder}"` : '',
            el.placeholder,
            el.ariaLabel ? `aria-label="${el.ariaLabel}"` : '',
            el.ariaLabel,
            el.title ? `title="${el.title}"` : '',
            el.id ? `id="${el.id}"` : '',
            el.id,
            el.className ? el.className.split(' ').filter((c: string) => c.length > 4 && !c.includes(':'))[0] : '',
            el.tagName && el.tagName !== 'div' ? `<${el.tagName}` : '',
          ].filter(Boolean);

          let matchPos = -1;
          let matchLen = 0;

          for (const cand of candidates) {
            if (!cand || cand.length < 2) continue;
            const idx = doc.indexOf(cand);
            if (idx !== -1) {
              matchPos = idx;
              matchLen = cand.length;
              break;
            }
          }

          if (matchPos !== -1) {
            view.dispatch({
              selection: EditorSelection.single(matchPos, matchPos + matchLen),
              scrollIntoView: true,
            });
            view.focus();
            triggerPatchFlash();
            toast(`Inspected element: "${candidates[0]}"`, 'info');
          }
        }
      }, 70);
    };

    const handlePreviewMessage = (event: MessageEvent) => {
      if (event.data?.type === 'BUILDX_INSPECT_CODE_TARGET') {
        const { targetFile, targetLine, element } = event.data;
        handleInspectJump(targetFile, targetLine, element);
      } else if (event.data?.type === 'buildx:preview-element-click' && event.data.element) {
        handleInspectJump(undefined, undefined, event.data.element);
      }
    };

    const handleCustomInspect = (e: Event) => {
      const custom = e as CustomEvent;
      if (custom.detail) {
        const { targetFile, targetLine, element } = custom.detail;
        handleInspectJump(targetFile, targetLine, element);
      }
    };

    const handleCustomAutoFix = (e: Event) => {
      if (isThinking || isSendingRef.current) return;
      const customEvent = e as CustomEvent;
      const detail = customEvent.detail;
      const autoFixPrompt = detail?.prompt || detail?.message || (detail?.error
        ? `Fix runtime preview error in file ${detail.error.path || 'active component'}: ${detail.error.message || detail.error}${detail.error.line ? ` at line ${detail.error.line}` : ''}`
        : null);
      if (autoFixPrompt) {
        setPrompt(autoFixPrompt);
        sendMessage(undefined, autoFixPrompt);
        toast('Dispatched auto-fix command to Cortex Agent', 'info');
      }
    };

    window.addEventListener('message', handlePreviewMessage);
    window.addEventListener('buildx:inspect_target', handleCustomInspect);
    window.addEventListener('buildx:trigger-autofix', handleCustomAutoFix);

    return () => {
      window.removeEventListener('message', handlePreviewMessage);
      window.removeEventListener('buildx:inspect_target', handleCustomInspect);
      window.removeEventListener('buildx:trigger-autofix', handleCustomAutoFix);
    };
  }, [files, selectedFile, resolveStudioPath, openFileTab, toast, isThinking, sendMessage, triggerPatchFlash]);

  // ─── Dev Test Diff Trigger: instantly verifies inline diff visuals ─────────
  const handleTestDiff = useCallback(() => {
    if (!selectedFile) {
      toast('Select a file first to test the inline diff', 'info');
      return;
    }
    const testAddition = '\n// Test Green Addition Line — delete after verifying inline diff visuals';
    vfs.stageFileDiff(
      selectedFile.path,
      selectedFile.content + testAddition,
      selectedFile.content,
    );
    setDiffKey((k) => k + 1);
    setActiveTab('editor');
    setSurface('code');
    toast('Test diff staged — verify green/red highlights below', 'info');
  }, [selectedFile, toast, vfs]);

  // ─── Diff Accept/Reject Handlers & Shortcuts (⌘Enter / Esc) ────────────────
  const handleAcceptDiff = useCallback(async () => {
    if (!activeDiff || !selectedFile || !id) return;
    const remainingCount = stagedDiffEntries.filter(
      (d) => d.filePath !== activeDiff.filePath && resolveStudioPath(d.filePath) !== activeDiff.resolvedPath
    ).length;

    try {
      await vfs.acceptDiff(id, activeDiff.filePath);
      setDraftContents((prev) => {
        if (!(activeDiff.resolvedPath in prev)) return prev;
        const next = { ...prev };
        delete next[activeDiff.resolvedPath];
        return next;
      });
      triggerPatchFlash();
      toast(
        remainingCount > 0
          ? `Applied ${activeDiff.filePath} — ${remainingCount} staged file(s) remaining`
          : 'AI changes accepted and applied to workspace!',
        'success'
      );
    } catch (err: any) {
      toast(err.message || 'Failed to apply changes', 'error');
    }
  }, [activeDiff, selectedFile, id, stagedDiffEntries, resolveStudioPath, toast, vfs, triggerPatchFlash]);

  const handleAcceptAllDiffs = useCallback(async () => {
    if (!id || stagedDiffEntries.length === 0) return;
    try {
      await vfs.acceptAllDiffs(id);
      setDraftContents({});
      triggerPatchFlash();
      toast(`Accepted and applied all ${stagedDiffEntries.length} staged change(s)!`, 'success');
    } catch (err: any) {
      toast(err.message || 'Failed to apply staged changes', 'error');
    }
  }, [id, stagedDiffEntries.length, toast, vfs, triggerPatchFlash]);

  const handleRejectDiff = useCallback(() => {
    if (activeDiff?.filePath) vfs.rejectDiff(activeDiff.filePath);
    toast('Proposed AI changes discarded', 'info');
  }, [activeDiff, vfs, toast]);

  const handleDiscardAllDiffs = useCallback(() => {
    vfs.clearAllDiffs();
    toast('Proposed AI changes discarded', 'info');
  }, [vfs, toast]);

  const insertSelectedFileContext = useCallback(() => {
    if (!selectedFile) return;
    const tokenText = `@${selectedFile.path}`;
    setPrompt((prev) => {
      if (prev.includes(tokenText)) return prev;
      return prev.trim() ? `${prev.trimEnd()} ${tokenText} ` : `${tokenText} `;
    });
    chatInputRef.current?.focus();
  }, [selectedFile]);

  useEffect(() => {
    if (!activeDiff || isPaletteOpen || blueprintDrawerOpen) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') {
        e.preventDefault();
        handleAcceptDiff();
      } else if (e.key === 'Escape') {
        e.preventDefault();
        handleRejectDiff();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [activeDiff, isPaletteOpen, blueprintDrawerOpen, handleAcceptDiff, handleRejectDiff]);

  const visibleFiles = files.filter(f => f.path !== 'preview.html');
  const previewFiles = useMemo(() => {
    const current = { ...vfs.previewFiles };
    for (const [path, draft] of Object.entries(draftContents)) {
      if (!vfs.stagedDiffs[path]) {
        current[path] = draft;
      }
    }
    return current;
  }, [vfs.previewFiles, vfs.stagedDiffs, draftContents]);

  // ── Workspace selector ────────────────────────────────────────────────────
  if (!id) {
    return (
      <section className="workspace-selector" aria-labelledby="workspace-selector-title">
        <div className="workspace-selector-toolbar">
          <button type="button" onClick={() => navigate('/gallery')} className="workspace-selector-back">
            <ArrowLeft size={14} aria-hidden="true" />
            Back to Gallery
          </button>
          <span>YOUR WORKSPACE</span>
        </div>

        <header className="workspace-selector-heading">
          <div className="workspace-selector-mark"><Cpu size={28} aria-hidden="true" /></div>
          <h1 id="workspace-selector-title">Cortex Agent Workspace</h1>
          <p>Select a project to plan, edit files, and build with AI.</p>
        </header>

        {loadingWorkspaces ? (
          <div className="workspace-selector-state" role="status">
            <Loader2 className="animate-spin" size={24} aria-hidden="true" />
            <p>Loading workspaces…</p>
          </div>
        ) : workspaces.length === 0 ? (
          <div className="workspace-selector-state workspace-selector-empty">
            <p>You don't have any blueprints yet.</p>
            <Button onClick={() => navigate('/create')}>Build your first app</Button>
          </div>
        ) : (
          <div className="workspace-selector-grid">
            {workspaces.map((w, index) => (
              <motion.button type="button" key={w.id} onClick={() => navigate(`/agent/${w.id}`)} className="workspace-selector-card"
                initial={reducedMotion ? false : { opacity: 0, y: 12 }}
                whileInView={{ opacity: 1, y: 0 }}
                viewport={{ once: true, amount: 0.1 }}
                transition={{ duration: reducedMotion ? 0 : 0.35, delay: reducedMotion ? 0 : (index % 2) * 0.045 }}
              >
                <span className="workspace-selector-avatar" aria-hidden="true">{w.appName?.[0]?.toUpperCase() || 'A'}</span>
                <span className="workspace-selector-card-content">
                  <strong>{w.appName}</strong>
                  <span className="workspace-selector-description">{w.idea}</span>
                  <span className="workspace-selector-open">Open workspace <span aria-hidden="true">↗</span></span>
                </span>
              </motion.button>
            ))}
          </div>
        )}
      </section>
    );
  }

  if(workspaceError) return <div className="route-loading" role="alert"><h1>Couldn’t open this workspace</h1><p>{workspaceError}</p><Button onClick={()=>setLoadAttempt(value=>value+1)}>Try again</Button><Button variant="ghost" onClick={()=>navigate(`/blueprint/${id}`)}>View blueprint</Button></div>;

  const stagedPathsMap: Record<string, boolean> = {};
  for (const d of stagedDiffEntries) {
    const resolved = resolveStudioPath(d.filePath) || d.filePath;
    stagedPathsMap[resolved] = true;
  }

  const diffStats = activeDiff ? computeLineStats(activeDiff.original, activeDiff.modified) : null;

  const fileTreeContent = (
    <WorkspaceFileTree
      files={files}
      activeFilePath={selectedFile?.path}
      dirtyPaths={tabDirtyState}
      stagedPaths={stagedPathsMap}
      errorPath={vfs.runtimeError?.path || null}
      onSelectFile={(path) => {
        const file = files.find(f => f.path === path);
        selectFileAndOpenTab(file || path);
      }}
      isLoading={loadingWorkspace}
    />
  );

  const editorContent = (
    <div className="h-full flex flex-col overflow-hidden relative bg-surface-0">
      <AnimatePresence>
        {patchFlash && (
          <motion.div
            key="patch-flash-agent"
            initial={{ opacity: 0.6 }}
            animate={{ opacity: 0 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.55, ease: 'easeOut' }}
            className="absolute inset-0 z-30 pointer-events-none rounded-xl"
            style={{
              background:
                'radial-gradient(ellipse at center, rgba(16,185,129,0.3) 0%, transparent 70%)',
            }}
          />
        )}
      </AnimatePresence>

      {visibleFiles.length === 0 ? (
        <div className="flex-1 flex flex-col items-center justify-center text-gray-500 text-xs p-6 text-center max-w-sm mx-auto">
          <Terminal size={24} className="opacity-30 mb-2" />
          <span>Initialize the VFS workspace files first to edit or view code.</span>
        </div>
      ) : activeDiff !== null && selectedFile ? (
        <div className="h-full flex flex-col min-h-0 relative">
          <div className="workspace-diff-actions z-20 flex flex-wrap items-center justify-between gap-2 px-4 py-2 bg-surface-2 border-b border-white/10 text-zinc-300 text-xs shrink-0 shadow-sm">
            <div className="flex items-center gap-2 font-sans min-w-0">
              <GitCompare size={14} className="text-accent-hover shrink-0" />
              <span className="truncate">
                AI Diff Review — <strong className="text-white font-mono">{selectedFile.path}</strong>
              </span>
              {diffStats && (
                <span className="agent-diff-stats">
                  <span className="text-emerald-400">+{diffStats.added}</span>
                  <span className="text-red-400">−{diffStats.removed}</span>
                </span>
              )}
              {stagedDiffEntries.length > 1 && (() => {
                const curIdx = Math.max(0, stagedDiffEntries.findIndex(d => resolveStudioPath(d.filePath) === selectedFile.path || d.filePath === selectedFile.path));
                const stepDiff = (delta: number) => {
                  const next = stagedDiffEntries[(curIdx + delta + stagedDiffEntries.length) % stagedDiffEntries.length];
                  if (next?.filePath) selectFileAndOpenTab(next.filePath);
                };
                return (
                  <span className="inline-flex items-center gap-1 ml-1 text-[11px] font-mono text-zinc-400 shrink-0">
                    <button type="button" onClick={() => stepDiff(-1)} className="px-2 py-0.5 rounded border border-white/10 bg-white/5 hover:bg-white/10 text-zinc-200" aria-label="Previous staged file" title="Previous staged file">Prev</button>
                    <span>{curIdx + 1}/{stagedDiffEntries.length}</span>
                    <button type="button" onClick={() => stepDiff(1)} className="px-2 py-0.5 rounded border border-white/10 bg-white/5 hover:bg-white/10 text-zinc-200" aria-label="Next staged file" title="Next staged file">Next</button>
                  </span>
                );
              })()}
            </div>
            {activeDiff.summary && (
              <p className="w-full text-[11px] text-zinc-400 font-sans truncate">
                {activeDiff.summary}
              </p>
            )}
            <div className="flex items-center gap-2 shrink-0">
              {stagedDiffEntries.length > 1 && (
                <Button variant="success" size="sm" onClick={handleAcceptAllDiffs} icon={<CheckCircle2 size={13} />} title="Accept All Staged Changes">
                  Accept All ({stagedDiffEntries.length})
                </Button>
              )}
              <Button variant="success" size="sm" onClick={handleAcceptDiff} icon={<CheckCircle2 size={13} />} title="Accept Changes (⌘+Enter)">
                Accept Changes <kbd className="text-[10px] font-mono ml-1">⌘Enter</kbd>
              </Button>
              <Button variant="danger" size="sm" onClick={handleRejectDiff} icon={<XCircle size={13} />} title="Reject (Esc)">
                Reject <kbd className="text-[10px] font-mono ml-1">Esc</kbd>
              </Button>
            </div>
          </div>

          <div
            key={`diff-${selectedFile.path}-${diffKey}`}
            ref={diffContainerRef}
            className="flex-1 overflow-auto custom-scrollbar relative min-h-0 bg-surface-0 [&>.cm-editor]:h-full [&>.cm-editor]:text-xs [&>.cm-editor]:font-mono"
          />
        </div>
      ) : selectedFile ? (
        <div className="h-full flex-1 min-h-0 overflow-hidden relative">
          <CodeMirror
            key={selectedFile.path}
            value={draftContents[selectedFile.path] ?? selectedFile.content}
            height="100%"
            theme={buildxEditorTheme}
            extensions={[
              ...getLanguageExtension(selectedFile.path),
              ...buildxExtensions,
              EditorView.lineWrapping,
              EditorView.updateListener.of((vu) => {
                if (vu.selectionSet) {
                  const head = vu.state.selection.main.head;
                  const lineObj = vu.state.doc.lineAt(head);
                  const nextLine = lineObj.number;
                  const nextCol = head - lineObj.from + 1;
                  setCursorPos((prev) =>
                    prev.line === nextLine && prev.col === nextCol
                      ? prev
                      : { line: nextLine, col: nextCol },
                  );
                }
              }),
            ]}
            onCreateEditor={(view) => {
              editorViewRef.current = view;
              const pendingLine = pendingLineJumpRef.current;
              if (pendingLine && pendingLine > 0) {
                pendingLineJumpRef.current = null;
                const clamped = Math.min(Math.max(pendingLine, 1), view.state.doc.lines);
                const lineObj = view.state.doc.line(clamped);
                view.dispatch({
                  selection: { anchor: lineObj.from, head: lineObj.to },
                  scrollIntoView: true,
                });
                view.focus();
              }
            }}
            onChange={(val) => {
              const path = selectedFile.path;
              setDraftContents((prev) => ({ ...prev, [path]: val }));
              fileSave.schedule(path, val);
              setTabDirtyState(prev => ({ ...prev, [path]: true }));
            }}
            className="h-full text-xs font-mono"
          />
        </div>
      ) : (
        <div className="flex-1 flex flex-col items-center justify-center p-6 text-center font-sans">
          <div className="w-full max-w-sm rounded-2xl border border-default bg-surface-1 p-6 space-y-4">
            <div className="w-10 h-10 rounded-xl bg-accent-muted border border-accent/25 text-accent-hover inline-flex items-center justify-center mx-auto">
              <FileCode size={20} aria-hidden="true" />
            </div>
            <div>
              <h2 className="text-sm font-semibold text-white">Select a file to inspect</h2>
              <p className="mt-1 text-xs text-zinc-400">
                Pick a workspace file below or open the command palette.
              </p>
            </div>
            {visibleFiles.length > 0 && (
              <div className="flex flex-col gap-1.5 text-left" role="list" aria-label="Quick open files">
                {visibleFiles.slice(0, 4).map((file) => (
                  <button
                    key={file.path}
                    type="button"
                    onClick={() => selectFileAndOpenTab(file.path)}
                    className="flex items-center justify-between gap-2 px-3 py-2 rounded-lg border border-default bg-surface-0 hover:border-accent/40 hover:bg-surface-2 text-xs font-mono text-zinc-200 transition-colors"
                  >
                    <span className="truncate">{file.path}</span>
                    <ChevronRight size={13} className="text-zinc-400 shrink-0" aria-hidden="true" />
                  </button>
                ))}
              </div>
            )}
            <div className="flex items-center justify-center gap-2 pt-1">
              <Button
                type="button"
                variant="secondary"
                size="sm"
                onClick={() => setIsPaletteOpen(true)}
              >
                Quick open <Kbd>⌘K</Kbd>
              </Button>
              <Button
                type="button"
                variant="ghost"
                size="sm"
                onClick={() => {
                  setActiveTab('preview');
                  setSurface('preview');
                }}
              >
                Live preview
              </Button>
            </div>
          </div>
        </div>
      )}
    </div>
  );

  const previewContent = (
    <div className="h-full overflow-y-auto p-2 lg:p-2.5 bg-surface-0">
      <LivePreview
        files={previewFiles}
        blueprintId={id}
        appName={appName}
        layoutParadigm={blueprint?.layoutParadigm}
        productArchetype={blueprint?.productArchetype}
        primaryLandingScreenId={blueprint?.primaryLandingScreenId}
        blueprint={blueprint}
        isVisible={showPreviewPane}
        onPromptAgent={(p) => {
          setPrompt(p);
          return sendMessage(undefined, p);
        }}
      />
    </div>
  );

  const starterPrompts = [
    ...(vfs.runtimeError
      ? [
          `Fix preview error in ${vfs.runtimeError.path || 'workspace'}: ${vfs.runtimeError.message.slice(0, 80)}`,
        ]
      : []),
    ...(selectedFile ? [`Review and improve @${selectedFile.path}`] : []),
    'Add input validation & clear error states',
    'Polish dark layout symmetry & responsive spacing',
    'Add unit tests and realistic seed fixtures',
  ].slice(0, 3);

  const agentPanelContent = (
    <aside className="workspace-agent shrink-0 h-full overflow-hidden border-l border-white/10 z-10 flex flex-col min-h-0">
      <div className="agent-chat-header">
        <div>
          <span
            className={`agent-chat-live-dot ${isThinking ? 'is-working' : 'is-ready'}`}
            aria-hidden="true"
          />
          <strong>Cortex agent</strong>
        </div>
        <div className="agent-chat-header-controls">
          <ModelSelectorPill compact disabled={isThinking} align="right" />
          <span className="agent-chat-status">{isThinking ? 'Working' : 'Ready'}</span>
        </div>
      </div>

      <div className="agent-conversation-shell">
        <div
          ref={chatScrollRef}
          className="agent-conversation"
          onScroll={(event) => {
            const el = event.currentTarget;
            const distanceFromBottom = el.scrollHeight - el.scrollTop - el.clientHeight;
            followConversation.current = distanceFromBottom < 64;
            setShowScrollToBottom(distanceFromBottom > 96);
          }}
          aria-label="Conversation"
        >
          {id && <AgentRunHistory blueprintId={id} onResume={(runId, text) => void handleSend(undefined, text, runId)} />}
          {messages.length === 0 && !isThinking && (
            <div className="agent-chat-empty">
              <span><Sparkles size={20} /></span>
              <h2>Build on your idea.</h2>
              <p>Ask for a feature, debug an issue, or refine the active component.</p>
              <div className="agent-starter-prompts" role="group" aria-label="Suggested prompts">
                {starterPrompts.map((suggestion) => (
                  <button
                    key={suggestion}
                    type="button"
                    onClick={() => {
                      setPrompt(suggestion);
                      chatInputRef.current?.focus();
                    }}
                  >
                    <span className="truncate">{suggestion}</span>
                    <ChevronRight size={12} aria-hidden="true" />
                  </button>
                ))}
              </div>
            </div>
          )}
          {messages.map((message, index) => (
            <AgentMessage
              key={index}
              message={message}
              onSelectFile={selectFileAndOpenTab}
            />
          ))}
          {isThinking && <AgentRunStatus stage={activePipelineStage} elapsedMs={pipelineHeartbeat?.elapsedMs} model={pipelineHeartbeat?.activeModel} steps={liveThinkingSteps} plan={plan} />}
          {!isThinking && plan && <details className="agent-run-details agent-latest-plan"><summary><ChevronRight size={12} /> Latest plan</summary><pre>{plan}</pre></details>}
          <div ref={messagesEndRef} />
        </div>

        {showScrollToBottom && (
          <button
            type="button"
            className="agent-jump-bottom"
            onClick={() => {
              followConversation.current = true;
              scrollToBottom();
            }}
            aria-label="Jump to latest message"
          >
            <ArrowDown size={12} aria-hidden="true" />
            <span>Latest</span>
          </button>
        )}
      </div>

      {stagedDiffEntries.length > 0 && !isThinking && (
        <div className="agent-staged-banner" role="region" aria-label="Staged AI changes awaiting review">
          <div className="agent-staged-banner__info">
            <GitCompare size={13} aria-hidden="true" />
            <span>
              <strong>{stagedDiffEntries.length}</strong> staged file{stagedDiffEntries.length > 1 ? 's' : ''} ready to review
            </span>
          </div>
          <div className="agent-staged-banner__actions">
            <button
              type="button"
              className="agent-staged-banner__btn"
              onClick={() => {
                const next = stagedDiffEntries[0];
                if (next?.filePath) selectFileAndOpenTab(next.filePath);
              }}
            >
              Review
            </button>
            <button
              type="button"
              className="agent-staged-banner__btn is-accept"
              onClick={() => void handleAcceptAllDiffs()}
            >
              Accept all
            </button>
            <button
              type="button"
              className="agent-staged-banner__btn is-discard"
              onClick={handleDiscardAllDiffs}
            >
              Discard
            </button>
          </div>
        </div>
      )}

      {vfs.runtimeError && stagedDiffEntries.length === 0 && !isThinking && (
        <div className="agent-error-banner" role="status">
          <div className="agent-error-banner__text">
            <AlertTriangle size={13} aria-hidden="true" />
            <span className="truncate">
              Preview error{vfs.runtimeError.path ? ` in ${vfs.runtimeError.path.split('/').pop()}` : ''}: {vfs.runtimeError.message}
            </span>
          </div>
          <button
            type="button"
            className="agent-error-banner__fix"
            onClick={() => {
              const ctx = vfs.runtimeError!;
              const autoFixPrompt = `Fix runtime preview error: ${ctx.message}${ctx.path ? ` in file ${ctx.path}` : ''}${ctx.line ? ` at line ${ctx.line}` : ''}`;
              void sendMessage(undefined, autoFixPrompt);
            }}
          >
            <Zap size={11} aria-hidden="true" />
            <span>Fix</span>
          </button>
        </div>
      )}

      <form onSubmit={handleSend} className="agent-chat-compose">
        <div className="agent-chat-input">
          <textarea
            id="cortex-agent-prompt"
            name="prompt"
            ref={chatInputRef}
            rows={1}
            value={prompt}
            onChange={(event) => setPrompt(event.target.value)}
            aria-label="Message the project agent"
            placeholder={
              isThinking
                ? 'Working on your request…'
                : stagedDiffEntries.length > 0
                  ? 'Review or discard staged changes first…'
                  : 'Ask agent or type @file…'
            }
            disabled={isThinking}
            onKeyDown={(event) => {
              if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) {
                event.preventDefault();
                void handleSend(event);
              }
            }}
          />
          {isThinking ? (
            <button
              type="button"
              className="agent-chat-stop-btn"
              aria-label="Stop request"
              onClick={() => vfs.cancelAgentStream()}
            >
              <XCircle size={13} aria-hidden="true" />
              <span>Stop</span>
            </button>
          ) : (
            <button
              type="submit"
              aria-label="Send message"
              disabled={!prompt.trim() || stagedDiffEntries.length > 0}
              title={stagedDiffEntries.length > 0 ? 'Accept or discard staged changes first' : 'Send message (Enter)'}
            >
              <Send size={15} />
            </button>
          )}
        </div>
        <div className="agent-compose-hint">
          {selectedFile ? (
            <button
              type="button"
              className="agent-context-file-chip"
              onClick={insertSelectedFileContext}
              title={`Insert @${selectedFile.path} into prompt`}
            >
              <FileTypeIcon name={selectedFile.path} size={11} />
              <span>@{selectedFile.path.split('/').pop()}</span>
            </button>
          ) : (
            <span />
          )}
          <span className="agent-compose-hint__kbd">Enter to send · Shift+Enter newline</span>
        </div>
      </form>
    </aside>
  );

  const centerWorkbenchContent = (
    <main className="workspace-editor flex-1 min-w-0 h-full relative overflow-hidden flex flex-col">
      {/* Tab Bar Header */}
      <div className="agent-editor-toolbar">
        <div className="flex items-center gap-2 min-w-0">
          <button
            type="button"
            onClick={() => navigate('/agent')}
            className="agent-project-switch"
            title="Back to workspaces"
            aria-label={`Switch workspace, current project ${appName || 'Workspace'}`}
          >
            <ArrowLeft size={13} aria-hidden />
            <strong>{appName || 'Workspace'}</strong>
          </button>

          {desktopWorkspace && (
            <SegmentedControl
              className="flex shrink-0"
              ariaLabel="Workspace layout mode"
              value={activeTab}
              onChange={(v) => {
                setActiveTab(v);
                setSurface(v === 'preview' ? 'preview' : 'code');
              }}
              options={[
                { value: 'editor', label: 'Code', icon: <FileCode size={12} /> },
                { value: 'split', label: 'Split', icon: <Columns size={12} /> },
                { value: 'preview', label: 'Preview', icon: <PlayCircle size={12} /> },
              ]}
            />
          )}

          {selectedFile && showEditorPane && (
            <nav className="agent-breadcrumbs" aria-label="Active file breadcrumb">
              {selectedFile.path.split('/').map((part, idx, arr) => (
                <span key={`${part}-${idx}`} className="agent-breadcrumbs__seg">
                  {idx > 0 && <ChevronRight size={11} aria-hidden />}
                  <span className={idx === arr.length - 1 ? 'is-file inline-flex items-center gap-1.5' : ''}>
                    {idx === arr.length - 1 && <FileTypeIcon name={part} size={12} />}
                    {part}
                  </span>
                </span>
              ))}
            </nav>
          )}
        </div>

        <div className="flex items-center gap-2 font-sans text-[11px] text-zinc-400 min-w-0 tracking-tight shrink-0">
          {stagedDiffEntries.length > 0 && (
            <button
              type="button"
              className="agent-staged-pill"
              onClick={() => {
                const next = stagedDiffEntries[0];
                if (next?.filePath) selectFileAndOpenTab(next.filePath);
              }}
            >
              <GitCompare size={11} aria-hidden />
              <span>Review {stagedDiffEntries.length} diff{stagedDiffEntries.length > 1 ? 's' : ''}</span>
            </button>
          )}

          {blueprint && (
            <button
              type="button"
              onClick={() => setBlueprintDrawerOpen(true)}
              className="agent-context-trigger"
              aria-label="Inspect project blueprint context"
            >
              <Layers size={11} aria-hidden />
              <span className="hidden xl:inline">Blueprint</span>
            </button>
          )}

          <button
            type="button"
            aria-label="Open command palette (⌘K)"
            onClick={() => setIsPaletteOpen(true)}
            className="flex items-center gap-1.5 px-2.5 py-1 rounded-lg border border-default bg-white/[0.03] text-zinc-300 hover:text-white hover:border-accent/40 hover:bg-accent-muted text-[11px] font-sans transition-all shrink-0"
            title="Search files and actions (⌘K)"
          >
            <Search size={11} aria-hidden />
            <span className="hidden xl:inline">⌘K</span>
          </button>

          {import.meta.env.DEV && selectedFile && showEditorPane && (
            <button
              type="button"
              aria-label="Test diff fixture"
              onClick={handleTestDiff}
              className="agent-dev-control"
              title="Test diff visuals with a sample addition"
            >
              <FlaskConical size={11} aria-hidden />
              <span className="hidden xl:inline">Test Diff</span>
            </button>
          )}
        </div>
      </div>

      {/* Multi-Tab File Bar (sibling buttons cleanly separate tab from close) */}
      {openTabs.length > 0 && showEditorPane && (
        <div role="tablist" aria-label="Open files" className="agent-file-tabs custom-scrollbar">
          {openTabs.map((tabPath) => {
            const isActive = selectedFile?.path === tabPath;
            const isDirty = tabDirtyState[tabPath];
            const isStaged = Boolean(stagedPathsMap[tabPath]);
            const tabFile = files.find(f => f.path === tabPath);
            const fileName = tabPath.split('/').pop() || tabPath;

            return (
              <div
                key={tabPath}
                className={`group agent-file-tab ${
                  isActive ? 'agent-file-tab--active' : ''
                }`}
                title={tabPath}
              >
                <button
                  type="button"
                  role="tab"
                  aria-selected={isActive}
                  className="agent-file-tab__select"
                  onClick={() => {
                    const nextPath = tabFile?.path ?? (isStaged ? tabPath : null);
                    if (nextPath) {
                      setSelectedFilePath(nextPath);
                      vfs.setActiveFile(nextPath);
                    }
                  }}
                  onAuxClick={(e) => {
                    if (e.button === 1) {
                      e.preventDefault();
                      closeFileTab(tabPath);
                    }
                  }}
                >
                  <FileTypeIcon name={fileName} size={13} />
                  <span className="truncate max-w-[120px]">{fileName}</span>
                  {isStaged && (
                    <span className="text-[9px] font-bold text-indigo-300" title="Staged AI diff">D</span>
                  )}
                  {isDirty && (
                    <span className="w-1.5 h-1.5 rounded-full bg-amber-400 shrink-0" title="Unsaved changes" />
                  )}
                </button>
                <button
                  type="button"
                  aria-label={`Close ${fileName}`}
                  onClick={() => closeFileTab(tabPath)}
                  className="agent-file-tab__close ml-0.5 p-1 rounded opacity-70 sm:opacity-0 sm:group-hover:opacity-100 focus-visible:opacity-100 hover:bg-white/10 text-zinc-400 hover:text-white transition-all shrink-0"
                  title="Close tab"
                >
                  <XCircle size={11} aria-hidden />
                </button>
              </div>
            );
          })}
        </div>
      )}

      {/* Center Content Body: Code | Split | Preview */}
      <div className="flex-1 overflow-hidden relative min-w-0">
        {desktopWorkspace && effectiveDesktopMode === 'split' ? (
          <Group orientation="horizontal" className="h-full w-full">
            <Panel defaultSize="52%" minSize="28%">
              {editorContent}
            </Panel>
            <Separator className="bx-resize-separator" />
            <Panel defaultSize="48%" minSize="28%">
              {previewContent}
            </Panel>
          </Group>
        ) : showPreviewPane && !showEditorPane ? (
          previewContent
        ) : (
          editorContent
        )}
      </div>

      {/* Unified Single IDE Status Footer */}
      <div className="agent-status-bar agent-status-bar--unified" role="status">
        <div className="flex items-center gap-3 min-w-0">
          <span className="flex items-center gap-1.5 shrink-0">
            <span className={`w-1.5 h-1.5 rounded-full ${isThinking ? 'bg-indigo-400 animate-pulse' : 'bg-emerald-400/75'}`} />
            {isThinking ? 'CORTEX · WORKING' : 'CORTEX · READY'}
          </span>
          {selectedFile && (
            <>
              <span className="agent-status-bar__path truncate">{selectedFile.path}</span>
              <span className="hidden sm:inline whitespace-nowrap shrink-0 text-zinc-400">
                Ln {cursorPos.line}, Col {cursorPos.col}
              </span>
              <span className="hidden md:inline whitespace-nowrap shrink-0 text-zinc-500 uppercase">
                {selectedFile.path.split('.').pop() || 'txt'}
              </span>
            </>
          )}
        </div>

        <div className="flex items-center gap-3 shrink-0">
          {pipelineHeartbeat && typeof pipelineHeartbeat.elapsedMs === 'number' && Number.isFinite(pipelineHeartbeat.elapsedMs) && (
            <span className="agent-status-bar__stage">
              {pipelineHeartbeat.activeStage || 'WORKING'} · {(pipelineHeartbeat.elapsedMs / 1000).toFixed(0)}s
            </span>
          )}
          {selectedFile && (
            <span className={fileSave.states[selectedFile.path] === 'error' ? 'text-red-300 flex items-center gap-1.5' : ''}>
              {fileSave.states[selectedFile.path] === 'error' ? (
                <>
                  Save failed
                  <button
                    type="button"
                    className="underline text-indigo-300"
                    onClick={() => fileSave.retry(selectedFile.path)}
                  >
                    Retry
                  </button>
                </>
              ) : fileSave.states[selectedFile.path] === 'saving' ? (
                'Saving…'
              ) : fileSave.states[selectedFile.path] === 'pending' ? (
                'Unsaved'
              ) : (
                'Saved'
              )}
            </span>
          )}
          {stagedDiffEntries.length > 0 && (
            <span className="text-indigo-300">{stagedDiffEntries.length} staged</span>
          )}
          <span className={vfs.runtimeError ? 'text-red-300' : 'text-emerald-400/90'}>
            {vfs.runtimeError ? 'Preview err' : 'Preview ok'}
          </span>
          <span className="hidden sm:inline">{visibleFiles.length} files</span>
        </div>
      </div>
    </main>
  );

  // ── Active workspace: Phone (Read-Only Blueprint + Chat) / Tablet / Desktop 3-Column IDE ─
  if (isPhoneLayout) {
    return (
      <div className="agent-workspace agent-workspace--phone w-full h-full overflow-hidden flex flex-col text-white relative font-sans">
        <div className="flex items-center justify-between gap-2 px-3 py-2 border-b border-white/10 bg-surface-1 shrink-0">
          <span className="text-xs font-semibold text-white truncate">
            {appName || blueprint?.appName || 'Studio Workspace'}
          </span>
          {id && (
            <Link
              to={`/blueprint/${id}`}
              className="text-[11px] font-mono text-indigo-300 hover:text-indigo-200 shrink-0"
            >
              Full spec
            </Link>
          )}
        </div>
        <nav className="agent-mobile-panels" aria-label="Phone studio views">
          <button
            type="button"
            aria-pressed={phoneSurface === 'blueprint'}
            onClick={() => setPhoneSurface('blueprint')}
          >
            Blueprint
          </button>
          <button
            type="button"
            aria-pressed={phoneSurface === 'chat'}
            onClick={() => setPhoneSurface('chat')}
          >
            Chat
          </button>
        </nav>
        {phoneSurface === 'blueprint' ? (
          <main className="flex-1 min-h-0 overflow-y-auto overflow-x-hidden p-4 space-y-4">
            <p className="text-[11px] font-mono text-zinc-400 bg-surface-1 border border-default rounded-lg px-3 py-2">
              Read-only mobile blueprint view + agent chat. Open on tablet or desktop (≥768px) for the full code IDE.
            </p>
            {blueprint ? (
              <>
                <div className="space-y-1.5">
                  <h2 className="text-sm font-semibold text-white">{blueprint.appName}</h2>
                  <p className="text-xs text-zinc-300 leading-relaxed">{blueprint.description}</p>
                  {blueprint.architecture && (
                    <div className="flex flex-wrap gap-1.5 pt-1 text-[11px] font-mono text-indigo-200">
                      <span className="px-2 py-0.5 rounded bg-surface-1 border border-default">{blueprint.architecture.frontend}</span>
                      <span className="px-2 py-0.5 rounded bg-surface-1 border border-default">{blueprint.architecture.backend}</span>
                      <span className="px-2 py-0.5 rounded bg-surface-1 border border-default">{blueprint.architecture.database}</span>
                    </div>
                  )}
                </div>
                {(blueprint.features?.core?.length ?? 0) > 0 && (
                  <section className="space-y-1.5">
                    <h3 className="text-[11px] font-mono uppercase tracking-wider text-zinc-400">
                      Core Features ({blueprint.features.core.length})
                    </h3>
                    <ul className="space-y-1 text-xs text-zinc-200">
                      {blueprint.features.core.map((f, idx) => (
                        <li key={idx} className="px-2.5 py-1.5 rounded bg-surface-1 border border-default">
                          {f}
                        </li>
                      ))}
                    </ul>
                  </section>
                )}
                {(blueprint.schema?.length ?? 0) > 0 && (
                  <section className="space-y-1.5">
                    <h3 className="text-[11px] font-mono uppercase tracking-wider text-zinc-400">
                      Tables ({blueprint.schema.length})
                    </h3>
                    <div className="space-y-2">
                      {blueprint.schema.map((t) => (
                        <div key={t.table} className="p-2.5 rounded-lg bg-surface-1 border border-default">
                          <div className="text-xs font-mono font-semibold text-white">{t.table}</div>
                          <div className="mt-1 text-[11px] font-mono text-zinc-400 break-words">
                            {(t.columns || []).map((c) => c.name).join(', ')}
                          </div>
                        </div>
                      ))}
                    </div>
                  </section>
                )}
                {(blueprint.endpoints?.length ?? 0) > 0 && (
                  <section className="space-y-1.5">
                    <h3 className="text-[11px] font-mono uppercase tracking-wider text-zinc-400">
                      Endpoints ({blueprint.endpoints.length})
                    </h3>
                    <div className="space-y-1.5">
                      {blueprint.endpoints.map((ep, idx) => (
                        <div key={idx} className="p-2 rounded-lg bg-surface-1 border border-default text-xs font-mono break-all">
                          <span className="text-indigo-300 font-semibold mr-2">{ep.method}</span>
                          <span className="text-zinc-100">{ep.path}</span>
                        </div>
                      ))}
                    </div>
                  </section>
                )}
              </>
            ) : (
              <p className="text-xs text-zinc-400">Loading blueprint details…</p>
            )}
          </main>
        ) : (
          <div className="workspace-panels flex-1 min-h-0 flex flex-col w-full overflow-hidden" data-surface="agent">
            {agentPanelContent}
          </div>
        )}
      </div>
    );
  }

  return (
    <div className="agent-workspace w-full h-full overflow-hidden flex flex-col text-white relative font-sans">
      <nav className="agent-mobile-panels" aria-label="Workspace panels">
        {(['files', 'code', 'preview', 'agent'] as const).map(view => (
          <button
            type="button"
            key={view}
            aria-pressed={surface === view}
            onClick={() => {
              setSurface(view);
              if (view === 'code' || view === 'preview') setActiveTab(view === 'code' ? 'editor' : 'preview');
            }}
          >
            {view}
          </button>
        ))}
      </nav>

      {desktopWorkspace ? (
        <div className="workspace-panels flex-1 min-h-0 w-full flex overflow-hidden relative z-10">
          <Group orientation="horizontal" className="workspace-panels-group h-full w-full">
            <Panel defaultSize={230} minSize={170} maxSize={360} collapsible collapsedSize={0}>
              <aside className="workspace-files h-full border-r border-white/10 flex flex-col min-h-0">
                {fileTreeContent}
              </aside>
            </Panel>
            <Separator className="bx-resize-separator" />
            <Panel minSize={360}>
              {centerWorkbenchContent}
            </Panel>
            <Separator className="bx-resize-separator" />
            <Panel defaultSize={340} minSize={270} maxSize={480} collapsible collapsedSize={0}>
              {agentPanelContent}
            </Panel>
          </Group>
        </div>
      ) : (
        <div className="workspace-panels flex-1 min-h-0 w-full flex overflow-hidden relative z-10" data-surface={surface}>
          <aside className="workspace-files shrink-0 h-full border-r border-white/10 flex flex-col min-h-0">
            {fileTreeContent}
          </aside>
          {centerWorkbenchContent}
          {agentPanelContent}
        </div>
      )}

      {/* Collapsible Vaul Blueprint Context Drawer */}
      <Drawer.Root
        open={blueprintDrawerOpen}
        onOpenChange={setBlueprintDrawerOpen}
      >
        <Drawer.Portal>
          <Drawer.Overlay className="bx-vaul-overlay" />
          <Drawer.Content
            className="bx-vaul-drawer bx-vaul-drawer--wide"
            aria-describedby={undefined}
          >
            <div className="bx-vaul-handle" aria-hidden="true" />
            <div className="bx-vaul-header flex-wrap gap-3">
              <Drawer.Title className="bx-vaul-title">
                {appName || blueprint?.appName || 'Blueprint'} · Schema &amp; API Context
              </Drawer.Title>
              <div className="flex flex-wrap items-center gap-2">
                {blueprint && (
                  <>
                    <Button
                      variant="ghost"
                      size="sm"
                      icon={<Copy size={14} />}
                      onClick={() => void copyBlueprintJson(blueprint, id, toast)}
                    >
                      Copy JSON
                    </Button>
                    <Button
                      variant="secondary"
                      size="sm"
                      icon={<FileJson size={14} />}
                      onClick={() => downloadBlueprintJsonFile(blueprint, id, toast)}
                    >
                      Download blueprint.json
                    </Button>
                    <Button
                      variant="success"
                      size="sm"
                      icon={<ShieldCheck size={14} />}
                      aria-label="Verify in Build Coach"
                      onClick={() =>
                        verifyBlueprintInBuildCoach({
                          blueprint,
                          blueprintId: id,
                          isPublic: Boolean(blueprint.isPublic),
                          onToast: toast,
                        })
                      }
                    >
                      Verify in Build Coach
                    </Button>
                  </>
                )}
                <Drawer.Close asChild>
                  <button
                    type="button"
                    className="ui-icon-button"
                    aria-label="Close blueprint context drawer"
                  >
                    <X size={18} />
                  </button>
                </Drawer.Close>
              </div>
            </div>
            <div className="bx-vaul-body space-y-5">
              {blueprint?.description && (
                <p className="text-xs text-zinc-300 leading-relaxed">{blueprint.description}</p>
              )}
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div className="space-y-2">
                  <h3 className="text-xs font-mono uppercase tracking-wider text-indigo-300">
                    Database Schema ({blueprint?.schema?.length ?? 0})
                  </h3>
                  {(blueprint?.schema || []).map((t) => (
                    <div key={t.table} className="p-3 rounded-xl bg-surface-1 border border-default">
                      <div className="text-xs font-mono font-semibold text-white mb-1.5">
                        {t.table}
                      </div>
                      <div className="space-y-1">
                        {(t.columns || []).slice(0, 6).map((c) => (
                          <div key={c.name} className="flex justify-between text-[11px] font-mono text-zinc-400">
                            <span className="text-zinc-200">{c.name}</span>
                            <span>{c.type}</span>
                          </div>
                        ))}
                      </div>
                    </div>
                  ))}
                </div>
                <div className="space-y-2">
                  <h3 className="text-xs font-mono uppercase tracking-wider text-cyan-300">
                    API Endpoints ({blueprint?.endpoints?.length ?? 0})
                  </h3>
                  {(blueprint?.endpoints || []).map((ep, i) => (
                    <div key={`${ep.path}-${i}`} className="p-2.5 rounded-xl bg-surface-1 border border-default flex items-start gap-2">
                      <span className={`text-[10px] font-mono px-1.5 py-0.5 rounded border ${methodClass(ep.method)}`}>
                        {ep.method}
                      </span>
                      <div className="min-w-0">
                        <div className="text-xs font-mono text-zinc-100 break-all">{ep.path}</div>
                        <div className="text-[11px] text-zinc-400">{ep.description}</div>
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            </div>
          </Drawer.Content>
        </Drawer.Portal>
      </Drawer.Root>

      {/* Command Palette (Cmd+K) */}
      <CommandPalette
        isOpen={isPaletteOpen}
        onClose={() => setIsPaletteOpen(false)}
        onAction={handlePaletteAction}
        scope="agent"
        filePaths={visibleFiles.map(f => f.path)}
        appName={appName}
        isAgentBusy={isThinking}
      />
    </div>
  );
}
