import { useEffect, useRef, useState, type FormEvent } from "react";
import { motion, useReducedMotion } from "framer-motion";
import type { ChatMessage } from "../hooks/useRefinement";
import { refinements } from "../lib/agentRequests";
import { rise } from "../lib/motion";
import type { Blueprint } from "../lib/types";
import { countLabel } from "../lib/utils";
import { Button } from "./ui/Button";
import { Elapsed } from "./ui/Elapsed";
import { ChevronUp, Send, Sparkles } from "./ui/icons";

interface RefinementChatProps {
  blueprint: Blueprint;
  messages: ChatMessage[];
  isRefining: boolean;
  progress?: string | null;
  onSend: (message: string) => void;
  onClear: () => void;
  onStop?: () => void;
}

interface Turn {
  request: ChatMessage;
  answer?: ChatMessage;
}

function toTurns(messages: ChatMessage[]): Turn[] {
  return messages.flatMap((request, index) => {
    if (request.role !== "user") return [];
    const next = messages[index + 1];
    return [{ request, answer: next?.role === "assistant" ? next : undefined }];
  });
}

/**
 * Asks for a change to the blueprint. The bar has its own place below the page's scroll area, so it
 * never covers anything. It opens upward: ideas while the field is in use, or the changes so far.
 */
export function RefinementChat({ blueprint, messages, isRefining, progress, onSend, onClear, onStop }: RefinementChatProps) {
  const reducedMotion = useReducedMotion();
  const [text, setText] = useState("");
  const [inUse, setInUse] = useState(false);
  const [showTurns, setShowTurns] = useState(false);
  const fieldRef = useRef<HTMLTextAreaElement>(null);
  const listRef = useRef<HTMLOListElement>(null);
  const turns = toTurns(messages);
  const isOpen = turns.length ? showTurns : inUse;

  useEffect(() => {
    if (isRefining) setShowTurns(true);
  }, [isRefining]);

  // Only the list scrolls to its newest entry; the page stays where it is.
  useEffect(() => {
    const list = listRef.current;
    if (list && showTurns) list.scrollTop = list.scrollHeight;
  }, [messages, showTurns]);

  const send = (event?: FormEvent) => {
    event?.preventDefault();
    if (!text.trim() || isRefining) return;
    onSend(text.trim());
    setText("");
  };

  return (
    <section
      className="refine-chat"
      aria-label="Refine this blueprint"
      onFocus={() => setInUse(true)}
      onBlur={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget)) setInUse(false);
      }}
    >
      <div
        className={`refine-chat__collapse ${isOpen ? "refine-chat__collapse--open" : ""}`}
        ref={(node) => {
          if (node) node.inert = !isOpen;
        }}
      >
        <div className="refine-chat__clip">
          {turns.length > 0 ? (
            <>
              <div className="refine-chat__heading">
                <h2>Your requests</h2>
                {!isRefining && (
                  <Button size="sm" variant="ghost" onClick={onClear}>
                    Clear
                  </Button>
                )}
              </div>
              <ol ref={listRef} className="refine-chat__turns custom-scrollbar">
                {turns.map(({ request, answer }, index) => (
                  <motion.li key={request.timestamp || index} {...rise(reducedMotion)}>
                    <p>{request.content}</p>
                    {answer ? (
                      <p className="refine-chat__answer">{answer.content}</p>
                    ) : isRefining && index === turns.length - 1 ? (
                      <div className="refine-chat__answer">
                        <span role="status">{progress || "Working on your change"}</span>{" "}
                        <Elapsed since={request.timestamp} />
                        {!progress && <p>You can leave this page. The change is saved when it is ready.</p>}
                      </div>
                    ) : null}
                  </motion.li>
                ))}
              </ol>
            </>
          ) : (
            <div
              className="refine-chat__ideas"
              role="group"
              aria-label="Ideas for this project"
              // Keeps the field focused, so that the ideas stay open until the click is over.
              onMouseDown={(event) => event.preventDefault()}
            >
              {refinements(blueprint).map(({ label, request }) => (
                <button
                  key={request}
                  type="button"
                  onClick={() => {
                    setText(request);
                    fieldRef.current?.focus({ preventScroll: true });
                  }}
                >
                  {label}
                </button>
              ))}
            </div>
          )}
        </div>
      </div>
      <form className="refine-chat__form" onSubmit={send}>
        <Sparkles size={16} aria-hidden />
        <textarea
          id="blueprint-refinement-input"
          name="refinementInstructions"
          ref={fieldRef}
          rows={1}
          aria-label="Refinement instructions"
          value={text}
          onChange={(event) => setText(event.target.value)}
          onKeyDown={(event) => {
            if (event.key !== "Enter" || event.shiftKey || event.nativeEvent.isComposing) return;
            event.preventDefault();
            send();
          }}
          disabled={isRefining}
          placeholder={isRefining ? progress || "Working on your change…" : "Describe a change to this blueprint"}
          maxLength={500}
        />
        {turns.length > 0 && (
          <button
            type="button"
            className="refine-chat__toggle"
            aria-expanded={showTurns}
            onClick={() => setShowTurns(!showTurns)}
          >
            {countLabel(turns.length, "request")}
            <ChevronUp size={16} aria-hidden />
          </button>
        )}
        {isRefining && onStop && (
          <Button size="sm" onClick={onStop}>
            Stop
          </Button>
        )}
        <button
          type="submit"
          className="refine-chat__send"
          disabled={!text.trim() || isRefining}
          aria-label={isRefining ? "Refining" : "Send refinement"}
        >
          {isRefining ? <span className="ui-spinner" aria-hidden /> : <Send size={16} aria-hidden />}
        </button>
      </form>
    </section>
  );
}
