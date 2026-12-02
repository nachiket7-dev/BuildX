import React, { useRef, useState, useCallback } from "react";

interface SpotlightCardProps extends React.HTMLAttributes<HTMLDivElement> {
  children: React.ReactNode;
  className?: string;
  spotlightColor?: string;
  spotlightSize?: number;
  tiltMax?: number;
  /** When true, inner wrapper fills a fixed-height flex parent (e.g. sandbox console) */
  fillHeight?: boolean;
}

export const SpotlightCard = React.forwardRef<
  HTMLDivElement,
  SpotlightCardProps
>(
  (
    {
      children,
      className = "",
      spotlightColor = "rgba(124, 124, 244, 0.14)",
      spotlightSize = 250,
      tiltMax = 0,
      fillHeight = false,
      style = {},
      ...props
    },
    ref,
  ) => {
    const localRef = useRef<HTMLDivElement>(null);
    const [isFocused, setIsFocused] = useState(false);

    const setRefs = useCallback(
      (node: HTMLDivElement | null) => {
        (localRef as React.MutableRefObject<HTMLDivElement | null>).current = node;
        if (ref) {
          if (typeof ref === "function") {
            ref(node);
          } else {
            (ref as React.MutableRefObject<HTMLDivElement | null>).current = node;
          }
        }
      },
      [ref],
    );

    const handleMouseMove = (e: React.MouseEvent<HTMLDivElement>) => {
      const el = localRef.current;
      if (!el) return;
      const rect = el.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) return;

      const x = e.clientX - rect.left;
      const y = e.clientY - rect.top;
      el.style.setProperty("--spotlight-x", `${x}px`);
      el.style.setProperty("--spotlight-y", `${y}px`);

      if (
        tiltMax > 0 &&
        !window.matchMedia("(prefers-reduced-motion: reduce)").matches &&
        window.matchMedia("(hover: hover) and (pointer: fine)").matches
      ) {
        const centerX = rect.width / 2;
        const centerY = rect.height / 2;
        const rotateY = ((x - centerX) / centerX) * tiltMax;
        const rotateX = -((y - centerY) / centerY) * tiltMax;
        el.style.transform = `perspective(800px) rotateX(${rotateX}deg) rotateY(${rotateY}deg) translateY(-2px)`;
      }
    };

    const handleMouseEnter = () => {
      setIsFocused(true);
      if (localRef.current && tiltMax > 0) {
        localRef.current.style.transition =
          "transform 0.1s ease-out, border-color 0.3s, box-shadow 0.3s";
      }
    };

    const handleMouseLeave = () => {
      setIsFocused(false);
      if (localRef.current) {
        localRef.current.style.transition =
          "transform 0.5s cubic-bezier(0.25, 1, 0.5, 1), border-color 0.3s, box-shadow 0.3s";
        localRef.current.style.transform =
          tiltMax > 0 ? "perspective(800px) rotateX(0deg) rotateY(0deg) translateY(0px)" : "";
      }
    };

    return (
      <div
        ref={setRefs}
        onMouseMove={handleMouseMove}
        onMouseEnter={handleMouseEnter}
        onMouseLeave={handleMouseLeave}
        className={`glass-card relative overflow-hidden border border-white/5 hover:border-white/10 ${className}`}
        style={{
          ...style,
          willChange: tiltMax > 0 ? "transform" : undefined,
        }}
        {...props}
      >
        <div
          className="pointer-events-none absolute inset-0 z-0 transition-opacity duration-300"
          style={{
            opacity: isFocused ? 1 : 0,
            background: `radial-gradient(${spotlightSize}px circle at var(--spotlight-x, 50%) var(--spotlight-y, 50%), ${spotlightColor}, transparent 80%)`,
          }}
        />
        <div
          className={
            fillHeight
              ? "relative z-10 flex h-full min-h-0 w-full flex-1 flex-col"
              : "relative z-10 w-full"
          }
        >
          {children}
        </div>
      </div>
    );
  },
);

SpotlightCard.displayName = "SpotlightCard";
