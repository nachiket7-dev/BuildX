import { useId, useState } from "react";
import { AnimatePresence, motion, useReducedMotion } from "framer-motion";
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
    detail: "Screens and components, mapped to what your users need.",
    file: "interface / screens",
    number: "01",
  },
  {
    name: "Logic",
    detail: "API routes and authentication that connect the experience.",
    file: "services / api",
    number: "02",
  },
  {
    name: "Data",
    detail: "A database schema that gives every relationship a place.",
    file: "database / schema",
    number: "03",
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
        <span className="studio-dimension studio-dimension--top">
          ANATOMY OF AN IDEA
        </span>
        <div className="studio-spine" />
        {[2, 1, 0].map((index) => (
          <div
            key={index}
            onClick={() => setActive(index)}
            className={`studio-plane studio-plane--${index} ${active === index ? "is-active" : ""}`}
          >
            <div className="studio-plane-header">
              <span>{layers[index].file}</span>
              <span>{layers[index].number}</span>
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
                ? "UI SCREENS"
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
                    transition={
                      reducedMotion
                        ? { duration: 0 }
                        : { type: "spring", stiffness: 380, damping: 32 }
                    }
                  />
                )}
                <span>{layer.number}</span>
                <b>{layer.name}</b>
              </button>
            );
          })}
        </div>
        <AnimatePresence mode="wait" initial={false}>
          <motion.p
            key={active}
            initial={reducedMotion ? false : { opacity: 0, y: 4 }}
            animate={{ opacity: 1, y: 0 }}
            exit={reducedMotion ? { opacity: 0 } : { opacity: 0, y: -4 }}
            transition={{ duration: reducedMotion ? 0 : 0.16 }}
          >
            {layers[active].detail}
          </motion.p>
        </AnimatePresence>
        <span className="studio-illustration-label">
          Illustrative architecture · Select a layer to explore
        </span>
      </figcaption>
    </figure>
  );
}
