import type { MouseEvent } from "react";
import { useReducedMotion } from "framer-motion";
import { ArrowUpRight, Database, GitBranch, Layers } from "../ui/icons";
import { Link } from "react-router-dom";
import { Constellation } from "../constellation/Constellation";

const examples = [
  {
    name: "Team workspace",
    seed: "workspace",
    variant: "kanban",
    title: "The structure behind teamwork.",
    text: "Projects, members, and tasks—connected through a shared data model.",
    entities: ["teams", "projects", "tasks"],
    path: "POST /api/projects",
    screen: "Project overview",
    idea: "Multi-tenant team workspace with project boards, assigned tasks, comments, and workspace permissions.",
  },
  {
    name: "Analytics dashboard",
    seed: "analytics",
    variant: "metrics",
    title: "From events to understanding.",
    text: "A clear path from incoming events to the metrics your team needs.",
    entities: ["events", "reports", "metrics"],
    path: "GET /api/reports",
    screen: "Metrics dashboard",
    idea: "Product analytics dashboard tracking user funnel events, custom cohorts, and scheduled team reports.",
  },
  {
    name: "Booking platform",
    seed: "booking",
    variant: "calendar",
    title: "Every appointment, accounted for.",
    text: "Availability, customers, and bookings with explicit relationships.",
    entities: ["services", "slots", "bookings"],
    path: "POST /api/bookings",
    screen: "Booking calendar",
    idea: "Service scheduling platform with real-time slot availability, automated reminders, and customer booking portals.",
  },
] as const;

function ExampleThumbnail({ variant }: { variant: "kanban" | "metrics" | "calendar" }) {
  if (variant === "metrics") {
    return (
      <div className="example-mini-ui example-mini-ui--metrics" aria-hidden="true">
        {[38, 62, 54, 84, 72, 95, 68].map((h, i) => (
          <span key={i} style={{ height: `${h}%` }} />
        ))}
      </div>
    );
  }
  if (variant === "calendar") {
    return (
      <div className="example-mini-ui example-mini-ui--calendar" aria-hidden="true">
        {[true, false, true, true, false, false, true, false].map((booked, i) => (
          <i key={i} className={booked ? "is-booked" : undefined} />
        ))}
      </div>
    );
  }
  return (
    <div className="example-mini-ui example-mini-ui--kanban" aria-hidden="true">
      <span><i /><i /></span>
      <span><i /><i /><i /></span>
      <span><i /></span>
    </div>
  );
}

export function ProofSection() {
  const reducedMotion = useReducedMotion();

  const updateSpot = (e: MouseEvent<HTMLElement>) => {
    if (reducedMotion) return;
    const rect = e.currentTarget.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return;
    e.currentTarget.style.setProperty("--card-spot-x", `${e.clientX - rect.left}px`);
    e.currentTarget.style.setProperty("--card-spot-y", `${e.clientY - rect.top}px`);
    e.currentTarget.style.setProperty("--card-spot-opacity", "1");
  };

  return (
    <section className="landing-section">
      <div className="landing-container">
        <div className="section-intro section-intro--row">
          <div>
            <p className="eyebrow">
              03 / DIFFERENT IDEAS. CONNECTED FOUNDATIONS.
            </p>
            <h2>
              See the architecture
              <br />
              behind the possibility.
            </h2>
          </div>
          <Link className="landing-text-link" to="/gallery">
            Explore the gallery <ArrowUpRight size={16} />
          </Link>
        </div>
        <div className="example-grid">
          {examples.map((example) => (
            <article
              key={example.seed}
              className="blueprint-example spotlight-surface"
              onMouseMove={updateSpot}
              onMouseLeave={(e) => e.currentTarget.style.setProperty("--card-spot-opacity", "0")}
            >
              <div className="example-blueprint-art">
                <Constellation seed={example.seed} static size={240} />
                <div className="example-art-top">
                  <span>{example.name}</span>
                  <ExampleThumbnail variant={example.variant} />
                </div>
                <div className="example-entities">
                  {example.entities.map((entity) => (
                    <span key={entity}>
                      <Database size={12} />
                      {entity}
                    </span>
                  ))}
                </div>
                <div className="example-artifact-row">
                  <GitBranch size={13} />
                  <code>{example.path}</code>
                </div>
                <div className="example-artifact-row">
                  <Layers size={13} />
                  {example.screen}
                </div>
              </div>
              <div className="example-copy">
                <small>ILLUSTRATIVE BLUEPRINT</small>
                <h3>{example.title}</h3>
                <p>{example.text}</p>
                <Link
                  to={`/create?idea=${encodeURIComponent(example.idea)}`}
                  className="example-use-link"
                >
                  Use as Studio template <ArrowUpRight size={13} />
                </Link>
              </div>
            </article>
          ))}
        </div>
      </div>
    </section>
  );
}
