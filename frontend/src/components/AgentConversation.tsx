import { useEffect, useRef, useState } from "react";
import { motion, useReducedMotion } from "framer-motion";
import { AlertCircle, Check, ChevronRight, Copy, Cpu, Loader2, Sparkles, User } from "./ui/icons";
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
  auto: "Auto",
  "gemini-4-hydrogen": "Gemini 4 Hydrogen",
  "gemini-3.5-flash-lite": "Gemini 3.5 Flash-Lite",
  "gemma-4-31b-it": "Gemma 4 31B",
  "gemma-4-26b-a4b-it": "Gemma 4 26B-A4B",
  "glm-4.7-flash": "GLM 4.7 Flash",
  "flint-v1-free": "Flint v1.1",
  "recursive/flint-v1.1:free": "Flint v1.1",
  "north-mini-code-free": "North Mini Code",
  "gemma-4-31b-free": "Gemma 4 31B (Free)",
  "ernie-5.5-flash-free": "ERNIE 5.5 Flash",
  "qwen3-coder-free": "Qwen3 Coder (Free)",
  "openrouter-free": "OpenRouter Free",
  "openrouter/free": "OpenRouter Free",
  "gemini-3.8-flash": "Gemini 3.8 Flash",
  "gemini-3.5-flash": "Gemini 3.5 Flash",
  "gpt-oss-120b": "GPT-OSS 120B",
  "openai/gpt-oss-120b": "GPT-OSS 120B",
  "laguna-s-free": "Laguna S Free",
  "deepseek-v4.1-flash": "DeepSeek V4.1 Flash",
  "deepseek-v4-flash": "DeepSeek V4 Flash",
  "minimax-m3.1-flash": "MiniMax M3.1 Flash",
  "qwen-4-35b": "Qwen 4 35B",
  "qwen/qwen4-35b-a3b": "Qwen 4 35B",
  "nemotron-3.5-lightning": "Nemotron 3.5 Lightning",
  "nvidia/nemotron-3.5-lightning-30b-a3b": "Nemotron 3.5 Lightning",
  "nemotron-3.5-super-vl": "Nemotron 3.5 Super VL",
  "nvidia/nemotron-3.5-super-vl-120b-a12b": "Nemotron 3.5 Super VL",
  "nemotron-3-550b": "Nemotron 3 Ultra",
  "nemotron-3-ultra-550b": "Nemotron 3 Ultra",
  "nvidia/nemotron-3-ultra-550b-a55b": "Nemotron 3 Ultra",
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
export function formatAgentModelName(key: string): string {
  if (!key) return "Auto";
  if (key.startsWith("custom:"))
    return `Custom (${key.slice("custom:".length)})`;
  return modelNames[key] || key.split("/").pop() || key;
}

function formatDurationMs(ms?: number): string {
  if (typeof ms !== "number" || !Number.isFinite(ms) || ms <= 0) return "";
  return ms < 1000 ? `${Math.round(ms)}ms` : `${(ms / 1000).toFixed(1)}s`;
}

const stages: Record<string, string> = {
  INGESTION: "Reading the workspace",
  PLANNING: "Planning the changes",
  DIFF_GENERATION: "Preparing changes",
  SCHEMA_VERIFIER: "Checking changes",
};

