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

    let ownershipRule = 'Return only records that this person may see.';
    let severity: 'ok' | 'warn' | 'risk' = 'ok';
    let note: string | undefined;

    if (isPublicEntry) {
      ownershipRule = 'Anyone can call this, so limit how often and check what is sent.';
      if (isMutating && ep.path.includes('login')) {
        note = 'Slow down repeated attempts, and never say whether the email or the password was wrong.';
      }
    } else if (isAdmin) {
      ownershipRule = 'Only for administrators. Check the role on the server, not in the browser.';
      if (ep.auth === false) {
        severity = 'risk';
        note = 'This administrator endpoint is open to everyone.';
      } else if (ep.auth === undefined) {
        severity = 'warn';
        note = 'The plan does not say that sign-in is needed here. Make sure it is.';
      }
    } else if (isItemRoute) {
      ownershipRule = 'Check on the server that the record belongs to the person who asks, or that it is meant to be public.';
      if (ep.auth === false && isMutating) {
        severity = 'risk';
        note = 'Anyone could change or delete records here without signing in.';
      } else if (ep.auth === false) {
        severity = 'warn';
        note = 'Anyone can read a single record here. Make sure that only public ones are returned.';
      }
    } else if (isMutating) {
      ownershipRule = 'Ask for sign-in, check what is sent, and take the user from the session instead of the request.';
      if (ep.auth === false) {
        severity = 'risk';
        note = 'Anyone can add or change data here without signing in.';
      } else if (ep.auth === undefined) {
        severity = 'warn';
        note = 'The plan does not say whether sign-in is needed here. Ask for it unless this is meant to be public.';
      }
    } else if (ep.auth === false) {
      ownershipRule = 'Anyone can read this list, so leave out emails, tokens and other private fields.';
      severity = 'warn';
    } else {
      ownershipRule = 'Return only the records of the person who is signed in.';
    }

    if (severity === 'risk') {
      warnings.push({
        id: `ep-risk-${ep.method}-${ep.path}`,
        severity: 'high',
        title: `${ep.method} ${ep.path} is open to everyone`,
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
        title: `Records in "${table.table}" can be guessed`,
        detail: ownerCol
          ? 'They are numbered 1, 2, 3, and an endpoint returns single records without clearly asking for sign-in. Check on the server whose record it is, or use UUIDs as ids.'
          : 'They are numbered 1, 2, 3, and no column says who owns a record. Use UUIDs as ids and add a column such as user_id.',
        resource: table.table,
      });
    } else if (seqPk) {
      warnings.push({
        id: `seq-pk-${table.table}`,
        severity: 'medium',
        title: `Records in "${table.table}" are numbered`,
        detail: 'Whoever sees one id can guess the next one and how many there are. UUIDs avoid that.',
        resource: table.table,
      });
    }

    if (isSupabase && !ownerCol) {
      warnings.push({
        id: `rls-owner-${table.table}`,
        severity: 'medium',
        title: `"${table.table}" has no owner column`,
        detail: 'The rules below keep this table closed until a column such as user_id says whose record it is.',
        resource: table.table,
      });
    }
  }

  // 3. Server-side secrets inventory
  const secrets: ServerSecretItem[] = [];
  if (isMongo) {
    secrets.push({
      envVar: 'MONGODB_URI',
      reason: 'The address of the database, with its password.',
      neverExposeIn: clientEnvHint,
    });
  } else {
    secrets.push({
      envVar: 'DATABASE_URL',
      reason: 'The address of the database, with its password.',
      neverExposeIn: clientEnvHint,
    });
  }

  if (isSupabase) {
    secrets.push({
      envVar: 'SUPABASE_SERVICE_ROLE_KEY',
      reason: 'Gets past every access rule of the database.',
      neverExposeIn: clientEnvHint,
    });
  }
  if (authText.includes('clerk')) {
    secrets.push({
      envVar: 'CLERK_SECRET_KEY',
      reason: 'Lets the server check who is signed in and manage accounts.',
      neverExposeIn: clientEnvHint,
    });
    secrets.push({
      envVar: 'CLERK_WEBHOOK_SECRET',
      reason: 'Proves that a message really comes from Clerk.',
      neverExposeIn: clientEnvHint,
    });
  } else if (authText.includes('nextauth') || authText.includes('auth.js')) {
    secrets.push({
      envVar: 'NEXTAUTH_SECRET',
      reason: 'Signs the sign-in cookies. Whoever has it can sign in as anyone.',
      neverExposeIn: clientEnvHint,
    });
  } else {
    secrets.push({
      envVar: 'JWT_SECRET',
      reason: 'Signs the sign-in tokens. Whoever has it can sign in as anyone.',
      neverExposeIn: clientEnvHint,
    });
  }

  if (/stripe|payment|checkout|billing|escrow/.test(fullText)) {
    secrets.push({
      envVar: 'STRIPE_SECRET_KEY',
      reason: 'Takes payments and pays them back.',
      neverExposeIn: clientEnvHint,
    });
    secrets.push({
      envVar: 'STRIPE_WEBHOOK_SECRET',
      reason: 'Proves that a message really comes from Stripe.',
      neverExposeIn: clientEnvHint,
    });
  }
  if (/oauth|github|google login/.test(fullText)) {
    secrets.push({
      envVar: 'OAUTH_CLIENT_SECRET',
      reason: 'Completes sign-in with Google and other accounts.',
      neverExposeIn: clientEnvHint,
    });
  }
  if (/mail|smtp|resend|sendgrid/.test(fullText)) {
    secrets.push({
      envVar: 'EMAIL_API_KEY',
      reason: 'Sends email in the name of the app.',
      neverExposeIn: clientEnvHint,
    });
  }
  if (/\b(?:ai|llm|rag|chatbot)\b|openai|gemini|anthropic/.test(fullText)) {
    secrets.push({
      envVar: 'LLM_API_KEY',
      reason: 'Pays for the AI requests of the app.',
      neverExposeIn: clientEnvHint,
    });
  }

  const rlsSql = isSupabase ? buildSupabaseRlsSql(schema) : null;

  return {
    disclaimer:
      'Worked out from the blueprint. This is advice, not a test of the finished app.',
    isSupabase,
    isMongo,
    endpoints,
    rlsSql,
    secrets,
    warnings,
  };
}
