import type { Blueprint } from './types';
import { deriveScreenPath, normalizeScreenPath } from './normalizeBlueprint';

export interface BlueprintExportMeta {
  buildxId?: string;
  buildxUrl?: string;
}

type CanonicalStack = {
  framework: 'next' | 'express' | 'fastify';
  db: 'postgres' | 'supabase' | 'mongo';
  auth: 'jwt' | 'clerk' | 'nextauth';
};

function resolveCanonicalStack(bp: Blueprint): CanonicalStack {
  const backend = (bp.architecture?.backend || '').toLowerCase();
  const frontend = (bp.architecture?.frontend || '').toLowerCase();
  const database = (bp.architecture?.database || '').toLowerCase();
  const authText = (bp.architecture?.auth || '').toLowerCase();

  const framework: CanonicalStack['framework'] =
    bp.stack?.framework === 'next' || bp.stack?.framework === 'express' || bp.stack?.framework === 'fastify'
      ? bp.stack.framework
      : backend.includes('fastify')
        ? 'fastify'
        : backend.includes('express')
          ? 'express'
          : backend.includes('next') || frontend.includes('next')
            ? 'next'
            : 'express';

  const db: CanonicalStack['db'] =
    bp.stack?.db === 'postgres' || bp.stack?.db === 'supabase' || bp.stack?.db === 'mongo'
      ? bp.stack.db
      : database.includes('supabase')
        ? 'supabase'
        : database.includes('mongo')
          ? 'mongo'
          : 'postgres';

  const auth: CanonicalStack['auth'] =
    bp.stack?.auth === 'jwt' || bp.stack?.auth === 'clerk' || bp.stack?.auth === 'nextauth'
      ? bp.stack.auth
      : authText.includes('clerk')
        ? 'clerk'
        : authText.includes('nextauth') || authText.includes('next-auth') || authText.includes('auth.js')
          ? 'nextauth'
          : 'jwt';

  return { framework, db, auth };
}

/** Generate a compact, canonical Build Coach-compatible blueprint.json without starter code or diagrams. */
export function generateBlueprintJsonFile(bp: Blueprint, meta?: BlueprintExportMeta): string {
  const sourceBuildx: Record<string, string> = {};
  if (meta?.buildxId?.trim()) sourceBuildx.id = meta.buildxId.trim();
  if (meta?.buildxUrl?.trim()) sourceBuildx.url = meta.buildxUrl.trim();
  if (bp.githubUrl?.trim()) sourceBuildx.githubUrl = bp.githubUrl.trim();

  const payload = {
    appName: bp.appName,
    description: bp.description,
    targetUsers: bp.targetUsers,
    complexity: bp.complexity,
    stack: resolveCanonicalStack(bp),
    architecture: bp.architecture,
    features: {
      authentication: bp.features?.authentication ?? [],
      core: bp.features?.core ?? [],
      admin: bp.features?.admin ?? [],
      optional: bp.features?.optional ?? [],
    },
    schema: bp.schema ?? [],
    endpoints: (bp.endpoints ?? []).map((ep) => ({
      ...ep,
      path: ep.path.startsWith('/') ? ep.path : `/${ep.path}`,
    })),
    screens: (bp.screens ?? []).map((screen) => ({
      ...screen,
      path: normalizeScreenPath(screen.path) ?? deriveScreenPath(screen.name),
    })),
    ...(bp.userStories?.length ? { userStories: bp.userStories } : {}),
    ...(bp.tasks?.length ? { tasks: bp.tasks } : {}),
    ...(bp.assumptions?.length ? { assumptions: bp.assumptions } : {}),
    ...(bp.openQuestions?.length ? { openQuestions: bp.openQuestions } : {}),
    ...(bp.productArchetype ? { productArchetype: bp.productArchetype } : {}),
    ...(bp.layoutParadigm ? { layoutParadigm: bp.layoutParadigm } : {}),
    ...(bp.primaryLandingScreenId ? { primaryLandingScreenId: bp.primaryLandingScreenId } : {}),
    ...(Object.keys(sourceBuildx).length > 0 ? { sourceBuildx } : {}),
  };

  return JSON.stringify(payload, null, 2) + '\n';
}

