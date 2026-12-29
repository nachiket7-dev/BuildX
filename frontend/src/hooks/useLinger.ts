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
    // A busy browser draws late, so the time counts from the first frame of the animation.
    let timer = 0;
    let frame = requestAnimationFrame(() => {
      frame = requestAnimationFrame(() => {
        timer = window.setTimeout(() => setKept(false), CLOSE_MS);
      });
    });
    return () => {
      cancelAnimationFrame(frame);
      window.clearTimeout(timer);
    };
  }, [open]);
  return open || kept;
}
