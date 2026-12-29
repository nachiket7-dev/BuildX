import React, { useState, useEffect, useLayoutEffect, useRef, useCallback, useMemo } from 'react';
import { Link, useLocation, useParams, useNavigate, useOutletContext } from 'react-router-dom';
import { motion, AnimatePresence } from 'framer-motion';
import { useEditorLanguage } from '../lib/editorLanguage';
import { Group, Panel, Separator, usePanelRef } from 'react-resizable-panels';
import CodeMirror from '@uiw/react-codemirror';
import { EditorView } from '@codemirror/view';
import { buildxEditorTheme, buildxExtensions } from './theme/buildxTheme';
import { AgentRunHistory } from './AgentRunHistory';
import { AgentMessage, AgentRunStatus, type AgentChatMessage as ChatMessage } from './AgentConversation';
import { useFetchBlueprint } from '../hooks/useBlueprints';
import { useDraft } from '../hooks/useDraft';
import { useEventCallback } from '../hooks/useEventCallback';
import { useFileSave } from '../hooks/useFileSave';
import { useMediaQuery } from '../hooks/useMediaQuery';
import { usePreviewServer } from '../hooks/usePreviewServer';
import type { AppShellOutletContext } from './AppShell';
import { AVAILABLE_MODELS, useModel, type ModelId } from '../hooks/useModel';
import { useToast } from '../hooks/useToast';
import { fixRequest, IMPROVE_DESIGN, suggestions } from '../lib/agentRequests';
import { fileLabel, fileName, folderOf } from '../lib/filePaths';
import { fetchRebuiltApp } from '../lib/api';
import { messageOf, request } from '../lib/request';
import { cn, countLabel } from '../lib/utils';
import type { SavedBlueprint } from '../lib/types';
import { LivePreview } from './LivePreview';
import type { Choice } from './preview/frame/inspect';
import { isWholeApp } from './preview/frame/server';
import { PreviewNotice } from './preview/PreviewNotice';
import { WorkspaceFileTree } from './WorkspaceFileTree';
import { CodegenStatus } from './CodegenStatus';
import { useCodeGeneration } from '../context/CodeGenerationContext';
import { useVFS, type StagedDiff } from '../context/VFSContext';
import { CommandPalette, type PaletteAction } from './CommandPalette';
import { Button } from './ui/Button';
import { SegmentedControl } from './ui/SegmentedControl';
import { Kbd } from './ui/Kbd';
import { ChangeMark, type ChangeKind } from './ui/ChangeMark';
import { FileTypeIcon } from './ui/FileTypeIcon';
import { ModelSelectorPill } from './ModelSelectorPill';
import { BlueprintDrawer } from './workspace/BlueprintDrawer';
import { ChangeCounts } from './workspace/ChangeCounts';
import { DiffView } from './workspace/DiffView';
import { PhoneChanges } from './workspace/PhoneChanges';
import { ProjectPicker } from './workspace/ProjectPicker';
import {
  ArrowDown,
  FileCode,
  Send,
  ArrowLeft,
  PlayCircle,
  ChevronLeft,
  ChevronRight,
  XCircle,
  FlaskConical,
  Columns,
  Layers,
  AlertTriangle,
  Zap,
} from './ui/icons';

const sameFiles = (a: Record<string, string>, b: Record<string, string>) =>
  Object.keys(a).length === Object.keys(b).length && Object.keys(a).every((path) => a[path] === b[path]);

/** What the middle shows: the running app, its code, or both next to each other. */
type Mode = 'preview' | 'split' | 'code';
/** What is in front where not everything has room: the middle, the list of files, or the chat. */
type Front = 'middle' | 'files' | 'chat';

const FILES_WIDTH = 240;
/** From this width on, the switch between the views and the tools of the preview share a line. */
const ONE_BAR_WIDTH = 900;

const stillToReview = (count: number) => (count ? `${countLabel(count, 'changed file')} left to review.` : 'Nothing is left to review.');

/** The file that people look for first: the one with the start page. */
const START_PAGE = /(^|\/)(App|app\/page)\.tsx$/;

/** Whether a key belongs to the text that someone is typing. */
const isTyping = (target: EventTarget | null) => target instanceof HTMLElement && Boolean(target.closest('input, textarea, select'));

interface VfsFile {
  path: string;
  content: string;
  language: string;
}

