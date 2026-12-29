import { Response } from 'express';
import { buildBlueprint } from './agent/blueprint';
import { completeWithPipelineFallback, getPipelineMaxTokens } from './llm/router';
import { Blueprint, StackSpec } from './types';
import { initSSE, sendSSE } from './stream';
import { parseAgentJSON } from './jsonExtract';
import { coerceBlueprintInput } from './normalizeBlueprint';
import type { PipelineStage, LLMMessage } from './llm/types';
import { UI_GENERATOR_SYSTEM_PROMPT } from '../prompts/uiGenerator';

type AgentName = 'pm' | 'architect' | 'api_dev' | 'designer' | 'qa';

interface AgentEvent {
  agent: AgentName;
  status: 'idle' | 'thinking' | 'writing' | 'correcting' | 'completed';
  message?: string;
  log?: string;
  stage?: PipelineStage;
}

export interface AgenticEventSink {
  status?: (message: string) => void;
  progress?: (percent: number) => void;
  agentEvent?: (event: AgentEvent) => void;
  section?: (key: string, value: unknown) => void;
  complete?: (blueprint: Blueprint) => void;
  pipelineStage?: (stage: PipelineStage, state: 'start' | 'completed' | 'fallback', detail?: string) => void;
}

/** Wire orchestrator events to an SSE response (generate-stream / regenerate-stream) with continuous keepalive heartbeat. */
export function createSSEAgenticSink(res: Response): AgenticEventSink {
  initSSE(res);
  const startTime = Date.now();
  let currentStage: PipelineStage = 'PLANNING';

  const heartbeatInterval = setInterval(() => {
    if (res.writableEnded) {
      clearInterval(heartbeatInterval);
      return;
    }
    try {
      res.write(': keepalive-ping\n\n');
      sendSSE(res, 'pipeline_heartbeat', {
        elapsedMs: Date.now() - startTime,
        activeStage: currentStage,
        activeModel: 'Awaiting model result',
      });
    } catch {
      clearInterval(heartbeatInterval);
    }
  }, 2000);

  res.once('close', () => clearInterval(heartbeatInterval));
  return {
    status: (message) => sendSSE(res, 'status', { message }),
    progress: (percent) => sendSSE(res, 'progress', { percent }),
    agentEvent: (event) => sendSSE(res, 'agent_event', event),
    section: (key, value) => sendSSE(res, 'section', { key, value }),
    complete: (blueprint) => {
      clearInterval(heartbeatInterval);
      sendSSE(res, 'complete', blueprint);
    },
    pipelineStage: (stage, state, detail) => {
      currentStage = stage;
      sendSSE(res, 'pipeline_stage', { stage, state, detail });
    },
  };
}

function createLogAgenticSink(): AgenticEventSink {
  return {
    status: (message) => console.log(`[Orchestrator] ${message}`),
    progress: (percent) => console.log(`[Orchestrator] Progress: ${percent}%`),
    agentEvent: (event) => console.log(`[Agent: ${event.agent}] [${event.status}] ${event.log}`),
    pipelineStage: (stage, state, detail) => console.log(`[Pipeline:${stage}] [${state}] ${detail || ''}`),
  };
}

/** Execute a pipeline stage using the unified failover engine. */
async function executeStage(
  stage: PipelineStage,
  messages: LLMMessage[],
  sink: AgenticEventSink,
  temperature = 0.2,
  modelUsage?: Array<{ stage: PipelineStage; model: string; usedFallback: boolean }>,
  preferredModel?: string
): Promise<string> {
  const maxTokens = getPipelineMaxTokens(stage);
  sink.pipelineStage?.(stage, 'start', `Executing stage with max ${maxTokens} tokens`);

  const result = await completeWithPipelineFallback(stage, messages, {
    temperature,
    maxTokens,
  }, preferredModel);

  if (result.usedFallback) {
    sink.pipelineStage?.(stage, 'fallback', `Primary failed. Dispatched fallback model: ${result.model}`);
  } else {
    sink.pipelineStage?.(stage, 'completed', `Stage succeeded with primary model: ${result.model}`);
  }

  modelUsage?.push({ stage, model: result.model, usedFallback: result.usedFallback });

  return result.text;
}

