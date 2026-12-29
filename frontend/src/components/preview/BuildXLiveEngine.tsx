import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { RuntimeErrorPayload } from '../../context/VFSContext';
import { Loader2 } from '../ui/icons';
import type { Choice } from './frame/inspect';
import { addressesOfCopies, addressesOfIcons } from './frame/libraries';
import { isWholeApp } from './frame/server';
import { tailwindAddress } from './frame/styles';

type Files = Record<string, string>;

export interface ConsoleEntry {
  kind: 'log' | 'info' | 'warn' | 'error' | 'net';
  args: string;
  ts: number;
}

interface BuildXLiveEngineProps {
  files: Files;
  /** The server half of an app made from the same plan, for projects that show none of their own. */
  server?: Files | null;
  appName?: string;
  /** The page of the app to go to. */
  address?: string;
  onMove?: (address: string) => void;
  onErrorStateChange?: (error: RuntimeErrorPayload | null) => void;
  onConsoleMessage?: (entry: ConsoleEntry) => void;
  /** Called with what a person clicked on in the app while they were looking for its code. */
  onChoose?: (choice: Choice) => void;
  isInspecting?: boolean;
  isVisible?: boolean;
  resetNonce?: number;
}

// ─── Files ─────────────────────────────────────────────────

const SERVER_HALF = /^backend\/(?:src\/.+\.ts|examples\.json)$/;
const NOT_NEEDED = /(?:^|\/)(?:preview\.html|\.env[^/]*)$|\.(?:sql|prisma|md)$/;

/**
 * The files of a project as the frame gets them: those of the website from its own folder, and the
 * server half if the two were written for each other.
 */
export function filesForFrame(files: Files, server?: Files | null): Files {
  const isWhole = isWholeApp(files);
  const shown = Object.entries(files).flatMap(([path, content]): [string, string][] => {
    if (NOT_NEEDED.test(path) || (path.startsWith('backend/') && !(isWhole && SERVER_HALF.test(path)))) return [];
    return [[path.replace(/^(?:\/|frontend\/)/, ''), content]];
  });
  return { ...Object.fromEntries(shown), ...(isWhole ? {} : server) };
}

/** The workspace file behind a path that the frame reports. */
export function workspacePath(path: string, files: Files): string {
  return [`frontend/${path}`, path].find((candidate) => candidate in files) ?? path;
}

