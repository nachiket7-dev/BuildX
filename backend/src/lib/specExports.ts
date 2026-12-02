import type { ApiEndpoint, Blueprint, SchemaColumn, SchemaTable } from './types';

function toSafeIdentifier(raw: string): string {
  const cleaned = String(raw || '')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_]+/g, '_')
    .replace(/^_+|_+$/g, '');
  return cleaned || 'item';
}

function normalizeOpenApiPath(rawPath: string): { path: string; pathParams: string[] } {
  const cleaned = rawPath.startsWith('/') ? rawPath : `/${rawPath}`;
  const pathParams: string[] = [];
  const normalized = cleaned.replace(/:([A-Za-z0-9_]+)/g, (_match, name: string) => {
    pathParams.push(name);
    return `{${name}}`;
  });
  for (const match of normalized.matchAll(/\{([A-Za-z0-9_]+)\}/g)) {
    if (!pathParams.includes(match[1])) {
      pathParams.push(match[1]);
    }
  }
  return { path: normalized, pathParams };
}

function sqlTypeToOpenApiProperty(col: SchemaColumn): Record<string, unknown> {
  const upper = (col.type || 'TEXT').toUpperCase();
  const prop: Record<string, unknown> = {};
  if (upper.includes('INT') || upper.includes('SERIAL')) {
    prop.type = 'integer';
  } else if (upper.includes('FLOAT') || upper.includes('DOUBLE') || upper.includes('DECIMAL') || upper.includes('NUMERIC') || upper.includes('REAL')) {
    prop.type = 'number';
  } else if (upper.includes('BOOL')) {
    prop.type = 'boolean';
  } else if (upper.includes('JSON')) {
    prop.type = 'object';
    prop.additionalProperties = true;
  } else if (upper.includes('UUID')) {
    prop.type = 'string';
    prop.format = 'uuid';
  } else if (upper.includes('TIMESTAMP') || upper.includes('DATETIME')) {
    prop.type = 'string';
    prop.format = 'date-time';
  } else if (upper.includes('DATE')) {
    prop.type = 'string';
    prop.format = 'date';
  } else {
    prop.type = 'string';
  }
  if (col.note) {
    prop.description = col.note;
  }
  return prop;
}

function buildSchemaComponent(table: SchemaTable): Record<string, unknown> {
  const properties: Record<string, unknown> = {};
  const required: string[] = [];

  for (const col of table.columns || []) {
    const colName = col.name.trim();
    if (!colName) continue;
    properties[colName] = sqlTypeToOpenApiProperty(col);
    const upper = (col.type || '').toUpperCase();
    if (upper.includes('NOT NULL') || upper.includes('PRIMARY KEY')) {
      required.push(colName);
    }
  }

  return {
    type: 'object',
    properties,
    ...(required.length > 0 ? { required } : {}),
  };
}

function matchTableForEndpoint(ep: ApiEndpoint, tables: SchemaTable[]): SchemaTable | undefined {
  const segments = (ep.path || '')
    .split('/')
    .map((s: string) => s.trim().toLowerCase())
    .filter((s: string) => s && s !== 'api' && !s.startsWith(':') && !s.startsWith('{'));
  const target = segments[segments.length - 1];
  if (!target) return undefined;
  return tables.find((t) => {
    const tn = t.table.toLowerCase();
    return tn === target || tn === `${target}s` || `${tn}s` === target;
  });
}

/** Generate a deterministic OpenAPI 3.0.3 JSON specification from blueprint schema and endpoints. */
export function generateOpenApiSpec(bp: Blueprint): string {
  const tables = bp.schema || [];
  const schemas: Record<string, unknown> = {};

  for (const table of tables) {
    schemas[toSafeIdentifier(table.table)] = buildSchemaComponent(table);
  }

  const paths: Record<string, Record<string, unknown>> = {};
  for (const ep of bp.endpoints || []) {
    const { path, pathParams } = normalizeOpenApiPath(ep.path || '/api/health');
    const method = (ep.method || 'GET').toLowerCase();
    if (!paths[path]) paths[path] = {};

    const matchedTable = matchTableForEndpoint(ep, tables);
    const schemaRef = matchedTable ? { $ref: `#/components/schemas/${toSafeIdentifier(matchedTable.table)}` } : { type: 'object' };

    const operation: Record<string, unknown> = {
      summary: ep.description || `${ep.method} ${path}`,
      ...(pathParams.length > 0
        ? {
            parameters: pathParams.map((name) => ({
              name,
              in: 'path',
              required: true,
              schema: { type: 'string' },
            })),
          }
        : {}),
      ...(ep.auth !== false ? { security: [{ bearerAuth: [] }] } : {}),
      responses: {
        '200': {
          description: ep.description || 'Success',
          content: { 'application/json': { schema: schemaRef } },
        },
        ...(ep.auth !== false ? { '401': { description: 'Unauthorized' } } : {}),
      },
    };

    if (['post', 'put', 'patch'].includes(method)) {
      operation.requestBody = {
        required: true,
        content: {
          'application/json': {
            schema: matchedTable
              ? schemaRef
              : {
                  type: 'object',
                  ...(ep.description ? { description: ep.description } : {}),
                },
          },
        },
      };
    }

    paths[path][method] = operation;
  }

  const doc = {
    openapi: '3.0.3',
    info: {
      title: bp.appName || 'Generated API',
      version: '1.0.0',
      description: bp.description || 'OpenAPI specification generated from BuildX blueprint data.',
    },
    servers: [{ url: '/api', description: 'Application API server' }],
    components: {
      securitySchemes: {
        bearerAuth: {
          type: 'http',
          scheme: 'bearer',
          bearerFormat: 'JWT',
        },
      },
      schemas,
    },
    paths,
  };

  return JSON.stringify(doc, null, 2) + '\n';
}

