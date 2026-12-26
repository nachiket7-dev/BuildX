import { useId, useRef } from "react";
import { useInView } from "framer-motion";

export interface AnimatedBeamEdge {
  id: string;
  d: string;
  fromColor?: string;
  toColor?: string;
  delay?: number;
  duration?: number;
  dashed?: boolean;
}

export interface AnimatedBeamProps {
  viewBox?: string;
  className?: string;
  edges: AnimatedBeamEdge[];
}

/**
 * Lightweight SVG Bezier connector layer with animated luminous signal pulses.
 */
export function AnimatedBeam({
  viewBox = "0 0 600 220",
  className = "",
  edges,
}: AnimatedBeamProps) {
  const ref = useRef<SVGSVGElement>(null);
  const inView = useInView(ref);
  const scopeId = useId().replace(/:/g, "");
  return (
    <svg
      ref={ref}
      className={`bx-animated-beam ${className}`}
      viewBox={viewBox}
      preserveAspectRatio="none"
      aria-hidden="true"
    >
      <defs>
        {edges.map((edge) => {
          const gradId = `bx-beam-grad-${scopeId}-${edge.id}`;
          return (
            <linearGradient
              key={gradId}
              id={gradId}
              x1="0%"
              y1="0%"
              x2="100%"
              y2="0%"
            >
              <stop
                offset="0%"
                stopColor={edge.fromColor ?? "rgba(124, 124, 244, 0.15)"}
              />
              <stop
                offset="50%"
                stopColor={edge.toColor ?? "rgba(167, 139, 250, 0.95)"}
              />
              <stop
                offset="100%"
                stopColor={edge.fromColor ?? "rgba(56, 189, 248, 0.15)"}
              />
            </linearGradient>
          );
        })}
      </defs>
      {edges.map((edge) => (
        <g key={edge.id}>
          <path
            d={edge.d}
            fill="none"
            stroke="rgba(124, 124, 244, 0.24)"
            strokeWidth="1.5"
            strokeDasharray={edge.dashed ? "4 4" : undefined}
          />
          <path
            d={edge.d}
            fill="none"
            stroke={`url(#bx-beam-grad-${scopeId}-${edge.id})`}
            strokeWidth="2.2"
            strokeLinecap="round"
            className="bx-animated-beam__pulse"
            style={{
              animationDuration: `${edge.duration ?? 2.8}s`,
              animationDelay: `${edge.delay ?? 0}s`,
              animationPlayState: inView ? "running" : "paused",
            }}
          />
        </g>
      ))}
    </svg>
  );
}