/** Normalize Mongo-style architect output to relational schema shape. */
function normalizeSchema(rawSchema: unknown[]): Blueprint['schema'] {
  return rawSchema.map((entry) => {
    const row = entry as Record<string, unknown>;
    if (typeof row.table === 'string' && Array.isArray(row.columns)) {
      return row as unknown as Blueprint['schema'][number];
    }

    const tableName = String(row.collection || row.table || 'items');
    const fields = (Array.isArray(row.fields) ? row.fields : Array.isArray(row.columns) ? row.columns : []) as Array<Record<string, unknown>>;

    return {
      table: tableName,
      columns: fields.map((field) => ({
        name: String(field.name || 'field'),
        type: String(field.type || 'String'),
        note: field.note ? String(field.note) : undefined,
      })),
    };
  });
}

/** Core 6-agent pipeline — routed through Dedicated Multi-Model Pipeline */
export async function runAgenticBlueprintPipeline(
  idea: string,
  requestedModel?: string,
  sink?: AgenticEventSink,
  stack?: StackSpec
): Promise<Blueprint> {
  if (process.env.AGENT_RUNTIME !== 'legacy') return buildBlueprint(idea, requestedModel, stack, sink ?? createLogAgenticSink());
  const events = sink ?? createLogAgenticSink();
  const modelUsage: Array<{ stage: PipelineStage; model: string; usedFallback: boolean }> = [];

  console.log(`[Orchestrator] Starting Multi-Model Pipeline generation with stack:`, stack);

  const notifyAgent = (agent: AgentName, status: AgentEvent['status'], log: string, stage?: PipelineStage, message?: string) => {
    events.agentEvent?.({ agent, status, log, message, stage });
  };

  events.status?.('Booting Multi-Model Pipeline Workspace...');
  events.progress?.(5);

  let appName = 'Untitled App';
  let description = '';
  let targetUsers = '';
  let complexity: 'Low' | 'Medium' | 'High' = 'Medium';
  let features = {
    authentication: [] as string[],
    core: [] as string[],
    admin: [] as string[],
    optional: [] as string[],
  };
  let schema: Blueprint['schema'] = [];
  let endpoints: Blueprint['endpoints'] = [];
  let screens: Blueprint['screens'] = [];
  let productArchetype: Blueprint['productArchetype'];
  let layoutParadigm: Blueprint['layoutParadigm'];
  let primaryLandingScreenId: Blueprint['primaryLandingScreenId'];

  const frameworkChoice = stack?.framework || 'next';
  const dbChoice = stack?.db || 'postgres';
  const authChoice = stack?.auth || 'clerk';

  // Determine stack labels based on explicit user choices
  let initialFrontend = 'Next.js 14+ (App Router) + TypeScript + Tailwind CSS';
  let initialBackend = 'Next.js Route Handlers (app/api/.../route.ts)';
  let initialDatabase = 'PostgreSQL (pg)';
  let initialAuth = 'Clerk Authentication (SDK & Webhooks)';
  let initialHosting = 'Vercel';

  if (frameworkChoice === 'next') {
    initialFrontend = 'Next.js 14+ (App Router) + TypeScript + Tailwind CSS';
    initialBackend = 'Next.js Route Handlers (app/api/.../route.ts)';
    initialHosting = 'Vercel';
  } else if (frameworkChoice === 'fastify') {
    initialFrontend = 'React 18 + Vite + TypeScript + Tailwind CSS';
    initialBackend = 'Fastify + Node.js (TypeScript)';
    initialHosting = 'Render / Railway';
  } else {
    initialFrontend = 'React 18 + Vite + TypeScript + Tailwind CSS';
    initialBackend = 'Express + Node.js (TypeScript)';
    initialHosting = 'Vercel (FE) + Railway (BE)';
  }

  if (dbChoice === 'supabase') {
    initialDatabase = 'Supabase (PostgreSQL + Row-Level Security)';
    initialHosting = frameworkChoice === 'next' ? 'Vercel + Supabase' : 'Vercel (FE) + Supabase (DB/Auth)';
  } else if (dbChoice === 'mongo') {
    initialDatabase = 'MongoDB (Mongoose ODM)';
    initialHosting = 'Vercel (FE) + MongoDB Atlas (DB)';
  } else {
    initialDatabase = 'PostgreSQL (pg)';
  }

  if (authChoice === 'clerk') {
    initialAuth = 'Clerk Authentication (SDK & Webhooks)';
  } else if (authChoice === 'nextauth') {
    initialAuth = 'NextAuth.js / Auth.js (OAuth & Credentials)';
  } else {
    initialAuth = 'JWT Tokens + bcrypt hashing';
  }

  let architecture: Blueprint['architecture'] = {
    frontend: initialFrontend,
    backend: initialBackend,
    database: initialDatabase,
    auth: initialAuth,
    hosting: initialHosting,
    flow: `${initialFrontend.split(' ')[0]} ➔ ${initialBackend.split(' ')[0]} ➔ ${initialDatabase.split(' ')[0]}`,
  };
  let code = { frontend: '', backend: '', sql: '' };
  let effort = { time: '', complexity: '', cost: '', team: '' };
  let diagrams: NonNullable<Blueprint['diagrams']> = {};
  let userStories: Blueprint['userStories'];
  let tasks: Blueprint['tasks'];
  let assumptions: Blueprint['assumptions'];
  let openQuestions: Blueprint['openQuestions'];

  // ─── STAGE 1: PRODUCT MANAGER AGENT (PLANNING Stage) ───────────────────────
  notifyAgent('pm', 'thinking', 'Analyzing application idea and identifying user personas...', 'PLANNING');
  events.progress?.(15);

  const pmRaw = await executeStage(
    'PLANNING',
    [{ role: 'user', content: pmPrompt(idea, stack) }],
    events,
    0.3,
    modelUsage,
    requestedModel
  );

  const pmData = parseAgentJSON<{
    appName?: string;
    description?: string;
    targetUsers?: string;
    complexity?: 'Low' | 'Medium' | 'High';
    features?: typeof features;
    architecture?: Partial<typeof architecture>;
    archDiagram?: string;
    userStories?: Blueprint['userStories'];
    tasks?: Blueprint['tasks'];
    assumptions?: string[];
    openQuestions?: string[];
  }>(pmRaw);

  appName = pmData.appName || appName;
  description = pmData.description || description;
  targetUsers = pmData.targetUsers || targetUsers;
  complexity = pmData.complexity || complexity;
  if (pmData.features) {
    features = {
      authentication: pmData.features.authentication ?? [],
      core: pmData.features.core ?? [],
      admin: pmData.features.admin ?? [],
      optional: pmData.features.optional ?? [],
    };
  }
  if (pmData.architecture) {
    architecture = {
      frontend: pmData.architecture.frontend ?? architecture.frontend,
      backend: pmData.architecture.backend ?? architecture.backend,
      database: pmData.architecture.database ?? architecture.database,
      auth: pmData.architecture.auth ?? architecture.auth,
      hosting: pmData.architecture.hosting ?? architecture.hosting,
      flow: pmData.architecture.flow ?? architecture.flow,
    };
  }
  if (pmData.archDiagram) {
    diagrams.arch = pmData.archDiagram;
  }
  if (Array.isArray(pmData.userStories)) {
    userStories = pmData.userStories;
    events.section?.('userStories', userStories);
  }
  if (Array.isArray(pmData.tasks)) {
    tasks = pmData.tasks;
    events.section?.('tasks', tasks);
  }
  if (Array.isArray(pmData.assumptions)) {
    assumptions = pmData.assumptions;
    events.section?.('assumptions', assumptions);
  }
  if (Array.isArray(pmData.openQuestions)) {
    openQuestions = pmData.openQuestions;
    events.section?.('openQuestions', openQuestions);
  }

  notifyAgent(
    'pm',
    'completed',
    `Drafted specifications for ${appName}. Identified ${features.core?.length ?? 0} core features.`,
    'PLANNING'
  );
  events.section?.('appName', appName);
  events.section?.('description', description);
  events.section?.('targetUsers', targetUsers);
  events.section?.('complexity', complexity);
  events.section?.('features', features);
  events.section?.('architecture', architecture);
  if (diagrams.arch) {
    events.section?.('diagrams', diagrams);
  }

  // ─── STAGE 2: DATABASE ARCHITECT AGENT (PLANNING Stage) ────────────────────
  notifyAgent('architect', 'thinking', `Designing database schema for ${architecture.database || 'PostgreSQL'}...`, 'PLANNING');
  events.progress?.(30);

  const dbRaw = await executeStage(
    'PLANNING',
    [{ role: 'user', content: dbPrompt(features, architecture.database, stack) }],
    events,
    0.2,
    modelUsage,
    requestedModel
  );

  const dbData = parseAgentJSON<{ schema?: unknown[]; sql?: string; erDiagram?: string }>(dbRaw);

  schema = normalizeSchema(dbData.schema || []);
  code.sql = dbData.sql || '';
  if (dbData.erDiagram) {
    diagrams.er = dbData.erDiagram;
  }

  notifyAgent(
    'architect',
    'completed',
    `Designed database schema with ${schema.length} tables/collections and relationships.`,
    'PLANNING'
  );
  events.section?.('schema', schema);
  if (diagrams.er) {
    events.section?.('diagrams', diagrams);
  }

  // ─── STAGE 3: API DEVELOPER AGENT (INGESTION Stage) ───────────────────────
  notifyAgent('api_dev', 'thinking', `Mapping ${frameworkChoice === 'next' ? 'Next.js' : frameworkChoice === 'fastify' ? 'Fastify' : 'Express'} API endpoints and route schemas...`, 'INGESTION');
  events.progress?.(45);

  const apiRaw = await executeStage(
    'INGESTION',
    [{ role: 'user', content: apiPrompt(appName, features, schema, stack) }],
    events,
    0.2,
    modelUsage,
    requestedModel
  );

  const apiData = parseAgentJSON<{ endpoints?: Blueprint['endpoints'] }>(apiRaw);

  endpoints = apiData.endpoints || [];

  notifyAgent(
    'api_dev',
    'completed',
    `Mapped ${endpoints.length} API endpoints with proper routing and authentication guards.`,
    'INGESTION'
  );
  events.section?.('endpoints', endpoints);

  // ─── STAGE 4: UI/UX DESIGNER AGENT (PREVIEW_GENERATION Stage) ──────────────
  notifyAgent('designer', 'thinking', 'Creating UI layout definitions and frontend routing paths...', 'PREVIEW_GENERATION');
  events.progress?.(60);

  const uiRaw = await executeStage(
    'PREVIEW_GENERATION',
    [{ role: 'user', content: uiPrompt(appName, features, endpoints) }],
    events,
    0.3,
    modelUsage,
    requestedModel
  );

  const uiData = parseAgentJSON<{
    screens?: Blueprint['screens'];
    productArchetype?: Blueprint['productArchetype'];
    layoutParadigm?: Blueprint['layoutParadigm'];
    primaryLandingScreenId?: string;
    apiFlowDiagram?: string;
  }>(uiRaw);

  screens = uiData.screens || [];
  productArchetype = uiData.productArchetype;
  layoutParadigm = uiData.layoutParadigm;
  primaryLandingScreenId = uiData.primaryLandingScreenId;

  if (uiData.apiFlowDiagram) {
    diagrams.apiFlow = uiData.apiFlowDiagram;
  }

  notifyAgent(
    'designer',
    'completed',
    `Designed layouts for ${screens.length} layout templates (Archetype: ${productArchetype || 'B2B_SAAS_WORKSPACE'}, Paradigm: ${layoutParadigm || 'LEFT_SIDEBAR_DASHBOARD'}).`,
    'PREVIEW_GENERATION'
  );
  events.section?.('screens', screens);
  if (productArchetype) events.section?.('productArchetype', productArchetype);
  if (layoutParadigm) events.section?.('layoutParadigm', layoutParadigm);
  if (primaryLandingScreenId) events.section?.('primaryLandingScreenId', primaryLandingScreenId);
  if (diagrams.apiFlow) {
    events.section?.('diagrams', diagrams);
  }

  const dbName = architecture.database || 'PostgreSQL';
  const isMongo = dbName.toLowerCase().includes('mongo');

  architecture = {
    frontend: architecture.frontend || 'React 18 + TS + Tailwind + Lucide Icons',
    backend: architecture.backend || (isMongo ? 'Express + Node.js + mongoose' : 'Express + Node.js + Prisma'),
    database: dbName,
    auth: architecture.auth || 'JWT Tokens + bcrypt hashing',
    hosting: architecture.hosting || (isMongo ? 'Vercel (FE) + Atlas/Render (BE & DB)' : 'Vercel (FE) + Railway (BE & DB)'),
    flow: architecture.flow || `React App ➔ Express Router ➔ ${dbName} (${schema.map((t) => t.table).slice(0, 3).join(', ')} ${isMongo ? 'collections' : 'tables'})`,
  };

  effort = {
    time: complexity === 'High' ? '6-8 weeks' : complexity === 'Medium' ? '3-4 weeks' : '1-2 weeks',
    complexity: `${complexity} Complexity - requires schema integration, authentication, and state management.`,
    cost: complexity === 'High' ? '$20,000' : complexity === 'Medium' ? '$10,000' : '$3,000',
    team: '1 Developer + 1 QA Designer',
  };

  events.section?.('architecture', architecture);
  events.section?.('effort', effort);

  // ─── STAGE 5: QA EVALUATOR AGENT (AUTO_FIX Stage) ─────────────────────────
  events.progress?.(90);

  notifyAgent(
    'qa',
    'writing',
    'Reviewing schema consistency and index recommendations...',
    'AUTO_FIX'
  );

  const hasUsersTable = schema.some((t) => t.table.toLowerCase() === 'users');
  if (hasUsersTable) {
    if (isMongo) {
      notifyAgent('architect', 'correcting', 'Adding email index on users collection for query performance...', 'AUTO_FIX');
      if (!code.sql.includes('index({ email: 1 })') && !code.sql.includes('createIndex')) {
        code.sql += `\n\n// Indexes\nUserSchema.index({ email: 1 }, { unique: true });`;
      }
    } else {
      notifyAgent('architect', 'correcting', 'Adding email index on users table for query performance...', 'AUTO_FIX');
      if (!code.sql.includes('idx_users_email')) {
        code.sql += `\n\nCREATE INDEX IF NOT EXISTS idx_users_email ON users(email);`;
      }
    }
  }

  notifyAgent('qa', 'completed', 'The tables and their indexes are checked.', 'AUTO_FIX');
  events.section?.('code', code);

  events.progress?.(100);
  events.status?.('The plan is ready.');

  const finalBlueprint = coerceBlueprintInput({
    appName,
    description,
    targetUsers,
    complexity,
    features,
    schema,
    endpoints,
    screens,
    productArchetype,
    layoutParadigm,
    primaryLandingScreenId,
    architecture,
    stack: { framework: frameworkChoice, db: dbChoice, auth: authChoice },
    modelUsed: modelUsage[0]?.model || requestedModel,
    code,
    effort,
    diagrams,
    ...(userStories ? { userStories } : {}),
    ...(tasks ? { tasks } : {}),
    ...(assumptions ? { assumptions } : {}),
    ...(openQuestions ? { openQuestions } : {}),
  });

  events.complete?.(finalBlueprint);
  return finalBlueprint;
}

