import { forwardRef, useCallback, useEffect, useLayoutEffect, useRef, useState, type ButtonHTMLAttributes, type CSSProperties, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { useVFS, type RuntimeErrorPayload } from '../context/VFSContext';
import { useMediaQuery } from '../hooks/useMediaQuery';
import { fixRequest, IMPROVE_DESIGN } from '../lib/agentRequests';
import { getPreviewRuntimeStatus, type PreviewRuntimeStatus } from '../lib/api';
import { cn, countLabel } from '../lib/utils';
import { BuildXLiveEngine, type ConsoleEntry } from './preview/BuildXLiveEngine';
import type { Choice } from './preview/frame/inspect';
import { FullStackRunner } from './preview/FullStackRunner';
import { PreviewConsole } from './preview/PreviewConsole';
import { Button } from './ui/Button';
import {
  AlertTriangle,
  Laptop,
  Loader2,
  Maximize2,
  Minimize2,
  Palette,
  RefreshCw,
  Smartphone,
  Tablet,
  Target,
  Terminal,
  X,
  Zap,
} from './ui/icons';

const SIZES = [
  { id: 'desktop', label: 'Desktop', hint: 'As on a computer', width: undefined, Icon: Laptop },
  { id: 'tablet', label: 'Tablet', hint: 'As on a tablet, 768 pixels wide', width: 768, Icon: Tablet },
  { id: 'phone', label: 'Phone', hint: 'As on a phone, 390 pixels wide', width: 390, Icon: Smartphone },
] as const;
type Size = (typeof SIZES)[number]['id'];

/** From this width on, apps have the layout that people see on a computer. */
const COMPUTER = 1024;
/** Text that is made any smaller is hard to read. */
const SMALLEST_SCALE = 0.8;

const MOST_ENTRIES = 100;

const isSame = (a: RuntimeErrorPayload | null, b: RuntimeErrorPayload | null) =>
  a === b || (a !== null && b !== null && a.message === b.message && a.title === b.title && a.path === b.path && a.line === b.line && a.column === b.column);

interface ToolProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  icon: ReactNode;
  label: string;
  /** Shown next to the icon where there is room. */
  text?: string;
}

const Tool = forwardRef<HTMLButtonElement, ToolProps>(({ icon, label, text, className, ...rest }, ref) => (
  <button ref={ref} type="button" className={cn('preview-tool', className)} aria-label={label} {...rest}>
    {icon}
    {text && <span>{text}</span>}
  </button>
));
Tool.displayName = 'Tool';

interface LivePreviewProps {
  files: Record<string, string>;
  /** The server half for projects that have none of their own. Undefined while it is on its way. */
  server: Record<string, string> | null | undefined;
  blueprintId?: string;
  appName?: string;
  /** Apps that are made for phones are shown in that size first. */
  startsOnPhone?: boolean;
  isVisible?: boolean;
  /** Something to say about the app in the preview. */
  notice?: ReactNode;
  /** A place in the bar of the page for the tools, which saves a second bar. Null until it is there. */
  bar?: HTMLElement | null;
  onAskAgent?: (request: string) => void;
  /** Why the agent cannot be asked right now. */
  waitsFor?: string;
  onChoose?: (choice: Choice) => void;
}

