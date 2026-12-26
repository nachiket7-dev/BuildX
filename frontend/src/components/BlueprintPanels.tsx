import React, { lazy, Suspense, useState, useRef, useEffect, useMemo } from "react";
import NumberFlow from "@number-flow/react";
import { Drawer } from "vaul";
import type { Blueprint, HttpMethod, SchemaColumn, SchemaTable, TabId, UiScreen } from "../lib/types";
import {
  countLabel,
  methodClass,
  complexityColor,
  resolveFlowSteps,
  flowStepRole,
} from "../lib/utils";
import { sanitizeEffortCostDisplay } from "../lib/blueprintExport";
import { classifyColumnRole, deriveForeignKeys } from "../lib/schemaRelations";
import { analyzeBlueprintSecurity } from "../lib/securityReview";
import { analyzeBlueprintConsistency } from "../lib/blueprintConsistency";
const LazySchemaCodeEditor = lazy(() => import("./SchemaCodeEditor"));
import { SegmentedControl } from "./ui/SegmentedControl";
import { SpotlightCard } from "./SpotlightCard";
import {
  Lock,
  Database,
  Sliders,
  ShieldCheck,
  Sparkles,
  Calendar,
  Zap,
  DollarSign,
  Users,
  Terminal,
  User,
  ShoppingCart,
  Key,
  CreditCard,
  BarChart2,
  Settings,
  MessageSquare,
  Bell,
  Folder,
  Mail,
  Home,
  Search,
  TrendingUp,
  Package,
  Shield,
  FileText,
  Wrench,
  Layout,
  Send,
  Check,
  Copy,
  Download,
  Eye,
  Link2,
  X,
  CheckSquare,
  Clock,
  AlertCircle,
  Lightbulb,
  Activity,
  ArrowRight,
} from "./ui/icons";

const LazySchemaCanvas = lazy(() => import("./canvas/SchemaCanvas"));
const LazyArchTopologyCanvas = lazy(() => import("./canvas/ArchTopologyCanvas"));
const LazySchemaUISynthesizer = lazy(() =>
  import("./preview/SchemaUISynthesizer").then((m) => ({
    default: m.SchemaUISynthesizer,
  })),
);

// ─── Shared ─────────────────────────────────────────────────

// Map of section titles to Norvin numbered monospace prefixes
const SECTION_NUMBER_MAP: Record<string, string> = {
  "feature breakdown": "01",
  "requirements & build plan": "02",
  "database schema": "03",
  "api endpoints": "04",
  "security review": "05",
  "traceability & consistency": "06",
  "ui screens": "07",
  architecture: "08",
  diagrams: "09",
  "effort estimation": "10",
};

function SectionLabel({ children }: { children: React.ReactNode }) {
  const raw = React.Children.toArray(children)
    .join("")
    .replace(/^\/\/\s*/, "")
    .trim();
  const number = Object.entries(SECTION_NUMBER_MAP).find(([key]) =>
    raw.toLowerCase().startsWith(key),
  )?.[1];
  return (
    <div className="panel-section-label">
      <span aria-hidden="true">{number || "↳"}</span>
      <h2>{raw}</h2>
    </div>
  );
}

function Card({
  children,
  className = "",
}: {
  children: React.ReactNode;
  className?: string;
}) {
  return (
    <SpotlightCard
      className={`panel-card ${className}`}
      spotlightColor="rgba(124, 124, 244, 0.10)"
    >
      {children}
    </SpotlightCard>
  );
}

// ─── emojiToIcon dynamic resolver ────────────────────────────

function emojiToIcon(emoji: string, size = 16) {
  const cleanEmoji = emoji?.trim();
  switch (cleanEmoji) {
    case "👤":
      return <User size={size} />;
    case "🛒":
      return <ShoppingCart size={size} />;
    case "🔑":
      return <Key size={size} />;
    case "💳":
      return <CreditCard size={size} />;
    case "📊":
      return <BarChart2 size={size} />;
    case "⚙️":
      return <Settings size={size} />;
    case "💬":
      return <MessageSquare size={size} />;
    case "📅":
      return <Calendar size={size} />;
    case "🗓️":
      return <Calendar size={size} />;
    case "🔔":
      return <Bell size={size} />;
    case "📁":
      return <Folder size={size} />;
    case "✉️":
    case "📧":
      return <Mail size={size} />;
    case "🏠":
      return <Home size={size} />;
    case "🔍":
      return <Search size={size} />;
    case "📈":
      return <TrendingUp size={size} />;
    case "📦":
      return <Package size={size} />;
    case "🔒":
      return <Lock size={size} />;
    case "🛡️":
      return <Shield size={size} />;
    case "💰":
      return <DollarSign size={size} />;
    case "📄":
      return <FileText size={size} />;
    case "🛠️":
      return <Wrench size={size} />;
    case "⚡":
      return <Zap size={size} />;
    default:
      return <Layout size={size} />;
  }
}

// ─── Features ───────────────────────────────────────────────

const FEATURE_CATS = [
  {
    key: "authentication" as const,
    label: "Authentication",
    icon: Lock,
    iconColor: "text-indigo-400",
    iconBg: "bg-indigo-500/10 border border-indigo-500/20",
    labelColor: "text-indigo-300",
  },
  {
    key: "core" as const,
    label: "Core Features",
    icon: Sliders,
    iconColor: "text-emerald-400",
    iconBg: "bg-emerald-500/10 border border-emerald-500/20",
    labelColor: "text-emerald-300",
  },
  {
    key: "admin" as const,
    label: "Admin Features",
    icon: ShieldCheck,
    iconColor: "text-amber-400",
    iconBg: "bg-amber-500/10 border border-amber-500/20",
    labelColor: "text-amber-300",
  },
  {
    key: "optional" as const,
    label: "Enhancements",
    icon: Sparkles,
    iconColor: "text-purple-400",
    iconBg: "bg-purple-500/10 border border-purple-500/20",
    labelColor: "text-purple-300",
  },
] as const;

export function FeaturesPanel({ blueprint }: { blueprint: Blueprint }) {
  return (
    <div>
      <SectionLabel>// feature breakdown</SectionLabel>
      {!FEATURE_CATS.some((cat) => blueprint.features?.[cat.key]?.length) && (
        <p className="panel-empty">No features defined in this blueprint.</p>
      )}
      <div className="blueprint-card-grid feature-grid">
        {FEATURE_CATS.map((cat) => {
          const items = blueprint.features?.[cat.key];
          if (!items?.length) return null;
          const Icon = cat.icon;
          return (
            <Card key={cat.key} className="feature-category">
              <div className="feature-category-heading">
                <div
                  className={`w-8 h-8 rounded-lg flex items-center justify-center flex-shrink-0 ${cat.iconBg} ${cat.iconColor}`}
                >
                  <Icon size={14} />
                </div>
                <span
                  className={`font-sans text-xs font-semibold ${cat.labelColor}`}
                >
                  {cat.label}
                </span>
              </div>
              <div className="flex flex-col">
                {items.map((item, i) => (
                  <div key={i} className="feature-item">
                    <span
                      className={`font-bold select-none mr-1 opacity-60 group-hover:opacity-100 ${cat.iconColor}`}
                    >
                      +
                    </span>
                    <span>{item}</span>
                  </div>
                ))}
              </div>
            </Card>
          );
        })}
      </div>
    </div>
  );
}

// ─── Requirements & Build Plan ───────────────────────────────