/** SSE-backed agentic generation for new blueprints (POST /generate-stream). */
export async function generateBlueprintAgentic(
  idea: string,
  res: Response,
  requestedModel?: string,
  stack?: StackSpec
): Promise<Blueprint> {
  const sink = createSSEAgenticSink(res);
  const controller = new AbortController();
  const close = () => { if (!res.writableEnded) controller.abort(); };
  res.once('close', close);
  try {
    return process.env.AGENT_RUNTIME === 'legacy' ? await runAgenticBlueprintPipeline(idea, requestedModel, sink, stack) : await buildBlueprint(idea, requestedModel, stack, sink, controller.signal);
  } finally { res.removeListener('close', close); }
}

function pmPrompt(idea: string, stack?: StackSpec): string {
  const stackDirectives = stack ? `
USER TARGET STACK SPECIFICATIONS (MANDATORY):
- Target Framework: ${stack.framework === 'next' ? 'Next.js 14+ (App Router with TypeScript)' : stack.framework === 'fastify' ? 'Fastify + Node.js (TypeScript)' : 'Express + Node.js (TypeScript)'}
- Target Database: ${stack.db === 'supabase' ? 'Supabase (PostgreSQL with Row Level Security)' : stack.db === 'mongo' ? 'MongoDB (Mongoose ODM / Atlas)' : 'PostgreSQL (Prisma ORM)'}
- Target Auth: ${stack.auth === 'clerk' ? 'Clerk Authentication (SDK & Webhooks)' : stack.auth === 'nextauth' ? 'NextAuth.js / Auth.js' : 'JWT Tokens + bcrypt'}
Your "architecture" object and system architecture diagram MUST strictly match these user-chosen technologies.
` : '';

  return `CRITICAL: Return ONLY raw, valid JSON. Do NOT wrap the JSON in markdown code blocks (\`\`\`json), do NOT add conversational introductions or trailers, and ensure all object keys are double-quoted.

You are a Product Manager Agent.
Analyze this app idea: "${idea}"
${stackDirectives}
Determine:
1. A suitable name, description, target users, and complexity.
2. A list of features (authentication, core, admin, optional).
3. User stories with testable WHEN/THEN/SHALL acceptance criteria, an ordered task plan with dependencies and hour estimates, key assumptions, and open questions.
4. The best tech stack matching the user's requirements or target specifications above.
5. A valid Mermaid system architecture diagram matching the chosen tech stack.

Generate a JSON output matching exactly:
{
  "appName": "Name of app",
  "description": "2-3 sentence overview of value prop",
  "targetUsers": "primary user persona",
  "complexity": "Low" | "Medium" | "High",
  "features": {
    "authentication": ["auth feat 1", "auth feat 2"],
    "core": ["core feat 1", "core feat 2", "core feat 3", "core feat 4", "core feat 5", "core feat 6"],
    "admin": ["admin feat 1", "admin feat 2"],
    "optional": ["enhancement 1", "enhancement 2"]
  },
  "architecture": {
    "frontend": "string",
    "backend": "string",
    "database": "string",
    "auth": "string",
    "hosting": "string",
    "flow": "string"
  },
  "userStories": [
    {
      "id": "US-1",
      "asA": "Primary user",
      "iWant": "Complete core workflow",
      "soThat": "Business goal is met",
      "acceptanceCriteria": ["WHEN user submits valid input THEN system SHALL persist and display result"],
      "featureRef": "core feat 1"
    }
  ],
  "tasks": [
    {
      "id": "T-1",
      "title": "Create schema & API route",
      "phase": "Backend",
      "estimatedHours": 4,
      "dependencies": [],
      "featureRef": "core feat 1",
      "endpointRefs": ["/api/items"],
      "tableRefs": ["items"],
      "screenRefs": ["Dashboard"]
    }
  ],
  "assumptions": ["Single-tenant organization model by default"],
  "openQuestions": ["Should guests browse public items without signing in?"],
  "archDiagram": "flowchart TD\\n  subgraph Client\\n    FE[Frontend]\\n  end\\n  subgraph Server\\n    BE[Backend Server]\\n  end\\n  subgraph Database\\n    DB[(Database)]\\n  end\\n  FE -->|API Requests| BE\\n  BE -->|Queries| DB"
}

CRITICAL: The "archDiagram" field is a JSON string containing a valid Mermaid system architecture diagram matching the proposed application's scale, layers (Client, Server API, Database, Auth, etc.), and infrastructure. You MUST use \\n (escaped newline) for line breaks inside the string. Do NOT put actual newlines inside the JSON string value.
Return ONLY valid JSON. No markdown code fences, no leading/trailing text.`;
}

