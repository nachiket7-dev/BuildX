import { Blueprint, BlueprintSchema, type BuildTask, type IntakeAnswers, type UserStory } from './types';
import { generateMonorepoFiles } from './scaffold';
import { matchTerms, type TermGroup } from './termMatch';
import { isPlausibleBackendApp, isPlausibleFrontendApp } from './codegen/skeletonizer';

const VALID_METHODS = ['GET', 'POST', 'PUT', 'PATCH', 'DELETE'] as const;
type ValidMethod = (typeof VALID_METHODS)[number];

const META_KEYS = new Set(['id', 'idea', 'views', 'createdAt', 'isPublic']);

function safeMethod(m: unknown): ValidMethod {
  if (typeof m === 'string') {
    const upper = m.toUpperCase();
    if (VALID_METHODS.includes(upper as ValidMethod)) return upper as ValidMethod;
  }
  return 'GET';
}

function safeComplexity(c: unknown): 'Low' | 'Medium' | 'High' {
  if (c === 'Low' || c === 'Medium' || c === 'High') return c;
  if (typeof c === 'string') {
    const match = c.match(/\b(Low|Medium|High)\b/i);
    if (match) {
      const v = match[1];
      return v.charAt(0).toUpperCase() + v.slice(1).toLowerCase() as 'Low' | 'Medium' | 'High';
    }
  }
  return 'Medium';
}

const VALID_ARCHETYPES = [
  'B2C_STOREFRONT',
  'B2C_MOBILE_FEED',
  'B2B_SAAS_WORKSPACE',
  'DEVTOOL_CONSOLE',
  'TWO_SIDED_MARKETPLACE',
  'CREATOR_PORTAL',
] as const;

function safeArchetype(a: unknown): Blueprint['productArchetype'] {
  if (typeof a === 'string' && VALID_ARCHETYPES.includes(a as any)) {
    return a as Blueprint['productArchetype'];
  }
  return undefined;
}

const VALID_PARADIGMS = [
  'TOP_NAV_STOREFRONT',
  'LEFT_SIDEBAR_DASHBOARD',
  'MOBILE_EMULATOR_SHELL',
  'FULLSCREEN_CANVAS',
  'SPLIT_CONSOLE',
] as const;

function safeParadigm(p: unknown): Blueprint['layoutParadigm'] {
  if (typeof p === 'string' && VALID_PARADIGMS.includes(p as any)) {
    return p as Blueprint['layoutParadigm'];
  }
  return undefined;
}

/** Whole-word terms per preview layout, listed in tie-break order. Anything else gets a dashboard. */
const LAYOUT_TERMS: TermGroup<NonNullable<Blueprint['layoutParadigm']>>[] = [
  {
    value: 'TOP_NAV_STOREFRONT',
    strong: ['food\\w*', 'shop(?!-?lift)\\w*', '\\w*commerce', 'storefronts?', 'online store', 'restaurants?', 'grocer(?:y|ies)', 'marketplaces?', 'carts?'],
    weak: ['stores?', 'markets?', 'menus?', 'dish(?:es)?', 'orders', 'ordering', 'delivery', 'deliveries', 'checkout', 'products?'],
  },
  {
    value: 'MOBILE_EMULATOR_SHELL',
    strong: ['mobile(?![- ]friendly)', 'ios', 'android', 'iphone', 'fitness', 'workouts?', 'photo sharing', 'dating'],
    weak: ['social', 'feeds?', 'chat', 'photos?', 'stories', 'reels?', 'friends', 'followers?'],
  },
  {
    value: 'SPLIT_CONSOLE',
    strong: ['developers?', 'devtools?', 'devops', 'console', 'terminal', 'infrastructure', 'telemetry', 'observability', 'clusters?'],
    weak: ['apis?', 'dev', 'code', 'infra', 'servers?', 'deployments?', 'monitoring'],
  },
];

export function deriveLayoutParadigm(partial: Record<string, unknown>): Blueprint['layoutParadigm'] {
  const explicit = safeParadigm(partial.layoutParadigm);
  if (explicit) return explicit;

  const text = (...keys: string[]) => keys.map((key) => partial[key] ?? '').join(' ');
  return (
    matchTerms(LAYOUT_TERMS, text('appName', 'name', 'title', 'description', 'idea'), text('targetUsers')) ??
    'LEFT_SIDEBAR_DASHBOARD'
  );
}

