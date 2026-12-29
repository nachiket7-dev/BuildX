import { Blueprint, BlueprintSchema, StackSpec } from "../types";
import type { AgenticEventSink } from "../orchestrator";
import { coerceBlueprintInput, hasPlan, PLAN_EXAMPLES } from "../normalizeBlueprint";
import { AgentOptions, runEngineeringAgent } from "./engine";
import { revision } from "./validation";

/** Times a missing plan fails the check. After that the blueprint is kept without one, not lost. */
const PLAN_REMINDERS = 2;

/** BuildX writes the app and its tables from the plan, so the AI has no code to write here. */
const NO_CODE = { frontend: "", backend: "", sql: "" };

/** Structured specification work uses the same inspect/act/review loop as code work. */
export async function buildBlueprint(
  idea: string,
  model: string | undefined,
  stack: StackSpec,
  sink: AgenticEventSink,
  signal?: AbortSignal,
  existing?: Blueprint,
  call?: AgentOptions["call"],
  { requirePlan = !existing, ...recovery }: Pick<AgentOptions, "resume" | "checkpoint"> & {
    requirePlan?: boolean;
  } = {},
): Promise<Blueprint> {
  const selected = {
    framework: stack?.framework || "express",
    db: stack?.db || "postgres",
    auth: stack?.auth || "jwt",
  };
  const template: Omit<Blueprint, "code"> = {
    stack: selected,
    appName: "Application",
    description: "Describe the application",
    targetUsers: "Identify users",
    complexity: "Medium",
    features: { authentication: [], core: [], admin: [], optional: [] },
    schema: [],
    endpoints: [],
    screens: [],
    architecture: {
      frontend:
        selected.framework === "next" ? "Next.js App Router" : "React + Vite",
      backend: selected.framework === "fastify" ? "Fastify" : "Express",
      database: selected.db,
      auth: selected.auth,
      hosting: "Specify deployment",
      flow: "Specify request flow",
    },
    effort: {
      time: "Estimate",
      complexity: "Explain",
      cost: "Estimate",
      team: "Estimate",
    },
    ...PLAN_EXAMPLES,
    assumptions: [],
    openQuestions: [],
  };
  let start = template;
  if (existing) {
    const { code: _code, ...spec } = existing;
    start = spec;
  }
  let planReminders = 0;
  const combined = signal
    ? AbortSignal.any([signal, AbortSignal.timeout(8 * 60_000)])
    : AbortSignal.timeout(8 * 60_000);
  sink.status?.("Designing and checking the application blueprint");
  sink.progress?.(5);
  const result = await runEngineeringAgent(
    `Design a complete blueprint for: ${idea}. Edit only blueprint.json. Its current structure is the required output contract. ${existing ? "Refine the existing specification, preserve unrelated features, and only change stack choices when the user asks." : "Preserve selected stack " + JSON.stringify(selected) + "."} Add concrete features, userStories (each with testable WHEN ... THEN ... SHALL ... acceptanceCriteria linked to features), an ordered tasks build plan (with dependencies, estimatedHours, and featureRef/endpointRefs/tableRefs/screenRefs matching the entities), assumptions, openQuestions, relational schema with columns, endpoints with auth requirements, screens, architecture, effort estimates tied to the task plan, and optional Mermaid diagrams. People whom others see, such as the author of a review, have a name column, because email addresses stay private. No placeholders. This is specification work, not a claim of a built application. Use run_check with kind typecheck and project . to validate the blueprint contract. Resolve diagnostics and request independent review.`,
    [
      {
        path: "blueprint.json",
        content: JSON.stringify(start, null, 2),
      },
    ],
    {
      ...recovery,
      taskKind: 'blueprint',
      model,
      call,
      signal: combined,
      check: async (files, kind) => {
        const errors: string[] = [];
        try {
          const blueprint = BlueprintSchema.parse({
            ...JSON.parse(files["blueprint.json"]),
            code: NO_CODE,
          });
          if (
            !existing &&
            (blueprint.stack?.framework !== selected.framework ||
              blueprint.stack?.db !== selected.db ||
              blueprint.stack?.auth !== selected.auth)
          )
            errors.push("Selected stack must be preserved exactly");
          if (
            !blueprint.features.core.length ||
            !blueprint.schema.length ||
            !blueprint.endpoints.length ||
            !blueprint.screens.length
          )
            errors.push(
              "Core features, schema, endpoints and screens must be populated",
            );
          if (requirePlan && !hasPlan(blueprint) && planReminders < PLAN_REMINDERS) {
            planReminders++;
            errors.push(
              "userStories and tasks must be written for this application: replace the example rows with real stories and an ordered build plan",
            );
          }
          if (Object.keys(files).some((path) => path !== "blueprint.json"))
            errors.push("Only blueprint.json is part of this workflow");
        } catch (error) {
          errors.push(String(error));
        }
        return {
          kind,
          revision: revision(files),
          status: errors.length ? "failed" : "passed",
          output: errors.length
            ? errors.join("\n")
            : "The blueprint is complete and valid.",
        };
      },
    },
    (event, data) => {
      if (event === "thinking") sink.status?.(data.step);
      if (event === "agent_plan")
        sink.agentEvent?.({
          agent: "pm",
          status: "thinking",
          log: data.plan.join(" → "),
        });
      if (event === "validation") sink.status?.(data.output);
    },
  );
  const output = result.stagedDiffs["blueprint.json"]?.modified;
  if (!output) throw new Error("Agent did not produce a blueprint");
  const parsed = coerceBlueprintInput({ ...JSON.parse(output), code: NO_CODE });
  BlueprintSchema.parse(parsed);
  const authorUsed = (result.modelAttempts || [])
    .filter((attempt) => attempt.stage === "IMPLEMENTATION" && attempt.outcome === "succeeded")
    .at(-1)?.modelUsed;
  const blueprint: Blueprint = {
    ...parsed,
    ...(authorUsed && !parsed.modelUsed ? { modelUsed: authorUsed } : {}),
  };
  for (const [key, value] of Object.entries(blueprint))
    sink.section?.(key, value);
  sink.progress?.(100);
  sink.complete?.(blueprint);
  return blueprint;
}