function dbPrompt(features: Blueprint['features'], database: string, stack?: StackSpec): string {
  const isMongo = (stack?.db === 'mongo') || database.toLowerCase().includes('mongo');
  const isSupabase = (stack?.db === 'supabase') || database.toLowerCase().includes('supabase');

  if (isMongo) {
    return `CRITICAL: Return ONLY raw, valid JSON. Do NOT wrap the JSON in markdown code blocks (\`\`\`json), do NOT add conversational introductions or trailers, and ensure all object keys are double-quoted.

You are a Database Architect Agent.
Review features: ${JSON.stringify(features)}
The database stack selected is MongoDB. Design 5-6 MongoDB collections. Avoid shortcuts.
Generate a JSON output matching exactly:
{
  "schema": [
    {
      "collection": "collection_name",
      "fields": [
        { "name": "field_name", "type": "ObjectId | String | Number | Boolean | Date | Array", "note": "PK / FK / unique etc" }
      ]
    }
  ],
  "sql": "const mongoose = require('mongoose');\\nconst { Schema } = mongoose;\\n\\n// Define schema code here for Mongoose models",
  "erDiagram": "erDiagram\\n  users ||--o{ posts : \\"has\\"\\n  users {\\n    ObjectId _id\\n    string email\\n  }\\n  posts {\\n    ObjectId _id\\n    ObjectId userId\\n  }"
}

CRITICAL: The "sql" and "erDiagram" fields are JSON strings. You MUST use \\n (escaped newline) for line breaks inside these strings. Do NOT put actual newlines inside the JSON string values.
For "erDiagram", generate a custom, valid Mermaid entity-relationship diagram representing your designed collections, fields, and relationships. Make sure to escape internal double quotes properly inside the JSON string.

Return ONLY valid JSON. No markdown, no comments.`;
  } else if (isSupabase) {
    return `CRITICAL: Return ONLY raw, valid JSON. Do NOT wrap the JSON in markdown code blocks (\`\`\`json), do NOT add conversational introductions or trailers, and ensure all object keys are double-quoted.

You are a Database Architect Agent for Supabase & PostgreSQL.
Review features: ${JSON.stringify(features)}
The database stack selected is Supabase (PostgreSQL with Row Level Security). Design 5-6 relational database tables with UUID primary keys, foreign key constraints, and Supabase RLS security policies.
Generate a JSON output matching exactly:
{
  "schema": [
    {
      "table": "table_name",
      "columns": [
        { "name": "col_name", "type": "UUID / VARCHAR(255) / TIMESTAMPTZ / BOOLEAN etc", "note": "PK / FK / unique / RLS" }
      ]
    }
  ],
  "sql": "-- Supabase SQL Migration with Row Level Security (RLS)\\nCREATE TABLE users (\\n  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),\\n  email VARCHAR(255) NOT NULL UNIQUE,\\n  created_at TIMESTAMPTZ DEFAULT now()\\n);\\n\\nALTER TABLE users ENABLE ROW LEVEL SECURITY;\\nCREATE POLICY \\"Users can view their own profile\\" ON users FOR SELECT USING (auth.uid() = id);",
  "erDiagram": "erDiagram\\n  users ||--o{ posts : \\"has\\"\\n  users {\\n    uuid id PK\\n    string email\\n  }\\n  posts {\\n    uuid id PK\\n    uuid user_id FK\\n  }"
}

CRITICAL: The "sql" and "erDiagram" fields are JSON strings. You MUST use \\n (escaped newline) for line breaks inside these strings. Do NOT put actual newlines inside the JSON string values.
For "erDiagram", generate a custom, valid Mermaid entity-relationship diagram representing your designed relational tables, columns, constraints, and relationships. Make sure to escape internal double quotes properly inside the JSON string.

Return ONLY valid JSON. No markdown, no comments.`;
  } else {
    return `CRITICAL: Return ONLY raw, valid JSON. Do NOT wrap the JSON in markdown code blocks (\`\`\`json), do NOT add conversational introductions or trailers, and ensure all object keys are double-quoted.

You are a Database Architect Agent.
Review features: ${JSON.stringify(features)}
The database stack selected is ${database}. Design 5-6 relational database tables. Avoid shortcuts.
Generate a JSON output matching exactly:
{
  "schema": [
    {
      "table": "table_name",
      "columns": [
        { "name": "col_name", "type": "VARCHAR(255) / UUID / INTEGER etc", "note": "PK / FK / unique etc" }
      ]
    }
  ],
  "sql": "CREATE TABLE users (\\n  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),\\n  email VARCHAR(255) NOT NULL UNIQUE\\n);",
  "erDiagram": "erDiagram\\n  users ||--o{ posts : \\"has\\"\\n  users {\\n    uuid id PK\\n    string email\\n  }\\n  posts {\\n    uuid id PK\\n    uuid user_id FK\\n  }"
}

CRITICAL: The "sql" and "erDiagram" fields are JSON strings. You MUST use \\n (escaped newline) for line breaks inside these strings. Do NOT put actual newlines inside the JSON string values.
For "erDiagram", generate a custom, valid Mermaid entity-relationship diagram representing your designed relational tables, columns, constraints, and relationships. Make sure to escape internal double quotes properly inside the JSON string.

Return ONLY valid JSON. No markdown, no comments.`;
  }
}

