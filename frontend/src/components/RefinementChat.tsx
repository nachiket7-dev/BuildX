import React, {
  useState,
  useRef,
  useEffect,
  useLayoutEffect,
} from "react";
import { createPortal } from "react-dom";
import {
  ChevronUp,
  Send,
  Sparkles,
} from "./ui/icons";
import { motion } from "framer-motion";
import type { ChatMessage } from "../hooks/useRefinement";
import type { Blueprint } from "../lib/types";
import {
  timelineNodeSlide,
  timelineContainer,
  commandDock as commandDockVariants,
} from "../lib/motion";

interface RefinementChatProps {
  messages: ChatMessage[];
  isRefining: boolean;
  progress?: string | null;
  onSend: (message: string) => void;
  onClear: () => void;
  onStop?: () => void;
  /** Active blueprint for dynamic contextual suggestion chips */
  blueprint?: Blueprint;
  /** Blueprint `<section>` — fixed dock matches this box on scroll / sidebar toggle */
  anchorRef: React.RefObject<HTMLElement>;
  /** Re-sync while app shell margin animates (sidebar open/close) */
  layoutSyncKey?: boolean;
}

function resolveSuggestions(blueprint?: Blueprint): string[] {
  if (
    blueprint?.suggestedRefinements &&
    Array.isArray(blueprint.suggestedRefinements) &&
    blueprint.suggestedRefinements.length > 0
  ) {
    return blueprint.suggestedRefinements;
  }

  const textToMatch =
    `${blueprint?.appName ?? ""} ${blueprint?.title ?? ""} ${blueprint?.category ?? ""} ${blueprint?.description ?? ""}`.toLowerCase();

  // CRM / Sales apps
  if (/crm|sale|lead|deal|customer|pipeline|contact/i.test(textToMatch)) {
    return [
      "Add CSV lead bulk import with validation",
      "Add email thread tracking & webhook sync",
      "Add automated deal stage pipeline transition rules",
      "Add sales performance leaderboard panel",
    ];
  }

  // Health / Medical apps
  if (
    /\b(health(?:care)?|medical|care|clinic|doctor|patient|appointment|pharmacy)\b/i.test(
      textToMatch,
    )
  ) {
    return [
      "Add HIPAA compliance audit logging",
      "Add automated SMS appointment reminders",
      "Add doctor calendar sync & availability slots",
      "Add patient prescription history export",
    ];
  }

  // E-commerce / Store apps
  if (
    /shop|store|e-?commerce|cart|checkout|product|inventory|stripe/i.test(
      textToMatch,
    )
  ) {
    return [
      "Add Stripe payment webhooks with idempotency",
      "Add real-time WebSocket order tracking",
      "Add inventory depletion alert triggers",
      "Add multi-currency checkout support",
    ];
  }

  // Generic / Fallback
  return [
    "Add role-based access control (RBAC) schema",
    "Add Redis caching layer for API endpoints",
    "Add automated database audit trail tables",
    "Add OAuth 2.0 social login support",
  ];
}

const SHELL_TRANSITION_MS = 360;

interface ConversationTurn {
  user: ChatMessage;
  assistant?: ChatMessage;
}

function groupConversationTurns(messages: ChatMessage[]): ConversationTurn[] {
  const turns: ConversationTurn[] = [];
  for (let i = 0; i < messages.length; i++) {
    const msg = messages[i];
    if (msg.role !== "user") continue;
    const next = messages[i + 1];
    turns.push({
      user: msg,
      assistant: next?.role === "assistant" ? next : undefined,
    });
    if (next?.role === "assistant") i++;
  }
  return turns;
}

