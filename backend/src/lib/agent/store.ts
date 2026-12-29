import { promises as fs } from "fs";
import path from "path";
import os from "os";
import { randomUUID, createHash } from "crypto";
import { Client } from "pg";
import { databaseJson } from "../databaseJson";
import { getAgentPool } from "../db";
import type { FinishedPart } from "../codegen/builder";
import type { Written } from "../codegen/project";
import type { AgentState } from "./engine";

const directory = () =>
  process.env.AGENT_RUN_DIRECTORY ||
  path.resolve(__dirname, "../../../data/agent-runs");
/** What a generation leaves behind, so that a later one can go on from there. */
export interface SavedBuild {
  /** Says which version of the blueprint the parts belong to. */
  fingerprint: string;
  /** Whether something is still missing. */
  open: boolean;
  /** Whether finished files went straight into the project, or all of them wait for a review. */
  direct?: boolean;
  parts: Record<string, FinishedPart>;
  written: Written;
}
export interface AgentRun {
  id: string;
  userId: string;
  blueprintId: string;
  prompt: string;
  status: "running" | "completed" | "failed" | "cancelled";
  cancelRequested?: boolean;
  /** Missing in runs from before December 2026. */
  startedAt?: string;
  updatedAt: string;
  state?: AgentState;
  build?: SavedBuild;
  result?: unknown;
  error?: string;
  events: Array<{ sequence: number; event: string; data: unknown }>;
}
export function newRun(
  userId: string,
  blueprintId: string,
  prompt: string,
): AgentRun {
  return {
    id: randomUUID(),
    userId,
    blueprintId,
    prompt,
    status: "running",
    startedAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
    events: [],
  };
}
/** Adds an event to the run's own log, which keeps the newest 500, and returns its number. */
export function recordEvent(run: AgentRun, event: string, data: unknown): number {
  const sequence = (run.events.at(-1)?.sequence ?? 0) + 1;
  run.events.push({ sequence, event, data });
  if (run.events.length > 500) run.events.splice(0, run.events.length - 500);
  return sequence;
}
let tableReady: Promise<void> | undefined;
async function database() {
  const pool = await getAgentPool();
  if (pool) {
    tableReady ||= pool
      .query(
        `CREATE TABLE IF NOT EXISTS agent_runs (
      id TEXT PRIMARY KEY, user_id TEXT NOT NULL, blueprint_id TEXT NOT NULL,
      updated_at TIMESTAMPTZ NOT NULL DEFAULT now(), payload JSONB NOT NULL,
      cancel_requested BOOLEAN NOT NULL DEFAULT false
    ); CREATE INDEX IF NOT EXISTS agent_runs_owner ON agent_runs(user_id, blueprint_id, updated_at DESC);
    DO $$
    BEGIN
      ALTER TABLE agent_runs ENABLE ROW LEVEL SECURITY;
      IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN
        EXECUTE 'REVOKE ALL ON agent_runs FROM anon';
      END IF;
      IF EXISTS (
        SELECT 1 FROM pg_roles WHERE rolname = 'authenticated'
      ) AND EXISTS (
        SELECT 1 FROM pg_proc JOIN pg_namespace ON pg_proc.pronamespace = pg_namespace.oid WHERE pg_namespace.nspname = 'auth' AND pg_proc.proname = 'uid'
      ) THEN
        EXECUTE 'REVOKE ALL ON agent_runs FROM authenticated';
        EXECUTE 'GRANT SELECT, INSERT, UPDATE, DELETE ON agent_runs TO authenticated';
        DROP POLICY IF EXISTS "Users own agent runs" ON agent_runs;
        CREATE POLICY "Users own agent runs" ON agent_runs FOR ALL TO authenticated USING (auth.uid()::text = user_id) WITH CHECK (auth.uid()::text = user_id);
      END IF;
      IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'service_role') THEN
        EXECUTE 'GRANT ALL ON agent_runs TO service_role';
      END IF;
    END $$;`,
      )
      .then(() => {})
      .catch((error) => {
        tableReady = undefined;
        throw error;
      });
    await tableReady;
  }
  return pool;
}
export async function saveRun(run: AgentRun): Promise<void> {
  run.updatedAt = new Date().toISOString();
  const pool = await database();
  if (pool) {
    await pool.query(
      `INSERT INTO agent_runs(id,user_id,blueprint_id,payload) SELECT $1,$2,$3,$4::jsonb
      WHERE EXISTS (SELECT 1 FROM blueprints WHERE id=$3 AND user_id=$2)
      ON CONFLICT(id) DO UPDATE SET payload=EXCLUDED.payload, updated_at=now()
      WHERE agent_runs.user_id=EXCLUDED.user_id AND agent_runs.blueprint_id=EXCLUDED.blueprint_id`,
      [run.id, run.userId, run.blueprintId, databaseJson(run)],
    );
    return;
  }
  await fs.mkdir(directory(), { recursive: true, mode: 0o700 });
  const file = path.join(directory(), run.id + ".json");
  const temporary = file + "." + randomUUID() + ".tmp";
  await fs.writeFile(temporary, JSON.stringify(run), { mode: 0o600 });
  await fs.rename(temporary, file);
}
export async function touchRun(id: string): Promise<boolean> {
  if (!/^[a-f0-9-]{36}$/.test(id)) return false;
  const pool = await database();
  if (pool) {
    const res = await pool.query(
      "UPDATE agent_runs SET updated_at=now() WHERE id=$1 RETURNING cancel_requested",
      [id],
    );
    return Boolean(res.rows[0]?.cancel_requested);
  }
  const file = path.join(directory(), id + ".json");
  const now = new Date();
  await fs.utimes(file, now, now).catch(() => {});
  return fs
    .access(path.join(directory(), id + ".cancel"))
    .then(() => true, () => false);
}

