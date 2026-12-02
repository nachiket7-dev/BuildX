/**
 * previewMockRouter.ts
 * Generates inline scripts for the preview iframe that:
 *   1. Seed in-memory mock data from the blueprint schema
 *   2. Intercept relative /api/... fetch calls with a CRUD router
 *
 * Both functions return JavaScript source strings meant to be injected as
 * <script> blocks inside buildLivePreviewSrcDoc.
 */

import type { Blueprint } from '../../lib/types';

// ---------------------------------------------------------------------------
// Mock-value generators
// ---------------------------------------------------------------------------

function mockValueForColumn(colName: string, colType?: string): unknown {
  const n = colName.toLowerCase();
  const t = (colType || '').toLowerCase();

  if (n.includes('id')) return Math.floor(Math.random() * 9000) + 1000;
  if (n.includes('email')) return `user_${n}@example.com`;
  if (n.includes('name') || n.includes('title')) return `Sample ${colName.replace(/_/g, ' ')}`;
  if (n.includes('price') || n.includes('amount') || n.includes('cost')) return parseFloat((Math.random() * 99 + 1).toFixed(2));
  if (n.includes('count') || n.includes('quantity') || n.includes('stock')) return Math.floor(Math.random() * 100);
  if (n.includes('date') || n.includes('created') || n.includes('updated')) return new Date(Date.now() - Math.random() * 1e10).toISOString();
  if (n.includes('url') || n.includes('image') || n.includes('avatar')) return `https://picsum.photos/seed/${n}/200/200`;
  if (n.includes('description') || n.includes('bio') || n.includes('content')) return 'Lorem ipsum dolor sit amet, consectetur adipiscing elit.';
  if (n.includes('status')) return ['active', 'inactive', 'pending'][Math.floor(Math.random() * 3)];
  if (n.includes('bool') || n.includes('is_') || n.includes('has_') || t === 'boolean') return Math.random() > 0.5;
  if (t.includes('int') || t.includes('number') || t.includes('float') || t.includes('decimal')) return Math.floor(Math.random() * 1000);
  return `${colName}_value_${Math.floor(Math.random() * 100)}`;
}

function buildRowsForTable(columns: Array<{ name: string; type?: string }>, count = 6): Record<string, unknown>[] {
  return Array.from({ length: count }, (_, idx) => {
    const row: Record<string, unknown> = { id: idx + 1 };
    for (const col of columns) {
      if (col.name === 'id') continue;
      row[col.name] = mockValueForColumn(col.name, col.type);
    }
    return row;
  });
}

// ---------------------------------------------------------------------------
// Public API
// ---------------------------------------------------------------------------

/**
 * Returns a JS snippet that initialises window.__BUILDX_MOCK_DB__ keyed by
 * blueprint schema table names, each containing an array of seeded rows.
 */
export function buildMockDbSeed(blueprint?: Partial<Blueprint> | null): string {
  const schema = blueprint?.schema ?? [];
  if (!schema.length) {
    return `window.__BUILDX_MOCK_DB__ = {};`;
  }

  const seed: Record<string, unknown[]> = {};
  for (const table of schema) {
    const name = (table as any).name ?? (table as any).table ?? (table as any).entity ?? String(table);
    const cols: Array<{ name: string; type?: string }> = (table as any).columns ?? (table as any).fields ?? [];
    seed[name] = buildRowsForTable(cols);
  }

  // JSON.stringify with <-escaping so it can be inlined safely in a <script>
  const safeJson = JSON.stringify(seed).replace(/</g, '\\u003c');
  return `
(function() {
  var seedData = ${safeJson};
  // Deep-clone so mutations don't affect the seed
  window.__BUILDX_MOCK_DB__ = JSON.parse(JSON.stringify(seedData));
  window.__BUILDX_MOCK_DB_SEED__ = JSON.parse(JSON.stringify(seedData));
  window.__BUILDX_RESET_MOCK_DB__ = function() {
    window.__BUILDX_MOCK_DB__ = JSON.parse(JSON.stringify(window.__BUILDX_MOCK_DB_SEED__));
    window.parent.postMessage({ type: 'BUILDX_PREVIEW_CONSOLE', entry: { kind: 'log', args: '[MockDB] Database reset to seed data', ts: Date.now() } }, '*');
  };
})();`.trim();
}

/**
 * Returns a JS snippet that patches window.fetch inside the iframe to
 * intercept relative /api/... requests and return in-memory CRUD responses.
 * Non-matching or absolute URLs pass through to the native fetch.
 */