export function AgentPage() {
  const { id } = useParams<{ id: string }>();
  const navigate = useNavigate();
  const { toast } = useToast();
  const { selectedModel, setSelectedModel } = useModel();
  const fetchBlueprint = useFetchBlueprint();
  const vfs = useVFS();
  const vfsRef = useRef(vfs);
  vfsRef.current = vfs;
  const { onDeploy } = useOutletContext<AppShellOutletContext>();
  const isWide = useMediaQuery('(min-width: 1024px)');
  const isPhoneLayout = useMediaQuery('(max-width: 767px)');
  const fileSave = useFileSave(id, vfs.updateFile);
  const { restore: restoreEdits } = fileSave;
  // People come to see their app. Only "Review files" leads straight to the code.
  const opensOn = useRef<Mode>('preview');
  opensOn.current = useLocation().state?.view === 'code' ? 'code' : 'preview';
  const [mode, setMode] = useState<Mode>(opensOn.current);
  const [front, setFront] = useState<Front>('middle');
  const shownMode = isWide || mode !== 'split' ? mode : 'code';
  const showsMiddle = isWide || front !== 'chat';
  const showPreviewPane = showsMiddle && shownMode !== 'code';
  // A phone has the list of changes in its place.
  const showEditorPane = showsMiddle && shownMode !== 'preview' && !isPhoneLayout;
  // Next to nothing but the chat, the tools of the preview fit into the bar above it.
  const [middleWidth, setMiddleWidth] = useState(0);
  const [toolsPlace, setToolsPlace] = useState<HTMLElement | null>(null);
  const sharesBar = isWide && mode === 'preview' && middleWidth >= ONE_BAR_WIDTH;
  const [cursorPos, setCursorPos] = useState<{ line: number; col: number }>({ line: 1, col: 1 });
  const [blueprintDrawerOpen, setBlueprintDrawerOpen] = useState(false);

  // Active workspace state — file contents and staged diffs come from VFSContext
  const [workspaceError, setWorkspaceError] = useState('');
  const [loadAttempt, setLoadAttempt] = useState(0);
  const [appName, setAppName] = useState<string>('');
  const [blueprint, setBlueprint] = useState<SavedBlueprint | null>(null);
  const files = vfs.fileList;
  const [loadingWorkspace, setLoadingWorkspace] = useState(true);
  const [selectedFilePath, setSelectedFilePath] = useState<string | null>(null);
  const [draftContents, setDraftContents] = useState<Record<string, string>>({});
  const [hidesRebuild, setHidesRebuild] = useState(false);
  const previewServer = usePreviewServer(id, Object.keys(vfs.files).length > 0 && !isWholeApp(vfs.files));

  // Next to the app, the list of files has no use and takes the room that the app needs. It comes back
  // with the width that the person gave it.
  const filesPanel = usePanelRef();
  const filesWidth = useRef(FILES_WIDTH);
  const hidesFiles = mode === 'preview';
  useLayoutEffect(() => {
    if (hidesFiles) filesPanel.current?.collapse();
    else filesPanel.current?.resize(filesWidth.current);
  }, [hidesFiles, isWide, filesPanel]);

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

  // An accepted deletion, or a new file that was discarded, takes its tab and draft along.
  useEffect(() => {
    const gone = (path: string) => !(path in vfs.files) && !vfs.stagedDiffs[path];
    setOpenTabs((prev) => (prev.some(gone) ? prev.filter((path) => !gone(path)) : prev));
    setSelectedFilePath((prev) => (prev && gone(prev) ? null : prev));
    setDraftContents((prev) => (Object.keys(prev).some(gone)
      ? Object.fromEntries(Object.entries(prev).filter(([path]) => !gone(path)))
      : prev));
  }, [vfs.files, vfs.stagedDiffs]);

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
    // An older answer in the chat can still name a file that was deleted since.
    if (!(resolved in vfsRef.current.files) && !vfsRef.current.stagedDiffs[resolved]) {
      toast(`${fileName(resolved)} is not in your project any more.`, 'info');
      return;
    }
    setSelectedFilePath(resolved);
    vfsRef.current.setActiveFile(resolved);
    setMode((now) => (now === 'preview' ? 'code' : now));
    // On a tablet the list of files stays next to the code.
    setFront((now) => (now === 'files' ? now : 'middle'));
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
  }, [openFileTab, resolveStudioPath, toast]);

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
          original: vfs.pendingDiff.originalCode,
          modified: vfs.pendingDiff.incomingCode,
          deleted: vfs.pendingDiff.deleted,
        };
      }
    }
    for (const diff of stagedDiffEntries) {
      const resolvedPath = resolveStudioPath(diff.filePath);
      if (resolvedPath === selectedFile.path || diff.filePath === selectedFile.path) {
        return {
          filePath: diff.filePath,
          resolvedPath,
          original: diff.originalCode,
          modified: diff.incomingCode,
          deleted: diff.deleted,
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
  const editorViewRef = useRef<EditorView | null>(null);

  // The change that is up for review is also the file that the code shows. Which view is in front stays
  // up to the person: each of them says that something waits.
  const resolveLatest = useEventCallback(resolveStudioPath);
  useEffect(() => {
    const path = vfs.pendingDiff?.filePath;
    if (!path) return;
    const target = resolveLatest(path) || path;
    setSelectedFilePath(target);
    openFileTab(target);
    vfsRef.current.setActiveFile(target);
  }, [vfs.pendingDiff, openFileTab, resolveLatest]);

  const editorLanguage = useEditorLanguage(selectedFile?.path);

  // Agent states
  const [prompt, setPrompt] = useDraft(`message_${id}`);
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
  const isGeneratingCode = useCodeGeneration().status === 'running';

  const [showScrollToBottom, setShowScrollToBottom] = useState(false);
  // An answer that came while the chat was not in view is marked until someone looks.
  const showsChat = isWide || (isPhoneLayout ? front === 'chat' : front !== 'files');
  const [seenMessages, setSeenMessages] = useState(0);
  if (showsChat && seenMessages !== messages.length) setSeenMessages(messages.length);
  /** The chat says it too, but only to those who see it. */
  const reportFailure = useEventCallback((reason: string) => { if (!showsChat) toast(reason, 'error'); });

  // Auto-grow chat composer textarea smoothly with text content
  useEffect(() => {
    const el = chatInputRef.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${Math.min(160, Math.max(36, el.scrollHeight))}px`;
  }, [prompt, isPhoneLayout, front]);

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

  /** For buttons that are not in the chat. The answer is, so that is brought into view. */
  const askAgent = useCallback((request: string) => {
    // Everywhere but on a phone, the chat is next to the middle.
    setFront(isPhoneLayout ? 'chat' : 'middle');
    void sendMessage(undefined, request);
  }, [isPhoneLayout, sendMessage]);

  const [isRebuilding, setIsRebuilding] = useState(false);
  /** Builds the app again from its blueprint. The preview shows the result, which is saved when the person accepts it. */
  const rebuildApp = useCallback(async () => {
    if (!id || isRebuilding) return;
    if (Object.keys(vfsRef.current.stagedDiffs).length) {
      toast('Accept or discard the open changes first.', 'info');
      return;
    }
    setIsRebuilding(true);
    try {
      const changes = await fetchRebuiltApp(id);
      if (Object.keys(changes).length) {
        vfsRef.current.stageChanges(changes);
        setMode('preview');
        setFront('middle');
      } else toast('Your app is already as the blueprint describes it.', 'info');
    } catch (error) {
      toast(messageOf(error), 'error');
    } finally {
      setIsRebuilding(false);
    }
  }, [id, isRebuilding, toast]);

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
            setMode((now) => (now === 'code' ? 'preview' : 'code'));
            setFront('middle');
            break;
          case 'improve-design':
            askAgent(IMPROVE_DESIGN);
            break;
          case 'rebuild-app':
            void rebuildApp();
            break;
          case 'run-autofix':
            if (vfs.runtimeError) askAgent(fixRequest(vfs.runtimeError));
            else toast('The preview reports no error.', 'info');
            break;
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
        toast(`Model switched to ${AVAILABLE_MODELS.find((model) => model.id === action.modelKey)?.label ?? action.modelKey}`, 'info');
        break;
      case 'prompt':
        askAgent(action.prompt);
        break;
    }
  }, [files, vfs, toast, askAgent, rebuildApp, selectFileAndOpenTab, onDeploy, setSelectedModel]);

  // Keep a late project response from replacing the current workspace.
  useEffect(() => {
    if (!id) return;
    let cancelled = false;
    const controller = new AbortController();
    setOpenTabs([]);
    setTabDirtyState({});
    setSelectedFilePath(null);
    setDraftContents({});
    setMessages([]);
    setPlan('');
    setLiveThinkingSteps([]);
    setPipelineHeartbeat(null);
    setMode(opensOn.current);
    setFront('middle');
    setHidesRebuild(false);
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
        const edits = restoreEdits(tree);
        const [edited] = Object.keys(edits);
        if (edited) {
          setDraftContents(edits);
          setMode('code');
          toast('Your unsaved edits are back.', 'info');
        }
        const paths = Object.keys(tree);
        const firstPath =
          edited ||
          vfsRef.current.pendingDiff?.filePath ||
          paths.find(path => START_PAGE.test(path)) ||
          paths.find(path => path !== 'preview.html' && /\.tsx?$/.test(path)) ||
          paths.find(path => path !== 'preview.html') ||
          null;
        setSelectedFilePath(firstPath);
        if (firstPath) {
          vfsRef.current.setActiveFile(firstPath);
          openFileTab(firstPath);
        }
        const chat = await request(`/api/auth/chat/${id}`, { signal: controller.signal });
        if (chat.ok) {
          const data = await chat.json();
          if (!cancelled && data.success) {
            setSeenMessages(data.data.length);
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
  }, [id, loadAttempt, openFileTab, fetchBlueprint, restoreEdits, toast]);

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
    if (front === 'chat' && followConversation.current) scrollToBottom();
  }, [front, scrollToBottom]);

  async function handleSend(e?: React.FormEvent, overridePrompt?: string, resumeRunId?: string) {
    if (e) e.preventDefault();
    const userMessage = (overridePrompt ?? prompt).trim();
    if (!userMessage || isThinking || isSendingRef.current || vfs.isAgentExecuting || !id) return;
    if (loadingWorkspace) {
      setPrompt(userMessage);
      toast('Your project is still loading. Send your message again in a moment.', 'info');
      return;
    }
    if (isGeneratingCode) {
      toast('Your app code is still being written. Wait for it to finish, or stop it first.', 'info');
      return;
    }
    if (Object.keys(vfs.stagedDiffs).length > 0) {
      toast('Accept or discard the open changes first.', 'info');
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
    const fail = (reason: string, failedRunId?: string) => {
      setLiveThinkingSteps([]);
      setPipelineHeartbeat(null);
      setMessages(prev => [
        ...prev,
        {
          role: 'assistant',
          error: true,
          content: reason,
          thinkingSteps: [...collectedSteps],
          model: agentModel,
          ...(failedRunId ? { resume: { runId: failedRunId, prompt: userMessage } } : {}),
        },
      ]);
      // What led to nothing goes back to where it was typed.
      if (!failedRunId && !resumeRunId) setPrompt((typed) => typed || userMessage);
      reportFailure(reason);
    };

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
              telemetry: {
                ...runTelemetry.current,
                ...doneTelemetry,
                patches: (modifiedFiles ?? []).map((filePath: string) => ({ filePath })),
              },
            },
          ]);
          if (newPlan) setPlan(Array.isArray(newPlan) ? newPlan.join('\n') : newPlan);
        },
        onError: fail,
      }, resumeRunId);
    } catch (error) {
      fail(messageOf(error));
    } finally {
      isSendingRef.current = false;
      setIsThinking(false);
    }
  }

  /** Opens the code of what a person clicked on in the preview. */
  const showCodeOf = useCallback(({ path, line, text }: Choice) => {
    if (path && path in vfsRef.current.previewFiles) selectFileAndOpenTab(path, line);
    else toast(`"${text}" is not written in your files. It comes from a library.`, 'info');
  }, [selectFileAndOpenTab, toast]);

  // ─── Dev Test Diff Trigger: instantly verifies inline diff visuals ─────────
  const handleTestDiff = useCallback(() => {
    if (!selectedFile) {
      toast('Select a file first to test the inline diff', 'info');
      return;
    }
    const testAddition = '\n// Test Green Addition Line — delete after verifying inline diff visuals';
    vfs.stageChanges({
      [selectedFile.path]: { original: selectedFile.content, modified: selectedFile.content + testAddition },
    });
  }, [selectedFile, toast, vfs]);

  // ─── Accepting and discarding changes ─────────────────────────────────────
  const [isSaving, setIsSaving] = useState(false);
  /** On a phone the app comes back into view when nothing is left to decide. */
  const showResult = () => { if (isPhoneLayout) setMode('preview'); };

  const acceptChange = async (path: string) => {
    if (!id || isSaving) return;
    const left = stagedDiffEntries.length - 1;
    setIsSaving(true);
    try {
      await vfs.acceptDiff(id, path);
      const saved = resolveStudioPath(path);
      setDraftContents(({ [saved]: _replaced, ...rest }) => rest);
      triggerPatchFlash();
      toast(`Accepted. ${stillToReview(left)}`, 'success');
      if (!left) showResult();
    } catch (error) {
      toast(messageOf(error), 'error');
    } finally {
      setIsSaving(false);
    }
  };

  const acceptAll = async () => {
    const count = stagedDiffEntries.length;
    if (!id || !count || isSaving) return;
    setIsSaving(true);
    try {
      await vfs.acceptAllDiffs(id);
      setDraftContents({});
      triggerPatchFlash();
      toast(`Accepted ${countLabel(count, 'changed file')}. Your app is saved.`, 'success');
      showResult();
    } catch (error) {
      toast(messageOf(error), 'error');
    } finally {
      setIsSaving(false);
    }
  };

  const discardChange = (path: string) => {
    const left = stagedDiffEntries.length - 1;
    vfs.rejectDiff(path);
    toast(`Discarded. ${stillToReview(left)}`, 'info');
    if (!left) showResult();
  };

  const discardAll = () => {
    vfs.clearAllDiffs();
    toast('Discarded. Your app stays as it was.', 'info');
    showResult();
  };

  /** Brings the changes into view: line by line next to the files, or as a list on a phone. */
  const reviewChanges = () => {
    const first = vfs.pendingDiff ?? stagedDiffEntries[0];
    if (first) selectFileAndOpenTab(first.filePath);
  };

  const insertSelectedFileContext = useCallback(() => {
    if (!selectedFile) return;
    const tokenText = `@${selectedFile.path}`;
    setPrompt((prev) => {
      if (prev.includes(tokenText)) return prev;
      return prev.trim() ? `${prev.trimEnd()} ${tokenText} ` : `${tokenText} `;
    });
    chatInputRef.current?.focus();
  }, [selectedFile, setPrompt]);

  // Only for the change that is on the screen: behind the preview nobody sees what the keys do.
  // A key that closed a menu, or that was meant for the message someone types, decides nothing.
  const isReviewing = Boolean(activeDiff) && showEditorPane;
  const decideByKey = useEventCallback((event: KeyboardEvent) => {
    if (!activeDiff || event.defaultPrevented || isTyping(event.target)) return;
    if ((event.metaKey || event.ctrlKey) && event.key === 'Enter') {
      event.preventDefault();
      void acceptChange(activeDiff.filePath);
    } else if (event.key === 'Escape') {
      event.preventDefault();
      discardChange(activeDiff.filePath);
    }
  });
  const canDecideByKey = isReviewing && !isPaletteOpen && !blueprintDrawerOpen;
  useEffect(() => {
    if (!canDecideByKey) return;
    window.addEventListener('keydown', decideByKey);
    return () => window.removeEventListener('keydown', decideByKey);
  }, [canDecideByKey, decideByKey]);

  const visibleFiles = files.filter(f => f.path !== 'preview.html');
  const filesNow = useMemo(() => {
    const current = { ...vfs.previewFiles };
    for (const [path, draft] of Object.entries(draftContents)) {
      if (!vfs.stagedDiffs[path]) {
        current[path] = draft;
      }
    }
    return current;
  }, [vfs.previewFiles, vfs.stagedDiffs, draftContents]);
  // Saving a draft or accepting a change moves the same code elsewhere; the preview keeps running.
  const previewFilesRef = useRef(filesNow);
  if (!sameFiles(previewFilesRef.current, filesNow)) previewFilesRef.current = filesNow;
  const previewFiles = previewFilesRef.current;

  // Also while the preview is closed: what it said was about the code before this change.
  const { clearRuntimeError } = vfs;
  useEffect(() => clearRuntimeError(), [previewFiles, clearRuntimeError]);

  if (!id) return <ProjectPicker />;

  if(workspaceError) return <div className="route-loading" role="alert"><h1>Couldn’t open this workspace</h1><p>{workspaceError}</p><Button onClick={()=>setLoadAttempt(value=>value+1)}>Try again</Button><Button variant="ghost" onClick={()=>navigate(`/blueprint/${id}`)}>View blueprint</Button></div>;

  const kindOf = ({ filePath, deleted }: StagedDiff): ChangeKind =>
    deleted ? 'deleted' : filePath in vfs.files ? 'changed' : 'added';
  const stagedPathsMap = Object.fromEntries(stagedDiffEntries.map((change) => [resolveStudioPath(change.filePath) || change.filePath, kindOf(change)]));
  const changeCount = stagedDiffEntries.length;
  /** Opens the change before or after the one that is on the screen. */
  const stepToChange = (step: number) => {
    const now = stagedDiffEntries.findIndex(({ filePath }) => filePath === activeDiff?.filePath);
    selectFileAndOpenTab(stagedDiffEntries[(now + step + changeCount) % changeCount].filePath);
  };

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
        <div className="workspace-empty" role={loadingWorkspace ? 'status' : undefined}>
          {loadingWorkspace ? <p>Loading your files…</p> : (
            <>
              <h2>This project has no files yet</h2>
              <p>Ask the agent for the first ones.</p>
            </>
          )}
        </div>
      ) : activeDiff && selectedFile ? (
        <div className="h-full flex flex-col min-h-0 relative">
          <div className="workspace-diff-actions">
            <div className="workspace-diff-actions__file">
              <ChangeMark kind={stagedPathsMap[selectedFile.path] ?? 'changed'} />
              <p title={selectedFile.path}><strong>{fileName(selectedFile.path)}</strong> {folderOf(selectedFile.path)}</p>
              {activeDiff.deleted
                ? <span className="is-deleted">This file will be deleted</span>
                : <ChangeCounts original={activeDiff.original} modified={activeDiff.modified} />}
            </div>
            {changeCount > 1 && (
              <div className="workspace-diff-steps">
                <button type="button" onClick={() => stepToChange(-1)} aria-label="Previous changed file" title="Previous changed file"><ChevronLeft size={16} aria-hidden /></button>
                <span>{stagedDiffEntries.findIndex(({ filePath }) => filePath === activeDiff.filePath) + 1} of {changeCount}</span>
                <button type="button" onClick={() => stepToChange(1)} aria-label="Next changed file" title="Next changed file"><ChevronRight size={16} aria-hidden /></button>
              </div>
            )}
            <div className="workspace-diff-actions__decision">
              <Button variant="ghost" size="sm" disabled={isSaving} onClick={() => discardChange(activeDiff.filePath)}>
                Discard <kbd>Esc</kbd>
              </Button>
              {changeCount > 1 && (
                <Button size="sm" disabled={isSaving} onClick={() => void acceptAll()}>Accept all {changeCount}</Button>
              )}
              <Button variant="primary" size="sm" disabled={isSaving} onClick={() => void acceptChange(activeDiff.filePath)}>
                {activeDiff.deleted ? 'Delete file' : 'Accept'} <kbd>⌘Enter</kbd>
              </Button>
            </div>
          </div>
          <DiffView key={activeDiff.filePath} path={selectedFile.path} original={activeDiff.original} modified={activeDiff.modified} />
        </div>
      ) : selectedFile ? (
        <div className="h-full flex-1 min-h-0 overflow-hidden relative">
          <CodeMirror
            key={selectedFile.path}
            value={draftContents[selectedFile.path] ?? selectedFile.content}
            height="100%"
            theme={buildxEditorTheme}
            extensions={[
              ...editorLanguage,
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
        <div className="workspace-empty">
          <h2>No file is open</h2>
          <p>Choose one from the list of files, or search for it.</p>
          <Button size="sm" onClick={() => setIsPaletteOpen(true)}>Search files <Kbd>⌘K</Kbd></Button>
        </div>
      )}
    </div>
  );

  const isOldApp = !loadingWorkspace && visibleFiles.length > 0 && !isWholeApp(vfs.files);
  /** Why the agent cannot be asked for something right now. */
  const waitsFor = isThinking ? 'The agent is still working'
    : isGeneratingCode ? 'Your app code is still being written'
      : changeCount ? 'Accept or discard the changes first' : undefined;
  const previewNotice = isThinking || isGeneratingCode ? null : changeCount ? (
    <PreviewNotice text={`This is your app with ${countLabel(changeCount, 'changed file')}. Nothing is saved yet.`}>
      {/* The change next to it has these buttons too. */}
      {!isReviewing && (
        <>
          <Button size="sm" variant="ghost" disabled={isSaving} onClick={discardAll}>Discard all</Button>
          <Button size="sm" onClick={reviewChanges}>Review</Button>
          <Button size="sm" variant="primary" loading={isSaving} onClick={() => void acceptAll()}>Accept all</Button>
        </>
      )}
    </PreviewNotice>
  ) : isOldApp && !hidesRebuild ? (
    <PreviewNotice text="An earlier version of BuildX made this app, so its pages are not connected. Rebuilding it from your blueprint replaces all of its code. You see the result before anything is saved.">
      <Button size="sm" variant="ghost" onClick={() => setHidesRebuild(true)}>Not now</Button>
      <Button size="sm" variant="primary" loading={isRebuilding} onClick={() => void rebuildApp()}>Rebuild the app</Button>
    </PreviewNotice>
  ) : null;

  const previewContent = (
    <LivePreview
      key={id}
      files={previewFiles}
      server={previewServer}
      blueprintId={id}
      appName={appName}
      startsOnPhone={blueprint?.layoutParadigm === 'MOBILE_EMULATOR_SHELL'}
      isVisible={showPreviewPane}
      notice={previewNotice}
      bar={sharesBar ? toolsPlace : undefined}
      onAskAgent={askAgent}
      waitsFor={waitsFor}
      onChoose={isPhoneLayout ? undefined : showCodeOf}
    />
  );

  const starterPrompts = suggestions({ problem: vfs.runtimeError, files: vfs.files, blueprint });

  const agentPanelContent = (
    <aside className="workspace-agent shrink-0 h-full overflow-hidden border-l border-white/10 z-10 flex flex-col min-h-0">
      <div className="agent-chat-header">
        <strong>Agent</strong>
        <ModelSelectorPill compact disabled={isThinking} align="right" />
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
              <h2>What should change?</h2>
              <p>Say it in your own words. You see the result before anything is saved.</p>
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
                    {suggestion}
                  </button>
                ))}
              </div>
            </div>
          )}
          {messages.map((message, index) => (
            <AgentMessage
              key={index}
              message={message}
              onSelectFile={isPhoneLayout ? undefined : selectFileAndOpenTab}
              onContinue={
                message.resume && index === messages.length - 1 && !isThinking
                  ? () => void handleSend(undefined, message.resume!.prompt, message.resume!.runId)
                  : undefined
              }
            />
          ))}
          {isThinking && <AgentRunStatus stage={activePipelineStage} elapsedMs={pipelineHeartbeat?.elapsedMs} model={pipelineHeartbeat?.activeModel} steps={liveThinkingSteps} plan={plan} />}
          {!isThinking && plan && <details className="agent-run-details agent-latest-plan"><summary><ChevronRight size={16} /> Latest plan</summary><pre>{plan}</pre></details>}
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
            <ArrowDown size={16} aria-hidden="true" />
            <span>Latest</span>
          </button>
        )}
      </div>

      {/* Next to the preview, or to the change itself, those say it. */}
      {changeCount > 0 && !isThinking && !showPreviewPane && !isReviewing && (
        <div className="agent-staged-banner" role="region" aria-label="Changes to review">
          <p>{countLabel(changeCount, 'changed file')} {changeCount === 1 ? 'waits' : 'wait'} for your decision.</p>
          <Button size="sm" onClick={reviewChanges}>Review</Button>
        </div>
      )}

      {vfs.runtimeError && !showPreviewPane && !changeCount && !isThinking && (
        <div className="agent-error-banner" role="status">
          <AlertTriangle size={16} aria-hidden="true" />
          <p title={vfs.runtimeError.message}>The preview stops with an error: {vfs.runtimeError.message}</p>
          <Button size="sm" variant="danger" icon={<Zap size={16} aria-hidden />} onClick={() => askAgent(fixRequest(vfs.runtimeError!))}>Fix</Button>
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
            placeholder={waitsFor ?? 'Describe a change'}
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
              <XCircle size={16} aria-hidden="true" />
              <span>Stop</span>
            </button>
          ) : (
            <button
              type="submit"
              aria-label="Send message"
              disabled={!prompt.trim() || Boolean(waitsFor)}
              title={waitsFor ?? 'Send message (Enter)'}
            >
              <Send size={16} />
            </button>
          )}
        </div>
        <div className="agent-compose-hint">
          {selectedFile && showEditorPane && (
            <button
              type="button"
              className="agent-context-file-chip"
              onClick={insertSelectedFileContext}
              title={`Mention ${selectedFile.path} in your message`}
            >
              <FileTypeIcon name={selectedFile.path} size={14} />
              <span>@{fileLabel(selectedFile.path)}</span>
            </button>
          )}
          <span className="agent-compose-hint__kbd">Shift + Enter for a new line</span>
        </div>
      </form>
    </aside>
  );

  const saveState = selectedFile ? fileSave.states[selectedFile.path] : undefined;

  const openBlueprint = blueprint && (
    <button type="button" className="agent-context-trigger" onClick={() => setBlueprintDrawerOpen(true)} title="Look up tables and endpoints">
      <Layers size={16} aria-hidden />
      <span>Blueprint</span>
    </button>
  );

  const centerWorkbenchContent = (
    <main className="workspace-editor flex-1 min-w-0 h-full relative overflow-hidden flex flex-col">
      {isWide && (
        <div className="agent-editor-toolbar">
          <button type="button" className="agent-project-switch" onClick={() => navigate('/agent')} aria-label="All projects" title="All projects">
            <ArrowLeft size={16} aria-hidden />
          </button>
          <SegmentedControl
            ariaLabel="View"
            value={mode}
            onChange={setMode}
            options={[
              { value: 'preview', label: 'Preview', icon: <PlayCircle size={16} /> },
              { value: 'split', label: 'Split', icon: <Columns size={16} /> },
              { value: 'code', label: 'Code', icon: <FileCode size={16} /> },
            ]}
          />
          {sharesBar && <div ref={setToolsPlace} className="agent-editor-toolbar__tools" />}
          <div className="agent-editor-toolbar__end">
            {import.meta.env.DEV && selectedFile && showEditorPane && (
              <button type="button" className="agent-context-trigger" onClick={handleTestDiff} title="Test diff visuals with a sample addition">
                <FlaskConical size={16} aria-hidden />
                <span>Test diff</span>
              </button>
            )}
            {openBlueprint}
          </div>
        </div>
      )}

      {openTabs.length > 0 && shownMode !== 'preview' && (
        <div role="tablist" aria-label="Open files" className="agent-file-tabs custom-scrollbar">
          {openTabs.map((tabPath) => {
            const isActive = selectedFile?.path === tabPath;
            const isDirty = tabDirtyState[tabPath];
            const staged = stagedPathsMap[tabPath];
            const tabFile = files.find(f => f.path === tabPath);
            const label = fileLabel(tabPath);

            return (
              <div
                key={tabPath}
                className={cn('agent-file-tab', isActive && 'agent-file-tab--active')}
                title={tabPath}
              >
                <button
                  type="button"
                  role="tab"
                  aria-selected={isActive}
                  className="agent-file-tab__select"
                  onClick={() => {
                    const nextPath = tabFile?.path ?? (staged ? tabPath : null);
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
                  <FileTypeIcon name={tabPath} size={14} />
                  <span className="truncate max-w-[160px]">{label}</span>
                  {staged && <ChangeMark kind={staged} />}
                  {isDirty && (
                    <span className="w-1.5 h-1.5 rounded-full bg-amber-400 shrink-0" title="Unsaved changes" />
                  )}
                </button>
                <button
                  type="button"
                  aria-label={`Close ${label}`}
                  onClick={() => closeFileTab(tabPath)}
                  className="agent-file-tab__close"
                  title="Close"
                >
                  <XCircle size={14} aria-hidden />
                </button>
              </div>
            );
          })}
        </div>
      )}

      <div className="flex-1 overflow-hidden relative min-w-0">
        {/* The view that is not in front stays where it is: the app goes on, and the code keeps its place. */}
        <Group orientation="horizontal" className={`workspace-views is-${shownMode} h-full w-full`}>
          <Panel defaultSize="52%" minSize="28%">
            {editorContent}
          </Panel>
          <Separator className="bx-resize-separator" />
          <Panel defaultSize="48%" minSize="28%">
            {previewContent}
          </Panel>
        </Group>
      </div>

      {showEditorPane && selectedFile && (
        <footer className="agent-status-bar">
          <span className="agent-status-bar__path truncate">{selectedFile.path}</span>
          <span>Ln {cursorPos.line}, Col {cursorPos.col}</span>
          <span className="agent-status-bar__end">
            {(vfs.runtimeError || vfs.previewRan) && (
              <span className={vfs.runtimeError ? 'is-error' : 'is-fine'}>{vfs.runtimeError ? 'Error in the preview' : 'Preview runs'}</span>
            )}
            {!activeDiff && (
              saveState === 'error' ? (
                <span className="is-error" role="alert">
                  Not saved. <button type="button" onClick={() => fileSave.retry(selectedFile.path)}>Try again</button>
                </span>
              ) : <span>{saveState === 'saving' ? 'Saving…' : saveState === 'pending' ? 'Unsaved' : 'Saved'}</span>
            )}
          </span>
        </footer>
      )}
    </main>
  );

  const palette = (
    <CommandPalette
      isOpen={isPaletteOpen}
      onClose={() => setIsPaletteOpen(false)}
      onAction={handlePaletteAction}
      scope="agent"
      filePaths={isPhoneLayout ? undefined : visibleFiles.map((file) => file.path)}
      hasCode={!isPhoneLayout}
      appName={appName}
      isAgentBusy={isThinking}
    />
  );

  /** One of the views to choose from where not everything has room. */
  const choice = (label: string, isShown: boolean, show: () => void, more?: React.ReactNode) => (
    <button key={label} type="button" aria-pressed={isShown} onClick={show}>
      {label}{more}
    </button>
  );
  const showPreview = () => { setMode('preview'); setFront('middle'); };
  const showCode = () => { setMode('code'); setFront('middle'); };
  const chatChoice = choice('Chat', front === 'chat', () => setFront('chat'), !showsChat && (
    isThinking ? <span className="agent-chat-dot is-working" role="img" aria-label="The agent is working" />
      : messages.length > seenMessages && <span className="agent-chat-dot" role="img" aria-label="New answer" />
  ));

  if (isPhoneLayout) {
    return (
      <div className="agent-workspace agent-workspace--phone w-full h-full overflow-hidden flex flex-col text-white relative font-sans">
        <CodegenStatus inWorkspace />
        <div className="workspace-bar">
          <nav className="agent-mobile-panels" aria-label="Workspace panels">
            {choice('Preview', showPreviewPane, showPreview)}
            {chatChoice}
            {choice('Changes', showsMiddle && !showPreviewPane, showCode, changeCount > 0 && <b>{changeCount}</b>)}
          </nav>
          <Link className="ui-icon-button" to={`/blueprint/${id}`} aria-label="Open project page" title="Open project page">
            <Layers size={18} aria-hidden />
          </Link>
        </div>
        {/* All of them stay, so that the app goes on and each view keeps its place. */}
        <main className={cn('flex-1 min-h-0', front === 'chat' && 'hidden')}>
          <div className={cn('h-full', !showPreviewPane && 'hidden')}>{previewContent}</div>
          <div className={cn('h-full', showPreviewPane && 'hidden')}>
            <PhoneChanges
              changes={stagedDiffEntries}
              kindOf={kindOf}
              isSaving={isSaving}
              onAccept={(path) => void acceptChange(path)}
              onDiscard={discardChange}
              onAcceptAll={() => void acceptAll()}
              onDiscardAll={discardAll}
            />
          </div>
        </main>
        <div className={cn('workspace-panels flex-1 min-h-0 flex flex-col w-full overflow-hidden', front !== 'chat' && 'hidden')} data-surface="chat">
          {agentPanelContent}
        </div>
        {palette}
      </div>
    );
  }

  return (
    <div className="agent-workspace w-full h-full overflow-hidden flex flex-col text-white relative font-sans">
      <CodegenStatus inWorkspace onOpenFile={selectFileAndOpenTab} />
      {isWide ? (
        <div className="workspace-panels flex-1 min-h-0 w-full flex overflow-hidden relative z-10">
          <Group orientation="horizontal" className="workspace-panels-group h-full w-full">
            <Panel
              panelRef={filesPanel}
              onResize={({ inPixels }) => { if (!hidesFiles) filesWidth.current = inPixels; }}
              defaultSize={FILES_WIDTH}
              minSize={170}
              maxSize={360}
              collapsible
              collapsedSize={0}
              groupResizeBehavior="preserve-pixel-size"
              style={{ overflow: 'hidden' }}
            >
              <aside className="workspace-files h-full flex flex-col min-h-0">
                {fileTreeContent}
              </aside>
            </Panel>
            <Separator className={cn('bx-resize-separator', hidesFiles && 'is-away')} disabled={hidesFiles} />
            <Panel minSize={360} onResize={({ inPixels }) => setMiddleWidth(inPixels)}>
              {centerWorkbenchContent}
            </Panel>
            <Separator className="bx-resize-separator" />
            <Panel defaultSize={340} minSize={270} maxSize={480} collapsible collapsedSize={0} groupResizeBehavior="preserve-pixel-size" style={{ overflow: 'hidden' }}>
              {agentPanelContent}
            </Panel>
          </Group>
        </div>
      ) : (
        <>
          <div className="workspace-bar">
            <button type="button" className="agent-project-switch" onClick={() => navigate('/agent')} aria-label={`All projects, now ${appName}`} title="All projects">
              <ArrowLeft size={16} aria-hidden />
              <strong>{appName}</strong>
            </button>
            <nav className="agent-mobile-panels" aria-label="Workspace panels">
              {choice('Preview', front === 'middle' && shownMode === 'preview', showPreview)}
              {choice('Code', front === 'middle' && shownMode === 'code', showCode, changeCount > 0 && <b>{changeCount}</b>)}
              {choice('Files', front === 'files', () => { setMode('code'); setFront('files'); })}
              {chatChoice}
            </nav>
            {openBlueprint}
          </div>
          <div className="workspace-panels flex-1 min-h-0 w-full flex overflow-hidden relative z-10" data-surface={front}>
            <aside className="workspace-files shrink-0 h-full border-r border-white/10 flex flex-col min-h-0">
              {fileTreeContent}
            </aside>
            {centerWorkbenchContent}
            {agentPanelContent}
          </div>
        </>
      )}

      {blueprint && id && (
        <BlueprintDrawer blueprint={blueprint} blueprintId={id} isOpen={blueprintDrawerOpen} onOpenChange={setBlueprintDrawerOpen} />
      )}
      {palette}
    </div>
  );
}
