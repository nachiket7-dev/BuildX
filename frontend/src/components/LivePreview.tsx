import React, { useState, useMemo, useCallback, useEffect } from 'react';
import { createPortal } from 'react-dom';
import { useVFS, type RuntimeErrorPayload } from '../context/VFSContext';
import {
  AlertCircle,
  AlertTriangle,
  Cpu,
  Laptop,
  Loader2,
  Maximize2,
  Minimize2,
  Play,
  RefreshCw,
  Smartphone,
  Tablet,
  Target,
  Terminal,
  Trash2,
  Wand2,
  X,
  Zap,
} from './ui/icons';
import { SchemaUISynthesizer } from './preview/SchemaUISynthesizer';
import { BuildXLiveEngine, type ConsoleEntry } from './preview/BuildXLiveEngine';
import {
  getPreviewRuntimeStatus,
  startPreviewRuntime,
  stopPreviewRuntime,
  type PreviewRuntimeStatus,
} from '../lib/api';
import type { LayoutParadigm, ProductArchetype, Blueprint } from '../lib/types';

type Viewport = 'desktop' | 'tablet' | 'mobile';

interface LivePreviewProps {
  files?: Record<string, string>;
  activeFilePath?: string | null;
  blueprintId?: string;
  appName?: string;
  viewport?: Viewport;
  layoutParadigm?: LayoutParadigm;
  productArchetype?: ProductArchetype;
  primaryLandingScreenId?: string;
  blueprint?: Partial<Blueprint> | null;
  onPromptAgent?: (prompt: string) => Promise<void> | void;
  isVisible?: boolean;
}

const VIEWPORTS = [
  { id: 'desktop' as Viewport, label: 'Desktop', px: '100%', width: '100%', Icon: Laptop },
  { id: 'tablet' as Viewport, label: 'Tablet', px: '768px', width: '768px', Icon: Tablet },
  { id: 'mobile' as Viewport, label: 'Mobile', px: '390px', width: '390px', Icon: Smartphone },
];

const PARADIGM_LABELS: Partial<Record<LayoutParadigm, string>> = {
  LEFT_SIDEBAR_DASHBOARD: 'App Workspace',
  TOP_NAV_STOREFRONT: 'Storefront',
  MOBILE_EMULATOR_SHELL: 'Mobile Shell',
  SPLIT_CONSOLE: 'Dev Console',
  FULLSCREEN_CANVAS: 'Interactive Canvas',
};

function inferLayoutParadigm(appName?: string, files?: Record<string, string>): LayoutParadigm {
  const fileNames = Object.keys(files || {})
    .map((p) => p.replace(/(^|\/)(app|index|main)\.(t|j)sx?$/i, ''))
    .join(' ');
  const text = `${appName || ''} ${fileNames}`.toLowerCase();

  if (/\b(food|swift|delivery|store|storefront|shop|ecommerce|ecom|restaurant|market|grocery|cart|menu|dish)\b/i.test(text)) {
    return 'TOP_NAV_STOREFRONT';
  }
  if (/\b(mobile|ios|android|fitness|fitpal|workout|reel|story|expo|react-native)\b/i.test(text)) {
    return 'MOBILE_EMULATOR_SHELL';
  }
  if (/\b(dev|console|infra|terminal|cluster|codepro|devconnect|telemetry|monitor|database|query)\b/i.test(text)) {
    return 'SPLIT_CONSOLE';
  }
  return 'LEFT_SIDEBAR_DASHBOARD';
}

