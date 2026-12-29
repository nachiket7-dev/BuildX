import { useState, useEffect, useRef, type FormEvent, type MouseEvent } from "react";
import { useReducedMotion } from "framer-motion";
import { Layers, Check } from "./ui/icons";
import { ModelSelectorPill } from "./ModelSelectorPill";
import { useNavigate, useSearchParams } from "react-router-dom";
import { EXAMPLE_IDEAS } from "../lib/utils";
import type { IntakeAnswers, StackSpec } from "../lib/types";
import { useAuth } from "../hooks/useAuth";
import { Button } from "./ui/Button";
import { Input } from "./ui/Input";
import { Modal } from "./ui/Modal";
import { StudioBlueprint, STACK_LABELS } from "./StudioBlueprint";
import { SegmentedControl } from "./ui/SegmentedControl";
const DRAFT_KEY = "buildx_create_draft";
export const MAX_IDEA_CHARS = 5000;
const defaults: StackSpec = {
  framework: "next",
  db: "postgres",
  auth: "clerk",
};
function readDraft(): { idea: string; stack: StackSpec; intake: IntakeAnswers } {
  try {
    const d = JSON.parse(sessionStorage.getItem(DRAFT_KEY) || "{}");
    return {
      idea: typeof d.idea === "string" ? d.idea.slice(0, MAX_IDEA_CHARS) : "",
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
      intake: {
        audience: typeof d.intake?.audience === "string" ? d.intake.audience : "",
        scope: typeof d.intake?.scope === "string" ? d.intake.scope : "",
        integrations: typeof d.intake?.integrations === "string" ? d.intake.integrations : "",
      },
    };
  } catch {
    return { idea: "", stack: defaults, intake: { audience: "", scope: "", integrations: "" } };
  }
}
export function CreateProjectForm({
  onGenerate,
  isLoading,
}: {
  onGenerate: (idea: string, stack?: StackSpec, intake?: IntakeAnswers) => void;
  isLoading: boolean;
}) {
  const [searchParams, setSearchParams] = useSearchParams();
  const [draft, setDraft] = useState(readDraft);
  const [configuring, setConfiguring] = useState(false);
  const [clarifying, setClarifying] = useState(false);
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
    if (typeof window !== "undefined" && !window.matchMedia?.("(hover: hover) and (pointer: fine)")?.matches) return;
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
  function startGeneration(intakeAnswers?: IntakeAnswers) {
    if (draft.idea.trim().length < 10 || draft.idea.trim().length > MAX_IDEA_CHARS || isLoading || lock.current) return;
    if (!user) {
      navigate("/login", { state: { from: "/create" } });
      return;
    }
    if (!authReady) return;
    setClarifying(false);
    lock.current = true;
    const cleaned: IntakeAnswers | undefined = intakeAnswers
      ? {
          ...(intakeAnswers.audience?.trim() ? { audience: intakeAnswers.audience.trim() } : {}),
          ...(intakeAnswers.scope?.trim() ? { scope: intakeAnswers.scope.trim() } : {}),
          ...(intakeAnswers.integrations?.trim() ? { integrations: intakeAnswers.integrations.trim() } : {}),
        }
      : undefined;
    const hasIntake = cleaned && (cleaned.audience || cleaned.scope || cleaned.integrations);
    onGenerate(draft.idea.trim(), draft.stack, hasIntake ? cleaned : undefined);
  }
  function submit(event: FormEvent) {
    event.preventDefault();
    setSubmitted(true);
    const trimmedLen = draft.idea.trim().length;
    if (trimmedLen < 10 || trimmedLen > MAX_IDEA_CHARS || isLoading || lock.current) return;
    if (!user) {
      navigate("/login", { state: { from: "/create" } });
      return;
    }
    if (!authReady) return;
    setClarifying(true);
  }
  const trimmedLen = draft.idea.trim().length;
  const tooLong = trimmedLen > MAX_IDEA_CHARS;
  const invalid = submitted && (trimmedLen < 10 || tooLong);
  return (
    <section className="creation-studio">
      <div className="studio-intro">
        <div className="studio-writing">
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
              <p>{sessionError}{draft.idea.trim() && " Your draft is still here."}</p>
              <Button onClick={retrySession}>Try again</Button>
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
              maxLength={MAX_IDEA_CHARS}
              disabled={isLoading}
              aria-invalid={invalid}
              aria-describedby="project-idea-help"
              onKeyDown={(e) => {
                if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) submit(e);
              }}
            />
            <div className="studio-composer-footer">
              {/* The length only matters at its two ends. */}
              <span className={`studio-draft ${tooLong ? "text-red-400" : trimmedLen >= 10 ? "studio-draft--ready" : ""}`}>
                {trimmedLen > MAX_IDEA_CHARS * 0.9 ? (
                  `${trimmedLen.toLocaleString()} of ${MAX_IDEA_CHARS.toLocaleString()} characters`
                ) : trimmedLen >= 10 ? (
                  <>
                    <Check size={16} aria-hidden="true" /> Ready
                  </>
                ) : (
                  trimmedLen > 0 && `${10 - trimmedLen} more ${10 - trimmedLen === 1 ? "character" : "characters"}`
                )}
              </span>
              <Button
                type="submit"
                variant="primary"
                loading={
                  isLoading || (Boolean(user) && !authReady && !sessionError)
                }
                disabled={Boolean(user) && !authReady}
              >
                {user ? "Generate blueprint" : "Sign in to build"}
              </Button>
            </div>
          </form>
          <p
            id="project-idea-help"
            className={`studio-input-help ${invalid ? "studio-input-help--error" : ""}`}
          >
            {tooLong
              ? `Keep your idea under ${MAX_IDEA_CHARS.toLocaleString()} characters.`
              : invalid
                ? "Add a little more detail, at least 10 characters."
                : "Describe who it’s for and what it should do."}
          </p>
          <div className="studio-controls-row">
            <button
              type="button"
              className="studio-stack-trigger"
              onClick={() => setConfiguring(true)}
              disabled={isLoading}
              aria-haspopup="dialog"
            >
              <Layers size={16} aria-hidden />
              <span>
                {STACK_LABELS[draft.stack.framework]}, {STACK_LABELS[draft.stack.db]},{" "}
                {STACK_LABELS[draft.stack.auth]}
              </span>
              <strong>Change</strong>
            </button>
            <ModelSelectorPill align="right" disabled={isLoading} />
          </div>
        </div>
        <StudioBlueprint stack={draft.stack} />
      </div>
      <div className="studio-starting-points">
        <h2>Or start from an example</h2>
        <div className="studio-examples">
          {EXAMPLE_IDEAS.slice(0, 4).map((example, index) => (
            <button
              type="button"
              key={example.label}
              disabled={isLoading}
              onClick={() => {
                const exampleStacks: StackSpec[] = [
                  { framework: "next", db: "postgres", auth: "clerk" },
                  { framework: "express", db: "postgres", auth: "jwt" },
                  { framework: "next", db: "supabase", auth: "nextauth" },
                  { framework: "fastify", db: "postgres", auth: "jwt" },
                ];
                setDraft((d) => ({
                  ...d,
                  idea: example.idea,
                  stack: exampleStacks[index] || d.stack,
                }));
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
              <span className="studio-example-title">{example.label}</span>
              <span className="studio-example-description">{example.idea}</span>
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
              {draft.stack.auth === "nextauth" && draft.stack.framework !== "next" && (
                <p>NextAuth needs Next.js. With this framework, the app gets its own sign-in with email and password.</p>
              )}
            </div>
          </div>
        </div>
        <Button
          className="studio-stack-done"
          variant="primary"
          onClick={() => setConfiguring(false)}
        >
          Done
        </Button>
      </Modal>
      <Modal
        isOpen={clarifying}
        onClose={() => setClarifying(false)}
        title="Sharpen your brief"
        description="Three optional questions. The answers shape who the app is for, what the first version contains and which services it uses."
        size="md"
      >
        <form
          className="space-y-4"
          onSubmit={(e) => {
            e.preventDefault();
            startGeneration(draft.intake);
          }}
        >
          <div className="space-y-1.5">
            <label htmlFor="intake-audience" className="block text-ui font-medium text-zinc-200">
              Who will use it?
            </label>
            <Input
              id="intake-audience"
              value={draft.intake.audience || ""}
              onChange={(e) =>
                setDraft((d) => ({
                  ...d,
                  intake: { ...d.intake, audience: e.target.value },
                }))
              }
              placeholder="Receptionists, doctors and patients of a small clinic"
              maxLength={500}
            />
          </div>
          <div className="space-y-1.5">
            <label htmlFor="intake-scope" className="block text-ui font-medium text-zinc-200">
              What belongs in the first version, and what can wait?
            </label>
            <Input
              id="intake-scope"
              value={draft.intake.scope || ""}
              onChange={(e) =>
                setDraft((d) => ({
                  ...d,
                  intake: { ...d.intake, scope: e.target.value },
                }))
              }
              placeholder="Booking and reminders first, insurance billing later"
              maxLength={500}
            />
          </div>
          <div className="space-y-1.5">
            <label htmlFor="intake-integrations" className="block text-ui font-medium text-zinc-200">
              Which other services should it work with?
            </label>
            <Input
              id="intake-integrations"
              value={draft.intake.integrations || ""}
              onChange={(e) =>
                setDraft((d) => ({
                  ...d,
                  intake: { ...d.intake, integrations: e.target.value },
                }))
              }
              placeholder="Payments with Stripe, Google Calendar"
              maxLength={500}
            />
          </div>
          <div className="flex flex-col-reverse justify-between gap-2 pt-4 border-t border-default sm:flex-row">
            <Button
              type="button"
              variant="secondary"
              onClick={() => startGeneration(undefined)}
            >
              Skip and generate
            </Button>
            <Button
              type="submit"
              variant="primary"
            >
              Generate blueprint
            </Button>
          </div>
        </form>
      </Modal>
    </section>
  );
}
