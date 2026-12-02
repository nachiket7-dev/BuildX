import type { CSSProperties } from "react";

export interface BorderBeamProps {
  className?: string;
  size?: number;
  duration?: number;
  borderWidth?: number;
  colorFrom?: string;
  colorTo?: string;
  delay?: number;
}

/**
 * Traveling luminous perimeter highlight built strictly with Tailwind 3.3 + CSS
 * custom properties and honoring prefers-reduced-motion.
 */
export function BorderBeam({
  className = "",
  size = 240,
  duration = 9,
  borderWidth = 1.5,
  colorFrom = "#7C7CF4",
  colorTo = "#38BDF8",
  delay = 0,
}: BorderBeamProps) {
  const style = {
    "--beam-size": `${size}px`,
    "--beam-duration": `${duration}s`,
    "--beam-delay": `-${delay}s`,
    "--beam-width": `${borderWidth}px`,
    "--beam-from": colorFrom,
    "--beam-to": colorTo,
  } as CSSProperties;

  return (
    <span
      aria-hidden="true"
      className={`bx-border-beam ${className}`}
      style={style}
    >
      <span className="bx-border-beam__spinner" />
    </span>
  );
}
