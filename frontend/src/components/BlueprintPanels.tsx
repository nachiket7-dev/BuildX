import React, { lazy, Suspense, useState, useRef, useEffect, useMemo } from "react";
import { Drawer } from "vaul";
import type { Blueprint, HttpMethod, SchemaColumn, SchemaTable, TabId, UiScreen } from "../lib/types";
import {
  countLabel,
  methodClass,
  resolveFlowSteps,
  flowStepRole,
  TABS,
} from "../lib/utils";
import { sanitizeEffortCostDisplay } from "../lib/blueprintExport";
import { classifyColumnRole, deriveForeignKeys, describeColumn } from "../lib/schemaRelations";
import { analyzeBlueprintSecurity } from "../lib/securityReview";
import { analyzeBlueprintConsistency } from "../lib/blueprintConsistency";
import { buildPlanFor } from "../lib/buildPlan";
const LazySchemaCodeEditor = lazy(() => import("./SchemaCodeEditor"));
import { Button } from "./ui/Button";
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
  Check,
  Copy,
  Download,
  Eye,
  Link2,
  X,
  Clock,
  AlertCircle,
  Lightbulb,
  RefreshCw,
} from "./ui/icons";

const LazySchemaCanvas = lazy(() => import("./canvas/SchemaCanvas"));
const LazyArchTopologyCanvas = lazy(() => import("./canvas/ArchTopologyCanvas"));
const LazyScreenPreview = lazy(() => import("./preview/ScreenPreview"));

// ─── Shared ─────────────────────────────────────────────────

/** The heading of one part of a tab, and how much is in it. */
function PartHeading({ children, count }: { children: React.ReactNode; count?: number }) {
  return (
    <h3 className="panel-heading">
      {children}
      {count !== undefined && <span>{count}</span>}
    </h3>
  );
}

