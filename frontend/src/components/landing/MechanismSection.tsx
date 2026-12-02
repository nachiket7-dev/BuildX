import { useId, useState, type MouseEvent } from "react";
import { AnimatePresence, motion, useReducedMotion } from "framer-motion";
import {
  ArrowUpRight,
  Braces,
  Check,
  Database,
  GitPullRequest,
  Layers,
} from "../ui/icons";
import { AnimatedBeam, type AnimatedBeamEdge } from "../ui/AnimatedBeam";

const SCHEMA_TABLES = [
  {
    name: "teams",
    fields: [
      { name: "id", tag: "PK · uuid" },
      { name: "name", tag: "text" },
      { name: "created_at", tag: "timestamp" },
    ],
    relation: "teams.id ──▶ projects.team_id (1:N ownership)",
  },
  {
    name: "projects",
    fields: [
      { name: "id", tag: "PK · uuid" },
      { name: "team_id", tag: "FK · teams.id" },
      { name: "name", tag: "text" },
    ],
    relation: "projects.id ──▶ tasks.project_id · belongs to teams",
  },
  {
    name: "tasks",
    fields: [
      { name: "id", tag: "PK · uuid" },
      { name: "project_id", tag: "FK · projects.id" },
      { name: "status", tag: "text" },
    ],
    relation: "tasks.project_id ──▶ projects.id (indexed foreign key)",
  },
] as const;

const SCHEMA_BEAMS: AnimatedBeamEdge[] = [
  {
    id: "teams-projects",
    d: "M 176 92 C 212 92, 214 54, 244 54",
    fromColor: "rgba(52, 211, 153, 0.25)",
    toColor: "rgba(124, 124, 244, 0.95)",
    duration: 2.6,
  },
  {
    id: "projects-tasks",
    d: "M 376 54 C 408 54, 410 92, 444 92",
    fromColor: "rgba(124, 124, 244, 0.25)",
    toColor: "rgba(56, 189, 248, 0.95)",
    delay: 0.7,
    duration: 2.6,
  },
];

const WORKFLOW_STAGES = [
  {
    kicker: "01 / YOUR BRIEF",
    summary:
      "Describe who the app serves, the essential features, and your preferred stack. Your draft stays with you when you sign in.",
    previewLabel: "STUDIO COMPOSER",
    chips: ["Next.js", "PostgreSQL", "Clerk Auth"],
    lines: [
      { label: "Goal", text: "Multi-tenant analytics workspace for revenue teams" },
      { label: "Core", text: "Cohort retention, live webhooks, role-based access" },
    ],
  },
  {
    kicker: "02 / YOUR BLUEPRINT",
    summary:
      "Inspect the features, data model, API endpoints, screens, architecture, diagrams, and effort estimate in one place.",
    previewLabel: "CONNECTED ARTIFACTS",
    chips: ["4 tables", "9 endpoints", "6 screens"],
    lines: [
      { label: "Schema", text: "orgs ─< projects ─< events (indexed FK)" },
      { label: "API", text: "POST /api/projects · GET /api/metrics" },
    ],
  },
  {
    kicker: "03 / YOUR WORKSPACE",
    summary:
      "Ask for a change, review the proposed diff, and decide what to keep. Explore the preview or export the project.",
    previewLabel: "CORTEX DIFF + PREVIEW",
    chips: ["+14 −3 lines", "Preview Live", "GitHub ready"],
    lines: [
      { label: "Patch", text: "+ export function CohortChart({ range }) {" },
      { label: "State", text: "All runtime checks clean · port verified" },
    ],
  },
] as const;

