import { useId } from "react";
import { motion, useReducedMotion } from "framer-motion";
import { TABS } from "../lib/utils";
import type { TabId } from "../lib/types";
import {
  Activity,
  CheckSquare,
  Database,
  GitMerge,
  Layout,
  Network,
  ShieldCheck,
  Sparkles,
  Terminal,
  TrendingUp,
} from "./ui/icons";

const TAB_ICONS: Record<TabId, typeof Sparkles> = {
  features: Sparkles,
  plan: CheckSquare,
  schema: Database,
  api: Terminal,
  security: ShieldCheck,
  health: Activity,
  ui: Layout,
  architecture: Network,
  diagrams: GitMerge,
  effort: TrendingUp,
};

export function TabBar({
  activeTab,
  onChange,
  counts,
}: {
  activeTab: TabId;
  onChange: (tab: TabId) => void;
  counts?: Partial<Record<TabId, number>>;
}) {
  const instance = useId();
  const reducedMotion = useReducedMotion();
  return (
    <div
      className="blueprint-tabbar"
      role="tablist"
      aria-label="Blueprint sections"
    >
      {TABS.map(({ id, label }, index) => {
        const count = counts?.[id];
        const Icon = TAB_ICONS[id] || Sparkles;
        return (
          <button
            key={id}
            id={`blueprint-tab-${id}`}
            type="button"
            role="tab"
            aria-controls="blueprint-content"
            aria-selected={activeTab === id}
            tabIndex={activeTab === id ? 0 : -1}
            onClick={() => onChange(id)}
            onKeyDown={(event) => {
              if (!["ArrowLeft", "ArrowRight", "Home", "End"].includes(event.key))
                return;
              event.preventDefault();
              const next =
                event.key === "Home"
                  ? 0
                  : event.key === "End"
                    ? TABS.length - 1
                    : (index +
                        (event.key === "ArrowRight" ? 1 : -1) +
                        TABS.length) %
                      TABS.length;
              onChange(TABS[next].id);
              (
                event.currentTarget.parentElement?.children[
                  next
                ] as HTMLButtonElement
              )?.focus();
            }}
          >
            {activeTab === id && (
              <motion.i
                className="blueprint-tab-pill"
                layoutId={`blueprint-tab-${instance}`}
                transition={
                  reducedMotion
                    ? { duration: 0 }
                    : { type: "spring", stiffness: 400, damping: 35 }
                }
              />
            )}
            <span>
              <Icon size={12} aria-hidden />
              {label}
              {typeof count === "number" && count > 0 && (
                <em className="blueprint-tab-count">{count}</em>
              )}
            </span>
          </button>
        );
      })}
    </div>
  );
}