export async function readRun(id: string): Promise<AgentRun | null> {
  if (!/^[a-f0-9-]{36}$/.test(id)) return null;
  const pool = await database();
  if (pool) {
    const result = await pool.query(
      "SELECT payload,cancel_requested,updated_at FROM agent_runs WHERE id=$1",
      [id],
    );
    const row = result.rows[0];
    return row
      ? {
          ...row.payload,
          updatedAt: row.updated_at ? new Date(row.updated_at).toISOString() : row.payload.updatedAt,
          cancelRequested: row.cancel_requested,
        }
      : null;
  }
  try {
    const file = path.join(directory(), id + ".json");
    const [raw, stat] = await Promise.all([fs.readFile(file, "utf8"), fs.stat(file)]);
    const run = JSON.parse(raw);
    const payloadMs = Date.parse(run.updatedAt || '');
    if (!Number.isFinite(payloadMs) || stat.mtimeMs > payloadMs) {
      run.updatedAt = new Date(stat.mtimeMs).toISOString();
    }
    run.cancelRequested = await fs
      .access(path.join(directory(), id + ".cancel"))
      .then(
        () => true,
        () => false,
      );
    return run;
  } catch (error: any) {
    if (error.code === "ENOENT") return null;
    throw error;
  }
}
export async function requestCancellation(id: string): Promise<void> {
  const pool = await database();
  if (pool) {
    await pool.query(
      "UPDATE agent_runs SET cancel_requested=true WHERE id=$1",
      [id],
    );
    return;
  }
  await fs.writeFile(path.join(directory(), id + ".cancel"), "", {
    mode: 0o600,
  });
}
/** Every run of a person, or of one of their projects, that is kept in files, the newest first. */
async function savedRuns(userId: string, blueprintId?: string): Promise<AgentRun[]> {
  const names = await fs.readdir(directory()).catch(() => [] as string[]);
  const runs = await Promise.all(
    names
      .filter((name) => name.endsWith(".json"))
      .map((name) => readRun(name.slice(0, -5))),
  );
  return runs
    .filter((run): run is AgentRun =>
      Boolean(run && run.userId === userId && (!blueprintId || run.blueprintId === blueprintId)),
    )
    .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
}
/** Removes the runs that are kept in files. Those in PostgreSQL go together with the project or the account. */
export async function deleteRunFiles(userId: string, blueprintId?: string): Promise<void> {
  if (await getAgentPool()) return;
  for (const { id } of await savedRuns(userId, blueprintId))
    for (const kind of [".json", ".cancel"]) await fs.rm(path.join(directory(), id + kind), { force: true });
}
export interface RunSummary {
  id: string;
  prompt: string;
  status: AgentRun["status"];
  updatedAt: string;
  error?: string;
  resumable: boolean;
  /** It left changes that someone can still review. */
  reviewable: boolean;
}
/** The newest runs without their files, events and checkpoints, which can be megabytes each. */
export async function listRuns(
  userId: string,
  blueprintId: string,
): Promise<RunSummary[]> {
  const pool = await database();
  if (pool)
    return (
      await pool.query(
        `SELECT id, updated_at, payload->>'prompt' AS prompt, payload->>'status' AS status, payload->>'error' AS error,
          (payload->'state') IS NOT NULL AS has_checkpoint,
          COALESCE(payload->'result'->'stagedDiffs', '{}'::jsonb) NOT IN ('{}'::jsonb, 'null'::jsonb) AS has_changes
        FROM agent_runs WHERE user_id=$1 AND blueprint_id=$2 ORDER BY updated_at DESC LIMIT 20`,
        [userId, blueprintId],
      )
    ).rows.map((row) => ({
      id: row.id,
      prompt: row.prompt,
      status: row.status,
      updatedAt: new Date(row.updated_at).toISOString(),
      error: row.error ?? undefined,
      resumable: row.has_checkpoint && row.status !== "completed",
      reviewable: row.has_changes && row.status === "completed",
    }));
  return (await savedRuns(userId, blueprintId))
    .slice(0, 20)
    .map(({ id, prompt, status, updatedAt, error, state, result }) => ({
      id, prompt, status, updatedAt, error,
      resumable: Boolean(state && status !== "completed"),
      reviewable: status === "completed" && Object.keys((result as { stagedDiffs?: object } | undefined)?.stagedDiffs ?? {}).length > 0,
    }));
}