const FILE_REF_RE =
  /^([^\s`]+?\.(?:tsx|ts|jsx|js|css|scss|json|sql|html|prisma|md|yml|yaml))(?::(\d+)|#L(\d+))?$/i;

function AgentCodeBlock({ lang, code }: { lang: string; code: string }) {
  const [copied, setCopied] = useState(false);
  const timerRef = useRef<ReturnType<typeof setTimeout>>();
  useEffect(() => () => clearTimeout(timerRef.current), []);

  const handleCopyCode = () => {
    navigator.clipboard?.writeText(code).catch(() => {});
    setCopied(true);
    clearTimeout(timerRef.current);
    timerRef.current = setTimeout(() => setCopied(false), 1500);
  };

  return (
    <div className="agent-code-block">
      <div className="agent-code-block__head">
        <span className="agent-code-block__lang">{lang || "code"}</span>
        <button
          type="button"
          onClick={handleCopyCode}
          className="agent-code-block__copy"
          aria-label={copied ? "Copied snippet" : "Copy code snippet"}
          title={copied ? "Copied" : "Copy snippet"}
        >
          {copied ? <Check size={11} aria-hidden="true" /> : <Copy size={11} aria-hidden="true" />}
          <span>{copied ? "Copied" : "Copy"}</span>
        </button>
      </div>
      <pre>
        <code>{code}</code>
      </pre>
    </div>
  );
}

function renderInlineSegments(
  line: string,
  onSelectFile?: (path: string, line?: number) => void,
) {
  const parts = line.split(/(`[^`]+`|\*\*[^*]+\*\*|\*[^*\s][^*]*\*|\[[^\]]+\]\(https?:\/\/[^)\s]+\))/g);
  return parts.map((part, i) => {
    if (part.startsWith("`") && part.endsWith("`") && part.length > 2) {
      const inner = part.slice(1, -1);
      const fileMatch = inner.match(FILE_REF_RE);
      if (onSelectFile && fileMatch) {
        const targetPath = fileMatch[1];
        const targetLine = fileMatch[2] || fileMatch[3] ? Number(fileMatch[2] || fileMatch[3]) : undefined;
        return (
          <button
            key={i}
            type="button"
            className="agent-inline-file"
            onClick={() => onSelectFile(targetPath, targetLine)}
            title={targetLine ? `Open ${targetPath} at line ${targetLine}` : `Open ${targetPath}`}
          >
            <FileTypeIcon name={targetPath} size={12} />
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
    if (part.startsWith("*") && part.endsWith("*") && part.length > 2) {
      return <em key={i}>{part.slice(1, -1)}</em>;
    }
    const linkMatch = part.match(/^\[([^\]]+)\]\((https?:\/\/[^)\s]+)\)$/);
    if (linkMatch) {
      return (
        <a
          key={i}
          href={linkMatch[2]}
          target="_blank"
          rel="noopener noreferrer"
          className="agent-inline-link"
        >
          {linkMatch[1]}
        </a>
      );
    }
    return <span key={i}>{part}</span>;
  });
}