/** Generate an idempotent SQL initial migration from blueprint SQL or table schema definitions. */
export function generateSqlMigration(bp: Blueprint): string {
  const rawSql = (bp.code?.sql || '').trim();
  if (/\bCREATE\s+TABLE\b/i.test(rawSql)) {
    const header = `-- BuildX Initial SQL Migration for ${bp.appName || 'Application'}\n-- Source: blueprint schema & SQL specification\n\n`;
    return `${header}${rawSql.replace(/\s*$/, '\n')}`;
  }

  const tables = bp.schema || [];
  if (tables.length === 0) {
    return `-- BuildX Initial SQL Migration for ${bp.appName || 'Application'}\n-- No relational tables defined in this blueprint.\n`;
  }

  const statements: string[] = [
    `-- BuildX Initial SQL Migration for ${bp.appName || 'Application'}`,
    '-- Generated deterministically from blueprint table definitions',
    '',
    'BEGIN;',
    '',
  ];

  const indexes: string[] = [];

  for (const table of tables) {
    const tableName = toSafeIdentifier(table.table);
    const colLines: string[] = [];
    const hasId = (table.columns || []).some((c) => c.name.trim().toLowerCase() === 'id');
    if (!hasId) {
      colLines.push('  id UUID PRIMARY KEY DEFAULT gen_random_uuid()');
    }

    for (const col of table.columns || []) {
      const colName = toSafeIdentifier(col.name);
      const colType = (col.type || 'TEXT').trim();
      colLines.push(`  ${colName} ${colType}`);
      if (colName !== 'id' && colName.endsWith('_id')) {
        indexes.push(`CREATE INDEX IF NOT EXISTS idx_${tableName}_${colName} ON ${tableName} (${colName});`);
      }
    }

    statements.push(`CREATE TABLE IF NOT EXISTS ${tableName} (\n${colLines.join(',\n')}\n);`);
    statements.push('');
  }

  if (indexes.length > 0) {
    statements.push(...indexes, '');
  }

  statements.push('COMMIT;', '');
  return statements.join('\n');
}

/** Bundle OpenAPI, SQL migration, Prisma schema, and Postman collection artifacts included in exports. */
export function generatePrismaSchema(bp: Blueprint): string {
  const dbChoice = bp.stack?.db;
  const rawDb = (bp.architecture?.database || '').toLowerCase();
  const isMongo = dbChoice === 'mongo' || (!dbChoice && rawDb.includes('mongo'));
  const provider = isMongo ? 'mongodb' : 'postgresql';

  const lines: string[] = [
    `// Prisma schema generated by BuildX for ${bp.appName || 'Application'}`,
    '',
    'generator client {',
    '  provider = "prisma-client-js"',
    '}',
    '',
    'datasource db {',
    `  provider = "${provider}"`,
    '  url      = env("DATABASE_URL")',
    '}',
    '',
  ];

  const tables = bp.schema || [];
  for (const table of tables) {
    const modelName = toSafeIdentifier(table.table)
      .split('_')
      .filter(Boolean)
      .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
      .join('');
    lines.push(`model ${modelName || 'Model'} {`);

    const cols = table.columns || [];
    const hasId = cols.some((c) => c.name.trim().toLowerCase() === 'id');
    if (!hasId) {
      if (isMongo) {
        lines.push('  id String @id @default(auto()) @map("_id") @db.ObjectId');
      } else {
        lines.push('  id String @id @default(uuid())');
      }
    }

    for (const col of cols) {
      const colName = toSafeIdentifier(col.name);
      const upper = (col.type || 'TEXT').toUpperCase();
      let prismaType = 'String';
      if (upper.includes('INT') || upper.includes('SERIAL')) prismaType = 'Int';
      else if (upper.includes('FLOAT') || upper.includes('DOUBLE') || upper.includes('DECIMAL') || upper.includes('NUMERIC') || upper.includes('REAL')) prismaType = 'Float';
      else if (upper.includes('BOOL')) prismaType = 'Boolean';
      else if (upper.includes('TIMESTAMP') || upper.includes('DATE')) prismaType = 'DateTime';
      else if (upper.includes('JSON')) prismaType = 'Json';

      const modifiers: string[] = [];
      if (colName === 'id' || upper.includes('PRIMARY KEY')) {
        if (isMongo && colName === 'id') {
          modifiers.push('@id', '@default(auto())', '@map("_id")', '@db.ObjectId');
        } else {
          modifiers.push('@id', ...(prismaType === 'Int' ? ['@default(autoincrement())'] : ['@default(uuid())']));
        }
      } else {
        if (upper.includes('UNIQUE')) modifiers.push('@unique');
        if (colName === 'created_at' && prismaType === 'DateTime') modifiers.push('@default(now())');
        if (colName === 'updated_at' && prismaType === 'DateTime') modifiers.push('@updatedAt');
      }

      const nullable =
        colName !== 'id' &&
        !upper.includes('PRIMARY KEY') &&
        !upper.includes('NOT NULL') &&
        colName !== 'created_at' &&
        colName !== 'updated_at';
      lines.push(`  ${colName} ${prismaType}${nullable ? '?' : ''}${modifiers.length ? ` ${modifiers.join(' ')}` : ''}`);
    }

    lines.push('}', '');
  }

  return lines.join('\n');
}