function useAnchorBounds(
  anchorRef: React.RefObject<HTMLElement>,
  layoutSyncKey?: boolean,
) {
  const [bounds, setBounds] = useState({ left: 0, width: 0 });

  useLayoutEffect(() => {
    const el = anchorRef.current;
    if (!el) return;

    function update() {
      const target = anchorRef.current;
      if (!target) return;
      const rect = target.getBoundingClientRect();
      setBounds({ left: rect.left, width: rect.width });
    }

    update();

    const observer = new ResizeObserver(update);
    observer.observe(el);

    const shell = el.closest(".app-shell__main");
    if (shell) {
      observer.observe(shell);
      shell.addEventListener("transitionend", update);
    }

    window.addEventListener("resize", update);
    window.addEventListener("scroll", update, true);

    return () => {
      observer.disconnect();
      if (shell) shell.removeEventListener("transitionend", update);
      window.removeEventListener("resize", update);
      window.removeEventListener("scroll", update, true);
    };
  }, [anchorRef]);

  useLayoutEffect(() => {
    if (layoutSyncKey === undefined) return;

    const el = anchorRef.current;
    if (!el) return;

    function update() {
      const target = anchorRef.current;
      if (!target) return;
      const rect = target.getBoundingClientRect();
      setBounds({ left: rect.left, width: rect.width });
    }

    update();

    const frameId = requestAnimationFrame(update);
    const timeoutId = window.setTimeout(update, SHELL_TRANSITION_MS);

    return () => {
      cancelAnimationFrame(frameId);
      window.clearTimeout(timeoutId);
    };
  }, [layoutSyncKey, anchorRef]);

  return bounds;
}

