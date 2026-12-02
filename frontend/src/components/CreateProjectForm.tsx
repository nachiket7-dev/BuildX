import { useState, useEffect, useRef, type FormEvent, type MouseEvent } from "react";
import { useReducedMotion } from "framer-motion";
import { ArrowUpRight, Layers, Check } from "./ui/icons";
import { ModelSelectorPill } from "./ModelSelectorPill";
import { useNavigate, useSearchParams } from "react-router-dom";
import { EXAMPLE_IDEAS } from "../lib/utils";
import type { StackSpec } from "../lib/types";
import { useAuth } from "../hooks/useAuth";
import { Button } from "./ui/Button";
import { Modal } from "./ui/Modal";
import { StudioBlueprint, STACK_LABELS } from "./StudioBlueprint";
import { SegmentedControl } from "./ui/SegmentedControl";
const DRAFT_KEY = "buildx_create_draft";
const defaults: StackSpec = {
  framework: "next",
  db: "postgres",
  auth: "clerk",
};
function readDraft(): { idea: string; stack: StackSpec } {
  try {
    const d = JSON.parse(sessionStorage.getItem(DRAFT_KEY) || "{}");
    return {
      idea: typeof d.idea === "string" ? d.idea : "",
      stack: {
        framework: ["next", "express", "fastify"].includes(d.stack?.framework)
          ? d.stack.framework
          : defaults.framework,
        db: ["postgres", "supabase", "mongo"].includes(d.stack?.db)
          ? d.stack.db
          : defaults.db,
        auth: ["jwt", "clerk", "nextauth"].includes(d.stack?.auth)
          ? d.stack.auth
          : defaults.auth,
      },
    };
  } catch {
    return { idea: "", stack: defaults };
  }
}
export function CreateProjectForm({
  onGenerate,
  isLoading,
}: {
  onGenerate: (idea: string, stack?: StackSpec) => void;
  isLoading: boolean;
}) {
  const [searchParams, setSearchParams] = useSearchParams();
  const [draft, setDraft] = useState(readDraft);
  const [configuring, setConfiguring] = useState(false);
  const [submitted, setSubmitted] = useState(false);
  const reducedMotion = useReducedMotion();
  const lock = useRef(false);
  const ideaInput = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    const templateIdea = searchParams.get("idea");
    if (!templateIdea) return;
    setDraft((prev) => ({ ...prev, idea: templateIdea }));
    setSearchParams((prev) => {
      const next = new URLSearchParams(prev);
      next.delete("idea");
      return next;
    }, { replace: true });
  }, [searchParams, setSearchParams]);

  const stackPresets: { label: string; stack: StackSpec }[] = [
    { label: "Full-Stack SaaS", stack: { framework: "next", db: "postgres", auth: "clerk" } },
    { label: "Supabase Studio", stack: { framework: "next", db: "supabase", auth: "nextauth" } },
    { label: "Fastify API", stack: { framework: "fastify", db: "postgres", auth: "jwt" } },
    { label: "Express + Mongo", stack: { framework: "express", db: "mongo", auth: "jwt" } },
  ];

  const updateExampleSpot = (e: MouseEvent<HTMLButtonElement>) => {
    if (reducedMotion) return;
    const rect = e.currentTarget.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return;
    e.currentTarget.style.setProperty("--card-spot-x", `${e.clientX - rect.left}px`);
    e.currentTarget.style.setProperty("--card-spot-y", `${e.clientY - rect.top}px`);
    e.currentTarget.style.setProperty("--card-spot-opacity", "1");
  };
  useEffect(() => {
    const input = ideaInput.current;
    if (!input) return;
    const resize = () => {
      input.style.height = "auto";
      input.style.height = `${Math.min(240, Math.max(96, input.scrollHeight))}px`;
    };
    resize();
    let width = input.clientWidth;
    let frame = 0;
    const observer = new ResizeObserver(() => {
      if (input.clientWidth === width) return;
      width = input.clientWidth;
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(resize);
    });
    observer.observe(input);
    return () => {
      observer.disconnect();
      cancelAnimationFrame(frame);
    };
  }, [draft.idea]);
  const { user, authReady, sessionError, retrySession } = useAuth();
  const navigate = useNavigate();
  useEffect(() => {
    try {
      sessionStorage.setItem(DRAFT_KEY, JSON.stringify(draft));
    } catch {
      /* Storage can be unavailable in private sessions. */
    }
  }, [draft]);
  useEffect(() => {
    if (!isLoading) lock.current = false;
  }, [isLoading]);
  function submit(event: FormEvent) {
    event.preventDefault();
    setSubmitted(true);
    if (draft.idea.trim().length < 10 || isLoading || lock.current) return;
    if (!user) {
      navigate("/login", { state: { from: "/create" } });
      return;
    }
    if (!authReady) return;
    lock.current = true;
    onGenerate(draft.idea.trim(), draft.stack);
  }
  const invalid = submitted && draft.idea.trim().length < 10;
  return (
    <section className="creation-studio">
      <div className="studio-intro">
        <div className="studio-writing">
          <p className="studio-eyebrow">
            <span aria-hidden="true" /> THE ARCHITECTURE STUDIO
          </p>
          <h1>
            It starts
            <br />
            <em>with an idea.</em>
          </h1>
          <p className="studio-description">
            Give your next big idea a solid foundation.
            <br className="studio-desktop-break" /> Turn what’s in your head
            into a connected blueprint.
          </p>
          {sessionError && (
            <div className="studio-session-error" role="alert">
              <p>We couldn’t verify your session. Your draft is still here.</p>
              <Button onClick={retrySession}>Retry session check</Button>
            </div>
          )}
          <form
            onSubmit={submit}
            className={`studio-composer ${invalid ? "studio-composer--invalid" : ""}`}
          >
            <label htmlFor="project-idea">What would you like to build?</label>
            <textarea
              id="project-idea"
              ref={ideaInput}
              value={draft.idea}
              onChange={(e) =>
                setDraft((d) => ({ ...d, idea: e.target.value }))
              }
              placeholder="An idea, a problem, a possibility…"
              rows={3}
              maxLength={10000}
              disabled={isLoading}
              aria-invalid={invalid}
              aria-describedby="project-idea-help"
              onKeyDown={(e) => {
                if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) submit(e);
              }}
            />
            <div className="studio-composer-footer">
              {draft.idea.trim().length >= 10 ? (
                <span className="studio-draft studio-draft--ready">
                  <Check size={12} aria-hidden="true" /> Ready · {draft.idea.trim().length} chars saved
                </span>
              ) : draft.idea.trim().length > 0 ? (
                <span className="studio-draft">
                  {10 - draft.idea.trim().length} more {10 - draft.idea.trim().length === 1 ? "character" : "characters"} to build
                </span>
              ) : (
                <span aria-hidden="true" />
              )}
              <Button
                type="submit"
                variant="primary"
                loading={
                  isLoading || (Boolean(user) && !authReady && !sessionError)
                }
                disabled={Boolean(user) && !authReady}
              >
                {user ? "Generate blueprint" : "Sign in to build"}
                <ArrowUpRight size={17} />
              </Button>
            </div>
          </form>
          <p
            id="project-idea-help"
            className={`studio-input-help ${invalid ? "studio-input-help--error" : ""}`}
          >
            {invalid
              ? "Add a little more detail—at least 10 characters."
              : "Describe who it’s for and what it should do. ⌘ / Ctrl + Enter to send."}
          </p>
          <div className="studio-controls-row">
            <button
              type="button"
              className="studio-stack-trigger"
              onClick={() => setConfiguring(true)}
              disabled={isLoading}
              aria-haspopup="dialog"
            >
              <Layers size={15} />
              <span>
                {STACK_LABELS[draft.stack.framework]}
                <b> / </b>
                {STACK_LABELS[draft.stack.db]}
                <b> / </b>
                {STACK_LABELS[draft.stack.auth]}
              </span>
              <strong>
                Configure <ArrowUpRight size={12} />
              </strong>
            </button>
            <ModelSelectorPill align="right" disabled={isLoading} />
          </div>
        </div>
        <StudioBlueprint stack={draft.stack} />
      </div>
      <div className="studio-starting-points">
        <div className="studio-section-label">
          <span>A LITTLE INSPIRATION</span>
          <span>Choose a starting point. Make it yours.</span>
        </div>
        <div className="studio-examples">
          {EXAMPLE_IDEAS.slice(0, 4).map((example, index) => (
            <button
              type="button"
              key={example.label}
              disabled={isLoading}
              onClick={() => {
                setDraft((d) => ({ ...d, idea: example.idea }));
                ideaInput.current?.focus();
              }}
              onMouseMove={updateExampleSpot}
              onMouseLeave={(e) => e.currentTarget.style.setProperty("--card-spot-opacity", "0")}
              className={`studio-example studio-example--${index} spotlight-surface`}
            >
              <div className="studio-example-art" aria-hidden="true">
                <i />
                <i />
                <i />
                <i />
                <i />
              </div>
              <span className="studio-example-meta">
                <span>
                  {["Marketplace", "SaaS CRM", "Learning", "Hiring"][index]}
                </span>
                <span>
                  {["Next.js · PG", "Express · PG", "Next.js · Supa", "Fastify · PG"][index]}
                </span>
              </span>
              <span className="studio-example-title">
                {example.label}
                <ArrowUpRight size={15} />
              </span>
              <span className="studio-example-description">
                {
                  [
                    "Discovery. Orders. Delivery.",
                    "Contacts. Pipelines. Teams.",
                    "Courses. Progress. Learning.",
                    "Talent. Projects. Contracts.",
                  ][index]
                }
              </span>
            </button>
          ))}
        </div>
      </div>
      <Modal
        isOpen={configuring}
        onClose={() => setConfiguring(false)}
        title="Your foundation"
        description="Choose the technologies for your blueprint. Your choices are saved with this draft."
        size="sm"
      >
        <div className="studio-stack-options">
          <div className="studio-stack-presets" role="group" aria-label="Quick stack presets">
            {stackPresets.map((preset) => {
              const active =
                draft.stack.framework === preset.stack.framework &&
                draft.stack.db === preset.stack.db &&
                draft.stack.auth === preset.stack.auth;
              return (
                <button
                  key={preset.label}
                  type="button"
                  aria-pressed={active}
                  onClick={() => setDraft((d) => ({ ...d, stack: preset.stack }))}
                >
                  {preset.label}
                </button>
              );
            })}
          </div>
          <div className="studio-stack-fields">
            <div>
              <span>Framework</span>
              <SegmentedControl
                ariaLabel="Framework"
                value={draft.stack.framework}
                onChange={(value) =>
                  setDraft((d) => ({
                    ...d,
                    stack: { ...d.stack, framework: value },
                  }))
                }
                options={[
                  { value: "next", label: "Next.js" },
                  { value: "express", label: "Express" },
                  { value: "fastify", label: "Fastify" },
                ]}
              />
            </div>
            <div>
              <span>Database</span>
              <SegmentedControl
                ariaLabel="Database"
                value={draft.stack.db}
                onChange={(value) =>
                  setDraft((d) => ({ ...d, stack: { ...d.stack, db: value } }))
                }
                options={[
                  { value: "postgres", label: "Postgres" },
                  { value: "supabase", label: "Supabase" },
                  { value: "mongo", label: "MongoDB" },
                ]}
              />
            </div>
            <div>
              <span>Authentication</span>
              <SegmentedControl
                ariaLabel="Authentication"
                value={draft.stack.auth}
                onChange={(value) =>
                  setDraft((d) => ({
                    ...d,
                    stack: { ...d.stack, auth: value },
                  }))
                }
                options={[
                  { value: "jwt", label: "JWT" },
                  { value: "clerk", label: "Clerk" },
                  { value: "nextauth", label: "NextAuth" },
                ]}
              />
            </div>
          </div>
        </div>
        <Button
          className="studio-stack-done"
          variant="primary"
          onClick={() => setConfiguring(false)}
        >
          Done <Check size={15} />
        </Button>
      </Modal>
    </section>
  );
}