export function PlanPanel({ blueprint }: { blueprint: Blueprint }) {
  const stories = blueprint.userStories || [];
  const tasks = blueprint.tasks || [];
  const assumptions = blueprint.assumptions || [];
  const openQuestions = blueprint.openQuestions || [];
  const totalHours = tasks.reduce((sum, t) => sum + (t.estimatedHours ?? 0), 0);
  const hasAny =
    stories.length > 0 ||
    tasks.length > 0 ||
    assumptions.length > 0 ||
    openQuestions.length > 0;

  return (
    <div className="space-y-6">
      <SectionLabel>// requirements & build plan</SectionLabel>

      {!hasAny ? (
        <Card>
          <p className="panel-empty">
            This saved blueprint was created before structured user stories, build tasks,
            assumptions, and open questions were added. Refine or regenerate the blueprint
            to populate an agent-ready execution plan.
          </p>
        </Card>
      ) : (
        <>
          <div className="effort-scope-strip">
            <span className="inline-flex items-center gap-2 text-xs px-3.5 py-1.5 rounded-full border border-indigo-500/30 bg-indigo-500/10 text-indigo-200 font-medium">
              <CheckSquare size={13} aria-hidden />
              <strong>{countLabel(stories.length, "story", "stories")}</strong> · <strong>{countLabel(tasks.length, "task")}</strong>
            </span>
            <div className="effort-scope-counts">
              {totalHours > 0 && <span>~{Math.round(totalHours)}h estimated</span>}
              <span>{countLabel(assumptions.length, "assumption")}</span>
              <span>{countLabel(openQuestions.length, "open question")}</span>
            </div>
          </div>

          {stories.length > 0 && (
            <div className="space-y-3">
              <h3 className="text-xs font-mono uppercase tracking-wider text-zinc-400">
                User Stories &amp; Acceptance Criteria ({stories.length})
              </h3>
              <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                {stories.map((story) => (
                  <Card key={story.id} className="space-y-3">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-2">
                        <span className="px-2 py-0.5 rounded bg-indigo-500/15 border border-indigo-500/30 text-indigo-300 font-mono text-2xs">
                          {story.id}
                        </span>
                        <span className="text-xs font-medium text-emerald-300">
                          As {story.asA}
                        </span>
                      </div>
                      {story.featureRef && (
                        <span className="text-2xs font-mono px-2 py-0.5 rounded bg-surface-1 border border-default text-zinc-300">
                          {story.featureRef}
                        </span>
                      )}
                    </div>
                    <p className="text-sm font-medium text-white leading-snug">
                      {story.title ? `${story.title}: ` : ""}I want to {story.iWant}
                      {story.soThat ? `, so that ${story.soThat}` : ""}.
                    </p>
                    {story.acceptanceCriteria.length > 0 && (
                      <ul className="space-y-1.5 pt-2 border-t border-white/10">
                        {story.acceptanceCriteria.map((criterion, idx) => (
                          <li
                            key={`${story.id}-ac-${idx}`}
                            className="text-xs text-zinc-300 font-mono leading-relaxed flex items-start gap-2"
                          >
                            <span className="text-emerald-400 shrink-0 mt-0.5" aria-hidden>
                              ✓
                            </span>
                            <span>{criterion}</span>
                          </li>
                        ))}
                      </ul>
                    )}
                  </Card>
                ))}
              </div>
            </div>
          )}

          {tasks.length > 0 && (
            <Card className="space-y-3">
              <h3 className="text-xs font-mono uppercase tracking-wider text-zinc-400">
                Ordered Build Plan ({tasks.length})
              </h3>
              <ol className="space-y-3">
                {tasks.map((task, idx) => (
                  <li
                    key={task.id}
                    className="p-3.5 rounded-xl bg-zinc-900/60 border border-slate-800 space-y-2"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex flex-wrap items-center gap-2 min-w-0">
                        <span className="shrink-0 whitespace-nowrap px-2 py-0.5 rounded bg-surface-2 border border-default font-mono text-2xs text-zinc-300">
                          {task.id || `#${idx + 1}`}
                        </span>
                        {task.phase && (
                          <span className="px-2 py-0.5 rounded bg-indigo-500/10 border border-indigo-500/25 text-indigo-300 font-mono text-2xs">
                            {task.phase}
                          </span>
                        )}
                        <h4 className="min-w-0 break-words text-sm font-semibold text-white">
                          {task.title}
                        </h4>
                      </div>
                      <div className="flex items-center gap-2 text-xs font-mono text-zinc-400">
                        {typeof task.estimatedHours === "number" && (
                          <span className="inline-flex items-center gap-1 text-emerald-300">
                            <Clock size={12} aria-hidden />
                            {task.estimatedHours}h
                          </span>
                        )}
                        {task.dependencies.length > 0 && (
                          <span className="text-amber-300">
                            deps: {task.dependencies.join(", ")}
                          </span>
                        )}
                      </div>
                    </div>
                    {task.description && (
                      <p className="text-xs text-zinc-300 leading-relaxed">
                        {task.description}
                      </p>
                    )}
                    {(task.featureRef ||
                      task.endpointRefs?.length ||
                      task.tableRefs?.length ||
                      task.screenRefs?.length) && (
                      <div className="flex flex-wrap gap-1.5 pt-1">
                        {task.featureRef && (
                          <span className="px-2 py-0.5 rounded bg-purple-500/10 border border-purple-500/25 text-purple-300 text-2xs font-mono">
                            feature: {task.featureRef}
                          </span>
                        )}
                        {task.tableRefs?.map((t) => (
                          <span
                            key={`tbl-${task.id}-${t}`}
                            className="px-2 py-0.5 rounded bg-emerald-500/10 border border-emerald-500/25 text-emerald-300 text-2xs font-mono"
                          >
                            table: {t}
                          </span>
                        ))}
                        {task.endpointRefs?.map((ep) => (
                          <span
                            key={`ep-${task.id}-${ep}`}
                            className="px-2 py-0.5 rounded bg-sky-500/10 border border-sky-500/25 text-sky-300 text-2xs font-mono"
                          >
                            api: {ep}
                          </span>
                        ))}
                        {task.screenRefs?.map((sc) => (
                          <span
                            key={`sc-${task.id}-${sc}`}
                            className="px-2 py-0.5 rounded bg-zinc-800 border border-zinc-700 text-zinc-200 text-2xs font-mono"
                          >
                            screen: {sc}
                          </span>
                        ))}
                      </div>
                    )}
                  </li>
                ))}
              </ol>
            </Card>
          )}

          {(assumptions.length > 0 || openQuestions.length > 0) && (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <Card className="space-y-2.5">
                <div className="flex items-center gap-2 text-xs font-semibold text-amber-300">
                  <Lightbulb size={14} aria-hidden />
                  <span>Assumptions ({assumptions.length})</span>
                </div>
                {assumptions.length === 0 ? (
                  <p className="text-xs text-zinc-400">No explicit assumptions recorded.</p>
                ) : (
                  <ul className="space-y-1.5 text-xs text-zinc-300">
                    {assumptions.map((item, idx) => (
                      <li key={`assumption-${idx}`} className="flex items-start gap-2">
                        <span className="text-amber-400 select-none">•</span>
                        <span>{item}</span>
                      </li>
                    ))}
                  </ul>
                )}
              </Card>

              <Card className="space-y-2.5">
                <div className="flex items-center gap-2 text-xs font-semibold text-sky-300">
                  <AlertCircle size={14} aria-hidden />
                  <span>Open Questions ({openQuestions.length})</span>
                </div>
                {openQuestions.length === 0 ? (
                  <p className="text-xs text-zinc-400">No open questions flagged.</p>
                ) : (
                  <ul className="space-y-1.5 text-xs text-zinc-300">
                    {openQuestions.map((item, idx) => (
                      <li key={`question-${idx}`} className="flex items-start gap-2">
                        <span className="text-sky-400 select-none">?</span>
                        <span>{item}</span>
                      </li>
                    ))}
                  </ul>
                )}
              </Card>
            </div>
          )}
        </>
      )}
    </div>
  );
}

// ─── Schema ─────────────────────────────────────────────────

