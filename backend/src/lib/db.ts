import { Pool } from 'pg';
import crypto from 'crypto';
import dns from 'dns';
import fs from 'fs';
import path from 'path';
import type { Blueprint } from './types';
import { coerceBlueprintInput } from './normalizeBlueprint';

// Force Node to prefer IPv4 over IPv6. This MUST run before new Pool()
dns.setDefaultResultOrder('ipv4first');

// ─── Local Database Fallback Config ────────────────────────
// Opt-in only: set ALLOW_DB_FALLBACK=true in .env (dev emergency use).
const LOCAL_DB_PATH = path.join(__dirname, '../../data/local_db.json');
const EMPTY_LOCAL_DB: LocalDbSchema = {
  users: [],
  blueprints: [],
  chat_messages: [],
  model_usage: [],
  blueprint_files: [],
  blueprint_versions: [],
};

function isFallbackAllowed(): boolean {
  return process.env.ALLOW_DB_FALLBACK === 'true';
}

/** Remote Postgres (Supabase, Railway, etc.) needs SSL even when NODE_ENV=development */
function poolSsl(connectionString?: string): false | { rejectUnauthorized: boolean } {
  if (!connectionString) return false;
  if (/localhost|127\.0\.0\.1/.test(connectionString)) return false;
  return { rejectUnauthorized: process.env.DB_SSL_REJECT_UNAUTHORIZED === 'true' };
}

interface LocalDbSchema {
  users: any[];
  blueprints: any[];
  chat_messages: any[];
  model_usage: any[];
  blueprint_files: any[];
  blueprint_versions?: any[];
}

function readLocalDb(): LocalDbSchema {
  try {
    if (!fs.existsSync(LOCAL_DB_PATH)) {
      return { ...EMPTY_LOCAL_DB };
    }
    const data = fs.readFileSync(LOCAL_DB_PATH, 'utf-8');
    return JSON.parse(data);
  } catch (err) {
    console.error('Error reading local fallback database:', err);
    return { ...EMPTY_LOCAL_DB };
  }
}

let localDbWriteQueue: Promise<void> = Promise.resolve();

function writeLocalDb(data: LocalDbSchema) {
  try {
    const dir = path.dirname(LOCAL_DB_PATH);
    if (!fs.existsSync(dir)) {
      fs.mkdirSync(dir, { recursive: true });
    }
    const temporaryPath = LOCAL_DB_PATH + '.tmp';
    fs.writeFileSync(temporaryPath, JSON.stringify(data, null, 2), 'utf-8');
    fs.renameSync(temporaryPath, LOCAL_DB_PATH);
  } catch (err) {
    console.error('Error writing local fallback database:', err);
    throw err;
  }
}

function withLocalDbLock<T>(fn: () => T): Promise<T> {
  const run = localDbWriteQueue.then(() => fn());
  localDbWriteQueue = run.then(
    () => undefined,
    () => undefined
  );
  return run;
}

// ─── Init ──────────────────────────────────────────────────

const pool = new Pool({
  connectionString: process.env.DATABASE_URL,
  ssl: poolSsl(process.env.DATABASE_URL),
  max: 10,
});

// Gracefully catch idle client disconnects / network blips from remote DB (Supabase, Railway, etc.)
pool.on('error', (err) => {
  console.warn('[PostgreSQL Pool] Idle client error (handled):', err.message);
});

export type DatabaseMode = 'postgresql' | 'fallback' | 'unconfigured';

let dbMode: DatabaseMode = 'unconfigured';
let initError: string | null = null;
let initPromise: Promise<void> | null = null;

export function getDatabaseStatus(): {
  mode: DatabaseMode;
  error: string | null;
  fallbackAllowed: boolean;
  fallbackPath: string;
} {
  return {
    mode: dbMode,
    error: initError,
    fallbackAllowed: isFallbackAllowed(),
    fallbackPath: LOCAL_DB_PATH,
  };
}

export async function checkDatabaseHealth(): Promise<{
  mode: DatabaseMode;
  ok: boolean;
  error: string | null;
  fallbackAllowed: boolean;
}> {
  if (dbMode !== 'postgresql') {
    return {
      mode: dbMode,
      ok: dbMode === 'fallback',
      error: initError,
      fallbackAllowed: isFallbackAllowed(),
    };
  }
  let timeoutId: ReturnType<typeof setTimeout> | undefined;
  try {
    await Promise.race([
      pool.query('SELECT 1'),
      new Promise<never>((_, reject) => {
        timeoutId = setTimeout(() => reject(new Error('Database health check timed out')), 2000);
      }),
    ]);
    return {
      mode: dbMode,
      ok: true,
      error: null,
      fallbackAllowed: isFallbackAllowed(),
    };
  } catch (err) {
    return {
      mode: dbMode,
      ok: false,
      error: err instanceof Error ? err.message : String(err),
      fallbackAllowed: isFallbackAllowed(),
    };
  } finally {
    if (timeoutId) clearTimeout(timeoutId);
  }
}

async function ensureDb() {
  if (initPromise) return initPromise;
  initPromise = initDatabase().catch((err) => {
    // Do not permanently cache a transient startup failure. The next request
    // should be able to retry after the database becomes reachable.
    initPromise = null;
    dbMode = 'unconfigured';
    initError = err instanceof Error ? err.message : String(err);
    throw err;
  });
  return initPromise;
}