export function deriveProductArchetype(
  partial: Record<string, unknown>,
  layoutParadigm?: Blueprint['layoutParadigm']
): Blueprint['productArchetype'] {
  const explicit = safeArchetype(partial.productArchetype);
  if (explicit) return explicit;

  const paradigm = layoutParadigm || deriveLayoutParadigm(partial);
  if (paradigm === 'TOP_NAV_STOREFRONT') return 'B2C_STOREFRONT';
  if (paradigm === 'MOBILE_EMULATOR_SHELL') return 'B2C_MOBILE_FEED';
  if (paradigm === 'SPLIT_CONSOLE') return 'DEVTOOL_CONSOLE';
  return 'B2B_SAAS_WORKSPACE';
}

export function deriveLandingScreenId(
  partial: Record<string, unknown>,
  screens: Blueprint['screens']
): string | undefined {
  if (typeof partial.primaryLandingScreenId === 'string' && partial.primaryLandingScreenId.trim()) {
    return partial.primaryLandingScreenId.trim();
  }

  const allScreens = (screens && screens.length > 0)
    ? screens
    : Array.isArray(partial.uiScreens)
    ? (partial.uiScreens as any[]).map(s => ({
        name: String(s.name || s.title || s.label || 'Screen'),
        icon: String(s.icon || 'layout'),
        components: String(s.components || ''),
      }))
    : [];

  const landingKeywords = ['discovery', 'home', 'explore', 'feed', 'catalog', 'dashboard', 'pipeline', 'deals', 'overview', 'console', 'storefront'];
  const authKeywords = ['login', 'signup', 'sign-up', 'register', 'auth', 'onboarding', 'forgotpassword'];

  for (const kw of landingKeywords) {
    const found = allScreens.find(
      s => s.name.toLowerCase().includes(kw) && !authKeywords.some(a => s.name.toLowerCase().includes(a))
    );
    if (found) return found.name;
  }
  const firstNonAuth = allScreens.find(s => !authKeywords.some(a => s.name.toLowerCase().includes(a)));
  return firstNonAuth?.name || allScreens[0]?.name;
}

/** Normalize an explicit screen route path (ensuring a leading slash and no trailing slash). */
export function normalizeScreenPath(rawPath: unknown): string | undefined {
  if (typeof rawPath !== 'string') return undefined;
  const trimmed = rawPath.trim();
  if (!trimmed) return undefined;
  const normalized = `/${trimmed.replace(/^\/+/, '')}`;
  return normalized.length > 1 ? normalized.replace(/\/+$/, '') : normalized;
}

/** Derive a canonical route slug fallback from a screen name. */
export function deriveScreenPath(name: string): string {
  const raw = String(name || '').trim();
  if (!raw || /^(home|home\s*page|landing|landing\s*page|index)$/i.test(raw)) {
    return '/';
  }
  if (/^(login|log\s*in|sign\s*in|signin|auth|authentication)(\s*[/&]\s*(signup|sign\s*up|register))?$/i.test(raw)) {
    return '/login';
  }
  const slug = raw
    .replace(/([a-z0-9])([A-Z])/g, '$1-$2')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
  return slug ? `/${slug}` : '/';
}

/** Sanitize malformed effort.cost strings (e.g. ",000") to a clean fallback. */
export function sanitizeEffortCost(rawCost: unknown): string {
  if (rawCost === null || rawCost === undefined) return 'Estimate on request';
  if (typeof rawCost !== 'string' && typeof rawCost !== 'number') return 'Estimate on request';
  const trimmed = String(rawCost).trim();
  if (!trimmed || /^[,\s]+\d+/.test(trimmed) || /^\$\s*,+\s*\d+/.test(trimmed)) {
    return 'Estimate on request';
  }
  return trimmed;
}