export function MechanismSection() {
  const [diff, setDiff] = useState(true);
  const [destination, setDestination] = useState(0);
  const [workflow, setWorkflow] = useState(0);
  const [activeTable, setActiveTable] = useState<number>(1);
  const uid = useId();
  const reducedMotion = useReducedMotion();

  const updateSpot = (e: MouseEvent<HTMLElement>) => {
    if (reducedMotion) return;
    const rect = e.currentTarget.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return;
    e.currentTarget.style.setProperty("--card-spot-x", `${e.clientX - rect.left}px`);
    e.currentTarget.style.setProperty("--card-spot-y", `${e.clientY - rect.top}px`);
    e.currentTarget.style.setProperty("--card-spot-opacity", "1");
  };

  const clearSpot = (e: MouseEvent<HTMLElement>) => {
    e.currentTarget.style.setProperty("--card-spot-opacity", "0");
  };

  const destinations = [
    {
      Icon: Layers,
      label: "App preview",
      detail: "Explore the generated interface inside your workspace.",
    },
    {
      Icon: Braces,
      label: "Source code ZIP",
      detail: "Take the project files with you for local development.",
    },
    {
      Icon: GitPullRequest,
      label: "GitHub export",
      detail: "Send your project to your connected GitHub account.",
    },
  ];
  const activeWorkflow = WORKFLOW_STAGES[workflow];

  return (
    <>
      <section className="landing-section" id="features">
        <div className="landing-container">
          <div className="section-intro">
            <p className="eyebrow">01 / ROOM TO BUILD</p>
            <h2>
              From the big picture
              <br />
              to the last detail.
            </h2>
            <p>
              A connected place to understand your architecture, work with your
              code, and see what takes shape.
            </p>
          </div>
          <div className="capability-grid">
            <article
              className="capability-card capability-card--wide spotlight-surface"
              onMouseMove={updateSpot}
              onMouseLeave={clearSpot}
            >
              <div className="capability-copy">
                <span className="feature-icon">
                  <Database size={20} />
                </span>
                <h3>Structure before syntax.</h3>
                <p>
                  Explore the schema, endpoints, and screens behind your idea.
                  See how the pieces fit before you start refining.
                </p>
                <p className="schema-demo-relation">
                  {SCHEMA_TABLES[activeTable].relation}
                </p>
              </div>
              <div
                className="schema-demo"
                aria-label="Example data model connecting teams, projects, and tasks"
              >
                <AnimatedBeam
                  viewBox="0 0 620 140"
                  className="schema-demo-beams"
                  edges={SCHEMA_BEAMS}
                />
                {SCHEMA_TABLES.map((table, index) => {
                  const focused = activeTable === index;
                  return (
                    <button
                      type="button"
                      className={`schema-table ${focused ? "is-focused" : ""}`}
                      key={table.name}
                      aria-pressed={focused}
                      onMouseEnter={() => setActiveTable(index)}
                      onFocus={() => setActiveTable(index)}
                      onClick={() => setActiveTable(index)}
                    >
                      <strong>
                        <Database size={12} />
                        {table.name}
                      </strong>
                      {table.fields.map((field) => (
                        <span
                          key={field.name}
                          className={
                            field.tag.startsWith("FK")
                              ? "is-fk"
                              : field.tag.startsWith("PK")
                                ? "is-pk"
                                : undefined
                          }
                        >
                          <span>{field.name}</span>
                          <small>{field.tag}</small>
                        </span>
                      ))}
                    </button>
                  );
                })}
              </div>
            </article>
            <article
              className="capability-card spotlight-surface"
              onMouseMove={updateSpot}
              onMouseLeave={clearSpot}
            >
              <span className="feature-icon">
                <GitPullRequest size={20} />
              </span>
              <h3>Every change, in view.</h3>
              <p>
                Ask for a refinement. Review the proposed changes in context and
                decide what belongs in your project.
              </p>
              <div className="diff-demo" aria-label="Example code change">
                <span>
                  TaskCard.tsx <span>{diff ? "+2 −1" : "clean"}</span>
                </span>
                <AnimatePresence mode="wait" initial={false}>
                  <motion.div
                    key={String(diff)}
                    initial={reducedMotion ? false : { opacity: 0, y: 4 }}
                    animate={{ opacity: 1, y: 0 }}
                    exit={reducedMotion ? { opacity: 0 } : { opacity: 0, y: -4 }}
                    transition={{ duration: reducedMotion ? 0 : 0.16 }}
                  >
                    {diff ? (
                      <>
                        <del>− status: &apos;backlog&apos;</del>
                        <ins>+ status: task.status</ins>
                        <ins>+ assignee: task.owner</ins>
                      </>
                    ) : (
                      <>
                        <code>status: &apos;backlog&apos;</code>
                        <code>assignee: null</code>
                      </>
                    )}
                  </motion.div>
                </AnimatePresence>
                <footer>
                  <Check size={12} /> A clear view of what changes
                </footer>
              </div>
              <div
                className="diff-toggle"
                role="group"
                aria-label="Example change view"
              >
                {[
                  { id: false, label: "Original" },
                  { id: true, label: "Proposed change" },
                ].map((option) => {
                  const active = diff === option.id;
                  return (
                    <button
                      key={option.label}
                      type="button"
                      aria-pressed={active}
                      onClick={() => setDiff(option.id)}
                    >
                      {active && (
                        <motion.i
                          layoutId={`diff-pill-${uid}`}
                          className="toggle-pill-bg"
                          aria-hidden="true"
                          transition={
                            reducedMotion
                              ? { duration: 0 }
                              : { type: "spring", stiffness: 420, damping: 34 }
                          }
                        />
                      )}
                      <span>{option.label}</span>
                    </button>
                  );
                })}
              </div>
            </article>
            <article
              className="capability-card spotlight-surface"
              onMouseMove={updateSpot}
              onMouseLeave={clearSpot}
            >
              <span className="feature-icon">
                <Braces size={20} />
              </span>
              <h3>Your code. Your next step.</h3>
              <p>
                Keep working in the editor, explore the app preview, or export
                your project for local development.
              </p>
              <div className="export-demo">
                {destinations.map(({ Icon, label }, index) => {
                  const active = destination === index;
                  return (
                    <button
                      type="button"
                      key={label}
                      aria-pressed={active}
                      onClick={() => setDestination(index)}
                    >
                      {active && (
                        <motion.i
                          layoutId={`export-pill-${uid}`}
                          className="export-pill-bg"
                          aria-hidden="true"
                          transition={
                            reducedMotion
                              ? { duration: 0 }
                              : { type: "spring", stiffness: 390, damping: 32 }
                          }
                        />
                      )}
                      <Icon size={16} />
                      <span>{label}</span>
                      <ArrowUpRight size={14} />
                    </button>
                  );
                })}
              </div>
              <AnimatePresence mode="wait" initial={false}>
                <motion.p
                  key={destination}
                  className="export-description"
                  role="status"
                  initial={reducedMotion ? false : { opacity: 0, y: 4 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={reducedMotion ? { opacity: 0 } : { opacity: 0, y: -4 }}
                  transition={{ duration: reducedMotion ? 0 : 0.16 }}
                >
                  {destinations[destination].detail}
                </motion.p>
              </AnimatePresence>
            </article>
          </div>
        </div>
      </section>
      <section className="landing-section workflow-section" id="how-it-works">
        <div className="landing-container">
          <div className="section-intro">
            <p className="eyebrow">02 / A CLEAR PATH FORWARD</p>
            <h2>One idea. Three steps.</h2>
          </div>
          <div className="workflow-selector" aria-label="Explore the workflow">
            {[
              {
                n: "01",
                title: "Describe the possibility.",
                text: "Start in Studio with your idea, the people it is for, and the stack you want to work with.",
              },
              {
                n: "02",
                title: "Make the plan your own.",
                text: "Explore your blueprint. Refine the data model, review endpoints, and shape the experience.",
              },
              {
                n: "03",
                title: "Bring it into focus.",
                text: "Work through the code, inspect the preview, and export when you are ready to take it further.",
              },
            ].map((step, index) => {
              const active = workflow === index;
              return (
                <button
                  type="button"
                  key={step.n}
                  aria-pressed={active}
                  onClick={() => setWorkflow(index)}
                >
                  {active && (
                    <motion.i
                      layoutId={`workflow-beam-${uid}`}
                      className="workflow-step-beam"
                      aria-hidden="true"
                      transition={
                        reducedMotion
                          ? { duration: 0 }
                          : { type: "spring", stiffness: 360, damping: 32 }
                      }
                    />
                  )}
                  <span>{step.n}</span>
                  <strong>{step.title}</strong>
                  <p>{step.text}</p>
                </button>
              );
            })}
          </div>
          <AnimatePresence mode="wait" initial={false}>
            <motion.div
              key={workflow}
              className="workflow-detail"
              role="status"
              initial={reducedMotion ? false : { opacity: 0, y: 6 }}
              animate={{ opacity: 1, y: 0 }}
              exit={reducedMotion ? { opacity: 0 } : { opacity: 0, y: -4 }}
              transition={{ duration: reducedMotion ? 0 : 0.2, ease: [0.22, 1, 0.36, 1] }}
            >
              <div className="workflow-detail__copy">
                <span>{activeWorkflow.kicker}</span>
                <p>{activeWorkflow.summary}</p>
              </div>
              <div className="workflow-detail__visual" aria-hidden="true">
                <div className="workflow-mini-header">
                  <span>{activeWorkflow.previewLabel}</span>
                  <div className="workflow-mini-chips">
                    {activeWorkflow.chips.map((chip) => (
                      <span key={chip}>{chip}</span>
                    ))}
                  </div>
                </div>
                <div className="workflow-mini-rows">
                  {activeWorkflow.lines.map((line) => (
                    <div key={line.label}>
                      <b>{line.label}</b>
                      <code>{line.text}</code>
                    </div>
                  ))}
                </div>
              </div>
            </motion.div>
          </AnimatePresence>
        </div>
      </section>
    </>
  );
}