async function initDatabase(): Promise<void> {
  const connectionString = process.env.DATABASE_URL;

  if (!connectionString) {
    if (isFallbackAllowed()) {
      dbMode = 'fallback';
      initError = 'DATABASE_URL is not set';
      console.warn(
        '⚠️ No DATABASE_URL — using local JSON fallback (ALLOW_DB_FALLBACK=true).',
        LOCAL_DB_PATH
      );
      return;
    }
    initError = 'DATABASE_URL is not set';
    throw new Error(
      'DATABASE_URL is required. Set it in backend/.env or set ALLOW_DB_FALLBACK=true for local JSON only.'
    );
  }

  try {
    const client = await pool.connect();
    try {
      await client.query(`
          CREATE TABLE IF NOT EXISTS users (
            id         TEXT PRIMARY KEY,
            name       TEXT NOT NULL,
            email      TEXT NOT NULL UNIQUE,
            password   TEXT NOT NULL,
            created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP
          );

          CREATE TABLE IF NOT EXISTS blueprints (
            id         TEXT PRIMARY KEY,
            idea       TEXT NOT NULL,
            blueprint  TEXT NOT NULL,
            user_id    TEXT REFERENCES users(id),
            created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP,
            views      INTEGER NOT NULL DEFAULT 0,
            is_public  BOOLEAN NOT NULL DEFAULT false
          );

          CREATE TABLE IF NOT EXISTS chat_messages (
            id           SERIAL PRIMARY KEY,
            blueprint_id TEXT NOT NULL REFERENCES blueprints(id) ON DELETE CASCADE,
            user_id      TEXT NOT NULL REFERENCES users(id),
            role         TEXT NOT NULL,
            content      TEXT NOT NULL,
            metadata     JSONB,
            created_at   TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP
          );

          CREATE TABLE IF NOT EXISTS model_usage (
            user_id TEXT NOT NULL REFERENCES users(id),
            model TEXT NOT NULL,
            date DATE NOT NULL DEFAULT CURRENT_DATE,
            count INTEGER NOT NULL DEFAULT 0,
            PRIMARY KEY (user_id, model, date)
          );

          CREATE TABLE IF NOT EXISTS blueprint_files (
            id           TEXT PRIMARY KEY,
            blueprint_id TEXT NOT NULL REFERENCES blueprints(id) ON DELETE CASCADE,
            file_path    TEXT NOT NULL,
            content      TEXT NOT NULL,
            language     TEXT NOT NULL,
            generated_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP,
            UNIQUE (blueprint_id, file_path)
          );

          CREATE TABLE IF NOT EXISTS blueprint_versions (
            id             TEXT PRIMARY KEY,
            blueprint_id   TEXT NOT NULL REFERENCES blueprints(id) ON DELETE CASCADE,
            version_number INTEGER NOT NULL,
            source         TEXT NOT NULL,
            summary        TEXT,
            blueprint      TEXT NOT NULL,
            created_by     TEXT REFERENCES users(id),
            created_at     TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP
          );
        `);

        // Migration: add is_public column if it doesn't exist (for existing databases)
        await client.query(`
          DO $$
          BEGIN
            IF NOT EXISTS (
              SELECT 1 FROM information_schema.columns
              WHERE table_name = 'blueprints' AND column_name = 'is_public'
            ) THEN
              ALTER TABLE blueprints ADD COLUMN is_public BOOLEAN NOT NULL DEFAULT false;
            END IF;
          END $$;
        `);

        // Migration: add github_id and github_token columns if they don't exist
        await client.query(`
          DO $$
          BEGIN
            IF NOT EXISTS (
              SELECT 1 FROM information_schema.columns
              WHERE table_name = 'users' AND column_name = 'github_id'
            ) THEN
              ALTER TABLE users ADD COLUMN github_id TEXT UNIQUE;
            END IF;

            IF NOT EXISTS (
              SELECT 1 FROM information_schema.columns
              WHERE table_name = 'users' AND column_name = 'github_token'
            ) THEN
              ALTER TABLE users ADD COLUMN github_token TEXT;
            END IF;

            IF NOT EXISTS (
              SELECT 1 FROM information_schema.columns
              WHERE table_name = 'chat_messages' AND column_name = 'metadata'
            ) THEN
              ALTER TABLE chat_messages ADD COLUMN metadata JSONB;
            END IF;
          END $$;
        `);

        // Enable RLS and setup policies for the users table
        await client.query(`
          DO $$
          BEGIN
            -- Enable RLS on users table
            ALTER TABLE users ENABLE ROW LEVEL SECURITY;

            -- If supabase roles and auth schema exist, set grants and policies
            IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN
              EXECUTE 'REVOKE ALL ON users FROM anon';
            END IF;

            IF EXISTS (
              SELECT 1 FROM pg_roles WHERE rolname = 'authenticated'
            ) AND EXISTS (
              SELECT 1 FROM pg_proc JOIN pg_namespace ON pg_proc.pronamespace = pg_namespace.oid WHERE pg_namespace.nspname = 'auth' AND pg_proc.proname = 'uid'
            ) THEN
              EXECUTE 'REVOKE ALL ON users FROM authenticated';
              EXECUTE 'GRANT SELECT, INSERT, UPDATE, DELETE ON users TO authenticated';
              
              -- Setup policies
              DROP POLICY IF EXISTS "Users can view their own profile" ON users;
              CREATE POLICY "Users can view their own profile" ON users FOR SELECT TO authenticated USING (auth.uid()::text = id);

              DROP POLICY IF EXISTS "Users can insert their own profile" ON users;
              CREATE POLICY "Users can insert their own profile" ON users FOR INSERT TO authenticated WITH CHECK (auth.uid()::text = id);

              DROP POLICY IF EXISTS "Users can update their own profile" ON users;
              CREATE POLICY "Users can update their own profile" ON users FOR UPDATE TO authenticated USING (auth.uid()::text = id) WITH CHECK (auth.uid()::text = id);
            END IF;

            IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'service_role') THEN
              EXECUTE 'GRANT ALL ON users TO service_role';
            END IF;

            -- Protect remaining application tables when exposed via Supabase PostgREST roles
            ALTER TABLE blueprints ENABLE ROW LEVEL SECURITY;
            ALTER TABLE chat_messages ENABLE ROW LEVEL SECURITY;
            ALTER TABLE model_usage ENABLE ROW LEVEL SECURITY;
            ALTER TABLE blueprint_files ENABLE ROW LEVEL SECURITY;
            ALTER TABLE blueprint_versions ENABLE ROW LEVEL SECURITY;

            IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN
              EXECUTE 'REVOKE ALL ON blueprints, chat_messages, model_usage, blueprint_files, blueprint_versions FROM anon';
            END IF;

            IF EXISTS (
              SELECT 1 FROM pg_roles WHERE rolname = 'authenticated'
            ) AND EXISTS (
              SELECT 1 FROM pg_proc JOIN pg_namespace ON pg_proc.pronamespace = pg_namespace.oid WHERE pg_namespace.nspname = 'auth' AND pg_proc.proname = 'uid'
            ) THEN
              EXECUTE 'REVOKE ALL ON blueprints, chat_messages, model_usage, blueprint_files, blueprint_versions FROM authenticated';
              EXECUTE 'GRANT SELECT, INSERT, UPDATE, DELETE ON blueprints, chat_messages, model_usage, blueprint_files, blueprint_versions TO authenticated';

              DROP POLICY IF EXISTS "Users can view accessible blueprints" ON blueprints;
              CREATE POLICY "Users can view accessible blueprints" ON blueprints FOR SELECT TO authenticated USING (auth.uid()::text = user_id OR is_public = true);
              DROP POLICY IF EXISTS "Users can modify own blueprints" ON blueprints;
              CREATE POLICY "Users can modify own blueprints" ON blueprints FOR ALL TO authenticated USING (auth.uid()::text = user_id) WITH CHECK (auth.uid()::text = user_id);

              DROP POLICY IF EXISTS "Users own chat messages" ON chat_messages;
              CREATE POLICY "Users own chat messages" ON chat_messages FOR ALL TO authenticated USING (auth.uid()::text = user_id) WITH CHECK (auth.uid()::text = user_id);

              DROP POLICY IF EXISTS "Users own model usage" ON model_usage;
              CREATE POLICY "Users own model usage" ON model_usage FOR ALL TO authenticated USING (auth.uid()::text = user_id) WITH CHECK (auth.uid()::text = user_id);

              DROP POLICY IF EXISTS "Users can view accessible files" ON blueprint_files;
              CREATE POLICY "Users can view accessible files" ON blueprint_files FOR SELECT TO authenticated USING (EXISTS (SELECT 1 FROM blueprints b WHERE b.id = blueprint_files.blueprint_id AND (b.user_id = auth.uid()::text OR b.is_public = true)));
              DROP POLICY IF EXISTS "Users can modify own files" ON blueprint_files;
              CREATE POLICY "Users can modify own files" ON blueprint_files FOR ALL TO authenticated USING (EXISTS (SELECT 1 FROM blueprints b WHERE b.id = blueprint_files.blueprint_id AND b.user_id = auth.uid()::text)) WITH CHECK (EXISTS (SELECT 1 FROM blueprints b WHERE b.id = blueprint_files.blueprint_id AND b.user_id = auth.uid()::text));

              DROP POLICY IF EXISTS "Users own blueprint versions" ON blueprint_versions;
              CREATE POLICY "Users own blueprint versions" ON blueprint_versions FOR ALL TO authenticated USING (EXISTS (SELECT 1 FROM blueprints b WHERE b.id = blueprint_versions.blueprint_id AND b.user_id = auth.uid()::text)) WITH CHECK (EXISTS (SELECT 1 FROM blueprints b WHERE b.id = blueprint_versions.blueprint_id AND b.user_id = auth.uid()::text));
            END IF;

            IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'service_role') THEN
              EXECUTE 'GRANT ALL ON blueprints, chat_messages, model_usage, blueprint_files, blueprint_versions TO service_role';
            END IF;

            -- Lock down internal agent/cooldown tables if already created in public schema
            IF to_regclass('public.llm_model_cooldowns') IS NOT NULL THEN
              ALTER TABLE public.llm_model_cooldowns ENABLE ROW LEVEL SECURITY;
              IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN
                EXECUTE 'REVOKE ALL ON public.llm_model_cooldowns FROM anon';
              END IF;
              IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN
                EXECUTE 'REVOKE ALL ON public.llm_model_cooldowns FROM authenticated';
              END IF;
              IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'service_role') THEN
                EXECUTE 'GRANT ALL ON public.llm_model_cooldowns TO service_role';
              END IF;
            END IF;

            IF to_regclass('public.agent_runs') IS NOT NULL THEN
              ALTER TABLE public.agent_runs ENABLE ROW LEVEL SECURITY;
              IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN
                EXECUTE 'REVOKE ALL ON public.agent_runs FROM anon';
              END IF;
              IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'service_role') THEN
                EXECUTE 'GRANT ALL ON public.agent_runs TO service_role';
              END IF;
            END IF;

            IF to_regclass('public.agent_jobs') IS NOT NULL THEN
              ALTER TABLE public.agent_jobs ENABLE ROW LEVEL SECURITY;
              IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN
                EXECUTE 'REVOKE ALL ON public.agent_jobs FROM anon';
              END IF;
              IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'service_role') THEN
                EXECUTE 'GRANT ALL ON public.agent_jobs TO service_role';
              END IF;
            END IF;

            IF to_regclass('public.agent_workers') IS NOT NULL THEN
              ALTER TABLE public.agent_workers ENABLE ROW LEVEL SECURITY;
              IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN
                EXECUTE 'REVOKE ALL ON public.agent_workers FROM anon';
              END IF;
              IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN
                EXECUTE 'REVOKE ALL ON public.agent_workers FROM authenticated';
              END IF;
              IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'service_role') THEN
                EXECUTE 'GRANT ALL ON public.agent_workers TO service_role';
              END IF;
            END IF;

            IF to_regclass('public.agent_admissions') IS NOT NULL THEN
              ALTER TABLE public.agent_admissions ENABLE ROW LEVEL SECURITY;
              IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN
                EXECUTE 'REVOKE ALL ON public.agent_admissions FROM anon';
              END IF;
              IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'service_role') THEN
                EXECUTE 'GRANT ALL ON public.agent_admissions TO service_role';
              END IF;
            END IF;
          END $$;
        `);
      dbMode = 'postgresql';
      initError = null;
      console.log('✅ PostgreSQL database initialized successfully.');
    } finally {
      client.release();
    }
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : String(err);
    initError = message;
    console.error('❌ Failed to connect to PostgreSQL database:', message);

    if (isFallbackAllowed()) {
      dbMode = 'fallback';
      console.warn(
        '⚠️ Using local JSON fallback (ALLOW_DB_FALLBACK=true).',
        LOCAL_DB_PATH
      );
      return;
    }

    throw new Error(
      `PostgreSQL connection failed: ${message}. Fix DATABASE_URL or set ALLOW_DB_FALLBACK=true for dev JSON only.`
    );
  }
}