function slugify(value: string): string {
  return value
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '') || 'app';
}

/** Generate AGENTS.md deterministically from blueprint architecture, schema, endpoints, and conventions. */
export function generateAgentsMd(bp: Blueprint): string {
  const stack = {
    frontend: bp.architecture?.frontend || (bp.stack?.framework === 'next' ? 'Next.js App Router' : 'React + TypeScript'),
    backend: bp.architecture?.backend || (bp.stack?.framework === 'fastify' ? 'Fastify + Node.js' : 'Express + Node.js'),
    database: bp.architecture?.database || (bp.stack?.db === 'supabase' ? 'Supabase (PostgreSQL)' : bp.stack?.db === 'mongo' ? 'MongoDB' : 'PostgreSQL'),
    auth: bp.architecture?.auth || bp.stack?.auth?.toUpperCase() || 'JWT',
    hosting: bp.architecture?.hosting || 'Standard container / PaaS',
  };
  const isNext = bp.stack?.framework === 'next' || stack.frontend.toLowerCase().includes('next');
  const isMongo = bp.stack?.db === 'mongo' || stack.database.toLowerCase().includes('mongo');
  const isSupabase = bp.stack?.db === 'supabase' || stack.database.toLowerCase().includes('supabase');

  const schemaSummary = bp.schema.length
    ? bp.schema
        .map((t) => {
          const cols = t.columns.map((c) => `\`${c.name}\` (${c.type}${c.note ? `, ${c.note}` : ''})`).join(', ');
          return `- **${t.table}**: ${cols || 'no columns specified'}`;
        })
        .join('\n')
    : '- No schema tables specified yet.';

  const endpointSummary = bp.endpoints.length
    ? bp.endpoints
        .map((ep) => `- \`${ep.method} ${ep.path}\` (${ep.auth ? 'auth required' : 'public'}) — ${ep.description}`)
        .join('\n')
    : '- No API endpoints specified yet.';

  const screenSummary = bp.screens.length
    ? bp.screens
        .map((s) => `- **${s.name}**: ${s.components || 'Main view'}`)
        .join('\n')
    : '- No screens specified yet.';

  const assumptionsBlock = bp.assumptions?.length
    ? `\n## Key Assumptions\n${bp.assumptions.map((a) => `- ${a}`).join('\n')}\n`
    : '';

  const questionsBlock = bp.openQuestions?.length
    ? `\n## Open Questions\n${bp.openQuestions.map((q) => `- ${q}`).join('\n')}\n`
    : '';

  return `# AGENTS.md — ${bp.appName}

> Generated deterministically by BuildX from the saved project specification. Never place real API keys, tokens, or passwords in this file.

## Project Overview
- **Name**: ${bp.appName}
- **Description**: ${bp.description}
- **Target Users**: ${bp.targetUsers}
- **Complexity**: ${bp.complexity}

## Tech Stack
- **Frontend**: ${stack.frontend}
- **Backend**: ${stack.backend}
- **Database**: ${stack.database}
- **Auth**: ${stack.auth}
- **Hosting**: ${stack.hosting}
- **Request Flow**: ${bp.architecture?.flow || 'Frontend -> Backend -> Database'}

## Common Commands
- \`npm install\` — Install the packages of the backend, the frontend and the project itself
- \`npm run dev\` — Start backend and frontend development servers concurrently
- \`npm run dev:backend\` — Run backend dev server only
- \`npm run dev:frontend\` — Run frontend dev server only
- \`npm run typecheck\` — Run TypeScript typechecking across backend and frontend
- \`npm run build\` — Compile backend and build production frontend bundle
- \`npm test\` — Run backend and frontend test suites
- \`npx build-coach check . --blueprint ./blueprint.json\` — Optional verification check alongside \`npm run typecheck && npm test\`

## Repository Structure & Conventions
- \`frontend/\`: ${isNext ? 'Next.js App Router (`src/app/`) and view components (`src/components/screens/`)' : 'Vite React app (`src/App.tsx`, `src/pages/`) and typed API client (`src/lib/api.ts`)'}
- \`backend/\`: ${stack.backend} routes (\`backend/src/routes/\`), runtime helpers (\`backend/src/runtime/\`), and database schema (\`${isMongo ? 'backend/schema.js' : 'backend/schema.sql'}\`)
- Use strict TypeScript and validate all request inputs (e.g., with Zod) before touching the database.
- Verify ownership on resource-scoped endpoints before reading, modifying, or deleting records.
${assumptionsBlock}${questionsBlock}
## Data Model (${isMongo ? 'Collections' : 'Tables'})
${schemaSummary}

## API Endpoints
${endpointSummary}

## UI Screens
${screenSummary}

## Do / Don't Rules for Coding Agents
### DO
- Read target files before modifying them and keep diffs minimal and verifiable.
- Run \`npm run typecheck && npm test\` after each change and fix failures before finishing (optionally run \`npx build-coach check . --blueprint ./blueprint.json\` before marking tasks complete).
- Keep all database credentials, JWT/auth secrets, and service role keys exclusively in server-side \`backend/.env\` (never expose via \`VITE_*\` or \`NEXT_PUBLIC_*\`).
${isSupabase ? '- Enforce Row Level Security (`ALTER TABLE ... ENABLE ROW LEVEL SECURITY`) on every user-owned table.\n' : ''}- Check \`tasks.md\` and update checkboxes cleanly only when checks pass.

### DON'T
- Never hardcode secrets, tokens, or private keys in source files or tests.
- Never commit \`.env\`, \`node_modules/\`, or build artifacts.
- Never silently skip auth/ownership checks or swallow database/validation errors.
- Never leave placeholder comments like \`// ... rest of code unchanged\`.
`;
}

