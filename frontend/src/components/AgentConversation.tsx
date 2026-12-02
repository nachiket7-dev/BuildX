import { useEffect, useRef, useState } from "react";
import { motion, useReducedMotion } from "framer-motion";
import { Check, ChevronRight, Copy, Cpu, Loader2 } from "./ui/icons";
import { FileTypeIcon } from "./ui/FileTypeIcon";

export interface AgentChatMessage {
  role: "user" | "assistant";
  content: string;
  thinkingSteps?: string[];
  model?: string;
  error?: boolean;
  telemetry?: {
    planner?: {
      modelUsed: string;
      executionTimeMs?: number;
      wasFallback?: boolean;
    };
    patches?: Array<{
      filePath: string;
      modelUsed: string;
      executionTimeMs?: number;
      wasFallback?: boolean;
    }>;
  };
}
const modelNames: Record<string, string> = {
  pipeline: "Auto",
  "gemini-4-hydrogen": "Gemini 4 Hydrogen",
  "gemini-3.5-flash-lite": "Gemini 3.5 Flash-Lite",
  "gemma-4-31b-it": "Gemma 4 31B",
  "gemma-4-26b-a4b-it": "Gemma 4 26B-A4B",
  "glm-4.7-flash": "GLM 4.7 Flash",
  "flint-v1-free": "Flint v1.0",
  "north-mini-code-free": "North Mini Code",
  "gemma-4-31b-free": "Gemma 4 31B (Free)",
  "ernie-5.5-flash-free": "ERNIE 5.5 Flash",
  "qwen3-coder-free": "Qwen3 Coder (Free)",
  "openrouter-free": "OpenRouter Free",
  "gemini-3.8-flash": "Gemini 3.8 Flash",
  "gemini-3.5-flash": "Gemini 3.5 Flash",
  "gpt-oss-120b": "GPT-OSS 120B",
  "openai/gpt-oss-120b": "GPT-OSS 120B",
  "laguna-s-free": "Laguna S Free",
  "deepseek-v4.1-flash": "DeepSeek V4.1 Flash",
  "deepseek-v4-flash": "DeepSeek V4 Flash",
  "minimax-m3.1-flash": "MiniMax M3.1 Flash",
  "nemotron-3.5-super-vl": "Nemotron 3.5 Super VL",
  "nemotron-3-550b": "Nemotron 3 Ultra",
  "nemotron-3-ultra-550b": "Nemotron 3 Ultra",
  "nemotron-3-super-120b": "Nemotron 3 Super",
  "kimi-k3": "Kimi K3",
  "kimi-k3.1-pro": "Kimi K3.1 Pro",
  "kimi-k2.6": "Kimi K2.6",
  "glm-5.3-flash": "GLM 5.3 Flash",
  "glm-5.2": "GLM 5.2",
  "glm-5.3": "GLM 5.3",
  "qwen-3.5-397b": "Qwen 3.5 397B",
  "devstral-2512": "Devstral 2",
  "codestral-2508": "Codestral",
  "custom-local": "Custom Endpoint",
};
function modelName(key: string) {
  if (key.startsWith("custom:"))
    return `Custom (${key.slice("custom:".length)})`;
  return modelNames[key] || key.split("/").pop() || key;
}
const stages: Record<string, string> = {
  INGESTION: "Reading the workspace",
  PLANNING: "Planning the changes",
  DIFF_GENERATION: "Preparing changes",
  SCHEMA_VERIFIER: "Checking changes",
};

const FILE_EXT_RE = /\.(?:tsx|ts|jsx|js|css|json|sql|html|prisma|md)$/i;

