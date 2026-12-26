/**
 * Shared motion settings for components. The same values live in design-tokens.css
 * for stylesheets; a test keeps the two in step.
 */

/** Seconds, matching --dur-press … --dur-scene. */
export const DURATION = { press: 0.12, fast: 0.15, base: 0.2, slow: 0.28, scene: 0.48 } as const;

/** Matches --ease-out: quick to respond, soft to settle. */
export const EASE_OUT: [number, number, number, number] = [0.23, 1, 0.32, 1];

const SPRING = { type: "spring", stiffness: 400, damping: 35 } as const;
const STILL = { duration: 0 } as const;

type Reduced = boolean | null;

/** The highlight that slides between tabs, and other small moving parts. */
export const spring = (reduced: Reduced) => (reduced ? STILL : SPRING);

/** A plain timed change, such as a bar filling or a section opening. */
export const timed = (reduced: Reduced, length: keyof typeof DURATION = "base") =>
  reduced ? STILL : { duration: DURATION[length], ease: EASE_OUT };

/** One new item settling into place. */
export const rise = (reduced: Reduced, delay = 0) => ({
  initial: reduced ? (false as const) : { opacity: 0, y: 6 },
  animate: { opacity: 1, y: 0 },
  transition: reduced ? STILL : { duration: DURATION.base, delay, ease: EASE_OUT },
});

/**
 * One piece of text or content replacing another inside <AnimatePresence mode="wait">.
 * The old one leaves quickly so the new one is never kept waiting.
 */
export const swap = (reduced: Reduced) => ({
  initial: reduced ? (false as const) : { opacity: 0, y: 4 },
  animate: { opacity: 1, y: 0, transition: timed(reduced, "fast") },
  exit: { opacity: 0, transition: reduced ? STILL : { duration: 0.08 } },
});