export function SchemaPanel({ blueprint }: { blueprint: Blueprint }) {
  const [activeTab, setActiveTab] = useState<
    "visual" | "er" | "sql" | "prisma" | "mongoose"
  >("visual");
  const [copied, setCopied] = useState(false);
  const [highlightedTable, setHighlightedTable] = useState<string | null>(null);
  const copyTimerRef = useRef<ReturnType<typeof setTimeout>>();

  useEffect(() => {
    return () => clearTimeout(copyTimerRef.current);
  }, []);

  const isMongo = (blueprint.architecture?.database || "")
    .toLowerCase()
    .includes("mongo");
  const schemaItems = useMemo(
    () => blueprint.schema || [],
    [blueprint.schema],
  );
  const entityLabel = isMongo ? "collection" : "table";
  const foreignKeys = useMemo(
    () => deriveForeignKeys(schemaItems),
    [schemaItems],
  );

  const jumpToTable = (tableName: string) => {
    setHighlightedTable(tableName);
    const target = document.getElementById(`schema-table-${tableName}`);
    target?.scrollIntoView({ behavior: "smooth", block: "nearest" });
  };

  const getSqlSchema = () => {
    if (blueprint.code?.sql && blueprint.code.sql.trim())
      return blueprint.code.sql.trim();
    let sql = "";
    for (const table of schemaItems) {
      sql += `CREATE TABLE ${table.table} (\n`;
      const cols = table.columns || [];
      const colLines = cols.map((col) => {
        return `  ${col.name} ${col.type}${col.note ? ` /* ${col.note} */` : ""}`;
      });
      sql += colLines.join(",\n");
      sql += `\n);\n\n`;
    }
    return sql || "-- No SQL schema defined";
  };

  const getPrismaSchema = () => buildPrismaSchema(schemaItems, isMongo);

  const getMongooseSchema = () => {
    let out = `// Mongoose models generated by BuildX\nconst mongoose = require('mongoose');\nconst { Schema } = mongoose;\n`;

    for (const table of schemaItems) {
      const modelName = toPascalCase(table.table);
      out += `\nconst ${toCamelCase(table.table)}Schema = new Schema({\n`;
      const cols = table.columns || [];
      const fields = cols
        .filter(
          (col) =>
            col.name.toLowerCase() !== "id" && col.name.toLowerCase() !== "_id",
        )
        .map((col) => {
          const fieldName = toCamelCase(col.name);
          const mType = sqlTypeToMongoose(col.type);
          const required = col.type.toUpperCase().includes("NOT NULL");
          const unique = col.type.toUpperCase().includes("UNIQUE");
          const opts: string[] = [`type: ${mType}`];
          if (required) opts.push("required: true");
          if (unique) opts.push("unique: true");
          return `  ${fieldName}: { ${opts.join(", ")} }`;
        });
      out += fields.join(",\n");
      out += `\n}, { timestamps: true });\n`;
      out += `const ${modelName} = mongoose.model('${modelName}', ${toCamelCase(table.table)}Schema);\n`;
    }

    if (schemaItems.length > 0) {
      const exportNames = schemaItems.map((t) => toPascalCase(t.table));
      out += `\nmodule.exports = { ${exportNames.join(", ")} };\n`;
    }
    return out;
  };

  const activeContent =
    activeTab === "sql"
      ? getSqlSchema()
      : activeTab === "prisma"
        ? getPrismaSchema()
        : activeTab === "mongoose"
          ? getMongooseSchema()
          : "";

  const handleCopy = () => {
    void navigator.clipboard?.writeText(activeContent);
    setCopied(true);
    clearTimeout(copyTimerRef.current);
    copyTimerRef.current = setTimeout(() => setCopied(false), 2000);
  };

  const handleDownload = () => {
    const ext =
      activeTab === "sql" ? "sql" : activeTab === "prisma" ? "prisma" : "js";
    const blob = new Blob([activeContent], {
      type: "text/plain;charset=utf-8",
    });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = `schema.${ext}`;
    link.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div>
      <div className="schema-panel-heading">
        <SectionLabel>
          // database schema · {countLabel(schemaItems.length, entityLabel)}
        </SectionLabel>

        <SegmentedControl
          ariaLabel="Schema view mode"
          value={activeTab}
          onChange={setActiveTab}
          options={[
            { value: "visual", label: "Visual Cards" },
            { value: "er", label: "Interactive ER" },
            { value: "sql", label: "SQL" },
            { value: "prisma", label: "Prisma" },
            { value: "mongoose", label: "Mongoose" },
          ]}
        />
      </div>

      {activeTab === "visual" && !schemaItems.length && (
        <p className="panel-empty">No data model defined in this blueprint.</p>
      )}
      {activeTab === "visual" ? (
        <div className="blueprint-card-grid schema-grid">
          {schemaItems.map((table) => {
            const cols = table.columns || [];
            const isHighlighted = highlightedTable === table.table;
            return (
              <div
                key={table.table}
                id={`schema-table-${table.table}`}
                className={isHighlighted ? "schema-table-highlighted" : undefined}
              >
                <SpotlightCard
                  className="schema-definition"
                  spotlightColor="rgba(124, 124, 244, 0.10)"
                >
                  <div className="schema-definition-heading">
                    <Database size={16} aria-hidden="true" />
                    <h3>{table.table}</h3>
                    <span>
                      {countLabel(cols.length, isMongo ? "field" : "column")}
                    </span>
                  </div>

                  {/* Columns */}
                  <div style={{ background: "var(--color-surface-1)" }}>
                    {cols.length === 0 ? (
                      <div
                        className="px-5 py-4 text-xs font-sans tracking-tight"
                        style={{ color: "var(--color-text-3)" }}
                      >
                        No fields defined
                      </div>
                    ) : (
                      cols.map((col) => {
                        const { isPk, isFk, isUnique } = classifyColumnRole(col);
                        const fkTarget = foreignKeys.find(
                          (fk) =>
                            fk.fromTable === table.table &&
                            fk.fromColumn === col.name,
                        );
                        return (
                          <div key={col.name} className="schema-definition-row">
                            <div className="schema-field-main">
                              {isPk && (
                                <span
                                  className="bx-schema-badge bx-schema-badge--pk"
                                  title="Primary key"
                                >
                                  <Key size={9} aria-hidden /> PK
                                </span>
                              )}
                              {!isPk && isFk && (
                                <span
                                  className="bx-schema-badge bx-schema-badge--fk"
                                  title="Foreign key"
                                >
                                  <Link2 size={9} aria-hidden /> FK
                                </span>
                              )}
                              {!isPk && !isFk && isUnique && (
                                <span
                                  className="bx-schema-badge bx-schema-badge--uq"
                                  title="Unique constraint"
                                >
                                  UQ
                                </span>
                              )}
                              <span className="schema-field-label" title={col.name}>{col.name}</span>
                            </div>
                            <span className="schema-field-type">{col.type}</span>
                            {fkTarget && (
                              <button
                                type="button"
                                className="schema-fk-jump"
                                onClick={() => jumpToTable(fkTarget.toTable)}
                              >
                                → {fkTarget.toTable}.id
                              </button>
                            )}
                            {col.note && (
                              <span className="schema-field-note">{col.note}</span>
                            )}
                          </div>
                        );
                      })
                    )}
                  </div>
                </SpotlightCard>
              </div>
            );
          })}
        </div>
      ) : activeTab === "er" ? (
        <Suspense
          fallback={
            <div className="panel-empty" role="status">
              Loading interactive ER canvas…
            </div>
          }
        >
          <LazySchemaCanvas
            tables={schemaItems}
            highlightedTable={highlightedTable}
            onSelectTable={setHighlightedTable}
          />
        </Suspense>
      ) : (
        <div
          className="rounded-2xl border overflow-hidden schema-code-frame"
          style={{ borderColor: "var(--color-border)", background: "var(--color-surface-1)" }}
        >
          {/* Toolbar */}
          <div
            className="flex items-center justify-between px-4 py-2.5 border-b"
            style={{
              borderColor: "var(--color-border)",
              background: "var(--color-surface-2)",
            }}
          >
            <span
              className="font-mono text-2xs tracking-tight"
              style={{ color: "var(--color-text-2)" }}
            >
              schema.
              {activeTab === "sql"
                ? "sql"
                : activeTab === "prisma"
                  ? "prisma"
                  : "js"}
            </span>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={handleCopy}
                className="diagram-tool-btn"
              >
                {copied ? (
                  <>
                    <Check size={12} className="text-emerald-400" aria-hidden />
                    <span>Copied</span>
                  </>
                ) : (
                  <>
                    <Copy size={12} aria-hidden />
                    <span>Copy</span>
                  </>
                )}
              </button>
              <button
                type="button"
                onClick={handleDownload}
                className="diagram-tool-btn"
              >
                <Download size={12} aria-hidden />
                <span>Download</span>
              </button>
            </div>
          </div>

          <div className="schema-codemirror-wrap">
            <Suspense
              fallback={
                <pre className="p-4 text-xs font-mono text-zinc-400 overflow-auto max-h-[520px]">
                  {activeContent}
                </pre>
              }
            >
              <LazySchemaCodeEditor
                value={activeContent}
                mode={activeTab as "sql" | "prisma" | "mongoose"}
              />
            </Suspense>
          </div>
        </div>
      )}
    </div>
  );
}

// ─── API Endpoints ───────────────────────────────────────────

function sampleValueForColumn(
  name: string,
  type: string,
  index = 0,
): string | number | boolean {
  const n = name.toLowerCase();
  const t = type.toLowerCase();
  if (n === "id" || n.endsWith("_id")) return `rec_${1040 + index}`;
  if (n.includes("email")) return `member${index + 1}@workspace.dev`;
  if (n.includes("status") || n.includes("state"))
    return index % 2 === 0 ? "active" : "pending";
  if (n.includes("role")) return index === 0 ? "admin" : "member";
  if (n.includes("title") || n.includes("name"))
    return `Sample record ${index + 1}`;
  if (n.includes("created") || n.includes("updated") || t.includes("timestamp") || t.includes("date"))
    return "2026-11-28T10:30:00Z";
  if (t.includes("bool")) return index % 2 === 0;
  if (t.includes("int") || t.includes("float") || t.includes("decimal") || t.includes("numeric"))
    return (index + 1) * 24;
  return `${name}_value_${index + 1}`;
}

export function synthesizeSchemaPayload(
  blueprint: Blueprint,
  method: string,
  path: string,
  kind: "request" | "response",
  statusCode = "200",
): Record<string, unknown> {
  if (kind === "response" && statusCode === "401") {
    return { error: "unauthorized", message: "Missing or expired bearer token." };
  }
  if (kind === "response" && statusCode === "422") {
    return {
      error: "validation_error",
      details: [{ field: "payload", message: "Expected valid schema fields." }],
    };
  }

  const lowerPath = path.toLowerCase();
  const tables: SchemaTable[] = blueprint.schema || [];
  const cleanSegments = lowerPath
    .split("/")
    .map((s) => s.replace(/[^a-z0-9_]/g, ""))
    .filter((s) => s && s !== "api" && s !== "v1" && !s.startsWith("id"));
  const matchedTable =
    tables.find((t) =>
      cleanSegments.some((seg) => {
        const tl = t.table.toLowerCase();
        return tl === seg || tl === `${seg}s` || tl.replace(/s$/, "") === seg;
      }),
    ) || tables[0];

  const makeRow = (idx: number, excludeIds: boolean) => {
    if (!matchedTable?.columns?.length) {
      return excludeIds
        ? { name: `${blueprint.appName} entry`, status: "active" }
        : {
            id: `rec_${1040 + idx}`,
            project: blueprint.appName,
            status: "active",
            updated_at: "2026-11-28T10:30:00Z",
          };
    }
    const row: Record<string, unknown> = {};
    for (const col of matchedTable.columns.slice(0, 6)) {
      if (excludeIds && (col.name === "id" || col.name === "_id" || col.name.includes("created_at")))
        continue;
      row[col.name] = sampleValueForColumn(col.name, col.type, idx);
    }
    return row;
  };

  if (lowerPath.includes("login") || lowerPath.includes("auth") || lowerPath.includes("signup")) {
    if (kind === "request") {
      return lowerPath.includes("signup") || lowerPath.includes("register")
        ? { name: "Alex Rivera", email: "alex@workspace.dev", password: "••••••••••••" }
        : { email: "alex@workspace.dev", password: "••••••••••••" };
    }
    return {
      authenticated: true,
      token_type: "Bearer",
      user: { id: "usr_1041", email: "alex@workspace.dev", role: "owner" },
    };
  }

  if (kind === "request") {
    return method === "POST" || method === "PUT" || method === "PATCH"
      ? makeRow(0, true)
      : {};
  }

  if (method === "DELETE") {
    return {
      deleted: true,
      resource: matchedTable?.table || "record",
      id: "rec_1040",
    };
  }
  if (method === "POST" || statusCode === "201") {
    return {
      created: true,
      resource: matchedTable?.table || "record",
      record: makeRow(0, false),
    };
  }
  if (method === "GET" && !lowerPath.includes(":") && !lowerPath.includes("{")) {
    return {
      resource: matchedTable?.table || "items",
      items: [makeRow(0, false), makeRow(1, false)],
      total: 2,
    };
  }
  return {
    resource: matchedTable?.table || "record",
    data: makeRow(0, false),
  };
}

