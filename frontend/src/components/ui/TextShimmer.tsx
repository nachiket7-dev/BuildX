import type { ReactNode } from "react";

export interface TextShimmerProps {
  children: ReactNode;
  active?: boolean;
  className?: string;
}

/**
 * Linear-grade shimmering text treatment for active AI / streaming states.
 * Falls back cleanly to static text under prefers-reduced-motion or when inactive.
 */
export function TextShimmer({
  children,
  active = true,
  className = "",
}: TextShimmerProps) {
  return (
    <span
      className={`bx-text-shimmer ${active ? "bx-text-shimmer--active" : ""} ${className}`}
    >
      {children}
    </span>
  );
}