/** Generate tasks.md checkbox checklist from blueprint.tasks (or derived fallback from features/schema/api/screens). */
export function generateTasksMd(bp: Blueprint): string {
  const header = `# tasks.md — ${bp.appName}\n\n> Tracked implementation checklist for AI coding agents and engineers.\n\n`;

  if (bp.tasks?.length) {
    const sections = new Map<string, typeof bp.tasks>();
    for (const task of bp.tasks) {
      const phase = task.phase?.trim() || 'Implementation';
      const bucket = sections.get(phase) || [];
      bucket.push(task);
      sections.set(phase, bucket);
    }

    const verificationItem =
      '- [ ] **Verify changes: Run `npm run typecheck && npm test` (optionally run `npx build-coach check . --blueprint ./blueprint.json`) before marking tasks complete**';
    const hasVerificationPhase = [...sections.keys()].some((phase) => /^verification$/i.test(phase));

    const body = [...sections.entries()]
      .map(([phase, list]) => {
        const items = list
          .map((t) => {
            const meta: string[] = [];
            if (typeof t.estimatedHours === 'number') meta.push(`~${t.estimatedHours}h`);
            if (t.dependencies.length) meta.push(`depends on: ${t.dependencies.join(', ')}`);
            if (t.featureRef) meta.push(`feature: ${t.featureRef}`);
            if (t.tableRefs?.length) meta.push(`tables: ${t.tableRefs.join(', ')}`);
            if (t.endpointRefs?.length) meta.push(`api: ${t.endpointRefs.join(', ')}`);
            if (t.screenRefs?.length) meta.push(`screens: ${t.screenRefs.join(', ')}`);
            const suffix = meta.length ? ` _(${meta.join(' · ')})_` : '';
            const desc = t.description ? `\n  - ${t.description}` : '';
            return `- [ ] **${t.id}: ${t.title}**${suffix}${desc}`;
          })
          .join('\n');
        const extra = /^verification$/i.test(phase) ? `\n${verificationItem}` : '';
        return `## ${phase}\n${items}${extra}`;
      })
      .join('\n\n');

    const verificationSection = hasVerificationPhase ? '' : `\n\n## Verification\n${verificationItem}`;

    const storiesSection = bp.userStories?.length
      ? `\n\n## Acceptance Criteria Reference\n${bp.userStories
          .map(
            (s) =>
              `- **${s.id}** (As ${s.asA}, ${s.iWant}):\n${s.acceptanceCriteria
                .map((c) => `  - [ ] ${c}`)
                .join('\n')}`
          )
          .join('\n')}`
      : '';

    return `${header}${body}${verificationSection}${storiesSection}\n`;
  }

  // Deterministic fallback for older blueprints without explicit tasks[]
  const lines: string[] = [];
  lines.push('## Foundations & Schema');
  lines.push('- [ ] **T-1: Configure environment and project dependencies** _(verify `backend/.env.example` keys without committing secrets)_');
  bp.schema.forEach((t, idx) => {
    lines.push(`- [ ] **T-DB-${idx + 1}: Implement schema & repository for \`${t.table}\`** _(${t.columns.length} columns)_`);
  });

  if (bp.endpoints.length) {
    lines.push('\n## API & Auth');
    bp.endpoints.forEach((ep, idx) => {
      lines.push(`- [ ] **T-API-${idx + 1}: Implement \`${ep.method} ${ep.path}\`** _(${ep.auth ? 'auth + ownership check' : 'public'})_ — ${ep.description}`);
    });
  }

  if (bp.screens.length) {
    lines.push('\n## Frontend Screens');
    bp.screens.forEach((sc, idx) => {
      lines.push(`- [ ] **T-UI-${idx + 1}: Build \`${sc.name}\` screen** — ${sc.components || 'UI layout & API integration'}`);
    });
  }

  lines.push('\n## Verification');
  lines.push('- [ ] **T-QA-1: Run `npm run typecheck && npm test` and `npm run build` (optionally run `npx build-coach check . --blueprint ./blueprint.json` before marking tasks complete)**');

  return `${header}${lines.join('\n')}\n`;
}

