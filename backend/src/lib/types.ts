import { z } from 'zod';

// ─── Request schema ────────────────────────────────────────
export const StackSpecSchema = z.object({
  framework: z.enum(['next', 'express', 'fastify']).optional(),
  db: z.enum(['postgres', 'supabase', 'mongo']).optional(),
  auth: z.enum(['jwt', 'clerk', 'nextauth']).optional(),
}).optional();

export type StackSpec = z.infer<typeof StackSpecSchema>;

export const MAX_IDEA_LENGTH = 5000;

export const IntakeAnswersSchema = z.object({
  audience: z.string().trim().max(500).optional(),
  scope: z.string().trim().max(500).optional(),
  integrations: z.string().trim().max(500).optional(),
}).optional();

export type IntakeAnswers = z.infer<typeof IntakeAnswersSchema>;

export const BlueprintRequestSchema = z.object({
  idea: z
    .string()
    .trim()
    .min(10, 'Idea must be at least 10 characters')
    .max(MAX_IDEA_LENGTH, `Idea must be under ${MAX_IDEA_LENGTH} characters`),
  model: z.string().optional(),
  stack: StackSpecSchema,
  intake: IntakeAnswersSchema,
});

// ─── Response types ────────────────────────────────────────
export interface SchemaColumn {
  name: string;
  type: string;
  note?: string;
}

export interface SchemaTable {
  table: string;
  columns: SchemaColumn[];
}

export interface ApiEndpoint {
  method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
  path: string;
  description: string;
  auth?: boolean;
}

export interface UiScreen {
  name: string;
  path?: string;
  icon: string;
  components: string;
}

export interface Features {
  authentication: string[];
  core: string[];
  admin: string[];
  optional: string[];
}

export interface Architecture {
  frontend: string;
  backend: string;
  database: string;
  auth: string;
  hosting: string;
  flow: string;
}

export interface StarterCode {
  frontend: string;
  backend: string;
  sql: string;
}

export interface Effort {
  time: string;
  complexity: string;
  cost: string;
  team: string;
}

export interface BlueprintDiagrams {
  er?: string;
  arch?: string;
  apiFlow?: string;
}

export interface UserStory {
  id: string;
  title?: string;
  asA: string;
  iWant: string;
  soThat?: string;
  acceptanceCriteria: string[];
  featureRef?: string;
}

export interface BuildTask {
  id: string;
  title: string;
  description?: string;
  phase?: string;
  estimatedHours?: number;
  dependencies: string[];
  featureRef?: string;
  endpointRefs?: string[];
  tableRefs?: string[];
  screenRefs?: string[];
}

export type ProductArchetype =
  | 'B2C_STOREFRONT'
  | 'B2C_MOBILE_FEED'
  | 'B2B_SAAS_WORKSPACE'
  | 'DEVTOOL_CONSOLE'
  | 'TWO_SIDED_MARKETPLACE'
  | 'CREATOR_PORTAL';

export type LayoutParadigm =
  | 'TOP_NAV_STOREFRONT'
  | 'LEFT_SIDEBAR_DASHBOARD'
  | 'MOBILE_EMULATOR_SHELL'
  | 'FULLSCREEN_CANVAS'
  | 'SPLIT_CONSOLE';

export interface Blueprint {
  stack?: StackSpec;
  appName: string;
  description: string;
  targetUsers: string;
  complexity: 'Low' | 'Medium' | 'High';
  features: Features;
  schema: SchemaTable[];
  endpoints: ApiEndpoint[];
  screens: UiScreen[];
  productArchetype?: ProductArchetype;
  layoutParadigm?: LayoutParadigm;
  primaryLandingScreenId?: string;
  architecture: Architecture;
  code: StarterCode;
  effort: Effort;
  diagrams?: BlueprintDiagrams;
  userStories?: UserStory[];
  tasks?: BuildTask[];
  assumptions?: string[];
  openQuestions?: string[];
  githubUrl?: string;
  modelUsed?: string;
}

// ─── Zod schema for validating AI output ──────────────────
export const BlueprintSchema = z.object({
  stack: StackSpecSchema,
  appName: z.string().min(1),
  description: z.string().min(1),
  targetUsers: z.string().min(1),
  complexity: z.enum(['Low', 'Medium', 'High']),
  features: z.object({
    authentication: z.array(z.string()),
    core: z.array(z.string()),
    admin: z.array(z.string()),
    optional: z.array(z.string()),
  }),
  schema: z.array(
    z.object({
      table: z.string(),
      columns: z.array(
        z.object({
          name: z.string(),
          type: z.string(),
          note: z.string().optional(),
        })
      ),
    })
  ),
  endpoints: z.array(
    z.object({
      method: z.enum(['GET', 'POST', 'PUT', 'PATCH', 'DELETE']),
      path: z.string(),
      description: z.string(),
      auth: z.boolean().optional(),
    })
  ),
  screens: z.array(
    z.object({
      name: z.string(),
      path: z.string().optional(),
      icon: z.string(),
      components: z.string(),
    })
  ),
  productArchetype: z.enum([
    'B2C_STOREFRONT', 'B2C_MOBILE_FEED', 'B2B_SAAS_WORKSPACE',
    'DEVTOOL_CONSOLE', 'TWO_SIDED_MARKETPLACE', 'CREATOR_PORTAL',
  ]).optional(),
  layoutParadigm: z.enum([
    'TOP_NAV_STOREFRONT', 'LEFT_SIDEBAR_DASHBOARD', 'MOBILE_EMULATOR_SHELL',
    'FULLSCREEN_CANVAS', 'SPLIT_CONSOLE',
  ]).optional(),
  primaryLandingScreenId: z.string().optional(),
  architecture: z.object({
    frontend: z.string(),
    backend: z.string(),
    database: z.string(),
    auth: z.string(),
    hosting: z.string(),
    flow: z.string(),
  }),
  code: z.object({
    frontend: z.string(),
    backend: z.string(),
    sql: z.string(),
    files: z.record(z.string(), z.string()).optional(),
  }),
  effort: z.object({
    time: z.string(),
    complexity: z.string(),
    cost: z.string(),
    team: z.string(),
  }),
  diagrams: z.object({
    er: z.string().optional(),
    arch: z.string().optional(),
    apiFlow: z.string().optional(),
  }).optional(),
  userStories: z.array(
    z.object({
      id: z.string(),
      title: z.string().optional(),
      asA: z.string(),
      iWant: z.string(),
      soThat: z.string().optional(),
      acceptanceCriteria: z.array(z.string()),
      featureRef: z.string().optional(),
    })
  ).optional(),
  tasks: z.array(
    z.object({
      id: z.string(),
      title: z.string(),
      description: z.string().optional(),
      phase: z.string().optional(),
      estimatedHours: z.number().nonnegative().optional(),
      dependencies: z.array(z.string()),
      featureRef: z.string().optional(),
      endpointRefs: z.array(z.string()).optional(),
      tableRefs: z.array(z.string()).optional(),
      screenRefs: z.array(z.string()).optional(),
    })
  ).optional(),
  assumptions: z.array(z.string()).optional(),
  openQuestions: z.array(z.string()).optional(),
  githubUrl: z.string().optional(),
  modelUsed: z.string().optional(),
});