function renderFormattedAgentContent(
  content: string,
  onSelectFile?: (path: string, line?: number) => void,
) {
  if (!content) return null;
  const blocks = content.split(/(```[\s\S]*?```)/g);
  return blocks.map((block, bIdx) => {
    if (block.startsWith("```") && block.endsWith("```")) {
      const inner = block.slice(3, -3);
      const nl = inner.indexOf("\n");
      const lang = nl > -1 ? inner.slice(0, nl).trim() : "";
      const code = nl > -1 ? inner.slice(nl + 1).replace(/\n$/, "") : inner;
      return <AgentCodeBlock key={bIdx} lang={lang} code={code} />;
    }

    const lines = block.split("\n");
    return (
      <div key={bIdx} className="agent-prose-block">
        {lines.map((line, lIdx) => {
          const trimmed = line.trim();
          if (!trimmed) {
            return <div key={lIdx} className="h-1.5" aria-hidden="true" />;
          }
          if (/^[-*_]{3,}$/.test(trimmed)) {
            return <hr key={lIdx} className="agent-prose-rule" />;
          }
          const headingMatch = line.match(/^\s*(#{1,4})\s+(.*)$/);
          if (headingMatch) {
            const level = headingMatch[1].length;
            return (
              <h4 key={lIdx} className={`agent-prose-heading agent-prose-heading--h${level}`}>
                {renderInlineSegments(headingMatch[2], onSelectFile)}
              </h4>
            );
          }
          const quoteMatch = line.match(/^\s*>\s+(.*)$/);
          if (quoteMatch) {
            return (
              <blockquote key={lIdx} className="agent-prose-quote">
                {renderInlineSegments(quoteMatch[1], onSelectFile)}
              </blockquote>
            );
          }
          const orderedMatch = line.match(/^\s*(\d+\.)\s+(.*)$/);
          if (orderedMatch) {
            return (
              <div key={lIdx} className="agent-prose-bullet agent-prose-bullet--ordered">
                <span>{orderedMatch[1]}</span>
                <span>{renderInlineSegments(orderedMatch[2], onSelectFile)}</span>
              </div>
            );
          }
          const bulletMatch = line.match(/^\s*[-*]\s+(.*)$/);
          if (bulletMatch) {
            return (
              <div key={lIdx} className="agent-prose-bullet">
                <span aria-hidden="true">•</span>
                <span>{renderInlineSegments(bulletMatch[1], onSelectFile)}</span>
              </div>
            );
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
  onSelectFile?: (path: string, line?: number) => void;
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

  const resolvedModelLabel =
    role === "assistant" && !message.error
      ? formatAgentModelName(
          telemetry?.patches?.[0]?.modelUsed ||
            telemetry?.planner?.modelUsed ||
            message.model ||
            "",
        )
      : "";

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
        <span className="agent-message-author__identity">
          {role === "user" ? (
            <>
              <span className="agent-avatar agent-avatar--user" aria-hidden="true">
                <User size={11} />
              </span>
              <span>You</span>
            </>
          ) : (
            <>
              <span className="agent-avatar agent-avatar--bot" aria-hidden="true">
                {message.error ? <AlertCircle size={11} /> : <Sparkles size={11} />}
              </span>
              <span>BuildX</span>
              {resolvedModelLabel && (telemetry?.planner || telemetry?.patches?.length || message.model) && (
                <span className="agent-message-model-badge" title="Model used for this response">
                  <Cpu size={10} aria-hidden="true" />
                  {resolvedModelLabel}
                </span>
              )}
            </>
          )}
        </span>
        {message.error && <span className="agent-message-error-tag">Request failed</span>}
        {content && (
          <button
            type="button"
            onClick={handleCopy}
            className="agent-message-copy"
            aria-label={copied ? "Copied message" : "Copy message"}
            title={copied ? "Copied" : "Copy message"}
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
              title={`Open ${patch.filePath}`}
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
                ? `${thinkingSteps.length} ${thinkingSteps.length === 1 ? "activity" : "activities"}`
                : "Models & files"}
            </span>
          </summary>
          {telemetry?.planner && (
            <p className="agent-model-detail">
              Planner · {formatAgentModelName(telemetry.planner.modelUsed)}
              {formatDurationMs(telemetry.planner.executionTimeMs)
                ? ` · ${formatDurationMs(telemetry.planner.executionTimeMs)}`
                : ""}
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
                {formatAgentModelName(patch.modelUsed)}
                {formatDurationMs(patch.executionTimeMs)
                  ? ` · ${formatDurationMs(patch.executionTimeMs)}`
                  : ""}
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
  const latestStep = steps.length > 0 ? steps[steps.length - 1] : "";

  return (
    <div className="agent-current-run">
      <div className="agent-current-summary" role="status">
        <Loader2 size={14} className="agent-working-icon" />
        <span className="truncate">{stages[stage] || "Working on your request"}</span>
        {model && (
          <span className="agent-current-model">{formatAgentModelName(model)}</span>
        )}
        {elapsedMs != null && (
          <time>
            {Math.floor(elapsedMs / 60000)}:
            {String(Math.floor(elapsedMs / 1000) % 60).padStart(2, "0")}
          </time>
        )}
      </div>
      {latestStep && (
        <p className="agent-current-step" title={latestStep}>
          {latestStep}
        </p>
      )}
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
            {steps.length > 0 && <span>{steps.length}</span>}
          </summary>
          {model && <p className="agent-model-detail">Model · {formatAgentModelName(model)}</p>}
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
