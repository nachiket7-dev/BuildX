import { useId, useState } from "react";
import { AnimatePresence, motion, useReducedMotion } from "framer-motion";
import { spring, swap } from "../lib/motion";
import type { StackSpec } from "../lib/types";

export const STACK_LABELS: Record<string, string> = {
  next: "Next.js",
  express: "Express",
  fastify: "Fastify",
  postgres: "Postgres",
  supabase: "Supabase",
  mongo: "MongoDB",
  jwt: "JWT",
  clerk: "Clerk",
  nextauth: "NextAuth",
};
const layers = [
  {
    name: "Interface",
    detail: "The screens, and what is on each of them.",
    file: "interface / screens",
  },
  {
    name: "Logic",
    detail: "The endpoints and the sign-in behind the screens.",
    file: "services / api",
  },
  {
    name: "Data",
    detail: "The tables, and how they are connected.",
    file: "database / schema",
  },
];

/** An explorable illustration of blueprint outputs, never a generated preview. */
export function StudioBlueprint({ stack }: { stack: StackSpec }) {
  const [active, setActive] = useState(0);
  const pillId = useId();
  const reducedMotion = useReducedMotion();
  const isMongo = stack.db === "mongo";
  const isSupabase = stack.db === "supabase";
  const apiPrefix = stack.framework === "next" ? "/api" : "/api/v1";

  return (
    <figure
      className="studio-blueprint"
      aria-label="Explore the layers of a blueprint"
    >
      <div className="studio-scene" aria-hidden="true" data-layer={active}>
        <div className="studio-orbit" />
        <div className="studio-spine" />
        {[2, 1, 0].map((index) => (
          <div
            key={index}
            onClick={() => setActive(index)}
            className={`studio-plane studio-plane--${index} ${active === index ? "is-active" : ""}`}
          >
            <div className="studio-plane-header">
              <span>{layers[index].file}</span>
            </div>
            {index === 0 ? (
              <div className="studio-wireframe">
                <div className="studio-wire-nav">
                  <b />
                  <i />
                  <i />
                  <i />
                </div>
                <div className="studio-wire-main">
                  <div className="studio-wire-heading" />
                  <div className="studio-wire-cards">
                    <i />
                    <i />
                    <i />
                  </div>
                  <div className="studio-wire-chart">
                    <i />
                    <i />
                    <i />
                    <i />
                    <i />
                    <i />
                    <i />
                    <i />
                  </div>
                </div>
              </div>
            ) : index === 1 ? (
              <div className="studio-api-art">
                <div>
                  <b>GET</b>
                  <span>{apiPrefix}/projects</span>
                  <i />
                </div>
                <div>
                  <b>POST</b>
                  <span>{apiPrefix}/generate</span>
                  <i />
                </div>
                <p>
                  <span>◆</span> {STACK_LABELS[stack.auth]} authentication
                </p>
              </div>
            ) : (
              <div className="studio-data-art">
                <div>
                  <strong>{isSupabase ? "public.projects" : "projects"}</strong>
                  <span>
                    {isMongo ? "_id" : "id"} <i>{isMongo ? "objectId" : "uuid"}</i>
                  </span>
                  <span>
                    {isMongo ? "ownerId" : "owner_id"} <i>{isSupabase ? "auth.uid" : "ref"}</i>
                  </span>
                </div>
                <b>─ ─</b>
                <div>
                  <strong>{isSupabase ? "public.members" : "members"}</strong>
                  <span>
                    {isMongo ? "_id" : "id"} <i>{isMongo ? "objectId" : "uuid"}</i>
                  </span>
                  <span>
                    role <i>{isMongo ? "string" : "text"}</i>
                  </span>
                </div>
              </div>
            )}
            <span className="studio-plane-tag">
              {index === 0
                ? "Screens"
                : index === 1
                  ? STACK_LABELS[stack.framework]
                  : STACK_LABELS[stack.db]}
            </span>
          </div>
        ))}
      </div>
      <figcaption>
        <div
          className="studio-layer-controls"
          role="group"
          aria-label="Blueprint layers"
        >
          {layers.map((layer, index) => {
            const selected = active === index;
            return (
              <button
                type="button"
                key={layer.name}
                aria-pressed={selected}
                onClick={() => setActive(index)}
                onKeyDown={(e) => {
                  if (e.key === "ArrowRight") {
                    e.preventDefault();
                    const next = (index + 1) % layers.length;
                    setActive(next);
                    (e.currentTarget.parentElement?.children[next] as HTMLButtonElement | undefined)?.focus();
                  } else if (e.key === "ArrowLeft") {
                    e.preventDefault();
                    const prev = (index - 1 + layers.length) % layers.length;
                    setActive(prev);
                    (e.currentTarget.parentElement?.children[prev] as HTMLButtonElement | undefined)?.focus();
                  }
                }}
              >
                {selected && (
                  <motion.i
                    layoutId={`studio-layer-${pillId}`}
                    className="studio-layer-pill"
                    aria-hidden="true"
                    transition={spring(reducedMotion)}
                  />
                )}
                <b>{layer.name}</b>
              </button>
            );
          })}
        </div>
        <AnimatePresence mode="wait" initial={false}>
          <motion.p
            key={active}
            {...swap(reducedMotion)}
          >
            {layers[active].detail}
          </motion.p>
        </AnimatePresence>
      </figcaption>
    </figure>
  );
}