export function LivePreview({
  files,
  server,
  blueprintId,
  appName = 'Your app',
  startsOnPhone = false,
  isVisible = true,
  notice,
  bar,
  onAskAgent,
  waitsFor,
  onChoose,
}: LivePreviewProps) {
  const { clearRuntimeError, setRuntimeError, isLoadingVFS } = useVFS();
  const isOnPhone = useMediaQuery('(max-width: 767px)');
  const [problem, setProblem] = useState<RuntimeErrorPayload | null>(null);
  const [isInspecting, setIsInspecting] = useState(false);
  const [reloads, setReloads] = useState(0);
  const [resets, setResets] = useState(0);
  const [address, setAddress] = useState('/');
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [isConsoleOpen, setIsConsoleOpen] = useState(false);
  const [entries, setEntries] = useState<ConsoleEntry[]>([]);
  const [chosenSize, setChosenSize] = useState<Size>(startsOnPhone ? 'phone' : 'desktop');
  const [room, setRoom] = useState(COMPUTER);
  const [runner, setRunner] = useState<PreviewRuntimeStatus | null>(null);
  const [usesRunner, setUsesRunner] = useState(false);
  const shell = useRef<HTMLDivElement>(null);
  const stage = useRef<HTMLDivElement>(null);
  const sizeSwitch = useRef<HTMLButtonElement>(null);

  // Few servers can run whole projects. Where that is not possible, nobody is asked to choose.
  useEffect(() => {
    if (!blueprintId) return;
    let isOpen = true;
    getPreviewRuntimeStatus(blueprintId).then((status) => { if (isOpen && status.available) setRunner(status); }).catch(() => {});
    return () => { isOpen = false; };
  }, [blueprintId]);

  useLayoutEffect(() => {
    const element = stage.current;
    if (!element) return;
    // It has no width while another view is in front. The app keeps the one it had.
    const measure = () => { if (element.clientWidth) setRoom(element.clientWidth); };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  // Puts the preview in front of everything without moving it in the page, which would restart the app.
  useLayoutEffect(() => {
    const element = shell.current;
    if (!isFullscreen || !element) return;
    if (element.showPopover) {
      element.popover = 'manual';
      element.showPopover();
    }
    const close = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      // The key means something else for the page behind.
      event.stopImmediatePropagation();
      setIsFullscreen(false);
    };
    window.addEventListener('keydown', close, true);
    return () => {
      window.removeEventListener('keydown', close, true);
      element.removeAttribute('popover');
    };
  }, [isFullscreen]);

  // The bar with this button changes its place. The keyboard goes on from there.
  const wasFullscreen = useRef(isFullscreen);
  useLayoutEffect(() => {
    if (wasFullscreen.current === isFullscreen) return;
    wasFullscreen.current = isFullscreen;
    sizeSwitch.current?.focus();
  }, [isFullscreen]);

  // What the preview said was about the code before this change.
  useEffect(() => setProblem(null), [files]);

  const handleState = useCallback((next: RuntimeErrorPayload | null) => {
    setProblem((current) => (isSame(current, next) ? current : next));
    if (next?.notStarted) clearRuntimeError();
    else setRuntimeError(next);
  }, [setRuntimeError, clearRuntimeError]);

  const handleEntry = useCallback((entry: ConsoleEntry) => setEntries((all) => [...all.slice(1 - MOST_ENTRIES), entry]), []);

  const handleChoice = useCallback((choice: Choice) => {
    setIsInspecting(false);
    onChoose?.(choice);
  }, [onChoose]);

  const reload = () => {
    setProblem(null);
    setAddress('/');
    setReloads((count) => count + 1);
  };

  // A phone shows the app as a phone does.
  const size: Size = isOnPhone ? 'desktop' : chosenSize;
  const width = SIZES.find(({ id }) => id === size)!.width;
  // On a small laptop the app is made a little smaller, so that it still has its layout for computers.
  const scale = size === 'desktop' && room < COMPUTER && room >= COMPUTER * SMALLEST_SCALE ? room / COMPUTER : 1;
  const device: CSSProperties =
    scale < 1
      ? { width: COMPUTER, height: `${100 / scale}%`, transform: `scale(${scale})`, transformOrigin: '0 0' }
      : { width: width ?? '100%' };

  const hasFiles = Object.keys(files).length > 0;
  const isWaiting = isLoadingVFS || server === undefined;

  const tools = (
    <div className="preview-tools">
      <div>
        <Tool icon={<RefreshCw size={16} aria-hidden />} label="Reload preview" title="Start the app again" onClick={reload} />
        <p className="preview-address" aria-label="Address in the app">
          <span>{appName}</span>{address === '/' ? '' : address}
        </p>

        {onAskAgent && (
          <Tool
            icon={<Palette size={16} aria-hidden />}
            label="Improve design"
            text="Improve design"
            title={waitsFor ?? 'Ask the agent to improve the design. You review the result.'}
            disabled={Boolean(waitsFor)}
            onClick={() => onAskAgent(IMPROVE_DESIGN)}
          />
        )}
        {onChoose && !usesRunner && (
          <Tool
            icon={<Target size={16} aria-hidden />}
            label="Inspect"
            text="Inspect"
            aria-pressed={isInspecting}
            title="Click something in the app to see its code"
            onClick={() => setIsInspecting((on) => !on)}
          />
        )}

        {runner && (
          <div className="preview-choice" role="group" aria-label="Where the app runs">
            <button type="button" aria-pressed={!usesRunner} onClick={() => setUsesRunner(false)} title="Runs in this browser with example data">Instant</button>
            <button type="button" aria-pressed={usesRunner} onClick={() => setUsesRunner(true)} title="Runs the project with its real server">Real server</button>
          </div>
        )}
        {!isOnPhone && (
          <div className="preview-choice" role="group" aria-label="Size of the preview">
            {SIZES.map(({ id, label, hint, Icon }) => (
              <button key={id} type="button" aria-pressed={size === id} aria-label={label} title={hint} onClick={() => setChosenSize(id)}>
                <Icon size={16} aria-hidden />
              </button>
            ))}
          </div>
        )}
        <Tool
          icon={<Terminal size={16} aria-hidden />}
          label="Toggle preview console"
          text={problem ? countLabel(1, 'error') : 'Console'}
          className={cn('is-console', problem && 'has-problem')}
          aria-pressed={isConsoleOpen}
          title="What the app reports"
          onClick={() => setIsConsoleOpen((open) => !open)}
        />
        <Tool
          ref={sizeSwitch}
          icon={isFullscreen ? <Minimize2 size={16} aria-hidden /> : <Maximize2 size={16} aria-hidden />}
          label={isFullscreen ? 'Exit fullscreen preview' : 'Expand preview fullscreen'}
          title={isFullscreen ? 'Exit fullscreen (Esc)' : 'Fullscreen'}
          onClick={() => setIsFullscreen((full) => !full)}
        />
      </div>
    </div>
  );

  return (
    <div ref={shell} className={cn('preview-shell', isFullscreen && 'is-fullscreen')}>
      {bar === undefined || isFullscreen ? <div className="preview-bar">{tools}</div> : bar && createPortal(tools, bar)}

      {notice}

      <div ref={stage} className={cn('preview-stage', width && 'has-device', isInspecting && 'is-inspecting')}>
        <div className="preview-device" style={device}>
          {usesRunner && runner && blueprintId ? (
            <FullStackRunner blueprintId={blueprintId} appName={appName} status={runner} />
          ) : hasFiles && !isWaiting ? (
            <BuildXLiveEngine
              key={reloads}
              files={files}
              server={server}
              appName={appName}
              onMove={setAddress}
              onErrorStateChange={handleState}
              onConsoleMessage={handleEntry}
              onChoose={handleChoice}
              isInspecting={isInspecting}
              isVisible={isVisible}
              resetNonce={resets}
            />
          ) : (
            <div className="absolute inset-0 flex flex-col items-center justify-center gap-3 text-center p-6 text-zinc-400 text-ui bg-surface-0" role="status">
              {isWaiting && <Loader2 size={24} className="text-accent-hover animate-spin" aria-hidden />}
              <p>{isWaiting ? 'Starting the app…' : 'This project has no files yet, so there is nothing to show.'}</p>
            </div>
          )}
        </div>

        {isInspecting && <p className="preview-hint" role="status">Click something in the app to see its code</p>}

        {problem && !usesRunner && (
          <div role="alert" className="preview-problem">
            <AlertTriangle size={18} className="text-red-400 shrink-0" aria-hidden />
            <div className="min-w-0 flex-1">
              <strong>{problem.title || 'Preview error'}</strong>
              <p className="break-words line-clamp-3">{problem.message}</p>
              {problem.path && <code>{problem.path}{problem.line ? `:${problem.line}` : ''}</code>}
              {(problem.notStarted || (onAskAgent && !waitsFor)) && (
                <Button
                  size="sm"
                  variant="danger"
                  className="mt-3"
                  icon={problem.notStarted ? <RefreshCw size={16} aria-hidden /> : <Zap size={16} aria-hidden />}
                  onClick={() => (problem.notStarted ? reload() : onAskAgent!(fixRequest(problem)))}
                >
                  {problem.notStarted ? 'Reload preview' : 'Ask agent to fix'}
                </Button>
              )}
            </div>
            <button type="button" className="ui-icon-button" aria-label="Dismiss preview error" onClick={() => setProblem(null)}>
              <X size={16} />
            </button>
          </div>
        )}
      </div>

      {isConsoleOpen && (
        <PreviewConsole
          entries={entries}
          problem={problem}
          onStartOver={() => setResets((count) => count + 1)}
          onClear={() => setEntries([])}
          onClose={() => setIsConsoleOpen(false)}
        />
      )}
    </div>
  );
}