// Call init on startup (errors surface in logs; routes fail on first DB use if misconfigured)
ensureDb().catch((err) => {
  console.error('[DB] Startup initialization failed:', err.message);
});

// ─── Helpers ───────────────────────────────────────────────

/** Generate a short, URL-safe ID (8 characters) */
function generateId(): string {
  return crypto.randomBytes(6).toString('base64url'); // 8 chars
}

// ─── Exports ───────────────────────────────────────────────

export interface SavedBlueprintRow {
  id: string;
  idea: string;
  blueprint: string; // JSON string
  createdAt: string;
  views: number;
  isPublic: boolean;
}

export interface SavedBlueprintMeta {
  id: string;
  idea: string;
  createdAt: string;
  views: number;
}

/** UTC calendar date — matches explicit date passed to Postgres usage rows */
function usageDateUTC(): string {
  return new Date().toISOString().split('T')[0];
}

export async function getUsageCount(userId: string, model: string): Promise<number> {
  await ensureDb();
  const date = usageDateUTC();

  if (dbMode === 'fallback') {
    const db = readLocalDb();
    const usage = db.model_usage.find(
      (u) => u.user_id === userId && u.model === model && u.date === date
    );
    return usage?.count ?? 0;
  }

  const result = await pool.query(
    'SELECT count FROM model_usage WHERE user_id = $1 AND model = $2 AND date = $3',
    [userId, model, date]
  );
  return result.rows[0]?.count ?? 0;
}

export function assertWithinUsageLimit(count: number, model: string, limit: number): void {
  if (count >= limit) {
    throw new Error(
      `Daily limit of ${limit} requests reached for model ${model}. Please try again tomorrow or use another model.`
    );
  }
}

export async function incrementUsage(userId: string, model: string): Promise<void> {
  await ensureDb();
  const date = usageDateUTC();

  if (dbMode === 'fallback') {
    await withLocalDbLock(() => {
      const db = readLocalDb();
      let usage = db.model_usage.find(
        (u) => u.user_id === userId && u.model === model && u.date === date
      );
      if (!usage) {
        db.model_usage.push({ user_id: userId, model, date, count: 1 });
      } else {
        usage.count += 1;
      }
      writeLocalDb(db);
    });
    return;
  }

  await pool.query(
    `INSERT INTO model_usage (user_id, model, date, count)
     VALUES ($1, $2, $3, 1)
     ON CONFLICT (user_id, model, date)
     DO UPDATE SET count = model_usage.count + 1`,
    [userId, model, date]
  );
}

/** Atomically reserve a daily usage slot (< limit) to prevent concurrent quota races. */
export async function reserveDailyUsageSlot(userId: string, model: string, limit: number): Promise<string> {
  await ensureDb();
  const date = usageDateUTC();

  if (dbMode === 'fallback') {
    await withLocalDbLock(() => {
      const db = readLocalDb();
      const usage = db.model_usage.find(
        (u) => u.user_id === userId && u.model === model && u.date === date
      );
      assertWithinUsageLimit(usage?.count ?? 0, model, limit);
      if (!usage) {
        db.model_usage.push({ user_id: userId, model, date, count: 1 });
      } else {
        usage.count += 1;
      }
      writeLocalDb(db);
    });
    return date;
  }

  const result = await pool.query(
    `INSERT INTO model_usage (user_id, model, date, count)
     VALUES ($1, $2, $3, 1)
     ON CONFLICT (user_id, model, date)
     DO UPDATE SET count = model_usage.count + 1
     WHERE model_usage.count < $4
     RETURNING count`,
    [userId, model, date, limit]
  );
  if (!result.rowCount) {
    assertWithinUsageLimit(limit, model, limit);
  }
  return date;
}

/** Release a previously reserved daily usage slot when the model operation fails before completing. */
export async function releaseDailyUsageSlot(userId: string, model: string, reservedDate: string): Promise<void> {
  await ensureDb();

  if (dbMode === 'fallback') {
    await withLocalDbLock(() => {
      const db = readLocalDb();
      const usage = db.model_usage.find(
        (u) => u.user_id === userId && u.model === model && u.date === reservedDate
      );
      if (usage && usage.count > 0) {
        usage.count -= 1;
        writeLocalDb(db);
      }
    });
    return;
  }

  await pool.query(
    `UPDATE model_usage
     SET count = GREATEST(0, count - 1)
     WHERE user_id = $1 AND model = $2 AND date = $3 AND count > 0`,
    [userId, model, reservedDate]
  );
}

/** @deprecated Prefer reserveDailyUsageSlot + releaseDailyUsageSlot */
export async function checkAndIncrementUsage(userId: string, model: string, limit: number): Promise<void> {
  await reserveDailyUsageSlot(userId, model, limit);
}