function renderInlineSegments(
  line: string,
  onSelectFile?: (path: string) => void,
) {
  const parts = line.split(/(`[^`]+`|\*\*[^*]+\*\*)/g);
  return parts.map((part, i) => {
    if (part.startsWith("`") && part.endsWith("`") && part.length > 2) {
      const inner = part.slice(1, -1);
      if (onSelectFile && FILE_EXT_RE.test(inner)) {
        return (
          <button
            key={i}
            type="button"
            className="agent-inline-file"
            onClick={() => onSelectFile(inner)}
          >
            <FileTypeIcon name={inner} size={12} />
            <span>{inner}</span>
          </button>
        );
      }
      return (
        <code key={i} className="agent-inline-code">
          {inner}
        </code>
      );
    }
    if (part.startsWith("**") && part.endsWith("**") && part.length > 4) {
      return <strong key={i}>{part.slice(2, -2)}</strong>;
    }
    return <span key={i}>{part}</span>;
  });
}

function renderFormattedAgentContent(
  content: string,
  onSelectFile?: (path: string) => void,
) {
  if (!content) return null;
  const blocks = content.split(/(```[\s\S]*?```)/g);
  return blocks.map((block, bIdx) => {
    if (block.startsWith("```") && block.endsWith("```")) {
      const inner = block.slice(3, -3);
      const nl = inner.indexOf("\n");
      const lang = nl > -1 ? inner.slice(0, nl).trim() : "";
      const code = nl > -1 ? inner.slice(nl + 1) : inner;
      return (
        <div key={bIdx} className="agent-code-block">
          {lang && <span className="agent-code-block__lang">{lang}</span>}
          <pre>
            <code>{code}</code>
          </pre>
        </div>
      );
    }

    const lines = block.split("\n");
    return (
      <div key={bIdx} className="agent-prose-block">
        {lines.map((line, lIdx) => {
          const bulletMatch = line.match(/^\s*[-*]\s+(.*)$/);
          if (bulletMatch) {
            return (
              <div key={lIdx} className="agent-prose-bullet">
                <span aria-hidden="true">•</span>
                <span>{renderInlineSegments(bulletMatch[1], onSelectFile)}</span>
              </div>
            );
          }
          if (!line.trim()) {
            return <div key={lIdx} className="h-1.5" aria-hidden="true" />;
          }
          return (
            <p key={lIdx}>{renderInlineSegments(line, onSelectFile)}</p>
          );
        })}
      </div>
    );
  });
}

export function AgentMessage({
  message,
  onSelectFile,
}: {
  message: AgentChatMessage;
  onSelectFile?: (path: string) => void;
}) {
  const { role, content, telemetry, thinkingSteps = [] } = message;
  const reducedMotion = useReducedMotion();
  const [copied, setCopied] = useState(false);
  const copyTimer = useRef<ReturnType<typeof setTimeout>>();

  useEffect(() => () => clearTimeout(copyTimer.current), []);

  const hasDetails = Boolean(
    thinkingSteps.length || telemetry?.planner || telemetry?.patches?.length,
  );
  const longRequest =
    role === "user" && (content.length > 550 || content.split("\n").length > 7);

  const handleCopy = () => {
    navigator.clipboard?.writeText(content).catch(() => {});
    setCopied(true);
    clearTimeout(copyTimer.current);
    copyTimer.current = setTimeout(() => setCopied(false), 1500);
  };

  return (
    <motion.article
      initial={reducedMotion ? false : { opacity: 0, y: 6 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: reducedMotion ? 0 : 0.18, ease: [0.22, 1, 0.36, 1] }}
      className={`agent-message agent-message--${role}${message.error ? " agent-message--error" : ""}`}
      aria-label={role === "user" ? "Your message" : "Agent response"}
    >
      <div className="agent-message-author">
        {role === "user" ? (
          "You"
        ) : (
          <>
            <Cpu size={12} /> BuildX
          </>
        )}
        {message.error && <span>Request failed</span>}
        {role === "assistant" && !message.error && content && (
          <button
            type="button"
            onClick={handleCopy}
            className="agent-message-copy"
            aria-label={copied ? "Copied message" : "Copy message"}
            title={copied ? "Copied" : "Copy response"}
          >
            {copied ? <Check size={11} aria-hidden="true" /> : <Copy size={11} aria-hidden="true" />}
          </button>
        )}
      </div>
      {longRequest ? (
        <details className="agent-request-details">
          <summary>
            <span>
              {content.split("\n")[0].slice(0, 120)}
              {content.split("\n")[0].length > 120 ? "…" : ""}
            </span>
            <small>
              Show full request <ChevronRight size={12} />
            </small>
          </summary>
          <div className="agent-message-content">{content}</div>
        </details>
      ) : role === "assistant" && !message.error ? (
        <div className="agent-message-content agent-message-content--rich">
          {renderFormattedAgentContent(content, onSelectFile)}
        </div>
      ) : (
        <div className="agent-message-content">{content}</div>
      )}
      {role === "assistant" && (telemetry?.patches?.length ?? 0) > 0 && onSelectFile && (
        <div className="agent-patch-chips" aria-label="Modified files">
          {telemetry!.patches!.map((patch, idx) => (
            <button
              key={`${patch.filePath}-${idx}`}
              type="button"
              className="agent-patch-chip"
              onClick={() => onSelectFile(patch.filePath)}
            >
              <FileTypeIcon name={patch.filePath} size={12} />
              <span>{patch.filePath.split("/").pop()}</span>
            </button>
          ))}
        </div>
      )}
      {role === "assistant" && hasDetails && (
        <details className="agent-run-details">
          <summary>
            <ChevronRight size={12} /> Run details{" "}
            <span>
              {thinkingSteps.length
                ? `${thinkingSteps.length} activities`
                : "Models & files"}
            </span>
          </summary>
          {telemetry?.planner && (
            <p className="agent-model-detail">
              Planner · {modelName(telemetry.planner.modelUsed)}
              {telemetry.planner.wasFallback ? " (fallback)" : ""}
            </p>
          )}
          {telemetry?.patches?.map((patch, index) => (
            <p
              className="agent-model-detail"
              key={`${patch.filePath}-${index}`}
            >
              <code>{patch.filePath}</code>
              <span>
                {modelName(patch.modelUsed)}
                {patch.wasFallback ? " (fallback)" : ""}
              </span>
            </p>
          ))}
          {thinkingSteps.length > 0 && (
            <ol className="agent-activity-list">
              {thinkingSteps.map((step, index) => (
                <li key={index}>{step}</li>
              ))}
            </ol>
          )}
        </details>
      )}
    </motion.article>
  );
}

const STAGE_STEPS = [
  { id: "INGESTION", label: "Read" },
  { id: "PLANNING", label: "Plan" },
  { id: "DIFF_GENERATION", label: "Patch" },
  { id: "SCHEMA_VERIFIER", label: "Verify" },
] as const;

export function AgentRunStatus({
  stage,
  elapsedMs,
  model,
  steps,
  plan,
}: {
  stage: string;
  elapsedMs?: number;
  model?: string;
  steps: string[];
  plan: string;
}) {
  const stageIndex = STAGE_STEPS.findIndex((s) => s.id === stage);

  return (
    <div className="agent-current-run">
      <div className="agent-current-summary" role="status">
        <Loader2 size={14} className="agent-working-icon" />
        <span>{stages[stage] || "Working on your request"}</span>
        {elapsedMs != null && (
          <time>
            {Math.floor(elapsedMs / 60000)}:
            {String(Math.floor(elapsedMs / 1000) % 60).padStart(2, "0")}
          </time>
        )}
      </div>
      <div className="agent-stage-dots agent-stage-stepper" aria-hidden="true">
        {STAGE_STEPS.map((item, idx) => {
          const stateCls =
            stageIndex >= 0
              ? idx < stageIndex
                ? "is-done"
                : idx === stageIndex
                  ? "is-active"
                  : ""
              : idx === 0
                ? "is-active"
                : "";
          return (
            <div key={item.id} className={`agent-stage-step ${stateCls}`}>
              <span className={stateCls} />
              <small>{item.label}</small>
            </div>
          );
        })}
      </div>
      {(steps.length > 0 || plan || model) && (
        <details className="agent-run-details">
          <summary>
            <ChevronRight size={12} /> View activity
          </summary>
          {model && <p className="agent-model-detail">{modelName(model)}</p>}
          {plan && (
            <div className="agent-plan">
              <span>Plan</span>
              <pre>{plan}</pre>
            </div>
          )}
          {steps.length > 0 && (
            <ol className="agent-activity-list">
              {steps.map((step, index) => (
                <li key={index}>{step}</li>
              ))}
            </ol>
          )}
        </details>
      )}
    </div>
  );
}
