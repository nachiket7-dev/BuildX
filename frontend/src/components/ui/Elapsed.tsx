import { useEffect, useState } from "react";

function useSeconds(): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, []);
  return now;
}

const clock = (ms: number) => {
  const seconds = Math.max(0, Math.floor(ms / 1000));
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;
};

/** A clock that counts up from `since`. Screen readers skip it, so it is not read out every second. */
export function Elapsed({ since }: { since: number }) {
  const now = useSeconds();
  return <span className="elapsed" aria-hidden="true">{clock(now - since)}</span>;
}

/** Counts down to `until`, and is gone after that. */
export function Countdown({ until, label, className }: { until: number; label: string; className?: string }) {
  const now = useSeconds();
  if (now >= until) return null;
  return (
    <span className={className}>
      {label} <span className="elapsed">{clock(until - now)}</span>
    </span>
  );
}