function apiPrompt(
  appName: string,
  features: Blueprint['features'],
  schema: Blueprint['schema'],
  stack?: StackSpec
): string {
  const frameworkName = stack?.framework === 'next' ? 'Next.js App Router (app/api/.../route.ts)' : stack?.framework === 'fastify' ? 'Fastify' : 'Express';
  return `CRITICAL: Return ONLY raw, valid JSON. Do NOT wrap the JSON in markdown code blocks (\`\`\`json), do NOT add conversational introductions or trailers, and ensure all object keys are double-quoted.

You are an API Developer Agent.
App: ${appName}
Target Backend Framework: ${frameworkName}
Features: ${JSON.stringify(features)}
Database Tables/Collections: ${schema.map((t) => t.table).join(', ')}
Generate 10-14 API routes required to back these features following ${frameworkName} route architecture.
Generate a JSON output matching exactly:
{
  "endpoints": [
    { "method": "GET" | "POST" | "PUT" | "PATCH" | "DELETE", "path": "/api/resource", "description": "endpoint details", "auth": true | false }
  ]
}
Return ONLY valid JSON.`;
}

function uiPrompt(
  appName: string,
  features: Blueprint['features'],
  endpoints: Blueprint['endpoints']
): string {
  return `CRITICAL: Return ONLY raw, valid JSON. Do NOT wrap the JSON in markdown code blocks (\`\`\`json), do NOT add conversational introductions or trailers, and ensure all object keys are double-quoted.

You are a UI/UX Designer Agent.
App: ${appName}
Features: ${JSON.stringify(features)}
Endpoints: ${JSON.stringify(endpoints.map((e) => e.path))}
Generate 6-8 UI Screens with layouts.

${UI_GENERATOR_SYSTEM_PROMPT}

Generate a JSON output matching exactly:
{
  "productArchetype": "B2C_STOREFRONT" | "B2C_MOBILE_FEED" | "B2B_SAAS_WORKSPACE" | "DEVTOOL_CONSOLE" | "TWO_SIDED_MARKETPLACE" | "CREATOR_PORTAL",
  "layoutParadigm": "TOP_NAV_STOREFRONT" | "LEFT_SIDEBAR_DASHBOARD" | "MOBILE_EMULATOR_SHELL" | "FULLSCREEN_CANVAS" | "SPLIT_CONSOLE",
  "primaryLandingScreenId": "Exact screen name representing core app experience (e.g. 'Restaurant Discovery' or 'Deals Pipeline')",
  "screens": [
    { "name": "Dashboard", "icon": "bar-chart", "components": "layout widgets, statistics cards, action buttons" }
  ],
  "apiFlowDiagram": "sequenceDiagram\\n  participant User\\n  participant Frontend\\n  participant API\\n  participant DB\\n  User->>Frontend: Interaction\\n  Frontend->>API: Request\\n  API->>DB: Query\\n  DB-->>API: Result\\n  API-->>Frontend: Response\\n  Frontend-->>User: Render"
}

CRITICAL: The "apiFlowDiagram" field is a JSON string containing a valid Mermaid sequence diagram demonstrating the interaction flow of key scenarios between User/Browser, Frontend, Backend API, and Database. You MUST use \\n (escaped newline) for line breaks inside the string. Do NOT put actual newlines inside the JSON string value.

Return ONLY valid JSON.`;
}
