import type { Blueprint, SchemaTable } from './types';

export interface EndpointSecurityAudit {
  method: string;
  path: string;
  authRequired: boolean;
  explicitAuth?: boolean;
  ownershipRule: string;
  severity: 'ok' | 'warn' | 'risk';
  note?: string;
}

export interface ServerSecretItem {
  envVar: string;
  reason: string;
  neverExposeIn: string;
}

export interface SecurityWarning {
  id: string;
  severity: 'high' | 'medium' | 'info';
  title: string;
  detail: string;
  resource?: string;
}

export interface SecurityReviewResult {
  disclaimer: string;
  isSupabase: boolean;
  isMongo: boolean;
  endpoints: EndpointSecurityAudit[];
  rlsSql: string | null;
  secrets: ServerSecretItem[];
  warnings: SecurityWarning[];
}

const OWNER_COLUMN_CANDIDATES = ['user_id', 'owner_id', 'author_id', 'created_by', 'member_id', 'account_id'];
const SEQUENTIAL_TYPE_RE = /\b(?:BIGSERIAL|SMALLSERIAL|SERIAL|INT|INTEGER|BIGINT)\b|AUTO_INCREMENT/i;
const PUBLIC_ENTRY_ROUTE_RE = /\/(?:auth\/(?:login|signup|register|logout|callback|session)|health|status)(?:\/|$)/i;
const ITEM_PARAM_RE = /(?:\/:[a-zA-Z0-9_]+|\/\{[a-zA-Z0-9_]+\}|\/\[[a-zA-Z0-9_]+\])/;

function sanitizeIdent(raw: string): string {
  return raw.replace(/[^a-zA-Z0-9_]/g, '_') || 'table_item';
}

function findOwnerColumn(table: SchemaTable): string | null {
  const cols = table.columns || [];
  for (const candidate of OWNER_COLUMN_CANDIDATES) {
    const found = cols.find((c) => c.name.toLowerCase() === candidate);
    if (found) return found.name;
  }
  const fkOwner = cols.find(
    (c) => /user|owner|author|account/i.test(c.name) && /_id$|id$/i.test(c.name) && c.name.toLowerCase() !== 'id',
  );
  if (fkOwner) return fkOwner.name;
  if (/^users?$/i.test(table.table)) return 'id';
  return null;
}

function isSequentialPkTable(table: SchemaTable): boolean {
  const cols = table.columns || [];
  const pk = cols.find((c) => c.name.toLowerCase() === 'id' || /\bPK\b|PRIMARY KEY/i.test(`${c.type} ${c.note || ''}`));
  if (!pk) return false;
  if (/UUID/i.test(pk.type)) return false;
  return SEQUENTIAL_TYPE_RE.test(pk.type);
}

function buildSupabaseRlsSql(schema: SchemaTable[]): string {
  if (!schema.length) {
    return '-- Add tables to the Database Schema tab to generate Supabase RLS policies.';
  }
  const blocks: string[] = [
    '-- Generated Row-Level Security (RLS) policy guidance for Supabase PostgreSQL.',
    '-- Review each policy before applying to production.',
    '',
  ];

  for (const table of schema) {
    const tbl = sanitizeIdent(table.table);
    const ownerCol = findOwnerColumn(table);
    blocks.push(`ALTER TABLE public.${tbl} ENABLE ROW LEVEL SECURITY;`);

    if (ownerCol) {
      const ownerExpr = ownerCol.toLowerCase() === 'id' ? 'auth.uid()::text = id::text' : `auth.uid()::text = ${sanitizeIdent(ownerCol)}::text`;
      blocks.push(
        `DROP POLICY IF EXISTS "${tbl}_owner_select" ON public.${tbl};`,
        `CREATE POLICY "${tbl}_owner_select" ON public.${tbl} FOR SELECT TO authenticated USING (${ownerExpr});`,
        `DROP POLICY IF EXISTS "${tbl}_owner_insert" ON public.${tbl};`,
        `CREATE POLICY "${tbl}_owner_insert" ON public.${tbl} FOR INSERT TO authenticated WITH CHECK (${ownerExpr});`,
        `DROP POLICY IF EXISTS "${tbl}_owner_update" ON public.${tbl};`,
        `CREATE POLICY "${tbl}_owner_update" ON public.${tbl} FOR UPDATE TO authenticated USING (${ownerExpr}) WITH CHECK (${ownerExpr});`,
        `DROP POLICY IF EXISTS "${tbl}_owner_delete" ON public.${tbl};`,
        `CREATE POLICY "${tbl}_owner_delete" ON public.${tbl} FOR DELETE TO authenticated USING (${ownerExpr});`,
      );
    } else {
      blocks.push(
        `-- REVIEW: "${tbl}" has no user/owner foreign key column; deny direct client access until scoped.`,
        `DROP POLICY IF EXISTS "${tbl}_deny_client_default" ON public.${tbl};`,
        `CREATE POLICY "${tbl}_deny_client_default" ON public.${tbl} FOR ALL TO authenticated USING (false) WITH CHECK (false);`,
      );
    }
    blocks.push('');
  }
  return blocks.join('\n').trim();
}

