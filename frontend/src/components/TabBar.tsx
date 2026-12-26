import { useEffect, useId, useLayoutEffect, useRef } from "react";
import { motion, useReducedMotion } from "framer-motion";
import { spring } from "../lib/motion";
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
  const listRef = useRef<HTMLDivElement>(null);

  // Fade whichever edge has more tabs behind it, so hidden sections stay discoverable.
  useEffect(() => {
    const list = listRef.current;
    if (!list) return;
    const update = () => {
      const max = list.scrollWidth - list.clientWidth;
      list.toggleAttribute("data-more-start", list.scrollLeft > 1);
      list.toggleAttribute("data-more-end", list.scrollLeft < max - 1);
    };
    update();
    list.addEventListener("scroll", update, { passive: true });
    const observer = new ResizeObserver(update);
    observer.observe(list);
    for (const tab of list.children) observer.observe(tab);
    return () => {
      list.removeEventListener("scroll", update);
      observer.disconnect();
    };
  }, []);

  // Tabs can change from links inside a panel; scroll only the bar, never the page.
  useLayoutEffect(() => {
    const list = listRef.current;
    const tab = list?.querySelector<HTMLElement>('[aria-selected="true"]');
    if (!list || !tab) return;
    const margin = 32;
    const listBox = list.getBoundingClientRect();
    const tabBox = tab.getBoundingClientRect();
    const before = tabBox.left - listBox.left - margin;
    const after = tabBox.right - listBox.right + margin;
    if (before < 0) list.scrollLeft += before;
    else if (after > 0) list.scrollLeft += after;
  }, [activeTab]);

  return (
    <div
      ref={listRef}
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
                transition={spring(reducedMotion)}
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
