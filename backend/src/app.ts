import { randomUUID } from 'crypto';
import express, { Request, Response, NextFunction } from 'express';
import cors from 'cors';
import helmet from 'helmet';
import rateLimit from 'express-rate-limit';
import blueprintRouter from './routes/blueprint';
import authRouter from './routes/auth';
import accountRouter from './routes/account';
import agentRouter from './routes/agent';
import jobsRouter from './routes/jobs';
import vfsRouter from './routes/vfs';
import { checkDatabaseHealth } from './lib/db';
import { readBody } from './lib/requestBody';

const app = express();

// ─── Security ───────────────────────────────────────────────
app.use(helmet());

const allowedOrigins = (process.env.ALLOWED_ORIGINS || 'http://localhost:5173')
  .split(',')
  .map((o) => o.trim().replace(/\/+$/, ''));

// The shipped website and Electron app share this production origin.
// Keep it available even when the hosting allowlist is missing or stale.
if (process.env.NODE_ENV === 'production') {
  allowedOrigins.push('https://my-buildx.vercel.app');
}

app.use(
  cors({
    origin: (origin, callback) => {
      // Allow requests with no origin (e.g. curl, Postman)
      if (!origin) return callback(null, true);
      if (allowedOrigins.includes(origin)) return callback(null, true);
      callback(Object.assign(new Error('Not allowed by CORS'), { status: 403 }));
    },
    methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
    allowedHeaders: ['Content-Type', 'Authorization', 'X-Request-Id'],
    credentials: true,
  })
);

// ─── Request correlation & access logging ─────────────────
app.use((req: Request, res: Response, next: NextFunction) => {
  const incomingId = req.header('x-request-id');
  const requestId = incomingId && /^[a-zA-Z0-9._-]{1,64}$/.test(incomingId) ? incomingId : randomUUID();
  res.setHeader('X-Request-Id', requestId);
  if (req.path !== '/health') {
    const startedAt = Date.now();
    res.on('finish', () => {
      // Without the query: that of a preview link is a key.
      console.log(`[HTTP] ${requestId} ${req.method} ${req.originalUrl.split('?')[0]} ${res.statusCode} ${Date.now() - startedAt}ms`);
    });
  }
  next();
});

// ─── Rate limiting ────────────────────────────────────────
// Behind a reverse proxy (Render et al.) the socket IP is the proxy's, which
// would collapse every user into a single shared bucket. Trusting exactly one
// hop makes req.ip the real client. Deliberately NOT `true`: blanket trust lets
// any client spoof X-Forwarded-For and bypass the limiter entirely.
if (process.env.NODE_ENV === 'production') {
  app.set('trust proxy', 1);
}

// Global limiter — generous for dev; each page load makes ~5-8 API calls
const limiter = rateLimit({
  windowMs: 60 * 1000, // 1 minute
  max: 200,            // 200 requests per minute (was 20)
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Too many requests. Please wait a moment and try again.' },
});

app.use(limiter);

// ─── Body parsing ─────────────────────────────────────────
// The files of a project can be large. Their routes read them once they know who is asking.
app.use((req: Request, res: Response, next: NextFunction) => {
  if (/^\/api\/blueprints?\/[^/]+\/vfs\//.test(req.path)) next();
  else readBody(req, res, next);
});

// ─── Health check ─────────────────────────────────────────
app.get('/health', async (_req: Request, res: Response) => {
  const db = await checkDatabaseHealth();
  // Everybody can open this page, and the reason can name the address of the database.
  if (!db.ok) console.error('[Health] The database does not answer:', db.error);
  res.status(db.ok ? 200 : 503).json({
    status: !db.ok ? (db.mode === 'unconfigured' ? 'misconfigured' : 'degraded') : db.mode === 'postgresql' ? 'ok' : 'degraded',
    timestamp: new Date().toISOString(),
    version: process.env.npm_package_version || '1.0.0',
    database: {
      mode: db.mode,
      ok: db.ok && db.mode === 'postgresql',
      error: process.env.NODE_ENV === 'production' ? null : db.error,
      fallbackAllowed: db.fallbackAllowed,
    },
  });
});

// ─── Routes ───────────────────────────────────────────────
app.use('/api/auth', authRouter);
app.use('/api/account', accountRouter);
app.use('/api/agent', agentRouter);
app.use('/api/agent', jobsRouter);
app.use('/api/blueprints', vfsRouter);
app.use('/api/blueprint', vfsRouter); // Route alias for VFS workspace compatibility
app.use('/api/blueprint', blueprintRouter);

// ─── 404 ──────────────────────────────────────────────────
app.use((_req: Request, res: Response) => {
  res.status(404).json({ error: 'Route not found' });
});

// ─── Global error handler ─────────────────────────────────
// Must have 4 params to be treated as error handler by Express
app.use((err: Error & { status?: number }, _req: Request, res: Response, _next: NextFunction) => {
  console.error('[Error]', err.message);
  const status = err.status ?? 500;
  const error = status === 413
    ? 'This is more than the server can take at once.'
    : status < 500
      ? 'The server could not read this request.'
      : 'Something went wrong on the server. Try again in a moment.';
  res.status(status).json({ error });
});

export default app;