export function RefinementChat({
  messages,
  isRefining,
  progress,
  onSend,
  onStop,
  onClear,
  blueprint,
  anchorRef,
  layoutSyncKey,
}: RefinementChatProps) {
  const [isExpanded, setIsExpanded] = useState(false);
  const [input, setInput] = useState("");
  const [mounted, setMounted] = useState(false);

  const inputRef = useRef<HTMLInputElement>(null);
  const messagesEndRef = useRef<HTMLDivElement>(null);

  const dockRef = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const dock = dockRef.current;
    const scroller =
      anchorRef.current?.closest<HTMLElement>(".blueprint-scroll");
    if (!dock || !scroller) return;
    const sync = () => {
      scroller.style.marginBottom = `${dock.getBoundingClientRect().height}px`;
    };
    const observer = new ResizeObserver(sync);
    observer.observe(dock);
    sync();
    return () => {
      observer.disconnect();
      scroller.style.marginBottom = "";
    };
  }, [mounted, anchorRef]);

  const anchorBounds = useAnchorBounds(anchorRef, layoutSyncKey);

  useEffect(() => {
    setMounted(true);
  }, []);

  useEffect(() => {
    if (isRefining) setIsExpanded(true);
  }, [isRefining]);

  useEffect(() => {
    if (messages.length > 0) {
      messagesEndRef.current?.scrollIntoView({ behavior: "smooth" });
    }
  }, [messages, isRefining]);

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!input.trim() || isRefining) return;
    onSend(input.trim());
    setInput("");
  };

  const focusTimerRef = useRef<ReturnType<typeof setTimeout>>();

  useEffect(() => {
    return () => clearTimeout(focusTimerRef.current);
  }, []);

  const handleSuggestion = (suggestionText: string) => {
    if (isRefining) return;
    setInput(suggestionText);
    setIsExpanded(true);
    clearTimeout(focusTimerRef.current);
    focusTimerRef.current = setTimeout(() => inputRef.current?.focus(), 50);
  };

  const suggestions = resolveSuggestions(blueprint);
  const conversationTurns = groupConversationTurns(messages);
  const pendingUserMessage = isRefining
    ? [...messages].reverse().find((m) => m.role === "user")
    : undefined;

  const chatPanel = (
    <motion.div
      variants={commandDockVariants}
      initial="hidden"
      animate="show"
      className={`refine-chat pointer-events-auto bg-bg-surface/95 backdrop-blur-xl border border-default rounded-2xl p-3.5 shadow-2xl relative overflow-hidden transition-all duration-200 ${
        isExpanded
          ? "border-accent/40 ring-1 ring-accent/20"
          : "hover:border-strong"
      }`}
    >
      {/* Dock Bar / Toggle */}
      <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-2.5 bg-black/40 border-b border-white/[0.06]">
        <button
          type="button"
          onClick={() => {
            const next = !isExpanded;
            setIsExpanded(next);
            if (next) {
              clearTimeout(focusTimerRef.current);
              focusTimerRef.current = setTimeout(() => inputRef.current?.focus(), 100);
            }
          }}
          className="flex-1 flex items-center justify-between gap-3 text-left group cursor-pointer border-0 bg-transparent p-0 focus-visible:outline-2 focus-visible:outline-accent rounded-md"
          aria-expanded={isExpanded}
        >
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-7 h-7 rounded-lg bg-accent-muted border border-accent/30 flex items-center justify-center text-accent-hover group-hover:scale-105 transition-transform shrink-0">
              <Sparkles size={14} />
            </div>
            <span className="font-sans text-xs font-semibold text-zinc-200 group-hover:text-white transition-colors truncate">
              Refine this blueprint
            </span>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            {messages.length > 0 && (
              <span className="font-mono text-xs px-2.5 py-0.5 rounded-full bg-accent-muted text-accent-hover border border-accent/30 font-medium tracking-tight">
                {messages.length} message{messages.length !== 1 ? "s" : ""}
              </span>
            )}
            <div className="p-1 rounded-lg hover:bg-white/[0.08] text-zinc-400 group-hover:text-white transition-colors flex items-center justify-center">
              <ChevronUp
                size={15}
                strokeWidth={2}
                className={`transition-transform duration-300 ${isExpanded ? "rotate-180 text-accent-hover" : ""}`}
                aria-hidden
              />
            </div>
          </div>
        </button>

        {!isExpanded && messages.length === 0 && (
          <div className="hidden md:flex items-center gap-1.5 overflow-x-auto">
            {suggestions.slice(0, 2).map((s) => (
              <button
                key={s}
                type="button"
                disabled={isRefining}
                onClick={() => {
                  setIsExpanded(true);
                  handleSuggestion(s);
                }}
                className="px-2.5 py-1 rounded-full text-[11px] bg-white/5 hover:bg-accent-muted border border-white/10 hover:border-accent/40 text-zinc-300 hover:text-white transition-colors whitespace-nowrap"
              >
                {s}
              </button>
            ))}
          </div>
        )}

        {messages.length > 0 && isExpanded && (
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              onClear();
            }}
            className="ml-3 px-2 py-1 text-[11px] font-sans text-zinc-400 hover:text-red-400 hover:bg-red-500/10 rounded transition-colors shrink-0"
            title="Clear chat"
          >
            Clear
          </button>
        )}
      </div>

      {/* Timeline Event Feed */}
      <div
        className={`refine-chat__collapse overflow-hidden transition-all duration-300 ${isExpanded ? "mt-3" : ""}`}
        aria-hidden={!isExpanded}
        ref={(node) => {
          if (node) node.inert = !isExpanded;
        }}
        style={{ maxHeight: isExpanded ? "min(55vh, 440px)" : "0px" }}
      >
        <div
          className={`refine-chat__scroll ${messages.length > 0 ? "refine-chat__scroll--has-history p-4 max-h-[380px]" : "p-2 max-h-none"} overflow-y-auto relative`}
        >
          {messages.length > 0 ? (
            <motion.div
              variants={timelineContainer}
              initial="hidden"
              animate="show"
              className="border-l border-white/10 ml-3 pl-4 space-y-6 font-sans text-xs"
            >
              {conversationTurns.map((turn, turnIndex) => (
                <div
                  key={turn.user.timestamp || turnIndex}
                  className="space-y-4"
                >
                  {/* User Question Node */}
                  <motion.div
                    variants={timelineNodeSlide}
                    className="timeline-entry relative"
                  >
                    <div className="flex items-center gap-2 mb-1.5 text-[11px] text-zinc-400">
                      <span className="font-mono text-[11px] text-accent-hover font-semibold">
                        You
                      </span>
                      <span className="text-zinc-500">•</span>
                      <span>Request #{turnIndex + 1}</span>
                    </div>
                    <div className="p-3.5 rounded-xl bg-accent-muted border border-accent/25 text-zinc-100 leading-relaxed font-sans text-[13px]">
                      {turn.user.content}
                    </div>
                  </motion.div>

                  {/* Assistant Answer Node */}
                  {turn.assistant ? (
                    <motion.div
                      variants={timelineNodeSlide}
                      className="timeline-entry relative"
                    >
                      <div className="text-[11px] text-zinc-400 mb-1.5">BuildX</div>
                      <div className="p-3.5 rounded-xl bg-surface-1 border border-default text-zinc-200 leading-relaxed font-sans text-[13px]">
                        {turn.assistant.content}
                      </div>
                    </motion.div>
                  ) : pendingUserMessage?.timestamp === turn.user.timestamp &&
                    isRefining ? (
                    <motion.div
                      variants={timelineNodeSlide}
                      className="timeline-entry relative"
                    >
                      <div className="p-3 rounded-xl border border-default text-zinc-300" role="status">
                        {progress || 'Refinement in progress. Waiting for the saved result…'}
                      </div>
                    </motion.div>
                  ) : null}
                </div>
              ))}
              <div ref={messagesEndRef} />

              {/* Clearance spacer above sticky composer */}
              <div className="h-8 sm:h-10 w-full pointer-events-none" />
            </motion.div>
          ) : (
            <div className="refine-chat__suggestions p-2.5 space-y-1.5">
              <span className="font-sans text-[11px] uppercase tracking-wider text-zinc-400 font-semibold block select-none">
                TRY SAYING
              </span>
              <div className="flex items-center gap-2 overflow-x-auto custom-scrollbar pb-1 whitespace-nowrap">
                {suggestions.map((s) => (
                  <button
                    key={s}
                    type="button"
                    onClick={() => handleSuggestion(s)}
                    disabled={isRefining}
                    className="bg-white/5 hover:bg-accent-muted border border-default hover:border-accent/40 text-zinc-300 hover:text-white font-sans text-xs px-2.5 py-1.5 rounded-md transition-all shrink-0 cursor-pointer text-left tracking-tight disabled:opacity-40 disabled:cursor-not-allowed"
                  >
                    {s}
                  </button>
                ))}
              </div>
            </div>
          )}
        </div>
      </div>

      {/* Docked Glass Input Bar */}
      {isExpanded && (
        <form
          onSubmit={handleSubmit}
          className="bg-bg/95 border-t border-default pt-3 mt-2 sticky bottom-0 z-10 backdrop-blur-xl"
        >
          <div className="min-h-[40px] flex flex-wrap sm:flex-nowrap items-center gap-2">
            <div className="hidden sm:flex text-xs font-sans px-2.5 py-1 bg-surface-2 border border-default text-zinc-300 rounded-lg shrink-0 items-center gap-1.5 font-medium select-none min-h-[36px] tracking-tight">
              <span
                className={`w-1.5 h-1.5 rounded-full ${isRefining ? "bg-accent animate-pulse" : "bg-accent"}`}
                aria-hidden
              />
              Blueprint refinement
            </div>

            <input
              id="blueprint-refinement-input"
              name="refinementInstructions"
              ref={inputRef}
              type="text"
              aria-label="Refinement instructions"
              value={input}
              onChange={(e) => setInput(e.target.value)}
              disabled={isRefining}
              placeholder={
                isRefining
                  ? progress || "Refining blueprint…"
                  : 'e.g. "Add Stripe payment webhooks with idempotency"'
              }
              maxLength={500}
              className="bg-surface-0 border border-default focus:border-accent/60 text-white font-sans text-xs px-3 py-2 min-h-[36px] rounded-lg flex-1 min-w-[180px] placeholder:text-zinc-400 transition-all"
            />

            {isRefining && onStop && (
              <button
                type="button"
                className="ui-button ui-button--secondary ui-button--sm shrink-0 min-h-[36px]"
                onClick={onStop}
              >
                Stop request
              </button>
            )}
            <motion.button
              whileHover={{ scale: 1.02 }}
              whileTap={{ scale: 0.98 }}
              type="submit"
              disabled={!input.trim() || isRefining}
              className="bg-accent hover:bg-accent-hover text-[#0A0A0B] font-sans text-xs font-semibold px-3.5 py-2 min-h-[36px] rounded-lg transition-all shrink-0 flex items-center justify-center border-0 cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed gap-1.5"
              aria-label={isRefining ? "Refining" : "Send refinement"}
            >
              {isRefining ? (
                <span className="w-3.5 h-3.5 border-2 border-[#0A0A0B]/30 border-t-[#0A0A0B] rounded-full animate-spin" />
              ) : (
                <>
                  <span>Send</span>
                  <Send size={12} />
                </>
              )}
            </motion.button>
          </div>
        </form>
      )}
    </motion.div>
  );

  const fixedDock = mounted
    ? createPortal(
        <div
          ref={dockRef}
          className="refine-chat-dock"
          style={
            anchorBounds.width > 0
              ? { left: anchorBounds.left, width: anchorBounds.width }
              : {
                  left: "50%",
                  transform: "translateX(-50%)",
                  width: "calc(100% - 2rem)",
                  maxWidth: "1024px",
                }
          }
        >
          {chatPanel}
        </div>,
        document.body,
      )
    : null;

  return (
    <>
      {fixedDock}
      <div className="refine-chat-spacer" aria-hidden />
    </>
  );
}
