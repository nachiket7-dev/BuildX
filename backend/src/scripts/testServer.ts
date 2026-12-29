import fs from 'node:fs';
import type { Server } from 'node:http';
import Module from 'node:module';
import os from 'node:os';
import path from 'node:path';

/** A whole server for a test. Its database is a file that belongs to this test alone. */

export const root = path.resolve(__dirname, '../../..');
export const PASSWORD = 'Password123!';

export interface Answer { status: number; body: any; location: string | null }

export interface TestServer {
  /** What a module of the server exports. */
  load: (file: string) => any;
  ask: (address: string, options?: { method?: string; body?: unknown; as?: string }) => Promise<Answer>;
  /** Signs somebody up. */
  person: (name: string) => Promise<{ id: string; email: string; token: string }>;
  /** Where the runs of the agent are kept. */
  runs: string;
}

export async function withServer(run: (server: TestServer) => Promise<void>, settings: Record<string, string> = {}): Promise<void> {
  const before = { ...process.env };
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'buildx-server-'));
  for (const name of Object.keys(process.env)) if (/API_KEY|DATABASE_URL|JWT_SECRET|AGENT_QUEUE_ENABLED|FRONTEND_URL|BUILDX_APP_URL|ALLOWED_ORIGINS|MAIL_FROM|GITHUB_/.test(name)) delete process.env[name];
  const runs = path.join(temp, 'runs');
  Object.assign(process.env, {
    NODE_PATH: ['backend/node_modules', 'node_modules'].map((folder) => path.join(root, folder)).join(path.delimiter),
    JWT_SECRET: 'server-suite-test-secret-0123456789',
    ALLOW_DB_FALLBACK: 'true',
    NODE_ENV: 'test',
    AGENT_RUN_DIRECTORY: runs,
    ...settings,
  });
  (Module as any)._initPaths();
  fs.cpSync(path.resolve(__dirname, '..'), path.join(temp, 'backend/dist'), { recursive: true });
  const load = (file: string) => require(path.join(temp, 'backend/dist', file));
  const server: Server = load('app.js').default.listen(0, '127.0.0.1');
  try {
    await new Promise<void>((resolve, reject) => { server.once('listening', resolve); server.once('error', reject); });
    const { port } = server.address() as { port: number };
    const ask: TestServer['ask'] = async (address, { method = 'GET', body, as } = {}) => {
      const response = await fetch(`http://127.0.0.1:${port}${address}`, {
        method,
        redirect: 'manual',
        headers: { 'Content-Type': 'application/json', ...(as && { Authorization: `Bearer ${as}` }) },
        body: body === undefined ? undefined : JSON.stringify(body),
      });
      const text = await response.text();
      return { status: response.status, location: response.headers.get('location'), body: text.startsWith('{') ? JSON.parse(text) : text };
    };
    const person: TestServer['person'] = async (name) => {
      const email = `${name.toLowerCase()}@example.test`;
      const { body } = await ask('/api/auth/signup', { method: 'POST', body: { name, email, password: PASSWORD } });
      return { id: body.user.id, email, token: body.token };
    };
    await run({ load, ask, person, runs });
  } finally {
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
    fs.rmSync(temp, { recursive: true, force: true });
    for (const name of Object.keys(process.env)) delete process.env[name];
    Object.assign(process.env, before);
  }
}
