import { Link } from "react-router-dom";
import { useCodeGeneration } from "../context/CodeGenerationContext";
import { currentWork, finishedParts, isActive, type BuildPart, type PartState } from "../lib/buildProgress";
import { cn, countLabel } from "../lib/utils";
import { ErrorBanner } from "./ErrorBanner";
import { Button } from "./ui/Button";
import { Countdown, Elapsed } from "./ui/Elapsed";
import { AlertCircle, Check, ChevronRight, X } from "./ui/icons";

/** Progress and outcome of "Generate app code". The workspace shows finished files itself. */
export function CodegenStatus({
  inWorkspace = false,
  onOpenFile,
}: {
  inWorkspace?: boolean;
  onOpenFile?: (path: string) => void;
}) {
  const { status, step, startedAt, stopping, files, improvable, error, progress, blueprintId, stop, retry, proceed, dismiss } =
    useCodeGeneration();
  if (status === "error")
    return (
      <div className={inWorkspace ? "px-3 pt-3" : undefined}>
        <ErrorBanner message={error} onRetry={retry} onDismiss={dismiss} />
      </div>
    );
  if (status === "idle") return null;
  if (inWorkspace && !improvable && status !== "running") return null;
  if (inWorkspace && status === "review") return null;

  const { parts } = progress;
  const running = status === "running";
  const working = running || status === "checking";
  const unfinished = status === "unfinished";
  const finished = finishedParts(parts);
  const count = `${finished} of ${countLabel(parts.length, "file")}`;
  const title = {
    checking: "Checking on your app code",
    running: stopping ? "Stopping the generation" : "Generating app code",
    unfinished: "Your app is not finished yet",
    review: `${countLabel(files, "generated file")} ready to review`,
    saved: "Your app code is ready",
  }[status];
  const work = currentWork(parts);
  const detail =
    status === "checking" ? "Looking up the last generation."
    : running && parts.length ? (work ? `${count} · ${work}` : count)
    : step;

  return (
    <section
      className={cn(
        "codegen-status",
        inWorkspace && "codegen-status--bar",
        unfinished && "is-unfinished",
        !working && !unfinished && "is-ready",
      )}
      aria-label="Code generation"
    >
      <div className="codegen-status__row">
        <span className="codegen-status__icon" aria-hidden="true">
          {working ? <span className="ui-spinner" /> : unfinished ? <AlertCircle size={16} /> : <Check size={16} />}
        </span>
        <div className="codegen-status__text">
          <strong>
            <span role="status">{title}</span>
            {running && startedAt > 0 && <Elapsed since={startedAt} />}
          </strong>
          <span className={cn("codegen-status__detail", running && "truncate")} title={running ? detail : undefined}>
            {detail}
          </span>
          {running && progress.pausedUntil > 0 && (
            <Countdown until={progress.pausedUntil} label="The AI models are busy. Next try in" className="codegen-status__detail" />
          )}
        </div>
        <div className="codegen-status__actions">
          {running && (
            <Button size="sm" variant="danger" onClick={stop} disabled={stopping}>
              Stop
            </Button>
          )}
          {!working && improvable && status !== "review" && (
            <>
              {unfinished && !inWorkspace && (
                <Button size="sm" variant="ghost" onClick={() => proceed({ restart: true })} title="Writes every file again. Your files stay until you accept the new ones.">
                  Start over
                </Button>
              )}
              <Button size="sm" variant={unfinished ? "primary" : "secondary"} onClick={() => proceed()}>
                {unfinished ? "Continue" : "Try again"}
              </Button>
            </>
          )}
          {!working && !inWorkspace && (!unfinished || progress.direct) && (
            <Link
              className={`ui-button ui-button--sm ${unfinished ? "ui-button--secondary" : "ui-button--primary"}`}
              to={`/agent/${blueprintId}`}
              state={status === "review" ? { view: "code" } : undefined}
              onClick={status === "saved" && !improvable ? dismiss : undefined}
            >
              {status === "review" ? "Review files" : "Open workspace"}
            </Link>
          )}
          {(status === "saved" || unfinished) && (
            <button type="button" className="codegen-status__close" aria-label="Dismiss" onClick={dismiss}>
              <X size={14} aria-hidden="true" />
            </button>
          )}
        </div>
      </div>

      {(running || unfinished) && parts.length > 0 && (
        <>
          <div
            className="codegen-progress"
            role="progressbar"
            aria-label="Finished files"
            aria-valuemin={0}
            aria-valuemax={parts.length}
            aria-valuenow={finished}
            aria-valuetext={count}
          >
            <span style={{ transform: `scaleX(${finished / parts.length})` }} />
          </div>
          <details className="codegen-files" open={!inWorkspace}>
            <summary>
              <ChevronRight size={12} aria-hidden="true" />
              {unfinished ? `${count} are finished` : "All files"}
            </summary>
            <ul>
              {progress.files > parts.length && (
                <PartRow
                  part={{ id: "basis", label: "Basis of the app", path: `${progress.files - parts.length} more files`, state: "done" }}
                />
              )}
              {parts.map((part) => (
                <PartRow key={part.id} part={part} onOpen={progress.direct ? onOpenFile : undefined} />
              ))}
            </ul>
            <p>
              {progress.direct
                ? "Every finished file is saved in your project right away. Files that you changed stay as they are."
                : "Your project stays as it is until the app is complete and you accept it."}
            </p>
          </details>
        </>
      )}
    </section>
  );
}

const STATES: Record<PartState, string> = {
  waiting: "To do",
  writing: "Writing",
  checking: "Checking",
  fixing: "Fixing",
  done: "Done",
  simple: "Simple version",
};

function PartRow({ part, onOpen }: { part: BuildPart; onOpen?: (path: string) => void }) {
  const { label, path, state } = part;
  const isDone = state === "done";
  return (
    <li className={cn("codegen-file", `is-${isActive(part) ? "active" : state}`)}>
      <span className="codegen-file__icon" aria-hidden="true">
        {isActive(part) ? <span className="ui-spinner" /> : isDone || state === "simple" ? <Check size={14} /> : <span className="codegen-file__dot" />}
      </span>
      {onOpen && isDone ? (
        <button type="button" className="codegen-file__label" onClick={() => onOpen(path)} title={`Open ${path}`}>
          {label}
        </button>
      ) : (
        <span className="codegen-file__label">{label}</span>
      )}
      <span className="codegen-file__path" title={path}>{path}</span>
      <span className="codegen-file__state">{STATES[state]}</span>
    </li>
  );
}
