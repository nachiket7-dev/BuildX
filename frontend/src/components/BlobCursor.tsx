import { useEffect, useRef } from 'react';

interface BlobCursorProps {
  color?: string;
  size?: number;
  opacity?: number;
}

export function BlobCursor({
  color = 'rgba(124, 124, 244, 0.28)',
  size = 300,
  opacity = 0.28,
}: BlobCursorProps) {
  const blobRef = useRef<HTMLDivElement>(null);
  const innerRef = useRef<HTMLDivElement>(null);
  const pos = useRef({ x: -500, y: -500 });
  const innerPos = useRef({ x: -500, y: -500 });
  const target = useRef({ x: -500, y: -500 });
  const raf = useRef<number>(0);

  useEffect(() => {
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      return;
    }

    let running = false;

    const tick = () => {
      raf.current = 0;
      if (document.hidden) {
        running = false;
        return;
      }

      const dx = target.current.x - pos.current.x;
      const dy = target.current.y - pos.current.y;
      const ix = target.current.x - innerPos.current.x;
      const iy = target.current.y - innerPos.current.y;

      pos.current.x += dx * 0.08;
      pos.current.y += dy * 0.08;
      innerPos.current.x += ix * 0.16;
      innerPos.current.y += iy * 0.16;

      if (blobRef.current) {
        blobRef.current.style.transform = `translate(${pos.current.x - size / 2}px, ${pos.current.y - size / 2}px)`;
      }
      if (innerRef.current) {
        const innerSize = size * 0.35;
        innerRef.current.style.transform = `translate(${innerPos.current.x - innerSize / 2}px, ${innerPos.current.y - innerSize / 2}px)`;
      }

      const settled =
        Math.abs(dx) < 0.25 &&
        Math.abs(dy) < 0.25 &&
        Math.abs(ix) < 0.25 &&
        Math.abs(iy) < 0.25;
      if (!settled) {
        raf.current = requestAnimationFrame(tick);
      } else {
        running = false;
      }
    };

    const startLoop = () => {
      if (!running && !document.hidden) {
        running = true;
        raf.current = requestAnimationFrame(tick);
      }
    };

    const handleMouseMove = (e: MouseEvent) => {
      target.current.x = e.clientX;
      target.current.y = e.clientY;
      startLoop();
    };

    const handleMouseLeave = () => {
      target.current.x = -500;
      target.current.y = -500;
      startLoop();
    };

    window.addEventListener('mousemove', handleMouseMove, { passive: true });
    document.addEventListener('mouseleave', handleMouseLeave);

    return () => {
      window.removeEventListener('mousemove', handleMouseMove);
      document.removeEventListener('mouseleave', handleMouseLeave);
      cancelAnimationFrame(raf.current);
    };
  }, [size]);

  const innerSize = size * 0.35;

  return (
    <>
      {/* Outer soft glow */}
      <div
        ref={blobRef}
        aria-hidden
        className="fixed top-0 left-0 pointer-events-none"
        style={{
          width: size,
          height: size,
          borderRadius: '50%',
          background: `radial-gradient(circle, ${color} 0%, transparent 70%)`,
          opacity,
          filter: 'blur(25px)',
          zIndex: 3,
          transform: 'translate(-500px, -500px)',
          willChange: 'transform',
        }}
      />
      {/* Inner bright core */}
      <div
        ref={innerRef}
        aria-hidden
        className="fixed top-0 left-0 pointer-events-none"
        style={{
          width: innerSize,
          height: innerSize,
          borderRadius: '50%',
          background: 'radial-gradient(circle, rgba(143, 143, 247, 0.24) 0%, transparent 70%)',
          opacity: opacity * 1.2,
          filter: 'blur(15px)',
          zIndex: 3,
          transform: 'translate(-500px, -500px)',
          willChange: 'transform',
        }}
      />
    </>
  );
}