export function ApiPanel({ blueprint }: { blueprint: Blueprint }) {
  const endpoints = useMemo(
    () => blueprint.endpoints || [],
    [blueprint.endpoints],
  );
  const [query, setQuery] = useState("");
  const [method, setMethod] = useState("ALL");
  const [selectedIdx, setSelectedIdx] = useState<number | null>(() =>
    endpoints.length ? 0 : null,
  );
  const [sandboxLoading, setSandboxLoading] = useState(false);
  const [sandboxResponse, setSandboxResponse] = useState<string | null>(null);
  const [statusSim, setStatusSim] = useState<"200" | "201" | "401" | "422">("200");
  const [consoleTab, setConsoleTab] = useState<"headers" | "body" | "snippet">(
    "headers",
  );
  const [snippetKind, setSnippetKind] = useState<"curl" | "fetch">("curl");
  const [headersJson, setHeadersJson] = useState("");
  const [bodyJson, setBodyJson] = useState("");
  const [copiedRoute, setCopiedRoute] = useState(false);
  const [copiedSnippet, setCopiedSnippet] = useState(false);

  const requestTimer = useRef<ReturnType<typeof setTimeout>>();
  const copyRouteTimer = useRef<ReturnType<typeof setTimeout>>();
  const snippetTimer = useRef<ReturnType<typeof setTimeout>>();

  useEffect(() => {
    if (endpoints.length === 0) {
      if (selectedIdx !== null) setSelectedIdx(null);
    } else if (selectedIdx === null || selectedIdx >= endpoints.length) {
      setSelectedIdx(0);
    }
  }, [endpoints.length, selectedIdx]);

  const selectedEndpoint =
    selectedIdx !== null ? endpoints[selectedIdx] ?? null : null;

  useEffect(() => {
    return () => {
      clearTimeout(requestTimer.current);
      clearTimeout(copyRouteTimer.current);
      clearTimeout(snippetTimer.current);
    };
  }, []);

  useEffect(() => {
    setSandboxLoading(false);
    setSandboxResponse(null);
    setCopiedRoute(false);
    if (selectedEndpoint) {
      setHeadersJson(
        JSON.stringify(
          {
            "Content-Type": "application/json",
            ...(selectedEndpoint.auth
              ? { Authorization: "Bearer <session-jwt>" }
              : {}),
          },
          null,
          2,
        ),
      );
      setBodyJson(
        JSON.stringify(
          synthesizeSchemaPayload(
            blueprint,
            selectedEndpoint.method,
            selectedEndpoint.path,
            "request",
          ),
          null,
          2,
        ),
      );
      setStatusSim(selectedEndpoint.method === "POST" ? "201" : "200");
    }
    return () => {
      clearTimeout(requestTimer.current);
      clearTimeout(copyRouteTimer.current);
    };
  }, [selectedIdx, selectedEndpoint, blueprint]);

  const methodCounts = useMemo(() => {
    const counts: Record<string, number> = { ALL: endpoints.length };
    for (const ep of endpoints) {
      counts[ep.method] = (counts[ep.method] || 0) + 1;
    }
    return counts;
  }, [endpoints]);

  const handleCopyRoute = () => {
    if (!selectedEndpoint) return;
    navigator.clipboard
      ?.writeText(`${selectedEndpoint.method} ${selectedEndpoint.path}`)
      .catch(() => {});
    setCopiedRoute(true);
    clearTimeout(copyRouteTimer.current);
    copyRouteTimer.current = setTimeout(() => setCopiedRoute(false), 1500);
  };

  const triggerSandboxTest = (epMethod: string, epPath: string) => {
    setSandboxLoading(true);
    setSandboxResponse(null);
    clearTimeout(requestTimer.current);
    requestTimer.current = setTimeout(() => {
      setSandboxLoading(false);
      const payload = synthesizeSchemaPayload(
        blueprint,
        epMethod,
        epPath,
        "response",
        statusSim,
      );
      setSandboxResponse(JSON.stringify(payload, null, 2));
    }, 360);
  };

  const snippetText = useMemo(() => {
    if (!selectedEndpoint) return "";
    const url = `https://api.example.com${selectedEndpoint.path}`;
    const hasBody = ["POST", "PUT", "PATCH"].includes(selectedEndpoint.method);
    if (snippetKind === "curl") {
      const authFlag = selectedEndpoint.auth
        ? ` \\\n  -H "Authorization: Bearer $TOKEN"`
        : "";
      const safeBody = bodyJson.replace(/\s+/g, " ").replace(/'/g, "'\\''");
      const dataFlag = hasBody ? ` \\\n  -d '${safeBody}'` : "";
      return `curl -X ${selectedEndpoint.method} "${url}" \\\n  -H "Content-Type: application/json"${authFlag}${dataFlag}`;
    }
    return `const res = await fetch("${url}", {\n  method: "${selectedEndpoint.method}",\n  headers: ${headersJson.replace(/\n/g, "\n  ")}${
      hasBody ? `,\n  body: JSON.stringify(${bodyJson.replace(/\n/g, "\n  ")})` : ""
    }\n});\nconst data = await res.json();`;
  }, [selectedEndpoint, snippetKind, headersJson, bodyJson]);

  const filteredEndpoints = endpoints.filter(
    (ep) =>
      (method === "ALL" || ep.method === method) &&
      `${ep.path} ${ep.description}`.toLowerCase().includes(query.toLowerCase()),
  );

  return (
    <div className="api-explorer">
      {/* Endpoints List */}
      <div className="api-routes">
        <SectionLabel>
          // api endpoints · {countLabel(endpoints.length, "route")}
        </SectionLabel>
        <div className="api-filter-bar api-filter-bar--stack">
          <label>
            <Search size={16} aria-hidden="true" />
            <input
              aria-label="Search endpoints"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search routes or descriptions"
            />
          </label>
          <div className="api-method-pills" role="group" aria-label="Filter by HTTP method">
            {Object.keys(methodCounts).map((m) => (
              <button
                key={m}
                type="button"
                aria-pressed={method === m}
                onClick={() => setMethod(m)}
                className={`api-method-pill ${
                  m === "ALL" ? "" : methodClass(m as HttpMethod)
                } ${method === m ? "is-active" : ""}`}
              >
                <span>{m}</span>
                <b>{methodCounts[m]}</b>
              </button>
            ))}
          </div>
        </div>
        <div className="api-endpoint-list" aria-label="Endpoint routes">
          {endpoints.map((ep, i) => {
            if (!filteredEndpoints.includes(ep)) return null;
            const isSelected = selectedIdx === i;
            return (
              <button
                key={`${ep.method}-${ep.path}-${i}`}
                type="button"
                onClick={() => {
                  setSelectedIdx(i);
                  setSandboxResponse(null);
                }}
                aria-pressed={isSelected}
                className={`api-endpoint-card ${isSelected ? "api-endpoint-card--selected" : ""}`}
              >
                <span
                  className={`api-endpoint-card__method ${methodClass(ep.method)}`}
                >
                  {ep.method}
                </span>
                <div className="api-endpoint-card__body">
                  <span className="api-endpoint-card__path">{ep.path}</span>
                  <span className="api-endpoint-card__desc">
                    {ep.description}
                    {ep.auth && (
                      <span className="api-endpoint-card__auth">
                        auth required
                      </span>
                    )}
                  </span>
                </div>
              </button>
            );
          })}
          {filteredEndpoints.length === 0 && (
            <p className="panel-empty">
              {endpoints.length
                ? "No routes match your filters."
                : "No endpoints defined in this blueprint."}
            </p>
          )}
        </div>
      </div>

      {/* Sandbox console */}
      <div className="api-inspector">
        <SectionLabel>// endpoint inspector</SectionLabel>
        {selectedEndpoint ? (
          <SpotlightCard
            fillHeight
            className="api-sandbox-card api-sandbox-card--active"
            spotlightColor="rgba(124, 124, 244, 0.10)"
          >
            <div className="flex items-center justify-between mb-3 pb-2.5 border-b border-white/10">
              <span
                className="font-mono text-xs font-semibold flex items-center gap-1.5"
                style={{ color: "var(--color-text-1)" }}
              >
                <Terminal size={13} className="text-accent-hover" aria-hidden />
                Schema-aware sandbox
              </span>
              <div className="flex items-center gap-1.5" role="group" aria-label="Simulated response status">
                {(["200", "201", "401", "422"] as const).map((code) => (
                  <button
                    key={code}
                    type="button"
                    aria-pressed={statusSim === code}
                    onClick={() => setStatusSim(code)}
                    className={`api-status-chip ${statusSim === code ? "is-active" : ""}`}
                  >
                    {code}
                  </button>
                ))}
              </div>
            </div>

            {/* Request input bar */}
            <div
              className="flex items-center gap-2 p-2.5 rounded-lg bg-surface-2 border border-default mb-3 text-xs font-mono"
              style={{ color: "var(--color-text-1)" }}
            >
              <span
                className={`text-2xs font-bold px-2 py-0.5 rounded ${methodClass(selectedEndpoint.method)}`}
              >
                {selectedEndpoint.method}
              </span>
              <span className="break-all font-mono leading-snug">
                {selectedEndpoint.path}
              </span>
              <button
                type="button"
                onClick={handleCopyRoute}
                aria-label={copiedRoute ? "Copied route" : "Copy endpoint route"}
                className="ml-auto inline-flex items-center gap-1 px-2 py-1 rounded border border-white/10 bg-white/5 hover:bg-white/10 text-2xs font-sans text-zinc-300 shrink-0 transition-colors"
              >
                {copiedRoute ? (
                  <>
                    <Check size={11} className="text-emerald-400" aria-hidden="true" />
                    <span>Copied</span>
                  </>
                ) : (
                  <>
                    <Copy size={11} aria-hidden="true" />
                    <span>Copy</span>
                  </>
                )}
              </button>
            </div>

            {/* Parameter Selection Tabs */}
            <div className="flex border-b border-white/10 mb-3 text-2xs font-sans gap-1">
              {(
                [
                  { id: "headers", label: "Headers" },
                  { id: "body", label: "Body JSON" },
                  { id: "snippet", label: "cURL / fetch" },
                ] as const
              ).map((t) => (
                <button
                  key={t.id}
                  type="button"
                  onClick={() => setConsoleTab(t.id)}
                  aria-pressed={consoleTab === t.id}
                  className={`pb-1.5 px-3 border-b-2 transition-colors ${
                    consoleTab === t.id
                      ? "border-accent text-accent-hover"
                      : "border-transparent text-zinc-400 hover:text-zinc-200"
                  }`}
                >
                  {t.label}
                </button>
              ))}
            </div>

            {/* Parameter panels */}
            <div className="flex-1 overflow-y-auto custom-scrollbar space-y-3 font-mono text-xs pr-1 min-h-0">
              {consoleTab === "headers" && (
                <textarea
                  aria-label="Editable request headers JSON"
                  value={headersJson}
                  onChange={(e) => setHeadersJson(e.target.value)}
                  rows={4}
                  className="api-sandbox-textarea"
                />
              )}
              {consoleTab === "body" && (
                <textarea
                  aria-label="Editable request body JSON"
                  value={bodyJson}
                  onChange={(e) => setBodyJson(e.target.value)}
                  rows={5}
                  className="api-sandbox-textarea"
                />
              )}
              {consoleTab === "snippet" && (
                <div className="space-y-2">
                  <div className="flex items-center justify-between">
                    <div className="flex gap-1.5">
                      {(["curl", "fetch"] as const).map((kind) => (
                        <button
                          key={kind}
                          type="button"
                          onClick={() => setSnippetKind(kind)}
                          aria-pressed={snippetKind === kind}
                          className={`api-status-chip ${snippetKind === kind ? "is-active" : ""}`}
                        >
                          {kind}
                        </button>
                      ))}
                    </div>
                    <button
                      type="button"
                      className="diagram-tool-btn"
                      onClick={() => {
                        navigator.clipboard?.writeText(snippetText).catch(() => {});
                        setCopiedSnippet(true);
                        clearTimeout(snippetTimer.current);
                        snippetTimer.current = setTimeout(() => setCopiedSnippet(false), 1500);
                      }}
                    >
                      {copiedSnippet ? <Check size={11} /> : <Copy size={11} />}
                      <span>{copiedSnippet ? "Copied" : "Copy"}</span>
                    </button>
                  </div>
                  <pre className="p-2.5 rounded-lg bg-surface-0 border border-default text-zinc-200 overflow-x-auto text-2xs font-mono leading-relaxed">
                    {snippetText}
                  </pre>
                </div>
              )}

              {/* Action Trigger Button */}
              <button
                type="button"
                onClick={() =>
                  triggerSandboxTest(
                    selectedEndpoint.method,
                    selectedEndpoint.path,
                  )
                }
                disabled={sandboxLoading}
                className="ui-button ui-button--primary api-send-button"
              >
                {sandboxLoading ? (
                  <>
                    <div className="w-3.5 h-3.5 border-2 border-bg/30 border-t-bg rounded-full animate-spin" />
                    Executing Request...
                  </>
                ) : (
                  <>
                    <Send size={13} />
                    Simulate {statusSim} Request
                  </>
                )}
              </button>

              {(sandboxResponse || sandboxLoading) && (
                <div className="space-y-1.5">
                  <div
                    className="flex items-center justify-between text-2xs uppercase tracking-wider font-sans"
                    style={{ color: "var(--color-text-2)" }}
                  >
                    <span>Response Payload</span>
                    {!sandboxLoading && (
                      <div className="flex items-center gap-2">
                        <span
                          className={`font-bold px-1.5 py-0.5 rounded border ${
                            statusSim.startsWith("2")
                              ? "text-emerald-400 bg-emerald-500/10 border-emerald-500/20"
                              : "text-amber-300 bg-amber-500/10 border-amber-500/20"
                          }`}
                        >
                          {statusSim}{" "}
                          {statusSim === "201"
                            ? "CREATED"
                            : statusSim === "401"
                              ? "UNAUTHORIZED"
                              : statusSim === "422"
                                ? "INVALID"
                                : "OK"}
                        </span>
                        <span className="text-accent-hover bg-accent-muted px-1.5 py-0.5 rounded border border-accent/25">
                          14ms
                        </span>
                      </div>
                    )}
                  </div>
                  <pre className="p-2.5 rounded-lg bg-surface-0 border border-default text-emerald-300 text-2xs font-mono overflow-auto max-h-[150px] custom-scrollbar leading-relaxed">
                    {sandboxLoading
                      ? "Synthesizing response from schema…"
                      : sandboxResponse}
                  </pre>
                </div>
              )}
            </div>
          </SpotlightCard>
        ) : (
          <SpotlightCard
            fillHeight
            className="api-sandbox-card api-sandbox-card--empty"
            spotlightColor="rgba(124, 124, 244, 0.08)"
          >
            <Terminal size={28} className="mb-3 text-accent-hover opacity-80" aria-hidden />
            <p
              className="text-sm leading-relaxed max-w-[16rem] font-sans"
              style={{ color: "var(--color-text-2)" }}
            >
              No routes defined yet in this blueprint.
            </p>
          </SpotlightCard>
        )}
      </div>
    </div>
  );
}

// ─── Security Review ─────────────────────────────────────────

export function SecurityPanel({ blueprint }: { blueprint: Blueprint }) {
  const review = useMemo(() => analyzeBlueprintSecurity(blueprint), [blueprint]);
  const [copiedRls, setCopiedRls] = useState(false);
  const copyTimerRef = useRef<ReturnType<typeof setTimeout>>();

  useEffect(() => () => clearTimeout(copyTimerRef.current), []);

  const handleCopyRls = () => {
    if (!review.rlsSql || !navigator?.clipboard) return;
    void navigator.clipboard.writeText(review.rlsSql).then(() => {
      setCopiedRls(true);
      clearTimeout(copyTimerRef.current);
      copyTimerRef.current = setTimeout(() => setCopiedRls(false), 1800);
    }).catch(() => {});
  };

  return (
    <div className="space-y-6">
      <SectionLabel>// security review</SectionLabel>

      {/* Honest Guidance Banner */}
      <div
        role="note"
        className="flex items-start gap-2.5 px-4 py-3 rounded-xl bg-amber-500/10 border border-amber-500/30 text-xs text-amber-200"
      >
        <ShieldCheck size={16} className="text-amber-300 shrink-0 mt-0.5" aria-hidden />
        <div>
          <strong className="font-semibold text-amber-100">Security Guidance Only: </strong>
          <span>{review.disclaimer}</span>
        </div>
      </div>

      {/* Warnings (Sequential IDs, Unauthenticated Writes, Missing Owner Columns) */}
      {review.warnings.length > 0 && (
        <Card className="space-y-3">
          <div className="flex items-center justify-between gap-2">
            <h3 className="text-xs font-mono uppercase tracking-wider text-red-300">
              Security Findings ({review.warnings.length})
            </h3>
          </div>
          <ul className="space-y-2.5">
            {review.warnings.map((w) => (
              <li
                key={w.id}
                className={`p-3 rounded-xl border text-xs space-y-1 ${
                  w.severity === "high"
                    ? "bg-red-950/30 border-red-500/35 text-red-200"
                    : "bg-amber-950/20 border-amber-500/30 text-amber-200"
                }`}
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <strong className="font-semibold">{w.title}</strong>
                  <span
                    className={`px-2 py-0.5 rounded font-mono text-2xs uppercase border ${
                      w.severity === "high"
                        ? "border-red-400/35 text-red-300"
                        : "border-amber-400/35 text-amber-300"
                    }`}
                  >
                    {w.severity}
                  </span>
                </div>
                <p className="text-zinc-300 leading-relaxed">{w.detail}</p>
              </li>
            ))}
          </ul>
        </Card>
      )}

      {/* Per-Endpoint Auth & Ownership Rules */}
      <Card className="space-y-3">
        <h3 className="text-xs font-mono uppercase tracking-wider text-zinc-400">
          Endpoint Auth &amp; Ownership Rules ({review.endpoints.length})
        </h3>
        {review.endpoints.length === 0 ? (
          <p className="text-xs text-zinc-400">No endpoints defined to audit.</p>
        ) : (
          <div className="space-y-2">
            {review.endpoints.map((ep, idx) => (
              <div
                key={`${ep.method}-${ep.path}-${idx}`}
                className="p-3 rounded-xl bg-zinc-900/60 border border-slate-800 flex flex-col gap-1.5"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2 min-w-0">
                    <span className={`px-2 py-0.5 rounded text-2xs font-mono border ${methodClass(ep.method as HttpMethod)}`}>
                      {ep.method}
                    </span>
                    <span className="text-xs font-mono text-white break-all">{ep.path}</span>
                  </div>
                  <span
                    className={`px-2 py-0.5 rounded text-2xs font-mono border ${
                      ep.authRequired
                        ? "bg-emerald-500/10 border-emerald-500/30 text-emerald-300"
                        : "bg-zinc-800 border-zinc-700 text-zinc-300"
                    }`}
                  >
                    {ep.authRequired ? "Auth Required" : "Public Route"}
                  </span>
                </div>
                <p className="text-xs text-zinc-300 leading-relaxed">{ep.ownershipRule}</p>
                {ep.note && (
                  <p className={`text-2xs font-mono ${ep.severity === "risk" ? "text-red-300" : "text-amber-300"}`}>
                    Note: {ep.note}
                  </p>
                )}
              </div>
            ))}
          </div>
        )}
      </Card>

      {/* Supabase Row-Level Security SQL */}
      {review.isSupabase && review.rlsSql && (
        <Card className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="text-xs font-mono uppercase tracking-wider text-emerald-300">
              Supabase Row-Level Security (RLS) Policy SQL
            </h3>
            <button
              type="button"
              onClick={handleCopyRls}
              className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-surface-1 border border-default text-xs text-zinc-200 hover:text-white transition-colors"
            >
              {copiedRls ? <Check size={12} aria-hidden /> : <Copy size={12} aria-hidden />}
              <span>{copiedRls ? "Copied SQL" : "Copy RLS SQL"}</span>
            </button>
          </div>
          <pre className="p-3.5 rounded-xl bg-zinc-950 border border-slate-800 text-xs font-mono text-emerald-200 overflow-x-auto whitespace-pre-wrap">
            {review.rlsSql}
          </pre>
        </Card>
      )}

      {/* Server-Side Secrets Checklist */}
      <Card className="space-y-3">
        <h3 className="text-xs font-mono uppercase tracking-wider text-zinc-400">
          Secrets That Must Stay Server-Side ({review.secrets.length})
        </h3>
        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
          {review.secrets.map((sec) => (
            <div
              key={sec.envVar}
              className="p-3 rounded-xl bg-zinc-900/60 border border-slate-800 space-y-1"
            >
              <div className="flex items-center justify-between gap-2">
                <code className="text-xs font-mono font-semibold text-indigo-300">
                  {sec.envVar}
                </code>
                <span className="text-2xs font-mono text-red-300">
                  Never in {sec.neverExposeIn}
                </span>
              </div>
              <p className="text-xs text-zinc-300">{sec.reason}</p>
            </div>
          ))}
        </div>
      </Card>
    </div>
  );
}

// ─── Traceability & Consistency ──────────────────────────────

const TAB_LABELS: Record<TabId, string> = {
  features: "Features",
  plan: "Plan",
  schema: "Database",
  api: "API Endpoints",
  security: "Security",
  health: "Consistency",
  ui: "UI Screens",
  architecture: "Architecture",
  diagrams: "Diagrams",
  effort: "Effort",
};

export function HealthPanel({
  blueprint,
  onSelectTab,
}: {
  blueprint: Blueprint;
  onSelectTab?: (tab: TabId) => void;
}) {
  const report = useMemo(() => analyzeBlueprintConsistency(blueprint), [blueprint]);
  const scoreColor =
    report.healthScore >= 80
      ? "text-emerald-300 border-emerald-500/35 bg-emerald-500/10"
      : report.healthScore >= 55
        ? "text-amber-300 border-amber-500/35 bg-amber-500/10"
        : "text-red-300 border-red-500/35 bg-red-500/10";

  return (
    <div className="space-y-6">
      <SectionLabel>// traceability & consistency</SectionLabel>

      {/* Blueprint Health Summary Strip */}
      <div className="effort-scope-strip">
        <span className={`inline-flex items-center gap-2 text-xs px-3.5 py-1.5 rounded-full border font-semibold ${scoreColor}`}>
          <Activity size={14} aria-hidden />
          <span>Blueprint Health: {report.healthScore}/100</span>
        </span>
        <div className="effort-scope-counts">
          <span>{report.metrics.connectedFeatures}/{report.metrics.totalFeatures} connected features</span>
          <span>{report.issues.length} {report.issues.length === 1 ? "issue" : "issues"}</span>
        </div>
      </div>

      {/* Flagged Issues with Direct Tab Links */}
      <Card className="space-y-3">
        <h3 className="text-xs font-mono uppercase tracking-wider text-zinc-400">
          Consistency Issues &amp; Orphans ({report.issues.length})
        </h3>
        {report.issues.length === 0 ? (
          <p className="text-xs text-emerald-300">
            No orphan screens, missing FK tables, orphan features, or disconnected endpoints detected.
          </p>
        ) : (
          <ul className="space-y-2.5">
            {report.issues.map((issue) => (
              <li
                key={issue.id}
                className="p-3 rounded-xl bg-zinc-900/60 border border-slate-800 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
              >
                <div className="space-y-1 min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <span
                      className={`px-2 py-0.5 rounded font-mono text-2xs uppercase border ${
                        issue.severity === "error"
                          ? "bg-red-500/15 border-red-500/35 text-red-300"
                          : issue.severity === "warning"
                            ? "bg-amber-500/15 border-amber-500/35 text-amber-300"
                            : "bg-sky-500/15 border-sky-500/35 text-sky-300"
                      }`}
                    >
                      {issue.kind}
                    </span>
                    <strong className="text-xs font-semibold text-white">{issue.title}</strong>
                  </div>
                  <p className="text-xs text-zinc-300 leading-relaxed">{issue.detail}</p>
                </div>
                {onSelectTab && (
                  <button
                    type="button"
                    onClick={() => onSelectTab(issue.targetTab)}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-surface-1 border border-default text-xs font-medium text-indigo-300 hover:text-white hover:border-indigo-400/50 transition-colors shrink-0 self-start sm:self-center"
                  >
                    <span>Open {TAB_LABELS[issue.targetTab]}</span>
                    <ArrowRight size={13} aria-hidden />
                  </button>
                )}
              </li>
            ))}
          </ul>
        )}
      </Card>

      {/* Feature -> Endpoint -> Table -> Screen Traceability Matrix */}
      <Card className="space-y-3">
        <h3 className="text-xs font-mono uppercase tracking-wider text-zinc-400">
          Traceability Matrix: Feature → Endpoint → Table → Screen ({report.links.length})
        </h3>
        {report.links.length === 0 ? (
          <p className="text-xs text-zinc-400">No features defined to trace.</p>
        ) : (
          <div className="space-y-2">
            {report.links.map((link, idx) => (
              <div
                key={`${link.feature}-${idx}`}
                className="p-3 rounded-xl bg-zinc-900/60 border border-slate-800 space-y-2"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-xs font-semibold text-white">{link.feature}</span>
                  <span className="px-2 py-0.5 rounded bg-surface-1 border border-default text-2xs font-mono text-zinc-400">
                    {link.category}
                  </span>
                </div>
                <div className="grid grid-cols-1 md:grid-cols-3 gap-2 text-2xs font-mono">
                  <div className="p-2 rounded bg-zinc-950/80 border border-slate-800/80">
                    <span className="text-zinc-400 block mb-1">Endpoints</span>
                    <span className="text-sky-300">
                      {link.endpoints.length ? link.endpoints.join(", ") : "None matched"}
                    </span>
                  </div>
                  <div className="p-2 rounded bg-zinc-950/80 border border-slate-800/80">
                    <span className="text-zinc-400 block mb-1">Tables</span>
                    <span className="text-emerald-300">
                      {link.tables.length ? link.tables.join(", ") : "None matched"}
                    </span>
                  </div>
                  <div className="p-2 rounded bg-zinc-950/80 border border-slate-800/80">
                    <span className="text-zinc-400 block mb-1">Screens</span>
                    <span className="text-indigo-300">
                      {link.screens.length ? link.screens.join(", ") : "None matched"}
                    </span>
                  </div>
                </div>
              </div>
            ))}
          </div>
        )}
      </Card>
    </div>
  );
}

// ─── UI Screens ──────────────────────────────────────────────

function classifyWireframeKind(screen: UiScreen): "dashboard" | "form" | "list" | "auth" {
  const txt = `${screen.name} ${screen.components || ""}`.toLowerCase();
  if (/login|auth|sign|register/.test(txt)) return "auth";
  if (/dashboard|metric|overview|analytic/.test(txt)) return "dashboard";
  if (/form|create|edit|setting|new/.test(txt)) return "form";
  return "list";
}

function ScreenMiniWireframe({ screen }: { screen: UiScreen }) {
  const kind = classifyWireframeKind(screen);
  return (
    <div className={`ui-mini-wireframe ui-mini-wireframe--${kind}`} aria-hidden="true">
      <div className="ui-mini-wireframe__bar">
        <span />
        <i />
        <i />
      </div>
      {kind === "dashboard" ? (
        <div className="ui-mini-wireframe__dash">
          <div className="ui-mini-wireframe__kpis">
            <span />
            <span />
            <span />
          </div>
          <div className="ui-mini-wireframe__bars">
            <b style={{ height: "45%" }} />
            <b style={{ height: "80%" }} />
            <b style={{ height: "60%" }} />
            <b style={{ height: "92%" }} />
          </div>
        </div>
      ) : kind === "form" || kind === "auth" ? (
        <div className="ui-mini-wireframe__form">
          <span />
          <span />
          <b />
        </div>
      ) : (
        <div className="ui-mini-wireframe__rows">
          <span />
          <span />
          <span />
        </div>
      )}
    </div>
  );
}

export function UiPanel({ blueprint }: { blueprint: Blueprint }) {
  const [activeScreen, setActiveScreen] = useState<UiScreen | null>(null);
  const screens = blueprint.screens || [];
  return (
    <div>
      <SectionLabel>
        // ui screens · {countLabel(screens.length, "screen")}
      </SectionLabel>
      <div className="screen-definition-grid">
        {screens.map((screen, index) => (
          <Card key={`${screen.name}-${index}`} className="screen-definition">
            <div className="screen-definition-heading">
              <span className="panel-icon">{emojiToIcon(screen.icon, 18)}</span>
              <span>Screen {String(index + 1).padStart(2, "0")}</span>
            </div>
            <ScreenMiniWireframe screen={screen} />
            <h3>{screen.name}</h3>
            <p>Interface components</p>
            <ul>
              {(screen.components || "")
                .split(",")
                .filter((c) => c.trim())
                .map((c, i) => (
                  <li key={i}>{c.trim()}</li>
                ))}
            </ul>
            <div className="screen-definition-footer">
              <button
                type="button"
                className="screen-preview-trigger"
                onClick={() => setActiveScreen(screen)}
              >
                <Eye size={13} aria-hidden />
                <span>Interactive preview</span>
              </button>
            </div>
          </Card>
        ))}
      </div>
      {!screens.length && (
        <p className="panel-empty">No screen definitions in this blueprint.</p>
      )}
      <Drawer.Root
        open={Boolean(activeScreen)}
        onOpenChange={(open) => !open && setActiveScreen(null)}
      >
        <Drawer.Portal>
          <Drawer.Overlay className="bx-vaul-overlay" />
          <Drawer.Content
            className="bx-vaul-drawer bx-vaul-drawer--wide"
            aria-describedby={undefined}
          >
            <div className="bx-vaul-handle" aria-hidden="true" />
            <div className="bx-vaul-header">
              <Drawer.Title className="bx-vaul-title">
                {activeScreen?.name || "Screen preview"} · Interactive Synthesizer
              </Drawer.Title>
              <Drawer.Close asChild>
                <button
                  type="button"
                  className="ui-icon-button"
                  aria-label="Close screen preview"
                >
                  <X size={18} />
                </button>
              </Drawer.Close>
            </div>
            <div className="bx-vaul-body">
              {activeScreen && (
                <Suspense
                  fallback={
                    <div className="panel-empty">Loading live synthesizer…</div>
                  }
                >
                  <LazySchemaUISynthesizer
                    blueprint={blueprint}
                    activeScreenId={activeScreen.name}
                  />
                </Suspense>
              )}
            </div>
          </Drawer.Content>
        </Drawer.Portal>
      </Drawer.Root>
    </div>
  );
}

// ─── Architecture ────────────────────────────────────────────

export function ArchPanel({ blueprint }: { blueprint: Blueprint }) {
  const [viewMode, setViewMode] = useState<"flow" | "canvas">("flow");
  const architecture = blueprint.architecture || {};
  if (!Object.values(architecture).some(Boolean))
    return (
      <div>
        <SectionLabel>// architecture</SectionLabel>
        <p className="panel-empty">
          No architecture defined in this blueprint.
        </p>
      </div>
    );
  const appLayers = [
    { label: "Frontend", value: architecture.frontend || "Not specified" },
    { label: "Backend", value: architecture.backend || "Not specified" },
    { label: "Auth", value: architecture.auth || "Not specified" },
  ];
  const infraLayers = [
    { label: "Database", value: architecture.database || "Not specified" },
    { label: "Hosting", value: architecture.hosting || "Not specified" },
  ];
  const flowSteps = resolveFlowSteps(architecture.flow || "", {
    frontend: architecture.frontend || "",
    backend: architecture.backend || "",
    database: architecture.database || "",
  });

  return (
    <div className="space-y-6">
      <div className="schema-panel-heading">
        <SectionLabel>// architecture</SectionLabel>
        <SegmentedControl
          ariaLabel="Architecture visualization"
          value={viewMode}
          onChange={setViewMode}
          options={[
            { value: "flow", label: "Request Flow" },
            { value: "canvas", label: "Topology Canvas" },
          ]}
        />
      </div>

      {/* Balanced 3-col App + 2-col Infra Bento */}
      <div className="space-y-4">
        <div className="architecture-layers architecture-layers--app">
          {appLayers.map(({ label, value }) => (
            <SpotlightCard
              key={label}
              className="p-4"
              spotlightColor="rgba(124, 124, 244, 0.12)"
            >
              <div
                className="font-mono text-2xs uppercase tracking-wider mb-2"
                style={{ color: "var(--color-accent-hover)" }}
              >
                {label}
              </div>
              <div
                className="text-sm font-medium leading-snug font-sans"
                style={{ color: "var(--color-text-1)" }}
              >
                {value}
              </div>
            </SpotlightCard>
          ))}
        </div>
        <div className="architecture-layers architecture-layers--infra">
          {infraLayers.map(({ label, value }) => (
            <SpotlightCard
              key={label}
              className="p-4"
              spotlightColor="rgba(52, 211, 153, 0.1)"
            >
              <div
                className="font-mono text-2xs uppercase tracking-wider mb-2"
                style={{ color: "#34d399" }}
              >
                {label}
              </div>
              <div
                className="text-sm font-medium leading-snug font-sans"
                style={{ color: "var(--color-text-1)" }}
              >
                {value}
              </div>
            </SpotlightCard>
          ))}
        </div>
      </div>

      {viewMode === "canvas" ? (
        <Suspense
          fallback={
            <div className="panel-empty">Loading topology canvas…</div>
          }
        >
          <LazyArchTopologyCanvas architecture={architecture} />
        </Suspense>
      ) : (
        <Card>
          <SectionLabel>// request flow</SectionLabel>

          <div className="arch-flow-track">
            <div className="arch-flow-row">
              {flowSteps.map((step, i) => (
                <React.Fragment key={`${step}-${i}`}>
                  <div className="arch-flow-step">
                    <div className="arch-flow-step__index">0{i + 1}</div>
                    <div className="arch-flow-step__role">
                      {flowStepRole(i, flowSteps.length)}
                    </div>
                    <div className="arch-flow-step__title">{step}</div>
                  </div>

                  {i < flowSteps.length - 1 && (
                    <div className="arch-flow-connector" aria-hidden>
                      <svg
                        width="48"
                        height="24"
                        viewBox="0 0 48 24"
                        fill="none"
                        className="arch-flow-connector__svg"
                      >
                        <path
                          d="M0 12h40"
                          stroke="currentColor"
                          strokeOpacity="0.32"
                          strokeWidth="1.5"
                          strokeLinecap="round"
                        />
                        <path
                          d="M0 12h40"
                          stroke="var(--color-accent-hover)"
                          strokeWidth="2.5"
                          strokeLinecap="round"
                          className="arch-flow-signal"
                        />
                        <polygon points="38,8 48,12 38,16" fill="currentColor" />
                      </svg>
                    </div>
                  )}
                </React.Fragment>
              ))}
            </div>
          </div>
        </Card>
      )}
    </div>
  );
}

// ─── Effort ──────────────────────────────────────────────────

export function EffortPanel({ blueprint }: { blueprint: Blueprint }) {
  const effort = blueprint.effort || {};
  const complexity = blueprint.complexity || "Not estimated";
  const complexityText = effort.complexity || blueprint.complexity || "Not estimated";
  const complexityDetail = complexityText.length > 48 ? complexityText : null;

  const tablesCount = blueprint.schema?.length || 0;
  const routesCount = blueprint.endpoints?.length || 0;
  const screensCount = blueprint.screens?.length || 0;
  const tasks = blueprint.tasks || [];
  const totalTaskHours = tasks.reduce((sum, t) => sum + (t.estimatedHours ?? 0), 0);
  const coreWeight = Math.max(1, tablesCount * 2 + routesCount * 1.5 + screensCount * 2 + 3);
  const dataPct = Math.round(((tablesCount * 2 + 1) / coreWeight) * 86);
  const apiPct = Math.round(((routesCount * 1.5 + 1) / coreWeight) * 86);
  const uiPct = Math.round(((screensCount * 2 + 1) / coreWeight) * 86);
  const qaPct = Math.max(10, 100 - dataPct - apiPct - uiPct);
  const distribution = [
    {
      label: "Data & Schema",
      pct: dataPct,
      color: "#34D399",
    },
    {
      label: "API & Auth",
      pct: apiPct,
      color: "#7C7CF4",
    },
    {
      label: "UI Screens",
      pct: uiPct,
      color: "#38BDF8",
    },
    {
      label: "QA & Deploy",
      pct: qaPct,
      color: "#FBBF24",
    },
  ];

  const cards = [
    {
      label: "Timeline",
      value: effort.time || "Not estimated",
      icon: Calendar,
      color: "text-accent-hover",
    },
    {
      label: "Complexity",
      value: complexityDetail ? (blueprint.complexity || "See details") : complexityText,
      icon: Zap,
      color: "text-amber-300",
    },
    {
      label: "Est. Cost",
      value: sanitizeEffortCostDisplay(effort.cost),
      icon: DollarSign,
      color: "text-emerald-400",
    },
    {
      label: "Team Size",
      value: effort.team || "Not estimated",
      icon: Users,
      color: "text-zinc-200",
    },
  ];

  const milestones = tasks.length > 0
    ? tasks.slice(0, 6).map((task) => ({
        phase: `${task.id}: ${task.title}${typeof task.estimatedHours === "number" ? ` (${task.estimatedHours}h)` : ""}`,
        desc:
          task.description ||
          [
            task.phase ? `${task.phase} phase` : null,
            task.dependencies.length ? `Depends on ${task.dependencies.join(", ")}` : null,
            task.tableRefs?.length ? `Tables: ${task.tableRefs.join(", ")}` : null,
            task.endpointRefs?.length ? `APIs: ${task.endpointRefs.join(", ")}` : null,
          ]
            .filter(Boolean)
            .join(" · ") ||
          `Implements ${task.featureRef || blueprint.appName}.`,
      }))
    : [
        {
          phase: "Define the foundations",
          desc: `Model ${tablesCount || "core"} tables in ${blueprint.architecture?.database || "the database"} and configure environment secrets.`,
        },
        {
          phase: "Build the core behaviour",
          desc: `Implement ${blueprint.architecture?.auth || "auth"} and wire ${routesCount || "essential"} endpoints in ${blueprint.architecture?.backend || "the backend"}.`,
        },
        {
          phase: "Connect the interface",
          desc: `Build ${screensCount || "key"} views in ${blueprint.architecture?.frontend || "the frontend"} tied to live API contracts.`,
        },
        {
          phase: "Validate and release",
          desc: `Verify critical paths, error boundaries, and deploy to ${blueprint.architecture?.hosting || "target infrastructure"}.`,
        },
      ];

  return (
    <div className="space-y-6">
      <SectionLabel>// effort estimation & timeline planning</SectionLabel>

      {/* Scope Drivers Telemetry Strip */}
      <div className="effort-scope-strip">
        <span
          className={`inline-flex items-center gap-2 text-xs px-3.5 py-1.5 rounded-full border font-medium ${complexityColor(complexity)}`}
        >
          <span>System Complexity:</span>
          <strong>{complexity}</strong>
        </span>
        <div className="effort-scope-counts">
          <span>
            <NumberFlow value={tablesCount} /> {tablesCount === 1 ? "table" : "tables"}
          </span>
          <span>
            <NumberFlow value={routesCount} /> {routesCount === 1 ? "endpoint" : "endpoints"}
          </span>
          <span>
            <NumberFlow value={screensCount} /> {screensCount === 1 ? "screen" : "screens"}
          </span>
          {tasks.length > 0 && (
            <span>
              <NumberFlow value={tasks.length} /> {tasks.length === 1 ? "task" : "tasks"}
              {totalTaskHours > 0 ? ` (~${Math.round(totalTaskHours)}h)` : ""}
            </span>
          )}
        </div>
      </div>

      {/* Effort metrics grid */}
      <div className="blueprint-card-grid effort-metrics">
        {cards.map(({ label, value, icon: Icon, color }) => (
          <SpotlightCard
            key={label}
            className="effort-metric"
            spotlightColor="rgba(124, 124, 244, 0.10)"
          >
            <div className="font-sans text-2xs uppercase tracking-wider mb-2.5 flex items-center gap-1.5 text-zinc-400">
              <Icon size={14} className={color} aria-hidden />
              <span>{label}</span>
            </div>
            <div
              className={`effort-metric-value${value.length > 48 ? " effort-metric-value--long" : ""}`}
            >
              {value}
            </div>
          </SpotlightCard>
        ))}
      </div>

      <Card>
        <SectionLabel>// estimated effort distribution</SectionLabel>
        <div className="effort-bar-track" aria-label="Estimated work breakdown">
          {distribution.map((seg) => (
            <div
              key={seg.label}
              className="effort-bar-seg"
              style={{ width: `${seg.pct}%`, background: seg.color }}
              title={`${seg.label}: ${seg.pct}%`}
            />
          ))}
        </div>
        <div className="effort-bar-legend">
          {distribution.map((seg) => (
            <div key={seg.label} className="effort-bar-legend__item">
              <i style={{ background: seg.color }} aria-hidden="true" />
              <span>{seg.label}</span>
              <strong>{seg.pct}%</strong>
            </div>
          ))}
        </div>
      </Card>

      {complexityDetail && (
        <p className="effort-complexity-detail"><strong>Complexity notes</strong>{complexityDetail}</p>
      )}

      <Card>
        <SectionLabel>// suggested implementation sequence</SectionLabel>
        <p className="panel-description">
          Tailored execution sequence scoped to {blueprint.appName}.
        </p>
        <ol className="effort-sequence">
          {milestones.map((item, index) => (
            <li key={item.phase}>
              <span>{String(index + 1).padStart(2, "0")}</span>
              <div>
                <h3>{item.phase}</h3>
                <p>{item.desc}</p>
              </div>
            </li>
          ))}
        </ol>
      </Card>
    </div>
  );
}

// ─── Helpers for Schema Code Generation ─────────────────────

function toPascalCase(str: string): string {
  return str
    .replace(/[\s_-]+(.)/g, (_, c) => c.toUpperCase())
    .replace(/^(.)/, (_, c) => c.toUpperCase());
}

function toCamelCase(str: string): string {
  const pascal = toPascalCase(str);
  return pascal.charAt(0).toLowerCase() + pascal.slice(1);
}

function isExplicitPkColumn(col: SchemaColumn): boolean {
  const upper = `${col.type} ${col.note || ""}`.toUpperCase();
  return upper.includes("PRIMARY KEY") || /\bPK\b/.test(upper);
}

/** Generate a valid Prisma schema from BuildX table definitions, preserving base-type optionality and implicit id PKs. */
export function buildPrismaSchema(
  schemaItems: SchemaTable[],
  isMongo: boolean,
): string {
  const provider = isMongo ? "mongodb" : "postgresql";
  let schema = `// Prisma schema generated by BuildX\n\ngenerator client {\n  provider = "prisma-client-js"\n}\n\ndatasource db {\n  provider = "${provider}"\n  url      = env("DATABASE_URL")\n}\n`;

  for (const table of schemaItems) {
    const modelName = toPascalCase(table.table);
    schema += `\nmodel ${modelName} {\n`;

    const cols = table.columns || [];
    const hasExplicitPk = cols.some(isExplicitPkColumn);

    for (const col of cols) {
      const fieldName = toCamelCase(col.name);
      const upperType = col.type.toUpperCase();
      const isPk =
        isExplicitPkColumn(col) ||
        (!hasExplicitPk && col.name.toLowerCase() === "id");

      if (
        !isPk &&
        (upperType.includes("DEFAULT NOW()") ||
          upperType.includes("DEFAULT CURRENT_TIMESTAMP"))
      ) {
        schema += `  ${fieldName.padEnd(20)} DateTime  @default(now())\n`;
        continue;
      }

      let baseType: string;
      const attrs: string[] = [];

      if (isPk && isMongo) {
        baseType = "String";
        attrs.push("@id", '@default(auto())', '@map("_id")', "@db.ObjectId");
      } else {
        const mapped = sqlTypeToPrisma(col.type, isMongo);
        const [mappedBase, ...mappedAttrs] = mapped.split(/\s+/);
        baseType = mappedBase;
        attrs.push(...mappedAttrs);

        if (isPk) {
          attrs.push("@id");
          if (!attrs.some((attr) => attr.startsWith("@default"))) {
            attrs.push("@default(autoincrement())");
          }
        }
      }

      if (upperType.includes("UNIQUE") && !isPk) {
        attrs.push("@unique");
      }

      const isRequired = upperType.includes("NOT NULL") || isPk;
      const typeToken = isRequired ? baseType : `${baseType}?`;
      const typeStr = [typeToken, ...attrs].join(" ");
      schema += `  ${fieldName.padEnd(20)} ${typeStr}\n`;
    }
    schema += "}\n";
  }
  return schema;
}

function sqlTypeToPrisma(sqlType: string, isMongo: boolean): string {
  const t = sqlType.toUpperCase();
  if (t.includes("UUID")) return isMongo ? "String" : "String @default(uuid())";
  if (t.includes("SERIAL") || t.includes("BIGSERIAL"))
    return isMongo ? "Int" : "Int @default(autoincrement())";
  if (t.includes("INT")) return "Int";
  if (
    t.includes("FLOAT") ||
    t.includes("DOUBLE") ||
    t.includes("DECIMAL") ||
    t.includes("NUMERIC")
  )
    return "Float";
  if (t.includes("BOOL")) return "Boolean";
  if (t.includes("TIMESTAMP") || t.includes("DATE")) return "DateTime";
  if (t.includes("JSON")) return "Json";
  return "String";
}

function sqlTypeToMongoose(sqlType: string): string {
  const t = sqlType.toUpperCase();
  if (
    t.includes("INT") ||
    t.includes("SERIAL") ||
    t.includes("FLOAT") ||
    t.includes("DOUBLE") ||
    t.includes("DECIMAL") ||
    t.includes("NUMERIC")
  )
    return "Number";
  if (t.includes("BOOL")) return "Boolean";
  if (t.includes("TIMESTAMP") || t.includes("DATE")) return "Date";
  if (t.includes("JSON")) return "Object";
  return "String";
}