export const LivePreview: React.FC<LivePreviewProps> = ({
  files: propFiles,
  blueprintId,
  appName,
  viewport: initialViewport = 'desktop',
  layoutParadigm: propLayoutParadigm,
  primaryLandingScreenId,
  blueprint,
  onPromptAgent,
  isVisible = true,
}: LivePreviewProps) => {
  const vfs = useVFS();
  const files = propFiles || vfs.previewFiles || vfs.files;
  const { clearRuntimeError, setRuntimeError: reportRuntimeError } = vfs;

  const [runtimeError, setRuntimeError] = useState<RuntimeErrorPayload | null>(null);
  const [isInspecting, setIsInspecting] = useState<boolean>(false);
  const [reloadNonce, setReloadNonce] = useState<number>(0);
  const [isFullscreen, setIsFullscreen] = useState<boolean>(false);
  const [consoleOpen, setConsoleOpen] = useState<boolean>(false);
  const [consoleLogs, setConsoleLogs] = useState<ConsoleEntry[]>([]);
  const [resetMockDbNonce, setResetMockDbNonce] = useState<number>(0);
  const [runtimeMode, setRuntimeMode] = useState<'instant' | 'fullstack'>('instant');
  const [serverRuntime, setServerRuntime] = useState<PreviewRuntimeStatus | null>(null);
  const [isServerBusy, setIsServerBusy] = useState(false);

  const handleConsoleMessage = useCallback((entry: ConsoleEntry) => {
    setConsoleLogs((prev) => [...prev.slice(-99), entry]);
  }, []);

  useEffect(() => {
    if (runtimeMode !== 'fullstack' || !blueprintId || !isVisible) return;
    if (serverRuntime && !serverRuntime.available) return;
    let active = true;
    const poll = () => {
      void getPreviewRuntimeStatus(blueprintId)
        .then((status) => { if (active) setServerRuntime(status); })
        .catch(() => {});
    };
    poll();
    const timer = setInterval(poll, 2500);
    return () => { active = false; clearInterval(timer); };
  }, [runtimeMode, blueprintId, isVisible, serverRuntime]);

  useEffect(() => {
    if (!isFullscreen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setIsFullscreen(false);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isFullscreen]);

  // Clear runtime error whenever VFS files update
  useEffect(() => {
    setRuntimeError((prev) => (prev ? null : prev));
    clearRuntimeError();
  }, [files, clearRuntimeError]);

  const handleRuntimeErrorChange = useCallback((err: RuntimeErrorPayload | null) => {
    setRuntimeError((prev) => {
      if (!prev && !err) return prev;
      if (
        prev &&
        err &&
        prev.message === err.message &&
        prev.title === err.title &&
        prev.path === err.path &&
        prev.line === err.line &&
        prev.column === err.column
      ) {
        return prev;
      }
      return err;
    });

    reportRuntimeError(err);
  }, [reportRuntimeError]);

  const layoutParadigm = useMemo(() => {
    return (
      propLayoutParadigm ||
      blueprint?.layoutParadigm ||
      inferLayoutParadigm(appName || blueprint?.appName || blueprint?.title, files)
    );
  }, [propLayoutParadigm, blueprint, appName, files]);

  const userPickedViewportRef = React.useRef(false);
  const [selectedViewport, setSelectedViewport] = useState<Viewport>(() => {
    if (layoutParadigm === 'MOBILE_EMULATOR_SHELL') return 'mobile';
    return initialViewport;
  });

  useEffect(() => {
    if (userPickedViewportRef.current) return;
    if (layoutParadigm === 'MOBILE_EMULATOR_SHELL') {
      setSelectedViewport('mobile');
    }
  }, [layoutParadigm]);

  const [enhanceError, setEnhanceError] = useState<string | null>(null);

  const handleEnhance = useCallback(async () => {
    if (!blueprintId || vfs.isEnhancingUi) return;
    setEnhanceError(null);
    try {
      await vfs.enhanceUi(blueprintId);
    } catch (err: any) {
      setEnhanceError(err.message || 'AI Enhancement failed. Please try again.');
    }
  }, [blueprintId, vfs]);

  const [isAutoFixing, setIsAutoFixing] = useState(false);

  const handleAutoFix = useCallback(async (e?: React.MouseEvent) => {
    if (e) {
      e.preventDefault();
      e.stopPropagation();
    }
    if (!runtimeError || isAutoFixing || !onPromptAgent) return;
    setIsAutoFixing(true);

    const errorContext = `Fix runtime preview error in file ${runtimeError.path}:\n${runtimeError.title}: ${runtimeError.message}\n${
      runtimeError.line ? `at line ${runtimeError.line}` : ''
    }`;

    try {
      await onPromptAgent(errorContext);
    } finally {
      setIsAutoFixing(false);
    }
  }, [runtimeError, isAutoFixing, onPromptAgent]);

  const activeViewport = VIEWPORTS.find((v) => v.id === selectedViewport) || VIEWPORTS[0];

  const previewShell = (
    <div
      className={`bx-preview-shell flex flex-col w-full h-full min-h-[420px] gap-2.5 ${
        isFullscreen ? 'fixed inset-0 z-[230] bg-surface-0 p-4' : ''
      }`}
    >
      {/* Top Header & Viewport Controls */}
      <div className="bx-preview-header flex flex-wrap items-center justify-between gap-2 px-1 shrink-0">
        <div className="flex flex-wrap items-center gap-1.5 min-w-0">
          <div className="bx-preview-badge flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-emerald-500/10 border border-emerald-500/20 text-emerald-300 text-[11px] font-sans font-medium whitespace-nowrap">
            {vfs.isEnhancingUi ? (
              <Loader2 size={12} className="animate-spin" />
            ) : (
              <span className="w-2 h-2 rounded-full bg-emerald-400 animate-pulse" />
            )}
            <span>
              {vfs.isEnhancingUi ? (
                'Upgrading UI Code...'
              ) : (
                <>
                  <span className="bx-preview-prefix">Preview · </span>
                  {PARADIGM_LABELS[layoutParadigm] || 'Interactive'}
                </>
              )}
            </span>
          </div>

          {blueprintId && (
            <button
              type="button"
              id="enhance-ui-btn"
              onClick={handleEnhance}
              disabled={vfs.isEnhancingUi}
              className={`flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-[11px] font-sans font-semibold border transition-all whitespace-nowrap ${
                vfs.isEnhancingUi
                  ? 'bg-indigo-500/10 border-indigo-500/20 text-indigo-300 cursor-not-allowed animate-pulse'
                  : 'bg-indigo-500/15 border-indigo-500/35 text-indigo-200 hover:bg-indigo-500/25 hover:border-indigo-400/60 hover:text-white'
              }`}
              title="Upgrade this project's interface with domain-matched polish"
            >
              {vfs.isEnhancingUi ? (
                <Loader2 size={12} className="animate-spin" />
              ) : (
                <Wand2 size={12} />
              )}
              <span className="bx-preview-label-text">{vfs.isEnhancingUi ? 'Enhancing...' : 'Enhance UI'}</span>
            </button>
          )}
        </div>

        {/* Right Action Rail */}
        <div className="flex flex-wrap items-center gap-1.5">
          {blueprintId && (
            <div
              className="flex items-center gap-0.5 bg-surface-1 rounded-lg p-0.5 border border-default"
              role="group"
              aria-label="Preview runtime mode"
            >
              <button
                type="button"
                aria-pressed={runtimeMode === 'instant'}
                onClick={() => setRuntimeMode('instant')}
                className={`inline-flex items-center gap-1 px-2 py-1 rounded-md text-[10.5px] font-sans border transition-all ${
                  runtimeMode === 'instant'
                    ? 'bg-accent-muted text-accent-hover border-accent/45 font-semibold'
                    : 'border-transparent text-zinc-400 hover:text-white hover:bg-white/5'
                }`}
                title="Instant in-browser Babel + Mock API preview"
              >
                <Zap size={11} aria-hidden />
                <span>Instant</span>
              </button>
              <button
                type="button"
                aria-pressed={runtimeMode === 'fullstack'}
                onClick={() => setRuntimeMode('fullstack')}
                className={`inline-flex items-center gap-1 px-2 py-1 rounded-md text-[10.5px] font-sans border transition-all ${
                  runtimeMode === 'fullstack'
                    ? 'bg-emerald-500/15 text-emerald-300 border-emerald-500/40 font-semibold'
                    : 'border-transparent text-zinc-400 hover:text-white hover:bg-white/5'
                }`}
                title="Full-Stack server/container Node runtime"
              >
                <Cpu size={11} aria-hidden />
                <span>Full-Stack</span>
              </button>
            </div>
          )}

          <button
            type="button"
            id="preview-inspect-btn"
            aria-pressed={isInspecting}
            onClick={() => setIsInspecting((prev) => !prev)}
            className={`flex items-center gap-1 px-2 py-1 rounded-lg text-[11px] font-sans font-semibold border transition-all whitespace-nowrap ${
              isInspecting
                ? 'bg-accent-muted text-accent-hover border-accent/50'
                : 'bg-surface-1 text-zinc-300 border-default hover:text-white hover:bg-white/5'
            }`}
            title="Click any element in preview to jump to its source line"
          >
            <Target size={12} aria-hidden />
            <span className="bx-preview-label-text">Inspect</span>
          </button>

          <div
            className="flex items-center gap-0.5 bg-surface-1 rounded-lg p-0.5 border border-default"
            role="group"
            aria-label="Preview viewport width"
          >
            {VIEWPORTS.map(({ id, label, px, Icon }) => (
              <button
                type="button"
                key={id}
                aria-pressed={selectedViewport === id}
                aria-label={`${label} (${px})`}
                onClick={() => {
                  userPickedViewportRef.current = true;
                  setSelectedViewport(id);
                }}
                className={`inline-flex items-center gap-1 px-2 py-1 rounded-md text-[10.5px] font-mono border transition-all ${
                  selectedViewport === id
                    ? 'bg-accent-muted text-accent-hover border-accent/45 font-semibold'
                    : 'border-transparent text-zinc-400 hover:text-white hover:bg-white/5'
                }`}
              >
                <Icon size={12} aria-hidden />
                <span className="bx-preview-vp-text hidden sm:inline">{px}</span>
              </button>
            ))}
          </div>

          <button
            type="button"
            onClick={() => setReloadNonce((n) => n + 1)}
            aria-label="Reload preview"
            className="p-1.5 rounded-lg bg-surface-1 border border-default text-zinc-300 hover:text-white hover:bg-white/5 transition-colors"
            title="Reload preview"
          >
            <RefreshCw size={12} aria-hidden />
          </button>

          <button
            type="button"
            aria-pressed={consoleOpen}
            onClick={() => setConsoleOpen((o) => !o)}
            aria-label="Toggle preview console"
            className={`inline-flex items-center gap-1.5 px-2 py-1 rounded-lg text-[10.5px] font-mono border transition-colors whitespace-nowrap shrink-0 ${
              runtimeError
                ? 'bg-red-500/15 border-red-500/35 text-red-300'
                : consoleOpen
                  ? 'bg-accent-muted border-accent/40 text-accent-hover'
                  : 'bg-surface-1 border-default text-zinc-300 hover:text-white'
            }`}
            title="Preview console"
          >
            <Terminal size={11} aria-hidden />
            <span>
              {consoleLogs.length > 0 ? `${consoleLogs.length} · ` : ''}
              {runtimeError ? '1' : '0'}
              <span className="bx-preview-err-word"> err</span>
            </span>
          </button>

          <button
            type="button"
            onClick={() => setIsFullscreen((f) => !f)}
            aria-label={isFullscreen ? 'Exit fullscreen preview' : 'Expand preview fullscreen'}
            className="p-1.5 rounded-lg bg-surface-1 border border-default text-zinc-300 hover:text-white hover:bg-white/5 transition-colors"
            title={isFullscreen ? 'Exit fullscreen' : 'Fullscreen preview'}
          >
            {isFullscreen ? <Minimize2 size={12} aria-hidden /> : <Maximize2 size={12} aria-hidden />}
          </button>
        </div>
      </div>

      {enhanceError && (
        <div className="flex items-start justify-between gap-2 px-3 py-2 rounded-xl bg-red-500/10 border border-red-500/20 text-xs text-red-400 font-mono" role="alert">
          <div className="flex items-start gap-2 min-w-0">
            <AlertCircle size={14} className="shrink-0 mt-0.5" />
            <span className="break-words">{enhanceError}</span>
          </div>
          <button
            type="button"
            aria-label="Dismiss enhance error"
            onClick={() => setEnhanceError(null)}
            className="text-red-300 hover:text-white p-0.5 rounded shrink-0"
          >
            <X size={13} />
          </button>
        </div>
      )}

      {/* Frame Container */}
      <div
        className={`w-full flex-1 min-h-0 flex flex-col rounded-2xl border border-white/10 overflow-hidden bg-zinc-950 shadow-2xl relative transition-all duration-200 ${
          isInspecting ? 'ring-2 ring-indigo-400/50 shadow-indigo-500/10' : ''
        }`}
      >
        {/* Browser Chrome Header */}
        <div className="flex items-center justify-between gap-2 px-3 py-2 bg-zinc-950 border-b border-white/10 select-none shrink-0">
          <div className="flex items-center gap-1.5 shrink-0">
            <div className="w-2.5 h-2.5 rounded-full bg-red-500/60" />
            <div className="w-2.5 h-2.5 rounded-full bg-yellow-500/60" />
            <div className="w-2.5 h-2.5 rounded-full bg-green-500/60" />
          </div>
          <div className="flex-1 min-w-0 flex justify-center">
            <div className="bg-black/40 rounded-lg px-3 py-0.5 text-[11px] font-mono text-zinc-300 flex items-center gap-2 min-w-0 w-full max-w-sm border border-white/5">
              <span className="text-emerald-400 shrink-0">●</span>
              <span className="truncate">{(appName || 'buildx-app').toLowerCase().replace(/[^a-z0-9-]+/g, '-').replace(/^-|-$/g, '') || 'buildx-app'}.local.dev</span>
            </div>
          </div>
          <div className="flex items-center justify-end shrink-0">
            {isInspecting && (
              <span className="text-[10.5px] font-sans text-indigo-300 bg-indigo-500/15 px-2 py-0.5 rounded border border-indigo-400/30 flex items-center gap-1 whitespace-nowrap">
                <Target size={11} />
                Click element
              </span>
            )}
          </div>
        </div>

        {/* Canvas Display with Device Bezel Framing for Tablet/Mobile */}
        <div className="w-full flex-1 min-h-0 bg-surface-0 flex justify-center overflow-auto relative p-0">
          <div
            className={`relative h-full transition-all duration-300 ease-in-out flex flex-col min-h-0 ${
              selectedViewport !== 'desktop'
                ? 'my-3 rounded-2xl border-2 border-white/15 bg-black shadow-2xl overflow-hidden'
                : ''
            }`}
            style={{ width: activeViewport.width, maxWidth: '100%' }}
          >
            {runtimeMode === 'fullstack' && blueprintId ? (
              <div className="w-full h-full flex flex-col bg-zinc-950 text-zinc-200">
                <div className="flex items-center justify-between gap-2 px-3 py-2 border-b border-white/10 bg-surface-1 text-xs">
                  <div className="flex items-center gap-2">
                    <span className={`w-2 h-2 rounded-full ${serverRuntime?.status === 'running' ? 'bg-emerald-400' : serverRuntime?.status === 'starting' ? 'bg-amber-400 animate-pulse' : 'bg-zinc-500'}`} />
                    <span className="font-mono text-[11px]">
                      {!serverRuntime
                        ? 'Checking full-stack runtime status...'
                        : serverRuntime.status === 'running'
                          ? `Running on ${serverRuntime.url}`
                          : serverRuntime.status === 'starting'
                            ? 'Installing dependencies & starting dev server...'
                            : serverRuntime.available
                              ? `Ready (${serverRuntime.mode} runner)`
                              : 'Full-Stack Runner Not Configured'}
                    </span>
                  </div>
                  <div className="flex items-center gap-1.5">
                    {serverRuntime?.running ? (
                      <button
                        type="button"
                        disabled={isServerBusy}
                        onClick={async () => {
                          setIsServerBusy(true);
                          try {
                            setEnhanceError(null);
                            setServerRuntime(await stopPreviewRuntime(blueprintId));
                          } catch (err: any) {
                            setEnhanceError(err?.message || 'Failed to stop preview server.');
                          } finally {
                            setIsServerBusy(false);
                          }
                        }}
                        className="px-2.5 py-1 rounded-md bg-red-500/15 border border-red-500/35 text-red-300 hover:bg-red-500/25 text-[11px] font-semibold"
                      >
                        Stop Server
                      </button>
                    ) : serverRuntime?.available ? (
                      <button
                        type="button"
                        disabled={isServerBusy}
                        onClick={async () => {
                          setIsServerBusy(true);
                          try {
                            setEnhanceError(null);
                            setServerRuntime(await startPreviewRuntime(blueprintId));
                          } catch (err: any) {
                            setEnhanceError(err?.message || 'Failed to start preview server.');
                          } finally {
                            setIsServerBusy(false);
                          }
                        }}
                        className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md bg-emerald-500/15 border border-emerald-500/35 text-emerald-300 hover:bg-emerald-500/25 text-[11px] font-semibold"
                      >
                        <Play size={11} aria-hidden />
                        <span>Start Server</span>
                      </button>
                    ) : null}
                  </div>
                </div>
                {serverRuntime?.status === 'running' && serverRuntime.url ? (
                  <iframe
                    src={serverRuntime.url}
                    title={`${appName || 'App'} Full-Stack Preview`}
                    sandbox="allow-scripts allow-forms allow-popups allow-modals"
                    className="w-full flex-1 border-0 bg-white"
                  />
                ) : (
                  <div className="flex-1 flex flex-col justify-between p-4 overflow-auto font-mono text-[11px]">
                    <div className="text-zinc-400">
                      {!serverRuntime
                        ? 'Checking server runner availability...'
                        : serverRuntime.reason || 'Click "Start Server" to install npm dependencies and run the full-stack app.'}
                      {serverRuntime && !serverRuntime.available && (
                        <div className="mt-3">
                          <button
                            type="button"
                            onClick={() => setRuntimeMode('instant')}
                            className="px-3 py-1.5 rounded-lg bg-accent-muted border border-accent/40 text-accent-hover font-sans text-xs font-semibold"
                          >
                            Switch back to Instant Preview
                          </button>
                        </div>
                      )}
                    </div>
                    {serverRuntime?.logs && serverRuntime.logs.length > 0 && (
                      <pre className="mt-3 p-3 rounded-lg bg-black/60 border border-white/10 text-zinc-300 text-[10.5px] overflow-auto max-h-64 whitespace-pre-wrap">
                        {serverRuntime.logs.join('\n')}
                      </pre>
                    )}
                  </div>
                )}
              </div>
            ) : Object.keys(files || {}).length > 0 ? (
              <BuildXLiveEngine
                key={reloadNonce}
                files={files}
                appName={appName || blueprint?.appName}
                blueprint={blueprint}
                onErrorStateChange={handleRuntimeErrorChange}
                onConsoleMessage={handleConsoleMessage}
                isInspecting={isInspecting}
                isVisible={isVisible}
                resetMockDbNonce={resetMockDbNonce}
              />
            ) : blueprint && (blueprint.screens?.length || blueprint.schema?.length) ? (
              <div className="w-full h-full overflow-auto bg-surface-0">
                <SchemaUISynthesizer
                  blueprint={blueprint}
                  activeScreenId={primaryLandingScreenId || 'default'}
                />
              </div>
            ) : vfs.isLoadingVFS ? (
              <div className="absolute inset-0 flex flex-col items-center justify-center gap-3 text-center p-6 text-zinc-400 font-sans text-xs bg-surface-0">
                <Loader2 size={24} className="text-accent-hover animate-spin" />
                <p>Initializing preview workspace...</p>
              </div>
            ) : (
              <div className="absolute inset-0 flex flex-col items-center justify-center gap-2 text-center p-6 text-zinc-400 font-sans text-xs bg-surface-0">
                <p className="text-zinc-300 font-medium">No runnable preview files yet</p>
                <p className="text-zinc-500 max-w-xs">Generate starter code or ask the Cortex agent to scaffold components.</p>
              </div>
            )}
          </div>

          {runtimeError && (
            <div
              role="alert"
              className="absolute bottom-4 left-4 right-4 z-40 p-4 bg-red-950/90 border border-red-500/40 rounded-xl backdrop-blur-md shadow-2xl flex flex-col gap-3 max-w-xl mx-auto text-white transition-all duration-200"
            >
              <div className="flex items-start justify-between gap-3">
                <div className="flex items-start gap-2.5 min-w-0">
                  <AlertTriangle className="text-red-400 shrink-0 mt-0.5" size={16} aria-hidden />
                  <div className="flex flex-col min-w-0">
                    <span className="text-xs font-bold text-red-200 font-sans tracking-tight flex items-center gap-1.5 truncate">
                      {runtimeError.title || 'Runtime Preview Error'}
                      {runtimeError.path && (
                        <span className="text-[10px] text-red-300 font-normal px-1.5 py-0.5 rounded bg-red-950/60 border border-red-500/20">
                          {runtimeError.path}:{runtimeError.line || 1}
                        </span>
                      )}
                    </span>
                    <p className="text-xs text-red-300/90 font-mono mt-1 break-words line-clamp-3">
                      {runtimeError.message}
                    </p>
                  </div>
                </div>

                <button
                  type="button"
                  aria-label="Dismiss preview error"
                  onClick={() => setRuntimeError(null)}
                  className="p-1.5 rounded-lg hover:bg-white/10 text-red-300 hover:text-white transition-colors shrink-0"
                >
                  <X size={14} />
                </button>
              </div>

              <div className="flex items-center justify-end gap-2 pt-1 border-t border-red-500/20">
                <button
                  type="button"
                  onClick={handleAutoFix}
                  disabled={isAutoFixing || !onPromptAgent}
                  className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-red-500 hover:bg-red-600 disabled:opacity-50 text-white text-xs font-bold font-sans transition-all shadow-md shadow-red-500/20"
                >
                  <Zap size={13} className={isAutoFixing ? 'animate-spin' : ''} aria-hidden />
                  <span>{isAutoFixing ? 'Sending to agent...' : 'Ask agent to fix'}</span>
                </button>
              </div>
            </div>
          )}
        </div>

        {/* Collapsible Preview Console Drawer */}
        {consoleOpen && (
          <div className="border-t border-white/10 bg-surface-1 px-3 py-2 text-[11px] font-mono max-h-44 overflow-y-auto shrink-0">
            <div className="flex items-center justify-between text-zinc-400 mb-1.5 gap-2">
              <div className="flex items-center gap-2">
                <span>Preview Console · {activeViewport.label} ({activeViewport.px})</span>
                <span className="px-1.5 py-0.5 rounded bg-emerald-500/10 border border-emerald-500/20 text-emerald-300 text-[10px]">
                  Mock API
                </span>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setResetMockDbNonce((n) => n + 1)}
                  className="text-zinc-400 hover:text-emerald-300 transition-colors"
                  title="Reset in-memory mock database to seed data"
                >
                  Reset Data
                </button>
                <button
                  type="button"
                  onClick={() => setConsoleLogs([])}
                  className="inline-flex items-center gap-1 text-zinc-400 hover:text-white transition-colors"
                  title="Clear console logs"
                >
                  <Trash2 size={11} aria-hidden />
                  <span>Clear</span>
                </button>
                <button
                  type="button"
                  onClick={() => setConsoleOpen(false)}
                  className="text-zinc-400 hover:text-white transition-colors"
                >
                  Close
                </button>
              </div>
            </div>
            <div className="flex flex-col gap-0.5">
              {runtimeError && (
                <p className="text-red-300">
                  [error] {runtimeError.path || 'runtime'}: {runtimeError.message}
                </p>
              )}
              {consoleLogs.length === 0 && !runtimeError ? (
                <p className="text-emerald-400/90">
                  [ok] Bundle compiled cleanly · zero uncaught runtime errors.
                </p>
              ) : (
                consoleLogs.map((entry, idx) => {
                  const colorClass =
                    entry.kind === 'error'
                      ? 'text-red-300'
                      : entry.kind === 'warn'
                        ? 'text-yellow-300'
                        : entry.kind === 'info'
                          ? 'text-sky-300'
                          : entry.kind === 'net'
                            ? 'text-emerald-300'
                            : 'text-zinc-300';
                  return (
                    <p key={`${entry.ts}-${idx}`} className={`${colorClass} break-words`}>
                      [{entry.kind}] {entry.args}
                    </p>
                  );
                })
              )}
            </div>
          </div>
        )}
      </div>
    </div>
  );

  if (isFullscreen && typeof document !== 'undefined') {
    return createPortal(previewShell, document.body);
  }
  return previewShell;
};
