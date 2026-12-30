export interface SchemaColumn {
  name: string;
  type: string;
  note?: string;
}

export interface SchemaTable {
  table: string;
  columns: SchemaColumn[];
}

export type HttpMethod = 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';

export interface ApiEndpoint {
  method: HttpMethod;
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

export interface StackSpec {
  framework: 'next' | 'express' | 'fastify';
  db: 'postgres' | 'supabase' | 'mongo';
  auth: 'jwt' | 'clerk' | 'nextauth';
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
  stack?: StackSpec;
  githubUrl?: string;
  modelUsed?: string;
}

// ─── Multi-Model Execution Pipeline Types ─────────────────────
export type PipelineStage =
  | 'PLANNING'
  | 'INGESTION'
  | 'DIFF_GENERATION'
  | 'AUTO_FIX'
  | 'CODE_GENERATION'
  | 'REFINEMENT'
  | 'PREVIEW_GENERATION'
  | 'SCHEMA_VERIFIER';

export interface PipelineStageEvent {
  stage: PipelineStage;
  state: 'start' | 'completed' | 'fallback';
  detail?: string;
}

export interface AgentEvent {
  agent: 'pm' | 'architect' | 'api_dev' | 'designer' | 'qa';
  status: 'idle' | 'thinking' | 'writing' | 'correcting' | 'completed';
  log?: string;
  message?: string;
  timestamp: string;
  stage?: PipelineStage;
}

export interface IntakeAnswers {
  audience?: string;
  scope?: string;
  integrations?: string;
}

// ─── Saved blueprint (with persistence metadata) ──────────
export interface SavedBlueprint extends Blueprint {
  id: string;
  idea: string;
  views: number;
  createdAt: string;
  isPublic?: boolean;
  isOwner?: boolean;
}

export interface BlueprintListItem {
  id: string;
  idea: string;
  appName: string;
  description: string;
  complexity: string;
  createdAt: string;
  views: number;
  endpointsCount?: number;
  schemaCount?: number;
  screensCount?: number;
  productArchetype?: string;
  isPublic?: boolean;
}

/** What a page of an app shows, in short, as the server works it out. Colors are red, green and blue values, such as "250 250 249". */
export interface AppCover {
  colours: Record<'canvas' | 'surface' | 'line' | 'ink' | 'muted' | 'accent' | 'onAccent', string>;
  corners: string;
  heading: 'sans' | 'serif' | 'mono';
  menu: string[];
  /** The place of this page in the menu, if it is there. */
  current?: number;
  side: boolean;
  title: string;
  action?: string;
  entryAction?: string;
  /** "facts" is all about one thing. "parts" is what a page is planned to have, as long as nobody has written it. */
  kind: 'tiles' | 'rows' | 'overview' | 'fields' | 'entrance' | 'facts' | 'cart' | 'parts';
  figures?: { label: string; count: number }[];
  total?: string;
  lists: { title?: string; entries: { name: string; note?: string; sign?: string }[] }[];
}

/** The page that an app starts with, and the screens of its blueprint by their names. */
export interface AppPictures {
  start: AppCover;
  screens: { name: string; cover: AppCover }[];
}

export interface ApiResponse<T> {
  success: boolean;
  data: T;
  id?: string;
}

export type TabId =
  | 'features'
  | 'plan'
  | 'schema'
  | 'api'
  | 'security'
  | 'health'
  | 'ui'
  | 'architecture'
  | 'diagrams'
  | 'effort';

// ─── Partial blueprint for streaming ──────────────────────
export type PartialBlueprint = Partial<Blueprint>;