/** What the newest generation of this project left behind. */
export async function latestBuild(userId: string, blueprintId: string): Promise<SavedBuild | undefined> {
  const pool = await database();
  if (pool)
    return (
      await pool.query(
        `SELECT payload->'build' AS build FROM agent_runs
        WHERE user_id=$1 AND blueprint_id=$2 AND jsonb_typeof(payload->'build')='object'
        ORDER BY updated_at DESC LIMIT 1`,
        [userId, blueprintId],
      )
    ).rows[0]?.build;
  return (await savedRuns(userId, blueprintId)).find((run) => run.build)?.build;
}

const workspaceBusy = () =>
  Object.assign(
    new Error("Another run is active on this project. Wait for it to finish, or stop it first."),
    { status: 409 },
  );

/** Same-volume process lock. Multi-host deployments must use a shared job service. */
export async function acquireWorkspace(
  blueprintId: string,
  onLost?: () => void,
): Promise<() => Promise<void>> {
  const pool = await database();
  if (pool) {
    // Dedicated lease connection avoids starving the query pool during long runs.
    const client = new Client(pool.options);
    await client.connect();
    try {
      const result = await client.query(
        "SELECT pg_try_advisory_lock(hashtextextended($1,0)) AS acquired",
        [blueprintId],
      );
      if (!result.rows[0].acquired)
        throw workspaceBusy();
    } catch (error) {
      await client.end();
      throw error;
    }
    const lost = () => onLost?.();
    client.on("error", lost);
    return async () => {
      client.removeListener("error", lost);
      try {
        await client.query(
          "SELECT pg_advisory_unlock(hashtextextended($1,0))",
          [blueprintId],
        );
      } finally {
        await client.end();
      }
    };
  }
  await fs.mkdir(directory(), { recursive: true, mode: 0o700 });
  const lock = path.join(
    directory(),
    createHash("sha256").update(blueprintId).digest("hex") + ".lock",
  );
  let handle;
  try {
    handle = await fs.open(lock, "wx", 0o600);
  } catch (error: any) {
    if (error.code !== "EEXIST") throw error;
    // Serialize recovery; reclaim only a confirmed dead process on this host.
    let recovery;
    try {
      recovery = await fs.open(lock + ".recovery", "wx", 0o600);
    } catch (error: any) {
      if (error.code === "EEXIST") throw workspaceBusy();
      throw error;
    }
    try {
      let owner;
      try {
        owner = JSON.parse(await fs.readFile(lock, "utf8"));
      } catch {
        throw workspaceBusy();
      }
      if (
        owner.hostname !== os.hostname() ||
        !Number.isSafeInteger(owner.pid) ||
        owner.pid <= 0
      )
        throw workspaceBusy();
      try {
        process.kill(owner.pid, 0);
        throw workspaceBusy();
      } catch (error: any) {
        if (error.code !== "ESRCH") throw workspaceBusy();
      }
      await fs.unlink(lock);
      try {
        handle = await fs.open(lock, "wx", 0o600);
      } catch (error: any) {
        if (error.code === "EEXIST") throw workspaceBusy();
        throw error;
      }
    } finally {
      await recovery.close();
      await fs.unlink(lock + ".recovery");
    }
  }
  await handle.writeFile(
    JSON.stringify({
      pid: process.pid,
      hostname: os.hostname(),
      startedAt: new Date().toISOString(),
    }),
  );
  return async () => {
    await handle.close();
    await fs.unlink(lock);
  };
}
