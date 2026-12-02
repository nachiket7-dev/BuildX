import { useId, type ReactNode } from "react";
import { motion, useReducedMotion } from "framer-motion";
import { cn } from "../../lib/utils";
export interface SegmentedOption<T extends string> {
  value: T;
  label: ReactNode;
  icon?: ReactNode;
  disabled?: boolean;
}
export function SegmentedControl<T extends string>({
  options,
  value,
  onChange,
  className,
  ariaLabel,
  disabled = false,
  fullWidth = false,
}: {
  options: readonly SegmentedOption<T>[];
  value: T;
  onChange: (value: T) => void;
  className?: string;
  ariaLabel?: string;
  disabled?: boolean;
  fullWidth?: boolean;
}) {
  const id = useId();
  const reduceMotion = useReducedMotion();
  return (
    <div
      role="radiogroup"
      aria-label={ariaLabel}
      className={cn(
        "ui-segmented",
        fullWidth && "ui-segmented--stretch",
        className,
      )}
    >
      {options.map((opt) => (
        <button
          key={opt.value}
          type="button"
          role="radio"
          aria-checked={value === opt.value}
          disabled={disabled || opt.disabled}
          tabIndex={value === opt.value ? 0 : -1}
          className="ui-segment"
          onClick={() => onChange(opt.value)}
          onKeyDown={(event) => {
            if (
              ![
                "ArrowLeft",
                "ArrowRight",
                "ArrowUp",
                "ArrowDown",
                "Home",
                "End",
              ].includes(event.key)
            )
              return;
            event.preventDefault();
            const enabled = options.filter((o) => !(disabled || o.disabled));
            if (!enabled.length) return;
            const index = enabled.findIndex((option) => option.value === value);
            const currentIdx = index === -1 ? 0 : index;
            const nextOpt =
              event.key === "Home"
                ? enabled[0]
                : event.key === "End"
                  ? enabled[enabled.length - 1]
                  : enabled[
                      (currentIdx +
                        (["ArrowRight", "ArrowDown"].includes(event.key)
                          ? 1
                          : -1) +
                        enabled.length) %
                        enabled.length
                    ];
            onChange(nextOpt.value);
            const btnIndex = options.findIndex((o) => o.value === nextOpt.value);
            (
              event.currentTarget.parentElement?.children[
                btnIndex
              ] as HTMLButtonElement
            )?.focus();
          }}
        >
          {value === opt.value && (
            <motion.span
              className="ui-segment-pill"
              layoutId={`segment-${id}`}
              transition={
                reduceMotion
                  ? { duration: 0 }
                  : { type: "spring", stiffness: 380, damping: 32 }
              }
            />
          )}
          <span className="ui-segment-label">
            {opt.icon}
            {opt.label}
          </span>
        </button>
      ))}
    </div>
  );
}
