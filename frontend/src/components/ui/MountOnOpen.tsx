import { Suspense, useRef, type ReactNode } from "react";

/**
 * Leaves a lazy dialog or drawer out of the page until it is first opened.
 * It stays mounted afterwards, so closing still animates.
 */
export function MountOnOpen({ open, children }: { open: boolean; children: ReactNode }) {
  const opened = useRef(open);
  if (open) opened.current = true;
  return opened.current ? <Suspense fallback={null}>{children}</Suspense> : null;
}
