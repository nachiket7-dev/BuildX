import { useEffect, useState } from "react";

/** Longer than --dur-press, the time a dialog takes to close. */
const CLOSE_MS = 200;

/**
 * Keeps an on-demand dialog mounted just long enough to animate closed,
 * then lets it unmount so it starts fresh next time.
 */
export function useLinger(open: boolean) {
  const [kept, setKept] = useState(open);
  useEffect(() => {
    if (open) {
      setKept(true);
      return;
    }
    const timer = window.setTimeout(() => setKept(false), CLOSE_MS);
    return () => window.clearTimeout(timer);
  }, [open]);
  return open || kept;
}