export async function saveBlueprint(
  idea: string,
  blueprint: Blueprint,
  userId: string,
  isPublic: boolean = false
): Promise<string> {
  await ensureDb();
  const id = generateId();

  if (dbMode === 'fallback') {
    await withLocalDbLock(() => {
      const db = readLocalDb();
      db.blueprints.push({
        id,
        idea,
        blueprint: JSON.stringify(blueprint),
        user_id: userId,
        is_public: isPublic,
        created_at: new Date().toISOString(),
        views: 0,
      });
      writeLocalDb(db);
    });
    return id;
  }

  await pool.query(
    'INSERT INTO blueprints (id, idea, blueprint, user_id, is_public) VALUES ($1, $2, $3, $4, $5)',
    [id, idea, JSON.stringify(blueprint), userId, isPublic]
  );
  return id;
}

interface BlueprintRecord {
  id: string;
  idea: string;
  blueprint: string;
  userId: string | null;
  createdAt: string;
  views: number;
  isPublic: boolean;
}

function parseBlueprintJson(raw: string, id: string): Blueprint {
  try {
    const parsed = JSON.parse(raw);
    // Saved blueprints are already complete — normalize without regenerating scaffolds
    return coerceBlueprintInput(parsed, { skipScaffoldRegen: true });
  } catch {
    throw new Error(`Blueprint ${id} contains invalid JSON`);
  }
}

async function fetchBlueprintRecord(id: string): Promise<BlueprintRecord | null> {
  if (dbMode === 'fallback') {
    const db = readLocalDb();
    const row = db.blueprints.find((bp) => bp.id === id);
    if (!row) return null;
    return {
      id: row.id,
      idea: row.idea,
      blueprint: row.blueprint,
      userId: row.user_id ?? null,
      createdAt: new Date(row.created_at).toISOString(),
      views: row.views,
      isPublic: Boolean(row.is_public),
    };
  }

  const result = await pool.query(
    `SELECT id, idea, blueprint, user_id as "userId", created_at as "createdAt", views, is_public as "isPublic"
     FROM blueprints WHERE id = $1`,
    [id]
  );
  if (result.rows.length === 0) return null;
  const row = result.rows[0];
  return {
    id: row.id,
    idea: row.idea,
    blueprint: row.blueprint,
    userId: row.userId ?? null,
    createdAt: new Date(row.createdAt).toISOString(),
    views: row.views,
    isPublic: Boolean(row.isPublic),
  };
}

function canAccessBlueprint(record: BlueprintRecord, requestUserId: string): boolean {
  return record.userId === requestUserId || record.isPublic;
}

async function incrementBlueprintViews(id: string): Promise<void> {
  if (dbMode === 'fallback') {
    await withLocalDbLock(() => {
      const db = readLocalDb();
      const row = db.blueprints.find((bp) => bp.id === id);
      if (row) {
        row.views += 1;
        writeLocalDb(db);
      }
    });
    return;
  }
  await pool.query('UPDATE blueprints SET views = views + 1 WHERE id = $1', [id]);
}

/** Load blueprint without ownership restrictions (used for sandbox preview rendering). Returns null if missing. */
export async function getBlueprintAny(
  id: string
): Promise<(SavedBlueprintRow & { parsedBlueprint: Blueprint }) | null> {
  await ensureDb();
  const record = await fetchBlueprintRecord(id);
  if (!record) return null;

  return {
    id: record.id,
    idea: record.idea,
    blueprint: record.blueprint,
    createdAt: record.createdAt,
    views: record.views,
    isPublic: record.isPublic,
    parsedBlueprint: parseBlueprintJson(record.blueprint, id),
  };
}

/** Load blueprint if the user owns it or it is marked public. Returns null if missing or forbidden. */
export async function getBlueprintForUser(
  id: string,
  requestUserId: string,
  options: { incrementViews?: boolean } = {}
): Promise<(SavedBlueprintRow & { parsedBlueprint: Blueprint; userId: string | null }) | null> {
  await ensureDb();
  const { incrementViews = true } = options;

  const record = await fetchBlueprintRecord(id);
  if (!record || !canAccessBlueprint(record, requestUserId)) {
    return null;
  }

  if (incrementViews) {
    await incrementBlueprintViews(id);
    record.views += 1;
  }

  return {
    id: record.id,
    idea: record.idea,
    blueprint: record.blueprint,
    createdAt: record.createdAt,
    views: record.views,
    isPublic: record.isPublic,
    userId: record.userId,
    parsedBlueprint: parseBlueprintJson(record.blueprint, id),
  };
}

/** Load a blueprint only when the requesting user owns it. */
export async function getBlueprintOwnedByUser(
  id: string,
  userId: string
): Promise<(SavedBlueprintRow & { parsedBlueprint: Blueprint; userId: string | null }) | null> {
  const blueprint = await getBlueprintForUser(id, userId, { incrementViews: false });
  if (!blueprint || blueprint.userId !== userId) return null;
  return blueprint;
}

export interface BlueprintVersionMeta {
  id: string;
  blueprintId: string;
  versionNumber: number;
  source: string;
  summary: string | null;
  createdAt: string;
}

export interface BlueprintVersionDetail extends BlueprintVersionMeta {
  blueprint: Blueprint;
  rawBlueprint: string;
}