export function analyzeBlueprintSecurity(blueprint: Blueprint): SecurityReviewResult {
  const dbText = `${blueprint.stack?.db || ''} ${blueprint.architecture?.database || ''}`.toLowerCase();
  const authText = `${blueprint.stack?.auth || ''} ${blueprint.architecture?.auth || ''}`.toLowerCase();
  const feText = `${blueprint.stack?.framework || ''} ${blueprint.architecture?.frontend || ''}`.toLowerCase();
  const fullText = `${blueprint.description || ''} ${JSON.stringify(blueprint.features || {})}`.toLowerCase();

  const isSupabase = dbText.includes('supabase');
  const isMongo = dbText.includes('mongo');
  const isNext = feText.includes('next');
  const clientEnvHint = isNext ? 'NEXT_PUBLIC_*' : 'VITE_*';

  const schema = blueprint.schema || [];
  const rawEndpoints = blueprint.endpoints || [];
  const warnings: SecurityWarning[] = [];

  // 1. Endpoint auth & ownership audit
  const endpoints: EndpointSecurityAudit[] = rawEndpoints.map((ep) => {
    const isPublicEntry = PUBLIC_ENTRY_ROUTE_RE.test(ep.path);
    const isAdmin = /\/admin\b/i.test(ep.path) || /\badmin\b/i.test(ep.description || '');
    const isMutating = ep.method !== 'GET';
    const isItemRoute = ITEM_PARAM_RE.test(ep.path);
    const authRequired = ep.auth !== undefined ? Boolean(ep.auth) : !isPublicEntry;

    let ownershipRule = 'Scope read access to authorized user or explicit public records only.';
    let severity: 'ok' | 'warn' | 'risk' = 'ok';
    let note: string | undefined;

    if (isPublicEntry) {
      ownershipRule = 'Public authentication/health route — enforce rate limiting and input validation.';
      if (isMutating && ep.path.includes('login')) {
        note = 'Add brute-force throttling and generic invalid-credentials errors.';
      }
    } else if (isAdmin) {
      ownershipRule = 'Require authenticated session AND server-verified admin role claim.';
      if (ep.auth === false) {
        severity = 'risk';
        note = 'Admin endpoint is marked unauthenticated (auth: false).';
      } else if (ep.auth === undefined) {
        severity = 'warn';
        note = 'auth flag omitted; ensure admin guard middleware is explicitly attached.';
      }
    } else if (isItemRoute) {
      ownershipRule = 'Require authenticated user ownership check (record.userId === authUser.id) or explicit public read guard.';
      if (ep.auth === false && isMutating) {
        severity = 'risk';
        note = 'Unauthenticated item mutation invites unauthorized modification/IDOR.';
      } else if (ep.auth === false) {
        severity = 'warn';
        note = 'Public item lookup — verify only intentionally public records are exposed.';
      }
    } else if (isMutating) {
      ownershipRule = 'Require authenticated session, validate request body with Zod, and derive userId from server session.';
      if (ep.auth === false) {
        severity = 'risk';
        note = 'Unauthenticated write route without abuse protection or auth check.';
      } else if (ep.auth === undefined) {
        severity = 'warn';
        note = 'auth flag not explicitly set; default to protected unless intentionally public.';
      }
    } else if (ep.auth === false) {
      ownershipRule = 'Public collection read — strip PII (emails, tokens, private flags) from projection.';
      severity = 'warn';
    } else {
      ownershipRule = 'Filter rows by authenticated user/tenant context on the server.';
    }

    if (severity === 'risk') {
      warnings.push({
        id: `ep-risk-${ep.method}-${ep.path}`,
        severity: 'high',
        title: `Unauthenticated sensitive route: ${ep.method} ${ep.path}`,
        detail: note || ownershipRule,
        resource: `${ep.method} ${ep.path}`,
      });
    }

    return {
      method: ep.method,
      path: ep.path,
      authRequired,
      explicitAuth: ep.auth,
      ownershipRule,
      severity,
      ...(note ? { note } : {}),
    };
  });

  // 2. Sequential ID + missing ownership warnings
  for (const table of schema) {
    const ownerCol = findOwnerColumn(table);
    const seqPk = isSequentialPkTable(table);
    const tblLower = table.table.toLowerCase();
    const relatedItemRoutes = endpoints.filter(
      (ep) => ITEM_PARAM_RE.test(ep.path) && ep.path.toLowerCase().includes(tblLower.replace(/s$/, '')),
    );
    const hasUncheckedItemRoute = relatedItemRoutes.some((ep) => !ep.authRequired || ep.explicitAuth === undefined);

    if (seqPk && (!ownerCol || hasUncheckedItemRoute)) {
      warnings.push({
        id: `seq-id-${table.table}`,
        severity: 'high',
        title: `Sequential IDs on "${table.table}" without clear ownership scoping`,
        detail: ownerCol
          ? `Uses sequential integer PK with item route lacking explicit auth enforcement — verify server-side ownership checks on every :id query.`
          : `Uses sequential integer PK and has no detected owner column (e.g. user_id). Prefer UUID primary keys and add ownership checks to prevent IDOR enumeration.`,
        resource: table.table,
      });
    } else if (seqPk) {
      warnings.push({
        id: `seq-pk-${table.table}`,
        severity: 'medium',
        title: `Sequential integer primary key on "${table.table}"`,
        detail: `Prefer UUIDv4/gen_random_uuid() on externally addressable IDs so record volume and adjacent IDs cannot be guessed.`,
        resource: table.table,
      });
    }

    if (isSupabase && !ownerCol) {
      warnings.push({
        id: `rls-owner-${table.table}`,
        severity: 'medium',
        title: `No owner column detected on Supabase table "${table.table}"`,
        detail: `Generated RLS defaults "${table.table}" to deny-all until an ownership column (user_id / owner_id) or role policy is added.`,
        resource: table.table,
      });
    }
  }

  // 3. Server-side secrets inventory
  const secrets: ServerSecretItem[] = [];
  if (isMongo) {
    secrets.push({
      envVar: 'MONGODB_URI',
      reason: 'Database connection string with credentials.',
      neverExposeIn: clientEnvHint,
    });
  } else {
    secrets.push({
      envVar: 'DATABASE_URL',
      reason: 'PostgreSQL connection string with database credentials.',
      neverExposeIn: clientEnvHint,
    });
  }

  if (isSupabase) {
    secrets.push({
      envVar: 'SUPABASE_SERVICE_ROLE_KEY',
      reason: 'Bypasses Row Level Security — server-only admin privilege.',
      neverExposeIn: clientEnvHint,
    });
  }
  if (authText.includes('clerk')) {
    secrets.push({
      envVar: 'CLERK_SECRET_KEY',
      reason: 'Server SDK credential for verifying sessions and managing users.',
      neverExposeIn: clientEnvHint,
    });
    secrets.push({
      envVar: 'CLERK_WEBHOOK_SECRET',
      reason: 'Verifies webhook signatures from Clerk.',
      neverExposeIn: clientEnvHint,
    });
  } else if (authText.includes('nextauth') || authText.includes('auth.js')) {
    secrets.push({
      envVar: 'NEXTAUTH_SECRET',
      reason: 'Signs and encrypts session tokens and cookies.',
      neverExposeIn: clientEnvHint,
    });
  } else {
    secrets.push({
      envVar: 'JWT_SECRET',
      reason: 'Signs and verifies authentication JWTs.',
      neverExposeIn: clientEnvHint,
    });
  }

  if (/stripe|payment|checkout|billing|escrow/.test(fullText)) {
    secrets.push({
      envVar: 'STRIPE_SECRET_KEY',
      reason: 'Authorizes server-side charges, refunds, and customer objects.',
      neverExposeIn: clientEnvHint,
    });
    secrets.push({
      envVar: 'STRIPE_WEBHOOK_SECRET',
      reason: 'Validates incoming Stripe webhook signatures.',
      neverExposeIn: clientEnvHint,
    });
  }
  if (/oauth|github|google login/.test(fullText)) {
    secrets.push({
      envVar: 'OAUTH_CLIENT_SECRET',
      reason: 'Exchanges authorization codes for access tokens on the backend.',
      neverExposeIn: clientEnvHint,
    });
  }
  if (/email|smtp|resend|sendgrid|mail/.test(fullText)) {
    secrets.push({
      envVar: 'EMAIL_API_KEY',
      reason: 'Authenticates transactional email delivery.',
      neverExposeIn: clientEnvHint,
    });
  }
  if (/ai|llm|openai|gemini|anthropic|rag/.test(fullText)) {
    secrets.push({
      envVar: 'LLM_API_KEY',
      reason: 'AI provider API keys must be proxied through backend routes.',
      neverExposeIn: clientEnvHint,
    });
  }

  const rlsSql = isSupabase ? buildSupabaseRlsSql(schema) : null;

  return {
    disclaimer:
      'Derived static security guidance from blueprint metadata — not a runtime scan or security guarantee.',
    isSupabase,
    isMongo,
    endpoints,
    rlsSql,
    secrets,
    warnings,
  };
}