const LIGHT_SURFACE = /\bbg-(?:white|(?:stone|neutral|slate|zinc|gray)-(?:50|100)|amber-50)(?![/\w-])/;
const DARK_SURFACE = /\bbg-(?:(?:zinc|slate|neutral|gray|stone)-9[05]0|black|\[#0[\da-f]{5}\])(?![/\w-])/i;

/** Whether an app is light. New ones say it next to their colours, and older ones by the look of their first page. */
export function isLightApp(files: Files): boolean {
  const scheme = /color-scheme:\s*(light|dark)\s*;/.exec(files['src/index.css'] ?? files['src/app/globals.css'] ?? '')?.[1];
  if (scheme) return scheme === 'light';
  const first = Object.entries(files).find(([path]) => /(?:^|\/)(?:App|app\/page)\.[jt]sx$/.test(path))?.[1] ?? '';
  const outer = /return\s*\(\s*<[^>]+className=["'{`]+([^"'`]*)/.exec(first)?.[1] ?? '';
  if (DARK_SURFACE.test(outer)) return false;
  return LIGHT_SURFACE.test(outer) || (LIGHT_SURFACE.test(first) && !DARK_SURFACE.test(first));
}

// ─── The page in the frame ─────────────────────────────────

const inScript = (value: unknown) => JSON.stringify(value).replace(/</g, '\\u003c');
const inText = (value: string) => value.replace(/[&<>"']/g, (sign) => `&#${sign.charCodeAt(0)};`);

const NOT_STARTED = {
  title: 'Preview could not start',
  message: 'The preview could not load what it needs. Check your internet connection, then reload the preview.',
  notStarted: true,
};

interface PageOptions { appName?: string; isLight?: boolean; standIn?: boolean; address?: string; origin?: string }

/** What runs in it is in the folder "frame". This only loads that, and hands over the project. */
export function pageForFrame(files: Files, { appName = 'App', isLight = false, standIn = false, address, origin = '' }: PageOptions = {}): string {
  const runtime = `${origin}/preview-runtime`;
  // With `crossorigin` the browser passes on the details of an error. The frame has no origin of its
  // own, so even our own files need the permission that it asks for.
  const script = (name: string) => `<script crossorigin="anonymous" src="${runtime}/${name}"></script>`;
  const usesIcons = Object.entries(files).some(([path, content]) => /\.[jt]sx?$/.test(path) && content.includes('lucide-react'));
  const icons = addressesOfIcons(/"lucide-react"\s*:\s*"([^"]+)"/.exec(files['package.json'] ?? '')?.[1])[0];
  return `<!DOCTYPE html>
<html lang="en"${isLight ? '' : ' class="dark"'}>
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>${inText(appName)}</title>
  <script type="importmap">${inScript({ imports: addressesOfCopies(origin) })}</script>
  <link rel="preload" as="script" href="${inText(tailwindAddress(files))}" />
  ${usesIcons ? `<link rel="preload" as="script" crossorigin="anonymous" href="${inText(icons)}" />` : ''}
  <style>
    html { overflow-x: clip; font-family: ui-sans-serif, system-ui, -apple-system, "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif; }
    body { margin: 0; min-height: 100vh; overflow-x: clip; background-color: ${isLight ? '#fafaf9' : '#0A0A0B'}; color: ${isLight ? '#1c1917' : '#f8fafc'}; }
    ::-webkit-scrollbar { width: 6px; height: 6px; }
    ::-webkit-scrollbar-thumb { background: #8886; border-radius: 4px; }
  </style>
  ${script('react.production.min.js')}
  ${script('react-dom.production.min.js')}
  ${script('frame.js')}
</head>
<body>
  <div id="project-styles" hidden></div>
  <div id="root"></div>
  <script type="application/json" id="project">${inScript({ files, standIn, address })}</script>
  <script>
    if (window.BuildXFrame) BuildXFrame.start(JSON.parse(document.getElementById('project').textContent));
    else {
      document.getElementById('root').textContent = ${inScript(NOT_STARTED.message)};
      window.parent.postMessage({ type: 'BUILDX_SANDBOX_ERROR', error: ${inScript(NOT_STARTED)} }, '*');
    }
  </script>
</body>
</html>`;
}

// ─── The preview ───────────────────────────────────────────

export function BuildXLiveEngine({
  files,
  server,
  appName = 'Your app',
  address,
  onMove,
  onErrorStateChange,
  onConsoleMessage,
  onChoose,
  isInspecting = false,
  isVisible = true,
  resetNonce = 0,
}: BuildXLiveEngineProps) {
  const frameRef = useRef<HTMLIFrameElement>(null);
  const [isStarting, setIsStarting] = useState(true);
  const [settledFiles, setSettledFiles] = useState(files);
  const latest = useRef({ files, isInspecting, address });
  latest.current = { files, isInspecting, address };

  // Waits for a pause in the changes, and for someone to look.
  useEffect(() => {
    if (!isVisible) return;
    const timer = setTimeout(() => setSettledFiles(files), 250);
    return () => clearTimeout(timer);
  }, [files, isVisible]);

  const project = useMemo(
    () => ({ files: filesForFrame(settledFiles, server), standIn: Boolean(server) && !isWholeApp(settledFiles) }),
    [settledFiles, server],
  );
  const isLight = useMemo(() => isLightApp(project.files), [project]);
  const latestProject = useRef(project);
  latestProject.current = project;

  // A new page is only made for another app. Changes of this one go to the page that is there.
  const page = useMemo(
    () => pageForFrame(latestProject.current.files, {
      appName, isLight, standIn: latestProject.current.standIn, address: latest.current.address, origin: window.location.origin,
    }),
    [appName, isLight],
  );

  const send = useCallback((type: string, content: object = {}) => {
    frameRef.current?.contentWindow?.postMessage({ type, ...content }, '*');
  }, []);

  // The page holds the files that it was made with. It can take later ones from its first sign of
  // life, whether the app then runs or stops with an error.
  const sentProject = useRef<typeof project>();
  const isReady = useRef(false);
  const sendChanges = useCallback(() => {
    if (!isReady.current || sentProject.current === latestProject.current) return;
    sentProject.current = latestProject.current;
    send('BUILDX_UPDATE_FILES', latestProject.current);
  }, [send]);

  useEffect(() => {
    setIsStarting(true);
    isReady.current = false;
    sentProject.current = latestProject.current;
  }, [page]);

  useEffect(sendChanges, [project, sendChanges]);

  const handleReady = useCallback(() => {
    setIsStarting(false);
    if (!isReady.current) send('BUILDX_SET_INSPECT_MODE', { active: latest.current.isInspecting });
    isReady.current = true;
    sendChanges();
  }, [send, sendChanges]);

  useEffect(() => send('BUILDX_SET_INSPECT_MODE', { active: isInspecting }), [isInspecting, send]);

  useEffect(() => {
    if (address) send('BUILDX_GO_TO', { address });
  }, [address, send]);

  useEffect(() => {
    if (resetNonce) send('BUILDX_RESET_MOCK_DB');
  }, [resetNonce, send]);

  useEffect(() => {
    const handleMessage = ({ data, source }: MessageEvent) => {
      if (!data?.type || !frameRef.current || source !== frameRef.current.contentWindow) return;
      if (data.type === 'BUILDX_SANDBOX_ERROR' && data.error) {
        const { path } = data.error as RuntimeErrorPayload;
        onErrorStateChange?.({ ...data.error, path: path && workspacePath(path, latest.current.files) });
        handleReady();
      } else if (data.type === 'BUILDX_PREVIEW_MOUNTED') {
        onErrorStateChange?.(null);
        handleReady();
      } else if (data.type === 'BUILDX_PREVIEW_CONSOLE' && data.entry) {
        onConsoleMessage?.(data.entry as ConsoleEntry);
      } else if (data.type === 'BUILDX_PREVIEW_PLACE') onMove?.(String(data.address));
      else if (data.type === 'BUILDX_PREVIEW_CHOICE' && data.choice) {
        const choice = data.choice as Choice;
        onChoose?.({ ...choice, path: choice.path && workspacePath(choice.path, latest.current.files) });
      }
    };
    window.addEventListener('message', handleMessage);
    return () => window.removeEventListener('message', handleMessage);
  }, [onErrorStateChange, onConsoleMessage, onMove, onChoose, handleReady]);

  const surface = isLight ? 'bg-stone-50 text-stone-600' : 'bg-zinc-950 text-zinc-300';
  return (
    <div className={`relative w-full h-full min-h-0 ${surface} flex flex-col overflow-hidden`}>
      {/* No allow-same-origin: combined with allow-scripts it lets framed content remove its own
          sandbox, and this frame runs AI-generated code while the JWT sits in localStorage. The two
          sides only exchange messages, so an opaque origin costs nothing. */}
      <iframe
        ref={frameRef}
        srcDoc={page}
        title={appName}
        sandbox="allow-scripts allow-forms allow-popups allow-modals"
        className="w-full h-full flex-1 border-0 bg-inherit"
      />
      <div
        aria-hidden={!isStarting}
        className={`absolute inset-0 ${surface} flex flex-col items-center justify-center gap-3 z-10 pointer-events-none transition-opacity duration-200 ${
          isStarting ? 'opacity-100' : 'opacity-0'
        }`}
      >
        <Loader2 size={24} className="text-accent-hover animate-spin" aria-hidden />
        <span className="text-xs">Starting the app…</span>
      </div>
    </div>
  );
}