export async function insertBlueprintVersionInTx(
  client: { query: (sql: string, params?: unknown[]) => Promise<{ rows: any[] }> },
  blueprintId: string,
  userId: string,
  rawBlueprint: string,
  source: string,
  summary?: string,
): Promise<BlueprintVersionMeta> {
  const countRes = await client.query(
    'SELECT COALESCE(MAX(version_number), 0) as max_v FROM blueprint_versions WHERE blueprint_id = $1',
    [blueprintId],
  );
  const versionNumber = Number(countRes.rows[0]?.max_v ?? 0) + 1;
  const versionId = generateId();
  const createdAt = new Date().toISOString();
  await client.query(
    `INSERT INTO blueprint_versions (id, blueprint_id, version_number, source, summary, blueprint, created_by, created_at)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
    [versionId, blueprintId, versionNumber, source, summary ?? null, rawBlueprint, userId, createdAt],
  );
  return {
    id: versionId,
    blueprintId,
    versionNumber,
    source,
    summary: summary ?? null,
    createdAt,
  };
}

export async function updateBlueprintJson(
  id: string,
  userId: string,
  blueprint: Blueprint,
  options?: {
    expectedRaw?: string;
    versionSource?: 'refine' | 'regenerate' | 'restore';
    versionSummary?: string;
  }
): Promise<boolean> {
  await ensureDb();
  const payload = JSON.stringify(blueprint);

  if (dbMode === 'fallback') {
    return withLocalDbLock(() => {
      const db = readLocalDb();
      if (!db.blueprint_versions) db.blueprint_versions = [];
      const row = db.blueprints.find((b) => b.id === id && b.user_id === userId);
      if (!row) return false;
      if (options?.expectedRaw !== undefined && row.blueprint !== options.expectedRaw) {
        throw Object.assign(new Error('Blueprint changed during update; reload before retrying.'), {
          status: 409,
          code: 'WORKSPACE_CONFLICT',
        });
      }
      if (options?.versionSource && row.blueprint) {
        const existingVersions = db.blueprint_versions.filter((v) => v.blueprint_id === id);
        const nextVersion = existingVersions.reduce((m, v) => Math.max(m, Number(v.version_number) || 0), 0) + 1;
        db.blueprint_versions.push({
          id: generateId(),
          blueprint_id: id,
          version_number: nextVersion,
          source: options.versionSource,
          summary: options.versionSummary ?? null,
          blueprint: row.blueprint,
          created_by: userId,
          created_at: new Date().toISOString(),
        });
      }
      row.blueprint = payload;
      writeLocalDb(db);
      return true;
    });
  }

  if (options?.expectedRaw !== undefined || options?.versionSource) {
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      const existing = await client.query(
        'SELECT blueprint FROM blueprints WHERE id = $1 AND user_id = $2 FOR UPDATE',
        [id, userId]
      );
      if (existing.rows.length === 0) {
        await client.query('ROLLBACK');
        return false;
      }
      if (options?.expectedRaw !== undefined && existing.rows[0].blueprint !== options.expectedRaw) {
        await client.query('ROLLBACK');
        throw Object.assign(new Error('Blueprint changed during update; reload before retrying.'), {
          status: 409,
          code: 'WORKSPACE_CONFLICT',
        });
      }
      if (options?.versionSource && existing.rows[0].blueprint) {
        await insertBlueprintVersionInTx(
          client,
          id,
          userId,
          existing.rows[0].blueprint,
          options.versionSource,
          options.versionSummary,
        );
      }
      await client.query(
        'UPDATE blueprints SET blueprint = $1 WHERE id = $2 AND user_id = $3',
        [payload, id, userId]
      );
      await client.query('COMMIT');
      return true;
    } catch (err) {
      await client.query('ROLLBACK').catch(() => {});
      throw err;
    } finally {
      client.release();
    }
  }

  const result = await pool.query(
    'UPDATE blueprints SET blueprint = $1 WHERE id = $2 AND user_id = $3',
    [payload, id, userId]
  );
  return (result.rowCount ?? 0) > 0;
}

export async function listBlueprintVersions(blueprintId: string, userId: string): Promise<BlueprintVersionMeta[] | null> {
  await ensureDb();
  const owned = await getBlueprintOwnedByUser(blueprintId, userId);
  if (!owned) return null;

  if (dbMode === 'fallback') {
    const db = readLocalDb();
    const list = (db.blueprint_versions || []).filter((v) => v.blueprint_id === blueprintId);
    return list
      .map((v) => ({
        id: v.id,
        blueprintId: v.blueprint_id,
        versionNumber: Number(v.version_number) || 1,
        source: String(v.source || 'refine'),
        summary: v.summary ?? null,
        createdAt: new Date(v.created_at).toISOString(),
      }))
      .sort((a, b) => b.versionNumber - a.versionNumber);
  }

  const result = await pool.query(
    `SELECT id, blueprint_id as "blueprintId", version_number as "versionNumber", source, summary, created_at as "createdAt"
     FROM blueprint_versions WHERE blueprint_id = $1 ORDER BY version_number DESC`,
    [blueprintId],
  );
  return result.rows.map((r) => ({
    ...r,
    createdAt: new Date(r.createdAt).toISOString(),
  }));
}

export async function getBlueprintVersion(
  blueprintId: string,
  versionId: string,
  userId: string,
): Promise<BlueprintVersionDetail | null> {
  await ensureDb();
  const owned = await getBlueprintOwnedByUser(blueprintId, userId);
  if (!owned) return null;

  if (dbMode === 'fallback') {
    const db = readLocalDb();
    const row = (db.blueprint_versions || []).find(
      (v) => v.blueprint_id === blueprintId && v.id === versionId,
    );
    if (!row) return null;
    return {
      id: row.id,
      blueprintId: row.blueprint_id,
      versionNumber: Number(row.version_number) || 1,
      source: String(row.source || 'refine'),
      summary: row.summary ?? null,
      createdAt: new Date(row.created_at).toISOString(),
      rawBlueprint: row.blueprint,
      blueprint: parseBlueprintJson(row.blueprint, blueprintId),
    };
  }

  const result = await pool.query(
    `SELECT id, blueprint_id as "blueprintId", version_number as "versionNumber", source, summary, blueprint, created_at as "createdAt"
     FROM blueprint_versions WHERE blueprint_id = $1 AND id = $2`,
    [blueprintId, versionId],
  );
  if (result.rows.length === 0) return null;
  const row = result.rows[0];
  return {
    id: row.id,
    blueprintId: row.blueprintId,
    versionNumber: Number(row.versionNumber) || 1,
    source: String(row.source || 'refine'),
    summary: row.summary ?? null,
    createdAt: new Date(row.createdAt).toISOString(),
    rawBlueprint: row.blueprint,
    blueprint: parseBlueprintJson(row.blueprint, blueprintId),
  };
}

export async function restoreBlueprintVersion(
  blueprintId: string,
  versionId: string,
  userId: string,
): Promise<Blueprint | null> {
  const version = await getBlueprintVersion(blueprintId, versionId, userId);
  if (!version) return null;
  const ok = await updateBlueprintJson(blueprintId, userId, version.blueprint, {
    versionSource: 'restore',
    versionSummary: `Snapshot prior to restore to v${version.versionNumber}`,
  });
  return ok ? version.blueprint : null;
}

/** Atomically merge githubUrl onto an owned blueprint record without clobbering concurrent spec edits. */
export async function updateBlueprintGithubUrl(id: string, userId: string, githubUrl: string): Promise<boolean> {
  await ensureDb();

  if (dbMode === 'fallback') {
    return withLocalDbLock(() => {
      const db = readLocalDb();
      const row = db.blueprints.find((b) => b.id === id && b.user_id === userId);
      if (!row) return false;
      try {
        const parsed = JSON.parse(row.blueprint);
        parsed.githubUrl = githubUrl;
        row.blueprint = JSON.stringify(parsed);
        writeLocalDb(db);
        return true;
      } catch {
        return false;
      }
    });
  }

  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const selectRes = await client.query(
      'SELECT blueprint FROM blueprints WHERE id = $1 AND user_id = $2 FOR UPDATE',
      [id, userId]
    );
    if (selectRes.rows.length === 0) {
      await client.query('ROLLBACK');
      return false;
    }
    let parsed: Record<string, unknown>;
    try {
      parsed = JSON.parse(selectRes.rows[0].blueprint);
    } catch {
      await client.query('ROLLBACK');
      return false;
    }
    parsed.githubUrl = githubUrl;
    await client.query(
      'UPDATE blueprints SET blueprint = $1 WHERE id = $2 AND user_id = $3',
      [JSON.stringify(parsed), id, userId]
    );
    await client.query('COMMIT');
    return true;
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    throw err;
  } finally {
    client.release();
  }
}

/** @deprecated Use getBlueprintForUser — kept for internal export checks */
export async function getBlueprint(
  id: string,
  requestUserId: string
): Promise<(SavedBlueprintRow & { parsedBlueprint: Blueprint }) | null> {
  const row = await getBlueprintForUser(id, requestUserId);
  if (!row) return null;
  const { userId: _u, ...rest } = row;
  return rest;
}

export async function getBlueprintMeta(
  id: string,
  requestUserId: string
): Promise<SavedBlueprintMeta | null> {
  await ensureDb();
  const record = await fetchBlueprintRecord(id);
  if (!record || !canAccessBlueprint(record, requestUserId)) {
    return null;
  }
  return {
    id: record.id,
    idea: record.idea,
    createdAt: record.createdAt,
    views: record.views,
  };
}

// ─── List blueprints ───────────────────────────────────────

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

export async function listBlueprints(limit: number = 20): Promise<BlueprintListItem[]> {
  await ensureDb();

  if (dbMode === 'fallback') {
    const db = readLocalDb();
    const publicBps = db.blueprints
      .filter(bp => bp.is_public === true)
      .sort((a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime())
      .slice(0, limit);

    return publicBps.map((row) => {
      let appName = 'Untitled';
      let description = '';
      let complexity = 'Medium';
      let endpointsCount = 0;
      let schemaCount = 0;
      let screensCount = 0;
      let productArchetype: string | undefined = undefined;
      try {
        const bp = JSON.parse(row.blueprint);
        appName = bp.appName || appName;
        description = bp.description || description;
        complexity = bp.complexity || complexity;
        endpointsCount = Array.isArray(bp.endpoints) ? bp.endpoints.length : 0;
        schemaCount = Array.isArray(bp.schema) ? bp.schema.length : 0;
        screensCount = Array.isArray(bp.screens) ? bp.screens.length : 0;
        productArchetype = bp.productArchetype || undefined;
      } catch {
        // ignore parse errors
      }
      return {
        id: row.id,
        idea: row.idea,
        appName,
        description,
        complexity,
        endpointsCount,
        schemaCount,
        screensCount,
        productArchetype,
        isPublic: Boolean(row.is_public),
        createdAt: new Date(row.created_at).toISOString(),
        views: row.views,
      };
    });
  }

  const result = await pool.query(
    'SELECT id, idea, blueprint, is_public as "is_public", created_at as "createdAt", views FROM blueprints WHERE is_public = true ORDER BY created_at DESC LIMIT $1',
    [limit]
  );
  
  return result.rows.map((row) => {
    let appName = 'Untitled';
    let description = '';
    let complexity = 'Medium';
    let endpointsCount = 0;
    let schemaCount = 0;
    let screensCount = 0;
    let productArchetype: string | undefined = undefined;
    try {
      const bp = JSON.parse(row.blueprint);
      appName = bp.appName || appName;
      description = bp.description || description;
      complexity = bp.complexity || complexity;
      endpointsCount = Array.isArray(bp.endpoints) ? bp.endpoints.length : 0;
      schemaCount = Array.isArray(bp.schema) ? bp.schema.length : 0;
      screensCount = Array.isArray(bp.screens) ? bp.screens.length : 0;
      productArchetype = bp.productArchetype || undefined;
    } catch {
      // ignore parse errors
    }
    return {
      id: row.id,
      idea: row.idea,
      appName,
      description,
      complexity,
      endpointsCount,
      schemaCount,
      screensCount,
      productArchetype,
      isPublic: Boolean(row.is_public),
      createdAt: new Date(row.createdAt).toISOString(),
      views: row.views,
    };
  });
}

export async function updateBlueprintVisibility(blueprintId: string, userId: string, isPublic: boolean): Promise<boolean> {
  await ensureDb();

  if (dbMode === 'fallback') {
    return withLocalDbLock(() => {
      const db = readLocalDb();
      const bp = db.blueprints.find(b => b.id === blueprintId && b.user_id === userId);
      if (!bp) return false;
      bp.is_public = isPublic;
      writeLocalDb(db);
      return true;
    });
  }

  const result = await pool.query(
    'UPDATE blueprints SET is_public = $1 WHERE id = $2 AND user_id = $3',
    [isPublic, blueprintId, userId]
  );
  return (result.rowCount ?? 0) > 0;
}

export async function closeDb(): Promise<void> {
  if (dbMode === 'fallback') return;
  await pool.end();
}

// ─── User management ──────────────────────────────────────

export interface UserRow {
  id: string;
  name: string;
  email: string;
  password: string;
  createdAt: string;
  githubId?: string;
  githubToken?: string;
}

const GITHUB_TOKEN_PREFIX = 'enc:v1:';

function githubTokenKey(): Buffer {
  const secret = process.env.GITHUB_TOKEN_ENCRYPTION_KEY || process.env.JWT_SECRET;
  if (!secret) {
    throw new Error('GITHUB_TOKEN_ENCRYPTION_KEY or JWT_SECRET is required to protect GitHub tokens');
  }
  return crypto.createHash('sha256').update(secret).digest();
}

function encryptGithubToken(token: string): string {
  if (!token || token.startsWith(GITHUB_TOKEN_PREFIX)) return token;
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', githubTokenKey(), iv);
  const encrypted = Buffer.concat([cipher.update(token, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `${GITHUB_TOKEN_PREFIX}${iv.toString('hex')}.${tag.toString('hex')}.${encrypted.toString('hex')}`;
}

function decryptGithubToken(value?: string): string | undefined {
  if (!value || !value.startsWith(GITHUB_TOKEN_PREFIX)) return value;
  try {
    const [ivHex, tagHex, encryptedHex] = value.slice(GITHUB_TOKEN_PREFIX.length).split('.');
    if (!ivHex || !tagHex || !encryptedHex) return undefined;
    const decipher = crypto.createDecipheriv('aes-256-gcm', githubTokenKey(), Buffer.from(ivHex, 'hex'));
    decipher.setAuthTag(Buffer.from(tagHex, 'hex'));
    return Buffer.concat([decipher.update(Buffer.from(encryptedHex, 'hex')), decipher.final()]).toString('utf8');
  } catch (err) {
    console.error('[Auth] Unable to decrypt stored GitHub token:', err instanceof Error ? err.message : err);
    return undefined;
  }
}

export async function createUser(name: string, email: string, hashedPassword: string): Promise<string> {
  await ensureDb();
  const id = generateId();

  if (dbMode === 'fallback') {
    return withLocalDbLock(() => {
      const db = readLocalDb();
      if (db.users.some((u) => u.email === email)) {
        const err = new Error('duplicate_email') as Error & { code: string };
        err.code = '23505';
        throw err;
      }
      db.users.push({
        id,
        name,
        email,
        password: hashedPassword,
        created_at: new Date().toISOString(),
      });
      writeLocalDb(db);
      return id;
    });
  }

  await pool.query(
    'INSERT INTO users (id, name, email, password) VALUES ($1, $2, $3, $4)',
    [id, name, email, hashedPassword]
  );
  return id;
}

export async function getUserByEmail(email: string): Promise<UserRow | null> {
  await ensureDb();

  if (dbMode === 'fallback') {
    const db = readLocalDb();
    const row = db.users.find(u => u.email === email);
    if (!row) return null;
    return {
      id: row.id,
      name: row.name,
      email: row.email,
      password: row.password,
      createdAt: new Date(row.created_at).toISOString(),
      githubId: row.github_id,
      githubToken: decryptGithubToken(row.github_token)
    };
  }

  const result = await pool.query(
    'SELECT id, name, email, password, created_at as "createdAt", github_id as "githubId", github_token as "githubToken" FROM users WHERE email = $1',
    [email]
  );
  if (result.rows.length === 0) return null;
  const row = result.rows[0];
  return {
    id: row.id,
    name: row.name,
    email: row.email,
    password: row.password,
    createdAt: new Date(row.createdAt).toISOString(),
    githubId: row.githubId,
    githubToken: decryptGithubToken(row.githubToken)
  };
}

export async function getUserById(id: string): Promise<Omit<UserRow, 'password'> | null> {
  await ensureDb();

  if (dbMode === 'fallback') {
    const db = readLocalDb();
    const row = db.users.find(u => u.id === id);
    if (!row) return null;
    return {
      id: row.id,
      name: row.name,
      email: row.email,
      createdAt: new Date(row.created_at).toISOString(),
      githubId: row.github_id,
      githubToken: decryptGithubToken(row.github_token)
    };
  }

  const result = await pool.query(
    'SELECT id, name, email, created_at as "createdAt", github_id as "githubId", github_token as "githubToken" FROM users WHERE id = $1',
    [id]
  );
  if (result.rows.length === 0) return null;
  const row = result.rows[0];
  return {
    id: row.id,
    name: row.name,
    email: row.email,
    createdAt: new Date(row.createdAt).toISOString(),
    githubId: row.githubId,
    githubToken: decryptGithubToken(row.githubToken)
  };
}

export async function getUserByGithubId(githubId: string): Promise<UserRow | null> {
  await ensureDb();

  if (dbMode === 'fallback') {
    const db = readLocalDb();
    const row = db.users.find(u => u.github_id === githubId);
    if (!row) return null;
    return {
      id: row.id,
      name: row.name,
      email: row.email,
      password: row.password,
      createdAt: new Date(row.created_at).toISOString(),
      githubId: row.github_id,
      githubToken: decryptGithubToken(row.github_token)
    };
  }

  const result = await pool.query(
    'SELECT id, name, email, password, created_at as "createdAt", github_id as "githubId", github_token as "githubToken" FROM users WHERE github_id = $1',
    [githubId]
  );
  if (result.rows.length === 0) return null;
  const row = result.rows[0];
  return {
    id: row.id,
    name: row.name,
    email: row.email,
    password: row.password,
    createdAt: new Date(row.createdAt).toISOString(),
    githubId: row.githubId,
    githubToken: decryptGithubToken(row.githubToken)
  };
}

export async function createGithubUser(name: string, email: string, githubId: string, githubToken: string): Promise<string> {
  await ensureDb();
  const id = generateId();
  const placeholderPassword = crypto.randomBytes(16).toString('hex');

  if (dbMode === 'fallback') {
    return withLocalDbLock(() => {
      const db = readLocalDb();
      if (db.users.some((u) => u.email === email)) {
        const err = new Error('duplicate_email') as Error & { code: string };
        err.code = '23505';
        throw err;
      }
      db.users.push({
        id,
        name,
        email,
        password: placeholderPassword,
        github_id: githubId,
        github_token: encryptGithubToken(githubToken),
        created_at: new Date().toISOString(),
      });
      writeLocalDb(db);
      return id;
    });
  }

  await pool.query(
    'INSERT INTO users (id, name, email, password, github_id, github_token) VALUES ($1, $2, $3, $4, $5, $6)',
    [id, name, email, placeholderPassword, githubId, encryptGithubToken(githubToken)]
  );
  return id;
}

export async function linkUserGithub(userId: string, githubId: string, githubToken: string): Promise<boolean> {
  await ensureDb();

  if (dbMode === 'fallback') {
    return withLocalDbLock(() => {
      const db = readLocalDb();
      const row = db.users.find((u) => u.id === userId);
      if (!row) return false;
      row.github_id = githubId;
      row.github_token = encryptGithubToken(githubToken);
      writeLocalDb(db);
      return true;
    });
  }

  const result = await pool.query(
    'UPDATE users SET github_id = $1, github_token = $2 WHERE id = $3',
    [githubId, encryptGithubToken(githubToken), userId]
  );
  return (result.rowCount ?? 0) > 0;
}

// ─── User blueprints ──────────────────────────────────────

export async function listUserBlueprints(userId: string, limit: number = 30): Promise<BlueprintListItem[]> {
  await ensureDb();

  if (dbMode === 'fallback') {
    const db = readLocalDb();
    const userBps = db.blueprints
      .filter(bp => bp.user_id === userId)
      .sort((a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime())
      .slice(0, limit);

    return userBps.map((row) => {
      let appName = 'Untitled';
      let description = '';
      let complexity = 'Medium';
      let endpointsCount = 0;
      let schemaCount = 0;
      let screensCount = 0;
      let productArchetype: string | undefined = undefined;
      try {
        const bp = JSON.parse(row.blueprint);
        appName = bp.appName || appName;
        description = bp.description || description;
        complexity = bp.complexity || complexity;
        endpointsCount = Array.isArray(bp.endpoints) ? bp.endpoints.length : 0;
        schemaCount = Array.isArray(bp.schema) ? bp.schema.length : 0;
        screensCount = Array.isArray(bp.screens) ? bp.screens.length : 0;
        productArchetype = bp.productArchetype || undefined;
      } catch {
        // ignore
      }
      return { 
        id: row.id, 
        idea: row.idea, 
        appName, 
        description, 
        complexity, 
        endpointsCount,
        schemaCount,
        screensCount,
        productArchetype,
        isPublic: Boolean(row.is_public),
        createdAt: new Date(row.created_at).toISOString(), 
        views: row.views 
      };
    });
  }

  const result = await pool.query(
    'SELECT id, idea, blueprint, is_public as "is_public", created_at as "createdAt", views FROM blueprints WHERE user_id = $1 ORDER BY created_at DESC LIMIT $2',
    [userId, limit]
  );
  
  return result.rows.map((row) => {
    let appName = 'Untitled';
    let description = '';
    let complexity = 'Medium';
    let endpointsCount = 0;
    let schemaCount = 0;
    let screensCount = 0;
    let productArchetype: string | undefined = undefined;
    try {
      const bp = JSON.parse(row.blueprint);
      appName = bp.appName || appName;
      description = bp.description || description;
      complexity = bp.complexity || complexity;
      endpointsCount = Array.isArray(bp.endpoints) ? bp.endpoints.length : 0;
      schemaCount = Array.isArray(bp.schema) ? bp.schema.length : 0;
      screensCount = Array.isArray(bp.screens) ? bp.screens.length : 0;
      productArchetype = bp.productArchetype || undefined;
    } catch {
      // ignore
    }
    return { 
      id: row.id, 
      idea: row.idea, 
      appName, 
      description, 
      complexity, 
      endpointsCount,
      schemaCount,
      screensCount,
      productArchetype,
      isPublic: Boolean(row.is_public),
      createdAt: new Date(row.createdAt).toISOString(), 
      views: row.views 
    };
  });
}

// ─── Chat messages ────────────────────────────────────────

export interface ChatMessageMetadata {
  thinkingSteps?: string[];
  model?: string;
  error?: boolean;
  checksPassed?: boolean;
  modifiedFiles?: number;
  telemetry?: Record<string, unknown>;
}

export interface ChatMessageRow {
  id: number;
  blueprintId: string;
  userId: string;
  role: string;
  content: string;
  metadata?: ChatMessageMetadata | null;
  createdAt: string;
}

export async function saveChatMessage(
  blueprintId: string,
  userId: string,
  role: string,
  content: string,
  metadata?: ChatMessageMetadata | null,
): Promise<void> {
  await ensureDb();

  const normalizedMeta = metadata && Object.keys(metadata).length ? metadata : null;

  if (dbMode === 'fallback') {
    await withLocalDbLock(() => {
      const db = readLocalDb();
      const id = db.chat_messages.reduce((max, m) => Math.max(max, Number(m.id) || 0), 0) + 1;
      db.chat_messages.push({
        id,
        blueprint_id: blueprintId,
        user_id: userId,
        role,
        content,
        metadata: normalizedMeta,
        created_at: new Date().toISOString()
      });
      writeLocalDb(db);
    });
    return;
  }

  await pool.query(
    'INSERT INTO chat_messages (blueprint_id, user_id, role, content, metadata) VALUES ($1, $2, $3, $4, $5)',
    [blueprintId, userId, role, content, normalizedMeta ? JSON.stringify(normalizedMeta) : null]
  );
}

export async function getChatMessages(blueprintId: string, userId: string): Promise<ChatMessageRow[]> {
  await ensureDb();

  if (dbMode === 'fallback') {
    const db = readLocalDb();
    const msgs = db.chat_messages
      .filter(m => m.blueprint_id === blueprintId && m.user_id === userId)
      .sort((a, b) => new Date(a.created_at).getTime() - new Date(b.created_at).getTime() || a.id - b.id);
    
    return msgs.map(m => ({
      id: m.id,
      blueprintId: m.blueprint_id,
      userId: m.user_id,
      role: m.role,
      content: m.content,
      metadata: m.metadata ?? null,
      createdAt: new Date(m.created_at).toISOString()
    }));
  }

  const result = await pool.query(
    'SELECT id, blueprint_id as "blueprintId", user_id as "userId", role, content, metadata, created_at as "createdAt" FROM chat_messages WHERE blueprint_id = $1 AND user_id = $2 ORDER BY created_at ASC, id ASC',
    [blueprintId, userId]
  );
  return result.rows.map(row => ({
    ...row,
    metadata: row.metadata ?? null,
    createdAt: new Date(row.createdAt).toISOString()
  }));
}

// ─── Blueprint management ─────────────────────────────────

export async function renameBlueprint(id: string, userId: string, newTitle: string): Promise<boolean> {
  await ensureDb();

  if (dbMode === 'fallback') {
    return withLocalDbLock(() => {
      const db = readLocalDb();
      const bp = db.blueprints.find(b => b.id === id && b.user_id === userId);
      if (!bp) return false;
      try {
        const parsed = JSON.parse(bp.blueprint);
        parsed.appName = newTitle;
        bp.blueprint = JSON.stringify(parsed);
      } catch (err) {
        console.error('Error updating fallback local blueprint JSON for rename:', err);
      }
      writeLocalDb(db);
      return true;
    });
  }

  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    // Lock blueprint row across read-modify-write so rename never races with refine/regenerate.
    const selectRes = await client.query(
      'SELECT blueprint FROM blueprints WHERE id = $1 AND user_id = $2 FOR UPDATE',
      [id, userId]
    );
    if (selectRes.rows.length === 0) {
      await client.query('ROLLBACK');
      return false;
    }

    let updatedBlueprint = selectRes.rows[0].blueprint;
    try {
      const parsed = JSON.parse(updatedBlueprint);
      parsed.appName = newTitle;
      updatedBlueprint = JSON.stringify(parsed);
    } catch (err) {
      console.error('Error parsing blueprint JSON for rename:', err);
    }

    const result = await client.query(
      'UPDATE blueprints SET blueprint = $1 WHERE id = $2 AND user_id = $3',
      [updatedBlueprint, id, userId]
    );
    await client.query('COMMIT');
    return (result.rowCount ?? 0) > 0;
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    throw err;
  } finally {
    client.release();
  }
}

export async function deleteBlueprint(id: string, userId: string): Promise<boolean> {
  await ensureDb();

  if (dbMode === 'fallback') {
    return withLocalDbLock(() => {
      const db = readLocalDb();
      const index = db.blueprints.findIndex(b => b.id === id && b.user_id === userId);
      if (index === -1) return false;
      db.blueprints.splice(index, 1);
      db.chat_messages = db.chat_messages.filter(m => m.blueprint_id !== id);
      if (db.blueprint_files) {
        db.blueprint_files = db.blueprint_files.filter(f => f.blueprint_id !== id);
      }
      if (db.blueprint_versions) {
        db.blueprint_versions = db.blueprint_versions.filter(v => v.blueprint_id !== id);
      }
      writeLocalDb(db);
      return true;
    });
  }

  // Chat messages and blueprint files will be deleted automatically due to ON DELETE CASCADE
  const result = await pool.query(
    'DELETE FROM blueprints WHERE id = $1 AND user_id = $2',
    [id, userId]
  );
  return (result.rowCount ?? 0) > 0;
}

export interface SavedBlueprintFile {
  path: string;
  content: string;
  language: string;
}

/** Remove all generated virtual files for a blueprint (e.g. after refine/regenerate). */
export async function clearBlueprintFiles(blueprintId: string): Promise<void> {
  await ensureDb();

  if (dbMode === 'fallback') {
    return withLocalDbLock(() => {
      const db = readLocalDb();
      if (db.blueprint_files) {
        db.blueprint_files = db.blueprint_files.filter((f) => f.blueprint_id !== blueprintId);
      }
      writeLocalDb(db);
    });
  }

  await pool.query('DELETE FROM blueprint_files WHERE blueprint_id = $1', [blueprintId]);
}

export async function saveBlueprintFile(
  blueprintId: string,
  filePath: string,
  content: string,
  language: string
): Promise<void> {
  return saveBlueprintFilesAtomically(blueprintId, [{ path: filePath, content, language }]);
}

/**
 * Persist a generated file set atomically. Code generation keeps all model
 * output in memory until every file succeeds, then uses one transaction so a
 * late provider failure cannot leave the workspace half-updated.
 */
export async function saveBlueprintFilesAtomically(
  blueprintId: string,
  files: SavedBlueprintFile[],
  options?: { onlyIfEmpty?: boolean; expected?: Record<string, string> }
): Promise<void> {
  await ensureDb();

  if (dbMode === 'fallback') {
    await withLocalDbLock(() => {
      const db = readLocalDb();
      if (!db.blueprint_files) db.blueprint_files = [];

      const existing = db.blueprint_files.filter(f => f.blueprint_id === blueprintId);
      if (options?.onlyIfEmpty && existing.length) return;
      for (const [path, content] of Object.entries(options?.expected || {})) {
        if ((existing.find(f => f.file_path === path)?.content || '') !== content) throw Object.assign(new Error('Workspace changed. Reload before accepting this patch.'), { code: 'WORKSPACE_CONFLICT' });
      }
      for (const file of files) {
        const fileId = `${blueprintId}:${file.path}`;
        const record = {
          id: fileId,
          blueprint_id: blueprintId,
          file_path: file.path,
          content: file.content,
          language: file.language,
          generated_at: new Date().toISOString(),
        };
        const index = db.blueprint_files.findIndex(
          (existing) => existing.blueprint_id === blueprintId && existing.file_path === file.path
        );
        if (index >= 0) db.blueprint_files[index] = record;
        else db.blueprint_files.push(record);
      }

      writeLocalDb(db);
    });
    return;
  }

  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await client.query('SELECT id FROM blueprints WHERE id = $1 FOR UPDATE', [blueprintId]);
    const existing = await client.query('SELECT file_path, content FROM blueprint_files WHERE blueprint_id = $1', [blueprintId]);
    if (options?.onlyIfEmpty && existing.rows.length) { await client.query('COMMIT'); return; }
    for (const [path, content] of Object.entries(options?.expected || {})) {
      if ((existing.rows.find(f => f.file_path === path)?.content || '') !== content) throw Object.assign(new Error('Workspace changed. Reload before accepting this patch.'), { code: 'WORKSPACE_CONFLICT' });
    }
    for (const file of files) {
      const fileId = `${blueprintId}:${file.path}`;
      await client.query(
        `INSERT INTO blueprint_files (id, blueprint_id, file_path, content, language)
         VALUES ($1, $2, $3, $4, $5)
         ON CONFLICT (blueprint_id, file_path)
         DO UPDATE SET content = EXCLUDED.content, language = EXCLUDED.language`,
        [fileId, blueprintId, file.path, file.content, file.language]
      );
    }
    await client.query('COMMIT');
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}

export async function getBlueprintFiles(blueprintId: string): Promise<SavedBlueprintFile[]> {
  await ensureDb();

  if (dbMode === 'fallback') {
    const db = readLocalDb();
    if (!db.blueprint_files) return [];
    return db.blueprint_files
      .filter(f => f.blueprint_id === blueprintId)
      .map(f => ({
        path: f.file_path,
        content: f.content,
        language: f.language
      }))
      .sort((a, b) => a.path.localeCompare(b.path));
  }

  const result = await pool.query(
    'SELECT file_path as "path", content, language FROM blueprint_files WHERE blueprint_id = $1 ORDER BY file_path ASC',
    [blueprintId]
  );
  return result.rows;
}

export async function getBlueprintFile(blueprintId: string, filePath: string): Promise<SavedBlueprintFile | null> {
  await ensureDb();

  if (dbMode === 'fallback') {
    const db = readLocalDb();
    if (!db.blueprint_files) return null;
    const file = db.blueprint_files.find(f => f.blueprint_id === blueprintId && f.file_path === filePath);
    if (!file) return null;
    return {
      path: file.file_path,
      content: file.content,
      language: file.language
    };
  }

  const result = await pool.query(
    'SELECT file_path as "path", content, language FROM blueprint_files WHERE blueprint_id = $1 AND file_path = $2',
    [blueprintId, filePath]
  );
  if (result.rows.length === 0) return null;
  return result.rows[0];
}

/** Agent persistence shares the configured database; development fallback stays local. */
export async function getAgentPool(): Promise<Pool | null> {
  await ensureDb();
  return dbMode === 'postgresql' ? pool : null;
}