/** Generate .cursor/rules/project.mdc rules tailored to the blueprint stack. */
export function generateCursorRules(bp: Blueprint): string {
  const isNext = bp.stack?.framework === 'next' || (bp.architecture?.frontend || '').toLowerCase().includes('next');
  const isFastify = bp.stack?.framework === 'fastify' || (bp.architecture?.backend || '').toLowerCase().includes('fastify');
  const isMongo = bp.stack?.db === 'mongo' || (bp.architecture?.database || '').toLowerCase().includes('mongo');
  const isSupabase = bp.stack?.db === 'supabase' || (bp.architecture?.database || '').toLowerCase().includes('supabase');

  return `---
description: Architecture, security, and coding conventions for ${bp.appName}
globs:
  - "**/*"
alwaysApply: true
---

# ${bp.appName} (${slugify(bp.appName)}) Engineering Rules

- Follow the specification in \`AGENTS.md\` and implement tasks cleanly in order from \`tasks.md\`.
- Frontend stack: ${isNext ? 'Next.js App Router + TypeScript + Tailwind CSS' : 'React + Vite + TypeScript + Tailwind CSS'}. Keep UI state typed and handle loading/error states explicitly.
- Backend stack: ${isFastify ? 'Fastify' : 'Express'} + TypeScript with ${isMongo ? 'MongoDB/Mongoose' : isSupabase ? 'Supabase PostgreSQL (RLS enabled)' : 'PostgreSQL'}.
- Validate all incoming payloads with Zod before executing database mutations.
- Never trust client-supplied \`userId\` or \`role\` fields — derive identity strictly from verified auth middleware (${bp.architecture?.auth || 'JWT'}).
- Never place secrets in \`VITE_*\` or \`NEXT_PUBLIC_*\` environment variables or hardcode credentials in code.
- Always run \`npm run typecheck\` and \`npm test\` after making changes and report actual command outcomes.
`;
}

/** Build the complete agent-ready export file map for ZIP, GitHub, and agent-kit downloads. */
export function generateAgentExportFiles(bp: Blueprint, meta?: BlueprintExportMeta): Record<string, string> {
  return {
    'blueprint.json': generateBlueprintJsonFile(bp, meta),
    'AGENTS.md': generateAgentsMd(bp),
    'tasks.md': generateTasksMd(bp),
    '.cursor/rules/project.mdc': generateCursorRules(bp),
  };
}