export function buildMockApiRouterScript(blueprint?: Partial<Blueprint> | null): string {
  // Collect endpoint → table mappings from blueprint
  const endpoints = blueprint?.endpoints ?? (blueprint as any)?.apiEndpoints ?? [];
  const schema = blueprint?.schema ?? [];

  // Build table-name set for resource guessing
  const tableNames: string[] = schema.map((t: any) =>
    t.name ?? t.table ?? t.entity ?? ''
  ).filter(Boolean);

  // Convert tableNames to a JSON-safe list for embedding in the script
  const safeTableNames = JSON.stringify(tableNames).replace(/</g, '\\u003c');
  const safeEndpoints = JSON.stringify(
    endpoints.map((e: any) => ({ method: (e.method ?? 'GET').toUpperCase(), path: e.path ?? '' }))
  ).replace(/</g, '\\u003c');

  return `
(function() {
  var MOCK_TABLE_NAMES = ${safeTableNames};
  var MOCK_ENDPOINTS = ${safeEndpoints};

  function guessResourceFromPath(path) {
    // Strip query string and trailing slashes
    var clean = path.split('?')[0].replace(/\\/+$/, '');
    var parts = clean.split('/').filter(Boolean);
    // /api/resource or /api/resource/:id
    if (parts.length >= 2 && parts[0] === 'api') {
      return { resource: parts[1], id: parts[2] };
    }
    return null;
  }

  function getTable(resource) {
    var db = window.__BUILDX_MOCK_DB__;
    if (!db) return null;
    // Exact match
    if (db[resource] !== undefined) return resource;
    // Try plural/singular variants
    var variants = [resource, resource + 's', resource.replace(/s$/, ''), resource.replace(/ies$/, 'y')];
    for (var i = 0; i < variants.length; i++) {
      if (db[variants[i]] !== undefined) return variants[i];
    }
    // Case-insensitive match
    var lower = resource.toLowerCase();
    var keys = Object.keys(db);
    for (var j = 0; j < keys.length; j++) {
      if (keys[j].toLowerCase() === lower || keys[j].toLowerCase() === lower + 's') return keys[j];
    }
    return null;
  }

  function emitNetLog(method, path, status, durationMs) {
    window.parent.postMessage({
      type: 'BUILDX_PREVIEW_CONSOLE',
      entry: { kind: 'net', args: method + ' ' + path + ' → ' + status + ' (' + durationMs + 'ms)', ts: Date.now() }
    }, '*');
  }

  function mockResponse(body, status) {
    return Promise.resolve(new Response(JSON.stringify(body), {
      status: status || 200,
      headers: { 'Content-Type': 'application/json' }
    }));
  }

  window.__BUILDX_NATIVE_FETCH__ = window.fetch;

  window.fetch = function(input, init) {
    var url = typeof input === 'string' ? input : (input instanceof Request ? input.url : String(input));
    var method = (init && init.method) ? init.method.toUpperCase() : (input instanceof Request ? (input.method || 'GET').toUpperCase() : 'GET');
    var t0 = Date.now();

    // Pass through absolute URLs or non-/api/ paths
    if (!url.startsWith('/api/') && !url.startsWith('api/')) {
      return window.__BUILDX_NATIVE_FETCH__.apply(this, arguments);
    }

    var parsed = guessResourceFromPath(url);
    if (!parsed) {
      return mockResponse({ error: 'Not found' }, 404);
    }

    var resource = parsed.resource;
    var id = parsed.id ? parseInt(parsed.id, 10) : null;

    // Auth routes
    if (resource === 'auth') {
      var subRoute = url.split('/')[3] || '';
      var authRes;
      if (subRoute === 'login' || subRoute === 'register') {
        authRes = { token: 'mock-jwt-token-' + Date.now(), user: { id: 1, email: 'user@example.com', name: 'Demo User' } };
      } else if (subRoute === 'me') {
        authRes = { id: 1, email: 'user@example.com', name: 'Demo User', role: 'admin' };
      } else {
        authRes = { message: 'ok' };
      }
      emitNetLog(method, url, 200, Date.now() - t0);
      return mockResponse(authRes, 200);
    }

    var tableName = getTable(resource);
    if (!tableName) {
      // Create an empty table on-the-fly
      if (!window.__BUILDX_MOCK_DB__) window.__BUILDX_MOCK_DB__ = {};
      window.__BUILDX_MOCK_DB__[resource] = [];
      tableName = resource;
    }

    var table = window.__BUILDX_MOCK_DB__[tableName];
    var status = 200;
    var body;

    try {
      if (method === 'GET') {
        if (id !== null) {
          var item = table.find(function(r) { return r.id === id; });
          body = item || null;
          status = item ? 200 : 404;
        } else {
          body = table;
        }
      } else if (method === 'POST') {
        var payload = {};
        try {
          if (init && init.body) payload = JSON.parse(init.body);
        } catch(e) {}
        var newId = table.length ? Math.max.apply(null, table.map(function(r) { return r.id || 0; })) + 1 : 1;
        var newRow = Object.assign({ id: newId }, payload);
        table.push(newRow);
        body = newRow;
        status = 201;
      } else if (method === 'PUT' || method === 'PATCH') {
        var idx = table.findIndex(function(r) { return r.id === id; });
        var patch = {};
        try {
          if (init && init.body) patch = JSON.parse(init.body);
        } catch(e) {}
        if (idx >= 0) {
          table[idx] = Object.assign({}, table[idx], patch, { id: id });
          body = table[idx];
        } else {
          body = { error: 'Not found' };
          status = 404;
        }
      } else if (method === 'DELETE') {
        var delIdx = table.findIndex(function(r) { return r.id === id; });
        if (delIdx >= 0) {
          table.splice(delIdx, 1);
          body = { deleted: true, id: id };
        } else {
          body = { error: 'Not found' };
          status = 404;
        }
      } else {
        body = { message: 'ok' };
      }
    } catch(routerErr) {
      body = { error: 'Mock router error: ' + routerErr.message };
      status = 500;
    }

    emitNetLog(method, url, status, Date.now() - t0);
    return mockResponse(body, status);
  };
})();`.trim();
}