function unescapeString(str: string): string {
  return str
    .replace(/\\n/g, '\n')
    .replace(/\\t/g, '\t')
    .replace(/\\"/g, '"')
    .replace(/\\\\/g, '\\');
}

export function formatSQL(sql: string): string {
  if (!sql) return '';
  
  let cleanSql = sql.trim();
  const statements: string[] = [];
  let currentStatement = '';
  let inDoubleQuote = false;
  let inSingleQuote = false;
  
  for (let i = 0; i < cleanSql.length; i++) {
    const char = cleanSql[i];
    const nextChar = cleanSql[i + 1] || '';
    
    // Handle comments
    if (!inDoubleQuote && !inSingleQuote) {
      if (char === '-' && nextChar === '-') {
        if (currentStatement.trim()) {
          statements.push(currentStatement.trim());
          currentStatement = '';
        }
        let comment = '';
        while (i < cleanSql.length && cleanSql[i] !== '\n') {
          comment += cleanSql[i];
          i++;
        }
        statements.push(comment.trim());
        continue;
      }
    }
    
    if (char === '"' && !inSingleQuote) {
      inDoubleQuote = !inDoubleQuote;
    } else if (char === "'" && !inDoubleQuote) {
      inSingleQuote = !inSingleQuote;
    }
    
    currentStatement += char;
    
    if (char === ';' && !inDoubleQuote && !inSingleQuote) {
      statements.push(currentStatement.trim());
      currentStatement = '';
    }
  }
  
  if (currentStatement.trim()) {
    statements.push(currentStatement.trim());
  }
  
  const formatted: string[] = [];
  for (let stmt of statements) {
    if (stmt.startsWith('--')) {
      formatted.push(stmt);
      continue;
    }
    
    const createTableMatch = stmt.match(/^(CREATE\s+TABLE\s+(?:IF\s+NOT\s+EXISTS\s+)?)([a-zA-Z0-9_`"]+)\s*\(([\s\S]*)\);?$/i);
    if (createTableMatch) {
      const prefix = createTableMatch[1];
      const tableName = createTableMatch[2];
      const colsString = createTableMatch[3].trim();
      
      const columns: string[] = [];
      let current = '';
      let depth = 0;
      for (let j = 0; j < colsString.length; j++) {
        const c = colsString[j];
        if (c === '(') depth++;
        else if (c === ')') depth--;
        
        if (c === ',' && depth === 0) {
          columns.push(current.trim());
          current = '';
        } else {
          current += c;
        }
      }
      if (current.trim()) {
        columns.push(current.trim());
      }
      
      const formattedCols = columns
        .map(col => `  ${col}`)
        .join(',\n');
        
      formatted.push(`${prefix.trim()} ${tableName} (\n${formattedCols}\n);`);
    } else {
      let formattedStmt = stmt;
      if (!formattedStmt.endsWith(';') && !formattedStmt.startsWith('--')) {
        formattedStmt += ';';
      }
      formatted.push(formattedStmt);
    }
  }
  
  return formatted.join('\n\n');
}

function stripMetaFields(input: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(input)) {
    if (!META_KEYS.has(key)) out[key] = value;
  }
  return out;
}

export function normalizeStringArray(raw: unknown): string[] | undefined {
  if (!Array.isArray(raw)) return undefined;
  return raw
    .filter((item) => typeof item === 'string' || typeof item === 'number')
    .map((item) => String(item).trim())
    .filter(Boolean);
}

export function normalizeUserStories(raw: unknown): UserStory[] | undefined {
  if (!Array.isArray(raw)) return undefined;
  const stories: UserStory[] = [];
  raw.forEach((entry, idx) => {
    if (!entry || typeof entry !== 'object') return;
    const row = entry as Record<string, unknown>;
    const asA = String(row.asA ?? row.role ?? row.persona ?? 'User').trim() || 'User';
    const iWant = String(row.iWant ?? row.goal ?? row.action ?? row.title ?? '').trim();
    if (!iWant) return;
    const soThat = typeof (row.soThat ?? row.benefit) === 'string'
      ? String(row.soThat ?? row.benefit).trim()
      : undefined;
    const rawCriteria = row.acceptanceCriteria ?? row.criteria ?? row.ac;
    const acceptanceCriteria = Array.isArray(rawCriteria)
      ? rawCriteria.map((c) => String(c).trim()).filter(Boolean)
      : typeof rawCriteria === 'string' && rawCriteria.trim()
        ? [rawCriteria.trim()]
        : [];
    stories.push({
      id: typeof row.id === 'string' && row.id.trim() ? row.id.trim() : `US-${idx + 1}`,
      ...(typeof row.title === 'string' && row.title.trim() ? { title: row.title.trim() } : {}),
      asA,
      iWant,
      ...(soThat ? { soThat } : {}),
      acceptanceCriteria,
      ...(typeof (row.featureRef ?? row.feature) === 'string' && String(row.featureRef ?? row.feature).trim()
        ? { featureRef: String(row.featureRef ?? row.feature).trim() }
        : {}),
    });
  });
  return stories;
}

export function normalizeBuildTasks(raw: unknown): BuildTask[] | undefined {
  if (!Array.isArray(raw)) return undefined;
  const tasks: BuildTask[] = [];
  raw.forEach((entry, idx) => {
    if (!entry || typeof entry !== 'object') return;
    const row = entry as Record<string, unknown>;
    const title = String(row.title ?? row.name ?? '').trim();
    if (!title) return;
    const rawHours = Number(row.estimatedHours ?? row.hours ?? row.estimate);
    const estimatedHours = Number.isFinite(rawHours) && rawHours >= 0
      ? Math.round(rawHours * 10) / 10
      : undefined;
    const depsRaw = row.dependencies ?? row.dependsOn;
    const dependencies = Array.isArray(depsRaw)
      ? depsRaw.map((d) => String(d).trim()).filter(Boolean)
      : [];
    const toRefs = (plural: unknown, singular: unknown) => {
      if (Array.isArray(plural)) {
        const list = plural.map((x) => String(x).trim()).filter(Boolean);
        return list.length ? list : undefined;
      }
      if (typeof singular === 'string' && singular.trim()) return [singular.trim()];
      return undefined;
    };
    const endpointRefs = toRefs(row.endpointRefs ?? row.endpoints, row.endpointRef ?? row.endpoint);
    const tableRefs = toRefs(row.tableRefs ?? row.tables, row.tableRef ?? row.table);
    const screenRefs = toRefs(row.screenRefs ?? row.screens, row.screenRef ?? row.screen);
    const featureRefRaw = row.featureRef ?? row.feature;
    tasks.push({
      id: typeof row.id === 'string' && row.id.trim() ? row.id.trim() : `T-${idx + 1}`,
      title,
      ...(typeof row.description === 'string' && row.description.trim() ? { description: row.description.trim() } : {}),
      ...(typeof row.phase === 'string' && row.phase.trim() ? { phase: row.phase.trim() } : {}),
      ...(estimatedHours !== undefined ? { estimatedHours } : {}),
      dependencies,
      ...(typeof featureRefRaw === 'string' && featureRefRaw.trim() ? { featureRef: featureRefRaw.trim() } : {}),
      ...(endpointRefs ? { endpointRefs } : {}),
      ...(tableRefs ? { tableRefs } : {}),
      ...(screenRefs ? { screenRefs } : {}),
    });
  });
  return tasks;
}

/** Derive an effort time string from task hour totals when effort.time is absent/generic. */
export function deriveEffortTimeFromTasks(tasks?: BuildTask[]): string | undefined {
  if (!tasks?.length) return undefined;
  const totalHours = tasks.reduce((sum, t) => sum + (t.estimatedHours ?? 0), 0);
  if (totalHours <= 0) return undefined;
  const weeks = Math.max(1, Math.ceil(totalHours / 35));
  return `${weeks} ${weeks === 1 ? 'week' : 'weeks'} (~${Math.round(totalHours)}h across ${tasks.length} tasks)`;
}

export function applyBlueprintFallbacks(
  partial: Record<string, unknown>,
  options?: { skipScaffoldRegen?: boolean }
): Blueprint {
  const f = (partial.features as Record<string, unknown>) ?? {};
  const a = (partial.architecture as Record<string, unknown>) ?? {};
  const code = (partial.code as Record<string, unknown>) ?? {};
  const effort = (partial.effort as Record<string, unknown>) ?? {};
  const endpoints = Array.isArray(partial.endpoints) ? partial.endpoints : [];
  const rawSchema = Array.isArray(partial.schema) ? partial.schema : [];

  const dbName = String(a.database ?? 'PostgreSQL').toLowerCase();
  const isMongo = dbName.includes('mongo');

  // Normalize schema: MongoDB LLMs often return { collection, fields } instead of { table, columns }
  const schema = rawSchema.map((table: Record<string, unknown>) => {
    // Prefer 'table' but fall back to 'collection' (MongoDB style)
    const tableName = String(table.table ?? table.collection ?? 'table');
    // Prefer 'columns' but fall back to 'fields' (MongoDB style)
    const rawCols = Array.isArray(table.columns)
      ? table.columns
      : Array.isArray(table.fields)
      ? table.fields
      : [];

    return {
      table: tableName,
      columns: rawCols.map((col: Record<string, unknown>) => ({
        name: String(col.name ?? 'column'),
        type: String(col.type ?? 'TEXT'),
        ...(col.note != null && col.note !== '' ? { note: String(col.note) } : {}),
      })),
    };
  });

  // Build SQL / Mongoose code with fallback generation for MongoDB
  let sqlCode = unescapeString(String(code.sql ?? ''));
  const sqlTrimmed = sqlCode.trim();
  const sqlIsEmpty = !sqlTrimmed || sqlTrimmed === '-- No SQL generated';

  // If MongoDB and code.sql is empty, generate Mongoose schemas from the normalized schema
  if (isMongo && sqlIsEmpty && schema.length > 0) {
    sqlCode = generateMongooseSchemas(schema);
  } else if (!sqlCode) {
    sqlCode = '-- No SQL generated';
  }

  const rawScreens = Array.isArray(partial.screens)
    ? partial.screens
    : Array.isArray(partial.uiScreens)
    ? partial.uiScreens
    : [];

  const normalizedScreens: Blueprint['screens'] = rawScreens.map((screen: any) => {
    const path = normalizeScreenPath(screen?.path);
    return {
      name: String(screen?.name ?? screen?.title ?? screen?.label ?? 'Screen'),
      ...(path ? { path } : {}),
      icon: String(screen?.icon ?? 'layout'),
      components: String(screen?.components ?? ''),
    };
  });

  const layoutParadigm = deriveLayoutParadigm(partial);
  const productArchetype = deriveProductArchetype(partial, layoutParadigm);
  const primaryLandingScreenId = deriveLandingScreenId(partial, normalizedScreens);

  const userStories = normalizeUserStories(partial.userStories);
  const tasks = normalizeBuildTasks(partial.tasks);
  const assumptions = normalizeStringArray(partial.assumptions);
  const openQuestions = normalizeStringArray(partial.openQuestions);
  const derivedEffortTime = deriveEffortTimeFromTasks(tasks);
  const rawEffortTime = typeof effort.time === 'string' ? effort.time.trim() : '';
  const effortTime =
    (!rawEffortTime || /^(estimate|estimate unavailable)$/i.test(rawEffortTime)) && derivedEffortTime
      ? derivedEffortTime
      : rawEffortTime || derivedEffortTime || 'Estimate unavailable';

  const blueprint: Blueprint = {
    appName: unescapeString(String(partial.appName ?? partial.name ?? partial.title ?? 'Untitled App').trim() || 'Untitled App'),
    description: unescapeString(String(partial.description ?? 'No description provided.').trim() || 'No description provided.'),
    targetUsers: unescapeString(String(partial.targetUsers ?? 'General users').trim() || 'General users'),
    complexity: safeComplexity(partial.complexity),
    features: {
      authentication: Array.isArray(f.authentication) ? f.authentication.map(String) : [],
      core: Array.isArray(f.core) ? f.core.map(String) : [],
      admin: Array.isArray(f.admin) ? f.admin.map(String) : [],
      optional: Array.isArray(f.optional) ? f.optional.map(String) : [],
    },
    schema,
    endpoints: endpoints.map((ep: Record<string, unknown>) => ({
      method: safeMethod(ep.method),
      path: String(ep.path ?? '/'),
      description: String(ep.description ?? ''),
      ...(ep.auth != null ? { auth: Boolean(ep.auth) } : {}),
    })),
    screens: normalizedScreens,
    productArchetype,
    layoutParadigm,
    primaryLandingScreenId,
    architecture: {
      frontend: String(a.frontend ?? 'React + TypeScript'),
      backend: String(a.backend ?? 'Node.js + Express'),
      database: String(a.database ?? 'PostgreSQL'),
      auth: String(a.auth ?? 'JWT'),
      hosting: String(a.hosting ?? 'Vercel + Railway'),
      flow: String(a.flow ?? 'Frontend → API → Database'),
    },
    code: {
      frontend: unescapeString(String(code.frontend ?? '')),
      backend: unescapeString(String(code.backend ?? '')),
      sql: isMongo ? sqlCode : formatSQL(sqlCode),
      // Carry forward any existing files map (populated below if missing)
      files: (typeof code.files === 'object' && code.files !== null && !Array.isArray(code.files))
        ? code.files as Record<string, string>
        : undefined,
    },
    effort: {
      time: effortTime,
      complexity: String(effort.complexity ?? 'Medium'),
      cost: sanitizeEffortCost(effort.cost),
      team: String(effort.team ?? '2-3 developers'),
    },
    // Carry forward any agent-generated diagrams
    ...(partial.diagrams && typeof partial.diagrams === 'object'
      ? { diagrams: partial.diagrams as Blueprint['diagrams'] }
      : {}),
    ...(userStories !== undefined ? { userStories } : {}),
    ...(tasks !== undefined ? { tasks } : {}),
    ...(assumptions !== undefined ? { assumptions } : {}),
    ...(openQuestions !== undefined ? { openQuestions } : {}),
    ...(typeof partial.githubUrl === 'string' && partial.githubUrl.trim() && partial.githubUrl.includes('github.com')
      ? { githubUrl: partial.githubUrl.trim() }
      : {}),
    ...(partial.stack ? { stack: partial.stack } : {}),
    ...(typeof partial.modelUsed === 'string' && partial.modelUsed.trim()
      ? { modelUsed: partial.modelUsed.trim() }
      : {}),
  };

  // Auto-populate code.files for AI output — skip when loading an already-saved blueprint
  const hasDbMismatch = blueprint.code.files && (
    isMongo
      ? !blueprint.code.files['backend/schema.js']
      : (!blueprint.code.files['backend/schema.sql'] || Boolean(blueprint.code.files['backend/schema.js']))
  );

  if (
    !options?.skipScaffoldRegen &&
    (!blueprint.code.files || Object.keys(blueprint.code.files).length === 0 || hasDbMismatch)
  ) {
    try {
      blueprint.code.files = generateMonorepoFiles(blueprint);
    } catch {
      // Non-critical: if scaffold generation fails, code.files stays undefined
      // and the frontend CodeStudio will fall back to the legacy tab view.
    }
  }

  // Ensure that files in the folder tree stay in sync with the top-level custom code properties
  if (blueprint.code.files) {
    syncBlueprintCodeFiles(blueprint, isMongo);
  }

  return blueprint;
}

/** Sync plausible top-level blueprint.code fields into blueprint.code.files without overwriting scaffolds with placeholders or broken snippets. */
export function syncBlueprintCodeFiles(blueprint: Blueprint, isMongo: boolean): void {
  const files = blueprint.code.files;
  if (!files) return;

  const isNext =
    blueprint.stack?.framework === 'next' ||
    blueprint.architecture.frontend.toLowerCase().includes('next');

  if (isPlausibleFrontendApp(blueprint.code.frontend)) {
    const code = blueprint.code.frontend.trim();
    if (isNext) {
      files['frontend/src/app/page.tsx'] = /^['"]use client['"]/.test(code) ? code : `'use client';\n\n${code}`;
    } else {
      files['frontend/src/App.tsx'] = code;
    }
  }

  if (isPlausibleBackendApp(blueprint.code.backend)) {
    files['backend/src/app.ts'] = blueprint.code.backend.trim();
  }

  if (blueprint.code.sql && blueprint.code.sql.trim()) {
    if (isMongo) {
      files['backend/schema.js'] = blueprint.code.sql;
      delete files['backend/schema.sql'];
    } else {
      files['backend/schema.sql'] = blueprint.code.sql;
      delete files['backend/schema.js'];
    }
  }
}

/** Generate Mongoose schema code from normalized schema tables (for MongoDB blueprints). */
function generateMongooseSchemas(
  schema: Array<{ table: string; columns: Array<{ name: string; type: string; note?: string }> }>
): string {
  const lines: string[] = [
    "const mongoose = require('mongoose');",
    '',
  ];

  for (const table of schema) {
    const modelName = table.table.charAt(0).toUpperCase() + table.table.slice(1).replace(/_([a-z])/g, (_, c) => c.toUpperCase());
    const schemaName = `${modelName}Schema`;

    lines.push(`// ── ${modelName} ─────────────────────────`);
    lines.push(`const ${schemaName} = new mongoose.Schema({`);

    for (const col of table.columns) {
      if (col.name === '_id' || col.name === 'id') continue; // Mongoose auto-generates _id
      const mongoType = mapToMongooseType(col.type);
      const extras: string[] = [];
      if (col.note) {
        const noteLower = col.note.toLowerCase();
        if (noteLower.includes('unique')) extras.push('unique: true');
        if (noteLower.includes('required') || noteLower.includes('not null')) extras.push('required: true');
        if (noteLower.includes('ref:') || noteLower.includes('fk')) {
          const refMatch = col.note.match(/ref:\s*(\w+)/i);
          if (refMatch) {
            const refModel = refMatch[1].charAt(0).toUpperCase() + refMatch[1].slice(1);
            lines.push(`  ${col.name}: { type: mongoose.Schema.Types.ObjectId, ref: '${refModel}' },`);
            continue;
          }
        }
      }
      if (extras.length > 0) {
        lines.push(`  ${col.name}: { type: ${mongoType}, ${extras.join(', ')} },`);
      } else {
        lines.push(`  ${col.name}: ${mongoType},`);
      }
    }

    lines.push('}, { timestamps: true });');
    lines.push('');
    lines.push(`const ${modelName} = mongoose.model('${modelName}', ${schemaName});`);
    lines.push('');
  }

  lines.push(`module.exports = { ${schema.map(t => {
    const n = t.table.charAt(0).toUpperCase() + t.table.slice(1).replace(/_([a-z])/g, (_, c) => c.toUpperCase());
    return n;
  }).join(', ')} };`);

  return lines.join('\n');
}

function mapToMongooseType(sqlType: string): string {
  const t = sqlType.toUpperCase();
  if (t.includes('OBJECTID')) return 'mongoose.Schema.Types.ObjectId';
  if (t.includes('INT') || t.includes('SERIAL') || t.includes('FLOAT') || t.includes('DECIMAL') || t.includes('NUMERIC') || t === 'NUMBER') return 'Number';
  if (t.includes('BOOL')) return 'Boolean';
  if (t.includes('DATE') || t.includes('TIMESTAMP')) return 'Date';
  if (t.includes('JSON') || t.includes('OBJECT') || t.includes('MIXED')) return 'mongoose.Schema.Types.Mixed';
  if (t.includes('ARRAY') || t === '[]') return '[mongoose.Schema.Types.Mixed]';
  return 'String';
}

/** Compact blueprint metadata for agent prompts without bloating context with code.files or diagrams. */
export function trimBlueprintForAgent(blueprint: Blueprint): Record<string, unknown> {
  return {
    appName: blueprint.appName,
    description: blueprint.description,
    targetUsers: blueprint.targetUsers,
    complexity: blueprint.complexity,
    stack: blueprint.stack,
    productArchetype: blueprint.productArchetype,
    layoutParadigm: blueprint.layoutParadigm,
    primaryLandingScreenId: blueprint.primaryLandingScreenId,
    architecture: blueprint.architecture,
    features: blueprint.features,
    schema: blueprint.schema,
    endpoints: blueprint.endpoints,
    screens: blueprint.screens,
    ...(blueprint.userStories?.length ? { userStories: blueprint.userStories } : {}),
    ...(blueprint.tasks?.length ? { tasks: blueprint.tasks } : {}),
    ...(blueprint.assumptions?.length ? { assumptions: blueprint.assumptions } : {}),
    ...(blueprint.openQuestions?.length ? { openQuestions: blueprint.openQuestions } : {}),
  };
}

/** Coerce client-sent blueprint payloads (including saved metadata) into a valid Blueprint. */
export function coerceBlueprintInput(
  input: unknown,
  options?: { skipScaffoldRegen?: boolean }
): Blueprint {
  const partial =
    typeof input === 'object' && input !== null
      ? stripMetaFields(input as Record<string, unknown>)
      : {};

  const withFallbacks = applyBlueprintFallbacks(partial, options);
  const result = BlueprintSchema.safeParse(withFallbacks);
  return result.success ? result.data : withFallbacks;
}

/** Merge optional intake clarifying answers into the generation prompt text without altering saved raw idea text. */
export function appendIntakeToIdea(idea: string, intake?: IntakeAnswers): string {
  const base = (idea || '').trim();
  if (!intake) return base;
  const parts: string[] = [];
  if (intake.audience?.trim()) parts.push(`Target users & roles: ${intake.audience.trim()}`);
  if (intake.scope?.trim()) parts.push(`MVP scope & constraints: ${intake.scope.trim()}`);
  if (intake.integrations?.trim()) parts.push(`Must-have integrations: ${intake.integrations.trim()}`);
  if (parts.length === 0) return base;
  return `${base}\n\nClarifying Intake Context:\n- ${parts.join('\n- ')}`;
}
