/**
 * The server is put to sleep when nobody uses it, and then takes up to a minute to answer its first
 * request. It is asked for a sign of life when the app opens and when someone returns after a break:
 * that starts it as early as possible, and lets the app say what a page is waiting for.
 */
export type ServerState = 'ready' | 'starting' | 'unreachable';

const BASE_URL = import.meta.env.VITE_API_URL ?? '';
/** An awake server answers well within this time. */
const NOTICE_AFTER_MS = 3_000;
const GIVE_UP_AFTER_MS = 90_000;
/** The host waits 15 minutes for a request before it puts the server to sleep. */
const MAY_SLEEP_AFTER_MS = 10 * 60_000;

let state: ServerState = 'ready';
let lastAnswer = 0;
let asking = false;
const listeners = new Set<() => void>();

function setState(next: ServerState): void {
  if (next === state) return;
  state = next;
  listeners.forEach((listener) => listener());
}

export const serverState = (): ServerState => state;

export function onServerState(listener: () => void): () => void {
  listeners.add(listener);
  return () => void listeners.delete(listener);
}

/** Asks until the server answers. Any answer counts, also one about a problem of its own. */
export async function wakeServer({ noticeMs = NOTICE_AFTER_MS, giveUpMs = GIVE_UP_AFTER_MS, pauseMs = 2_000 } = {}): Promise<void> {
  if (asking) return;
  asking = true;
  if (state === 'unreachable') setState('starting');
  const notice = setTimeout(() => setState('starting'), noticeMs);
  const giveUpAt = Date.now() + giveUpMs;
  let answered = false;
  for (let left = giveUpMs; !answered && left > 0; left = giveUpAt - Date.now()) {
    answered = await fetch(`${BASE_URL}/health`, {
      cache: 'no-store',
      signal: AbortSignal.timeout(left),
    }).then(() => true, () => false);
    if (!answered) await new Promise((resolve) => setTimeout(resolve, pauseMs));
  }
  clearTimeout(notice);
  asking = false;
  if (answered) lastAnswer = Date.now();
  setState(answered ? 'ready' : 'unreachable');
}

/** Wakes the server now and whenever someone comes back to a page that was left alone. */
export function watchServer(): () => void {
  const onReturn = () => {
    if (document.visibilityState === 'visible' && Date.now() - lastAnswer > MAY_SLEEP_AFTER_MS) void wakeServer();
  };
  const signs = ['visibilitychange', 'pointerdown', 'keydown'] as const;
  signs.forEach((sign) => document.addEventListener(sign, onReturn, { passive: true }));
  onReturn();
  return () => signs.forEach((sign) => document.removeEventListener(sign, onReturn));
}
