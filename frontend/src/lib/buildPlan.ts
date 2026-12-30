import type { Blueprint, BuildTask } from "./types";

const words = (value: string) => value.toLowerCase().split(/[^a-z0-9]+/).filter(Boolean).join("_");
const singular = (value: string) =>
  value.replace(/ies$/, "y").replace(/(s|x|ch|sh)es$/, "$1").replace(/([^s])s$/, "$1");

/** Same steps, order and ids as the tasks.md the export writes for a blueprint with no tasks. */
function tasksFromBlueprint(blueprint: Blueprint): BuildTask[] {
  const schema = blueprint.schema || [];
  const endpoints = blueprint.endpoints || [];
  const screens = blueprint.screens || [];
  if (!schema.length && !endpoints.length && !screens.length) return [];

  const tableIndex = (path: string) => {
    const parts = path.split("/").map((part) => singular(words(part)));
    return schema.findIndex(({ table }) => parts.includes(singular(words(table))));
  };

  return [
    {
      id: "T-1",
      title: "Configure environment and project dependencies",
      phase: "Foundations",
      dependencies: [],
    },
    ...schema.map(({ table }, index) => ({
      id: `T-DB-${index + 1}`,
      title: `Implement schema & repository for ${table}`,
      phase: "Database",
      dependencies: ["T-1"],
    })),
    ...endpoints.map((endpoint, index) => {
      const table = tableIndex(endpoint.path);
      return {
        id: `T-API-${index + 1}`,
        title: `Implement ${endpoint.method} ${endpoint.path}`,
        phase: "API",
        ...(endpoint.description ? { description: endpoint.description } : {}),
        dependencies: table >= 0 ? [`T-DB-${table + 1}`] : [],
        ...(table >= 0 ? { tableRefs: [schema[table].table] } : {}),
      };
    }),
    ...screens.map((screen, index) => ({
      id: `T-UI-${index + 1}`,
      title: `Build ${screen.name} screen`,
      phase: "Screens",
      ...(screen.components ? { description: screen.components } : {}),
      dependencies: [],
    })),
    {
      id: "T-QA-1",
      title: "Run type checks, tests and a production build",
      phase: "Verification",
      dependencies: [],
    },
  ];
}

/** The steps in their order. Those of the same phase stand together where they follow each other. */
export function phasesOf(tasks: BuildTask[]) {
  const phases: { name?: string; tasks: BuildTask[] }[] = [];
  for (const task of tasks) {
    const last = phases[phases.length - 1];
    if (last && last.name === task.phase) last.tasks.push(task);
    else phases.push({ name: task.phase, tasks: [task] });
  }
  return phases;
}

/** The AI's plan when the blueprint has one; otherwise build steps worked out from the blueprint itself. */
export function buildPlanFor(blueprint: Blueprint) {
  const saved = blueprint.tasks || [];
  const tasks = saved.length ? saved : tasksFromBlueprint(blueprint);
  return {
    stories: blueprint.userStories || [],
    tasks,
    assumptions: blueprint.assumptions || [],
    openQuestions: blueprint.openQuestions || [],
    derived: !saved.length && tasks.length > 0,
  };
}