/** Generate a Postman Collection v2.1 JSON file from blueprint endpoints. */
export function generatePostmanCollection(bp: Blueprint): string {
  const items = (bp.endpoints || []).map((ep) => {
    const rawPath = (ep.path || '/api/health').startsWith('/') ? ep.path : `/${ep.path}`;
    const postmanPath = rawPath.replace(/\{([A-Za-z0-9_]+)\}/g, ':$1');
    const pathParts = postmanPath.split('/').filter(Boolean);
    const variableDefs = pathParts
      .filter((p) => p.startsWith(':'))
      .map((p) => ({ key: p.slice(1), value: 'example-id' }));
    const method = (ep.method || 'GET').toUpperCase();
    const requiresAuth = ep.auth !== false;

    const matchedTable = matchTableForEndpoint(ep, bp.schema || []);
    const sampleBody: Record<string, unknown> = {};
    if (matchedTable) {
      for (const col of (matchedTable.columns || []).slice(0, 6)) {
        const name = col.name.trim();
        if (!name || name === 'id' || name === 'created_at' || name === 'updated_at') continue;
        const upper = (col.type || '').toUpperCase();
        sampleBody[name] = upper.includes('INT') || upper.includes('FLOAT') || upper.includes('NUMERIC')
          ? 1
          : upper.includes('BOOL')
            ? true
            : `sample_${name}`;
      }
    }

    return {
      name: ep.description || `${method} ${postmanPath}`,
      request: {
        method,
        ...(requiresAuth
          ? {
              auth: {
                type: 'bearer',
                bearer: [{ key: 'token', value: '{{token}}', type: 'string' }],
              },
            }
          : {}),
        header: [{ key: 'Content-Type', value: 'application/json', type: 'text' }],
        ...(['POST', 'PUT', 'PATCH'].includes(method)
          ? {
              body: {
                mode: 'raw',
                raw: JSON.stringify(sampleBody, null, 2),
                options: { raw: { language: 'json' } },
              },
            }
          : {}),
        url: {
          raw: `{{baseUrl}}${postmanPath}`,
          host: ['{{baseUrl}}'],
          path: pathParts,
          ...(variableDefs.length > 0 ? { variable: variableDefs } : {}),
        },
        description: ep.description || `${method} ${postmanPath}`,
      },
      response: [],
    };
  });

  const collection = {
    info: {
      name: `${bp.appName || 'BuildX API'} Collection`,
      description: bp.description || 'Postman collection generated from BuildX blueprint data.',
      schema: 'https://schema.getpostman.com/json/collection/v2.1.0/collection.json',
    },
    variable: [
      { key: 'baseUrl', value: 'http://localhost:3001' },
      { key: 'token', value: '' },
    ],
    item: items,
  };

  return JSON.stringify(collection, null, 2) + '\n';
}

export function generateSpecDocFiles(bp: Blueprint): Record<string, string> {
  return {
    'docs/openapi.json': generateOpenApiSpec(bp),
    'docs/postman_collection.json': generatePostmanCollection(bp),
    'backend/migrations/0001_init.sql': generateSqlMigration(bp),
    'prisma/schema.prisma': generatePrismaSchema(bp),
  };
}