function SeverityTag({ level }: { level: "high" | "error" | "medium" | "warning" | "info" }) {
  if (level === "high" || level === "error") return <span className="panel-tag panel-tag--bad">Important</span>;
  if (level === "info") return <span className="panel-tag">Good to know</span>;
  return <span className="panel-tag panel-tag--warn">Worth a look</span>;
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

const FEATURE_GROUPS = [
  { key: "core", label: "Core features", icon: Sliders },
  { key: "authentication", label: "Accounts and sign-in", icon: Lock },
  { key: "admin", label: "Administration", icon: ShieldCheck },
  { key: "optional", label: "Ideas for later", icon: Sparkles },
] as const;

export function FeaturesPanel({ blueprint }: { blueprint: Blueprint }) {
  const groups = FEATURE_GROUPS.filter(({ key }) => blueprint.features?.[key]?.length);
  return (
    <div>
      {!groups.length && <p className="panel-empty">This blueprint has no features yet.</p>}
      <div className="blueprint-card-grid feature-groups">
        {groups.map(({ key, label, icon: Icon }) => (
          <Card key={key}>
            <PartHeading count={blueprint.features[key].length}>
              <Icon size={16} aria-hidden />
              {label}
            </PartHeading>
            <ul className="panel-rows">
              {blueprint.features[key].map((item, index) => (
                <li key={index}>{item}</li>
              ))}
            </ul>
          </Card>
        ))}
      </div>
    </div>
  );
}

// ─── Requirements & Build Plan ───────────────────────────────

export function PlanPanel({
  blueprint,
  onRegenerate,
}: {
  blueprint: Blueprint;
  /** Only passed to people who may change this blueprint. */
  onRegenerate?: () => void;
}) {
  const { stories, tasks, assumptions, openQuestions, derived } = buildPlanFor(blueprint);
  const totalHours = tasks.reduce((sum, t) => sum + (t.estimatedHours ?? 0), 0);
  const hasAny =
    stories.length > 0 ||
    tasks.length > 0 ||
    assumptions.length > 0 ||
    openQuestions.length > 0;

  return (
    <div className="space-y-6">

      {!hasAny && (
        <p className="panel-empty">
          There is nothing to plan yet. Add tables, endpoints or screens to this blueprint
          and its build steps will appear here.
        </p>
      )}

      {derived && hasAny && (
        <Card>
          <div className="flex flex-wrap items-center justify-between gap-4">
            <p className="panel-text flex-1 basis-80">
              These steps are worked out from this project&rsquo;s tables, endpoints and screens,
              because the AI hasn&rsquo;t written a plan for it yet.
              {onRegenerate &&
                " Regenerating asks for one, with user stories and hour estimates. It rewrites the whole blueprint from your original idea and keeps this one in Version history."}
            </p>
            {onRegenerate && (
              <Button icon={<RefreshCw size={16} aria-hidden />} onClick={onRegenerate}>
                Regenerate blueprint
              </Button>
            )}
          </div>
        </Card>
      )}

      {stories.length > 0 && (
        <section className="space-y-3">
          <PartHeading count={stories.length}>User stories</PartHeading>
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            {stories.map((story) => (
              <Card key={story.id}>
                <div className="space-y-3">
                  <div className="panel-tags">
                    <span className="panel-tag">{story.id}</span>
                    <span className="text-xs text-zinc-400">As {story.asA}</span>
                    {story.featureRef && <span className="panel-tag ml-auto">{story.featureRef}</span>}
                  </div>
                  <p className="text-sm font-medium text-white">
                    {story.title ? `${story.title}: ` : ""}I want to {story.iWant}
                    {story.soThat ? `, so that ${story.soThat}` : ""}.
                  </p>
                  {story.acceptanceCriteria.length > 0 && (
                    <ul className="panel-checks">
                      {story.acceptanceCriteria.map((criterion, index) => (
                        <li key={index}>
                          <Check size={16} aria-hidden />
                          {criterion}
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              </Card>
            ))}
          </div>
        </section>
      )}

      {tasks.length > 0 && (
        <Card>
          <div className="flex flex-wrap items-baseline justify-between gap-x-4">
            <PartHeading count={tasks.length}>Build steps</PartHeading>
            {totalHours > 0 && (
              <span className="text-xs text-zinc-400">About {countLabel(Math.round(totalHours), "hour")}</span>
            )}
          </div>
          <ol className="panel-rows">
            {tasks.map((task, index) => (
              <li key={task.id} className="plan-task">
                <span className="plan-task__id">{task.id || index + 1}</span>
                <div className="space-y-1.5 min-w-0">
                  <h4>{task.title}</h4>
                  {task.description && <p className="panel-text">{task.description}</p>}
                  <div className="panel-tags">
                    {task.phase && <span className="panel-tag">{task.phase}</span>}
                    {task.featureRef && <span className="panel-tag">feature: {task.featureRef}</span>}
                    {task.tableRefs?.map((table) => (
                      <span key={table} className="panel-tag">table: {table}</span>
                    ))}
                    {task.endpointRefs?.map((endpoint) => (
                      <span key={endpoint} className="panel-tag">endpoint: {endpoint}</span>
                    ))}
                    {task.screenRefs?.map((screen) => (
                      <span key={screen} className="panel-tag">screen: {screen}</span>
                    ))}
                    {task.dependencies.length > 0 && (
                      <span className="text-xs text-zinc-500">after {task.dependencies.join(", ")}</span>
                    )}
                  </div>
                </div>
                {typeof task.estimatedHours === "number" && (
                  <span className="plan-task__hours">
                    <Clock size={14} aria-hidden />
                    {task.estimatedHours} h
                  </span>
                )}
              </li>
            ))}
          </ol>
        </Card>
      )}

      {(assumptions.length > 0 || openQuestions.length > 0) && (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {[
            { label: "Assumptions", icon: Lightbulb, items: assumptions, none: "The plan names no assumptions." },
            { label: "Open questions", icon: AlertCircle, items: openQuestions, none: "Nothing is left open." },
          ].map(({ label, icon: Icon, items, none }) => (
            <Card key={label}>
              <PartHeading count={items.length}>
                <Icon size={16} aria-hidden />
                {label}
              </PartHeading>
              {items.length ? (
                <ul className="panel-rows">
                  {items.map((item, index) => (
                    <li key={index}>{item}</li>
                  ))}
                </ul>
              ) : (
                <p className="panel-text">{none}</p>
              )}
            </Card>
          ))}
        </div>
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
      <div className="panel-views">
        <SegmentedControl
          ariaLabel="Schema view mode"
          value={activeTab}
          onChange={setActiveTab}
          options={[
            { value: "visual", label: isMongo ? "Collections" : "Tables" },
            { value: "er", label: "Map" },
            { value: "sql", label: "SQL" },
            { value: "prisma", label: "Prisma" },
            { value: "mongoose", label: "Mongoose" },
          ]}
        />
      </div>

      {activeTab === "visual" && !schemaItems.length && (
        <p className="panel-empty">This blueprint has no {isMongo ? "collections" : "tables"} yet.</p>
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
                      <p className="px-4 py-3 text-ui text-zinc-400">No fields yet</p>
                    ) : (
                      cols.map((col) => {
                        const { isPk, isFk, isUnique } = classifyColumnRole(col);
                        const { type, facts } = describeColumn(col);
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
                                  <Key size={10} aria-hidden /> PK
                                </span>
                              )}
                              {!isPk && isFk && (
                                <span
                                  className="bx-schema-badge bx-schema-badge--fk"
                                  title="Foreign key"
                                >
                                  <Link2 size={10} aria-hidden /> FK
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
                            <span className="schema-field-type" title={col.type}>{type}</span>
                            {fkTarget && (
                              <button
                                type="button"
                                className="schema-fk-jump"
                                onClick={() => jumpToTable(fkTarget.toTable)}
                              >
                                points to {fkTarget.toTable}
                              </button>
                            )}
                            {facts.length > 0 && <span className="schema-field-note">{facts.join(", ")}</span>}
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
              Loading the map…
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
            <span className="font-mono text-xs text-zinc-400">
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

const STATUS_WORDS = { "200": "OK", "201": "created", "401": "not signed in", "422": "invalid input" } as const;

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
  const [statusSim, setStatusSim] = useState<keyof typeof STATUS_WORDS>("200");
  const [consoleTab, setConsoleTab] = useState<"headers" | "body" | "snippet">(
    "headers",
  );
  const [snippetKind, setSnippetKind] = useState<"curl" | "fetch">("curl");
  const [headersJson, setHeadersJson] = useState("");
  const [bodyJson, setBodyJson] = useState("");
  const [copiedRoute, setCopiedRoute] = useState(false);
  const [copiedSnippet, setCopiedSnippet] = useState(false);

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
      clearTimeout(copyRouteTimer.current);
      clearTimeout(snippetTimer.current);
    };
  }, []);

  useEffect(() => {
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

  const sampleAnswer = useMemo(
    () =>
      selectedEndpoint
        ? JSON.stringify(
            synthesizeSchemaPayload(blueprint, selectedEndpoint.method, selectedEndpoint.path, "response", statusSim),
            null,
            2,
          )
        : "",
    [blueprint, selectedEndpoint, statusSim],
  );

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
        <div className="api-filter-bar api-filter-bar--stack">
          <label>
            <Search size={16} aria-hidden="true" />
            <input
              aria-label="Search endpoints"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search endpoints"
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
                <span>{m === "ALL" ? "All" : m}</span>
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
                onClick={() => setSelectedIdx(i)}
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
                  <span className="api-endpoint-card__desc">{ep.description}</span>
                  {ep.auth && (
                    <span className="api-endpoint-card__auth">
                      <Lock size={12} aria-hidden /> Sign-in required
                    </span>
                  )}
                </div>
              </button>
            );
          })}
          {filteredEndpoints.length === 0 && (
            <p className="panel-empty">
              {endpoints.length
                ? "No endpoint matches this search."
                : "This blueprint has no endpoints yet."}
            </p>
          )}
        </div>
      </div>

      {/* Sandbox console */}
      <div className="api-inspector">
        {selectedEndpoint ? (
          <Card>
            <div className="api-sample__route">
              <span className={`panel-tag panel-tag--code ${methodClass(selectedEndpoint.method)}`}>
                {selectedEndpoint.method}
              </span>
              <h3>{selectedEndpoint.path}</h3>
              <button
                type="button"
                onClick={handleCopyRoute}
                aria-label={copiedRoute ? "Copied route" : "Copy endpoint route"}
                className="diagram-tool-btn"
              >
                {copiedRoute ? <Check size={14} aria-hidden /> : <Copy size={14} aria-hidden />}
                {copiedRoute ? "Copied" : "Copy"}
              </button>
            </div>

            <div className="api-sample__parts" role="group" aria-label="Sample request">
              <h4>Request</h4>
              {(
                [
                  { id: "headers", label: "Headers" },
                  { id: "body", label: "Body" },
                  { id: "snippet", label: "Code" },
                ] as const
              ).map((t) => (
                <button
                  key={t.id}
                  type="button"
                  onClick={() => setConsoleTab(t.id)}
                  aria-pressed={consoleTab === t.id}
                  className={`api-status-chip ${consoleTab === t.id ? "is-active" : ""}`}
                >
                  {t.label}
                </button>
              ))}
            </div>

            <div>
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
                      {copiedSnippet ? <Check size={14} aria-hidden /> : <Copy size={14} aria-hidden />}
                      <span>{copiedSnippet ? "Copied" : "Copy"}</span>
                    </button>
                  </div>
                  <pre className="api-sample__code">{snippetText}</pre>
                </div>
              )}

            </div>

            <div className="api-sample__parts" role="group" aria-label="Sample answer">
              <h4>Answer</h4>
              {(Object.keys(STATUS_WORDS) as (keyof typeof STATUS_WORDS)[]).map((code) => (
                <button
                  key={code}
                  type="button"
                  aria-pressed={statusSim === code}
                  title={STATUS_WORDS[code]}
                  onClick={() => setStatusSim(code)}
                  className={`api-status-chip ${statusSim === code ? "is-active" : ""}`}
                >
                  {code}
                </button>
              ))}
              <span className="text-xs text-zinc-400">{STATUS_WORDS[statusSim]}</span>
            </div>
            <pre className="api-sample__code custom-scrollbar">{sampleAnswer}</pre>
          </Card>
        ) : (
          <p className="panel-empty">Endpoints appear here with a sample request and answer.</p>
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
    <div className="space-y-4">

      <p className="panel-text flex items-start gap-2.5">
        <ShieldCheck size={16} className="text-zinc-500 shrink-0 mt-1" aria-hidden />
        <span>{review.disclaimer}</span>
      </p>

      {review.warnings.length > 0 && (
        <Card>
          <PartHeading count={review.warnings.length}>To look at</PartHeading>
          <ul className="panel-rows">
            {review.warnings.map((warning) => (
              <li key={warning.id} className="space-y-1">
                <div className="panel-tags">
                  <SeverityTag level={warning.severity} />
                  <h4>{warning.title}</h4>
                </div>
                <p className="panel-text">{warning.detail}</p>
              </li>
            ))}
          </ul>
        </Card>
      )}

      <Card>
        <PartHeading count={review.endpoints.length}>Who may use each endpoint</PartHeading>
        {review.endpoints.length === 0 ? (
          <p className="panel-text">This blueprint has no endpoints yet.</p>
        ) : (
          <ul className="panel-rows">
            {review.endpoints.map((endpoint, index) => (
              <li key={`${endpoint.method}-${endpoint.path}-${index}`} className="space-y-1">
                <div className="panel-tags">
                  <span className={`panel-tag panel-tag--code ${methodClass(endpoint.method as HttpMethod)}`}>
                    {endpoint.method}
                  </span>
                  <span className="text-xs font-mono text-white break-all">{endpoint.path}</span>
                  <span className={`panel-tag ml-auto ${endpoint.authRequired ? "" : "panel-tag--warn"}`}>
                    {endpoint.authRequired ? "Sign-in required" : "Open to everyone"}
                  </span>
                </div>
                <p className="panel-text">{endpoint.ownershipRule}</p>
                {endpoint.note && (
                  <p className={`text-xs ${endpoint.severity === "risk" ? "text-red-300" : "text-amber-300"}`}>
                    {endpoint.note}
                  </p>
                )}
              </li>
            ))}
          </ul>
        )}
      </Card>

      {review.isSupabase && review.rlsSql && (
        <Card>
          <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
            <PartHeading>Supabase Row-Level Security</PartHeading>
            <button type="button" onClick={handleCopyRls} className="diagram-tool-btn">
              {copiedRls ? <Check size={14} aria-hidden /> : <Copy size={14} aria-hidden />}
              <span>{copiedRls ? "Copied" : "Copy SQL"}</span>
            </button>
          </div>
          <pre className="p-3.5 rounded-xl bg-surface-0 border border-default text-xs font-mono text-zinc-200 overflow-x-auto whitespace-pre-wrap">
            {review.rlsSql}
          </pre>
        </Card>
      )}

      <Card>
        <PartHeading count={review.secrets.length}>Secrets that stay on the server</PartHeading>
        <ul className="panel-rows">
          {review.secrets.map((secret) => (
            <li key={secret.envVar} className="space-y-1">
              <div className="flex flex-wrap items-baseline justify-between gap-x-4">
                <code className="text-xs font-mono text-white">{secret.envVar}</code>
                <span className="text-xs text-zinc-500">never in {secret.neverExposeIn}</span>
              </div>
              <p className="panel-text">{secret.reason}</p>
            </li>
          ))}
        </ul>
      </Card>
    </div>
  );
}

// ─── Traceability & Consistency ──────────────────────────────

const tabLabel = (tab: TabId) => TABS.find(({ id }) => id === tab)?.label ?? tab;

export function HealthPanel({
  blueprint,
  onSelectTab,
}: {
  blueprint: Blueprint;
  onSelectTab?: (tab: TabId) => void;
}) {
  const report = useMemo(() => analyzeBlueprintConsistency(blueprint), [blueprint]);
  return (
    <div className="space-y-4">

      <Card>
        <div className="health-score">
          <p>
            <strong>{report.healthScore}</strong> of 100
          </p>
          <p className="panel-text">
            How well the parts of this blueprint fit together. {report.metrics.connectedFeatures} of{" "}
            {countLabel(report.metrics.totalFeatures, "feature")} have their own endpoints, tables and screens.
          </p>
        </div>
      </Card>

      <Card>
        <PartHeading count={report.issues.length}>What does not fit yet</PartHeading>
        {report.issues.length === 0 ? (
          <p className="panel-text">Every screen, feature, endpoint and table is connected.</p>
        ) : (
          <ul className="panel-rows">
            {report.issues.map((issue) => (
              <li key={issue.id} className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div className="space-y-1 min-w-0">
                  <div className="panel-tags">
                    <SeverityTag level={issue.severity} />
                    <h4>{issue.title}</h4>
                  </div>
                  <p className="panel-text">{issue.detail}</p>
                </div>
                {onSelectTab && (
                  <Button size="sm" className="self-start sm:self-center" onClick={() => onSelectTab(issue.targetTab)}>
                    Open {tabLabel(issue.targetTab)}
                  </Button>
                )}
              </li>
            ))}
          </ul>
        )}
      </Card>

      <Card>
        <PartHeading count={report.links.length}>What each feature uses</PartHeading>
        {report.links.length === 0 ? (
          <p className="panel-text">This blueprint has no features yet.</p>
        ) : (
          <ul className="panel-rows">
            {report.links.map((link, index) => (
              <li key={`${link.feature}-${index}`}>
                <h4>{link.feature}</h4>
                <dl className="feature-uses">
                  {[
                    { label: "Endpoints", names: link.endpoints, code: true },
                    { label: "Tables", names: link.tables, code: true },
                    { label: "Screens", names: link.screens, code: false },
                  ].map(({ label, names, code }) => (
                    <div key={label}>
                      <dt>{label}</dt>
                      <dd className={code && names.length ? "font-mono" : undefined}>{names.join(", ") || "None"}</dd>
                    </div>
                  ))}
                </dl>
              </li>
            ))}
          </ul>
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

export function UiPanel({ blueprint, blueprintId }: { blueprint: Blueprint; blueprintId?: string | null }) {
  const [activeScreen, setActiveScreen] = useState<UiScreen | null>(null);
  const screens = blueprint.screens || [];
  return (
    <div>
      <div className="screen-definition-grid">
        {screens.map((screen, index) => (
          <Card key={`${screen.name}-${index}`} className="screen-definition">
            <ScreenMiniWireframe screen={screen} />
            <h3>
              {emojiToIcon(screen.icon, 16)}
              {screen.name}
            </h3>
            <p className="panel-text">{screen.components}</p>
            {blueprintId && (
              <Button size="sm" icon={<Eye size={16} aria-hidden />} onClick={() => setActiveScreen(screen)}>
                Try this screen
              </Button>
            )}
          </Card>
        ))}
      </div>
      {!screens.length && (
        <p className="panel-empty">This blueprint has no screens yet.</p>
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
                {activeScreen?.name || "Screen"}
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
              {activeScreen && blueprintId && (
                <Suspense fallback={<p className="panel-empty" role="status">Starting the app…</p>}>
                  <LazyScreenPreview blueprintId={blueprintId} screen={activeScreen.name} />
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
        <p className="panel-empty">This blueprint has no architecture yet.</p>
      </div>
    );
  const flowSteps = resolveFlowSteps(architecture.flow || "", {
    frontend: architecture.frontend || "",
    backend: architecture.backend || "",
    database: architecture.database || "",
  });

  return (
    <div className="space-y-6">
      <dl className="architecture-layers">
        {[
          { label: "Frontend", value: architecture.frontend },
          { label: "Backend", value: architecture.backend },
          { label: "Sign-in", value: architecture.auth },
          { label: "Database", value: architecture.database },
          { label: "Hosting", value: architecture.hosting },
        ].map(({ label, value }) => (
          <div key={label}>
            <dt>{label}</dt>
            <dd>{value || "Not chosen yet"}</dd>
          </div>
        ))}
      </dl>

      <section>
        <div className="panel-views">
          <SegmentedControl
            ariaLabel="Architecture visualization"
            value={viewMode}
            onChange={setViewMode}
            options={[
              { value: "flow", label: "Path of a request" },
              { value: "canvas", label: "Map" },
            ]}
          />
        </div>
        {viewMode === "canvas" ? (
          <Suspense fallback={<div className="panel-empty">Loading the map…</div>}>
            <LazyArchTopologyCanvas architecture={architecture} />
          </Suspense>
        ) : (
          <div className="arch-flow-track">
            <div className="arch-flow-row">
              {flowSteps.map((step, i) => (
                <React.Fragment key={`${step}-${i}`}>
                  <div className="arch-flow-step">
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
        )}
      </section>
    </div>
  );
}

// ─── Effort ──────────────────────────────────────────────────

export function EffortPanel({ blueprint }: { blueprint: Blueprint }) {
  const effort = blueprint.effort || {};
  const complexityText = effort.complexity || blueprint.complexity || "Not estimated";
  const complexityDetail = complexityText.length > 48 ? complexityText : null;

  const tablesCount = blueprint.schema?.length || 0;
  const routesCount = blueprint.endpoints?.length || 0;
  const screensCount = blueprint.screens?.length || 0;
  const tasks = blueprint.tasks || [];
  const coreWeight = Math.max(1, tablesCount * 2 + routesCount * 1.5 + screensCount * 2 + 3);
  const dataPct = Math.round(((tablesCount * 2 + 1) / coreWeight) * 86);
  const apiPct = Math.round(((routesCount * 1.5 + 1) / coreWeight) * 86);
  const uiPct = Math.round(((screensCount * 2 + 1) / coreWeight) * 86);
  const qaPct = Math.max(10, 100 - dataPct - apiPct - uiPct);
  const distribution = [
    {
      label: "Database",
      pct: dataPct,
      color: "#34D399",
    },
    {
      label: "Server and sign-in",
      pct: apiPct,
      color: "#7C7CF4",
    },
    {
      label: "Screens",
      pct: uiPct,
      color: "#38BDF8",
    },
    {
      label: "Testing and launch",
      pct: qaPct,
      color: "#FBBF24",
    },
  ];

  const cards = [
    {
      label: "Time",
      value: effort.time || "Not estimated",
      icon: Calendar,
    },
    {
      label: "Complexity",
      value: complexityDetail ? (blueprint.complexity || "See details") : complexityText,
      icon: Zap,
    },
    {
      label: "Cost",
      value: sanitizeEffortCostDisplay(effort.cost),
      icon: DollarSign,
    },
    {
      label: "Team",
      value: effort.team || "Not estimated",
      icon: Users,
    },
  ];

  const milestones = tasks.length > 0
    ? tasks.slice(0, 6).map((task) => ({
        phase: `${task.id}: ${task.title}${typeof task.estimatedHours === "number" ? ` (${task.estimatedHours}h)` : ""}`,
        desc:
          task.description ||
          [
            task.phase ? `Phase: ${task.phase}.` : null,
            task.dependencies.length ? `Comes after ${task.dependencies.join(", ")}.` : null,
            task.tableRefs?.length ? `Tables: ${task.tableRefs.join(", ")}.` : null,
            task.endpointRefs?.length ? `Endpoints: ${task.endpointRefs.join(", ")}.` : null,
          ]
            .filter(Boolean)
            .join(" ") ||
          `Implements ${task.featureRef || blueprint.appName}.`,
      }))
    : [
        {
          phase: "Define the foundations",
          desc: `Create ${tablesCount || "the main"} tables in ${blueprint.architecture?.database || "the database"} and set the secret values.`,
        },
        {
          phase: "Build the core behaviour",
          desc: `Set up ${blueprint.architecture?.auth || "sign-in"} and build ${routesCount || "the most important"} endpoints in ${blueprint.architecture?.backend || "the backend"}.`,
        },
        {
          phase: "Connect the interface",
          desc: `Build ${screensCount || "the main"} screens in ${blueprint.architecture?.frontend || "the frontend"} and connect them to the endpoints.`,
        },
        {
          phase: "Test and launch",
          desc: `Go through the most important steps, check the error messages and put it online with ${blueprint.architecture?.hosting || "a hosting service"}.`,
        },
      ];

  return (
    <div className="space-y-6">

      {/* Effort metrics grid */}
      <div className="blueprint-card-grid effort-metrics">
        {cards.map(({ label, value, icon: Icon }) => (
          <SpotlightCard
            key={label}
            className="effort-metric"
            spotlightColor="rgba(124, 124, 244, 0.10)"
          >
            <h3>
              <Icon size={16} aria-hidden />
              {label}
            </h3>
            <p className={`effort-metric-value${value.length > 48 ? " effort-metric-value--long" : ""}`}>{value}</p>
          </SpotlightCard>
        ))}
      </div>

      <Card>
        <PartHeading>Where the work goes</PartHeading>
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
        <PartHeading>What to build first</PartHeading>
        <ol className="effort-sequence">
          {milestones.map((item, index) => (
            <li key={item.phase}>
              <span>{index + 1}</span>
              <div>
                <h4>{item.phase}</h4>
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
