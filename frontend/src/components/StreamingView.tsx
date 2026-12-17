import { GENERATION_STAGES, agentState } from "../lib/generationStages";
import { useEffect, useState } from "react";
import { AnimatePresence, motion, useReducedMotion } from "framer-motion";
import { Check, Database, FileCode2, Layers, Loader2 } from "./ui/icons";
import NumberFlow from "@number-flow/react";
import { TextShimmer } from "./ui/TextShimmer";
import type {
  PartialBlueprint,
  PipelineStage,
  PipelineStageEvent,
  AgentEvent,
} from "../lib/types";
import { StreamingSections } from "./StreamingSections";
import { Button } from "./ui/Button";
interface StreamingViewProps {
  progress: number;
  partialBlueprint: PartialBlueprint;
  agentEvents?: AgentEvent[];
  activeStage?: PipelineStage | null;
  pipelineEvents?: PipelineStageEvent[];
  onCancel?: () => void;
}
export function StreamingView({
  progress,
  partialBlueprint,
  agentEvents = [],
  activeStage,
  pipelineEvents = [],
  onCancel,
}: StreamingViewProps) {
  const [seconds, setSeconds] = useState(0);
  const reducedMotion = useReducedMotion();
  useEffect(() => {
    const started = Date.now();
    const timer = setInterval(
      () => setSeconds(Math.floor((Date.now() - started) / 1000)),
      1000,
    );
    return () => clearInterval(timer);
  }, []);
  const latest = agentEvents[agentEvents.length - 1];
  const stage = activeStage || latest?.stage;
  const currentAgent = GENERATION_STAGES.find(
    (item) => item.agent === latest?.agent,
  );
  const label = currentAgent
    ? latest?.status === "completed"
      ? `${currentAgent.label} complete`
      : currentAgent.title
    : stage
      ? stage.toLowerCase().replace(/_/g, " ")
      : "Planning your project";
  const percent = Math.max(0, Math.min(100, Math.round(progress)));
  return (
    <section className="generation-view" aria-label="Generating blueprint">
      <div className="generation-heading">
        <span className="feature-icon">
          <Loader2 size={22} className={reducedMotion ? undefined : "animate-spin"} />
        </span>
        <p className="eyebrow">YOUR IDEA IS TAKING SHAPE</p>
        <h1>{partialBlueprint.appName || "Building your blueprint"}</h1>
        <p>
          We’re connecting the data, features, and screens for your project.
        </p>
      </div>
      <div className="generation-progress">
        <div>
          <span role="status" className="capitalize">
            <TextShimmer active={percent < 100}>{label}</TextShimmer>
          </span>
          <span className="tabular-nums flex items-center gap-1.5">
            <span>
              {Math.floor(seconds / 60)}:{String(seconds % 60).padStart(2, "0")} elapsed ·
            </span>
            <NumberFlow value={percent} suffix="%" />
          </span>
        </div>
        <div
          className="generation-progress-track"
          role="progressbar"
          aria-label="Blueprint generation progress"
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={percent}
        >
          <motion.div
            className="generation-progress-fill"
            initial={false}
            animate={{ width: `${percent}%` }}
            transition={
              reducedMotion
                ? { duration: 0 }
                : { duration: 0.45, ease: [0.22, 1, 0.36, 1] }
            }
          >
            {!reducedMotion && percent > 0 && percent < 100 && (
              <span className="generation-progress-sheen" aria-hidden="true" />
            )}
          </motion.div>
        </div>
        <p>
          {seconds > 45
            ? "Still working. Complex projects can take a few minutes."
            : "Progress updates as your project’s artifacts arrive."}
        </p>
      </div>
      <div className="generation-timeline" aria-label="Agent progress">
        {GENERATION_STAGES.map((item, index) => {
          const state = agentState(agentEvents, item.agent);
          return (
            <div
              className="generation-stage"
              key={item.agent}
              data-state={state}
              aria-current={state === "active" ? "step" : undefined}
            >
              <span>
                {state === "complete" ? (
                  <Check size={14} />
                ) : (
                  String(index + 1).padStart(2, "0")
                )}
              </span>
              <strong>{item.label}</strong>
              <small>
                {state === "complete"
                  ? "Complete"
                  : state === "active"
                    ? "Working"
                    : "Waiting"}
              </small>
            </div>
          );
        })}
      </div>
      <AnimatePresence mode="wait" initial={false}>
        {latest && (
          <motion.p
            key={latest.log || latest.message || latest.agent + latest.status}
            className="generation-live-note"
            role="status"
            initial={reducedMotion ? false : { opacity: 0, y: 4 }}
            animate={{ opacity: 1, y: 0 }}
            exit={reducedMotion ? { opacity: 0 } : { opacity: 0, y: -4 }}
            transition={{ duration: reducedMotion ? 0 : 0.18 }}
          >
            {latest.log ||
              latest.message ||
              GENERATION_STAGES.find((item) => item.agent === latest.agent)
                ?.title}
          </motion.p>
        )}
      </AnimatePresence>
      <div className="generation-artifacts">
        {[
          {
            label: "Tables",
            count: partialBlueprint.schema?.length || 0,
            Icon: Database,
          },
          {
            label: "Endpoints",
            count: partialBlueprint.endpoints?.length || 0,
            Icon: FileCode2,
          },
          {
            label: "Screens",
            count: partialBlueprint.screens?.length || 0,
            Icon: Layers,
          },
        ].map(({ label, count, Icon }) => (
          <div key={label}>
            <Icon size={17} />
            <strong className="tabular-nums">
              <NumberFlow value={count} />
            </strong>
            <span>{label}</span>
          </div>
        ))}
      </div>
      <div
        className="generation-preview-grid"
        aria-label="Received blueprint artifacts"
      >
        <div>
          <h2>
            <Database size={15} /> Data model
          </h2>
          <AnimatePresence initial={false}>
            {partialBlueprint.schema?.length ? (
              partialBlueprint.schema.slice(0, 3).map((table, i) => (
                <motion.div
                  key={table.table}
                  className="generation-received"
                  initial={reducedMotion ? false : { opacity: 0, y: 6 }}
                  animate={{ opacity: 1, y: 0 }}
                  transition={{ duration: reducedMotion ? 0 : 0.22, delay: i * 0.04 }}
                >
                  <strong>{table.table}</strong>
                  <small>{(table.columns || []).length} fields</small>
                </motion.div>
              ))
            ) : (
              <p>Tables appear as the model takes shape.</p>
            )}
          </AnimatePresence>
        </div>
        <div>
          <h2>
            <FileCode2 size={15} /> API routes
          </h2>
          <AnimatePresence initial={false}>
            {partialBlueprint.endpoints?.length ? (
              partialBlueprint.endpoints.slice(0, 3).map((endpoint, i) => (
                <motion.div
                  key={endpoint.method + endpoint.path}
                  className="generation-received"
                  initial={reducedMotion ? false : { opacity: 0, y: 6 }}
                  animate={{ opacity: 1, y: 0 }}
                  transition={{ duration: reducedMotion ? 0 : 0.22, delay: i * 0.04 }}
                >
                  <small>{endpoint.method}</small>
                  <code>{endpoint.path}</code>
                </motion.div>
              ))
            ) : (
              <p>Routes appear as the API is defined.</p>
            )}
          </AnimatePresence>
        </div>
        <div>
          <h2>
            <Layers size={15} /> Screen definitions
          </h2>
          <AnimatePresence initial={false}>
            {partialBlueprint.screens?.length ? (
              partialBlueprint.screens.slice(0, 3).map((screen, i) => (
                <motion.div
                  key={screen.name}
                  className="generation-received"
                  initial={reducedMotion ? false : { opacity: 0, y: 6 }}
                  animate={{ opacity: 1, y: 0 }}
                  transition={{ duration: reducedMotion ? 0 : 0.22, delay: i * 0.04 }}
                >
                  <strong>{screen.name}</strong>
                </motion.div>
              ))
            ) : (
              <p>Screens appear as the interface is planned.</p>
            )}
          </AnimatePresence>
        </div>
      </div>
      <StreamingSections partial={partialBlueprint} />
      <details className="generation-details">
        <summary>
          Technical activity{" "}
          <span>{agentEvents.length + pipelineEvents.length} events</span>
        </summary>
        <div>
          {agentEvents.map((event, i) => (
            <p key={i}>
              {event.status === "completed" ? (
                <Check size={12} />
              ) : (
                <span className="demo-signal" aria-hidden="true" />
              )}
              <span>{event.log || event.message || event.status}</span>
            </p>
          ))}
          {pipelineEvents.map((event, i) => (
            <p key={`stage-${i}`}>
              {event.stage}: {event.state}
            </p>
          ))}
          {!agentEvents.length && !pipelineEvents.length && (
            <p>Waiting for the first activity update…</p>
          )}
        </div>
      </details>
      {onCancel && (
        <Button onClick={onCancel} variant="ghost">
          Cancel generation
        </Button>
      )}
    </section>
  );
}
