import dependencyVersions from './generatedDependencyVersions.json';
import { clerkSetting } from './codegen/accounts';
import { databaseSql } from './codegen/schemaSql';
import { toCamelCase, toKebabCase, toPascalCase } from './codegen/words';
import type { AppPlan } from './codegen/appPlan';
import type { Blueprint } from './types';
import { generateAgentExportFiles, type BlueprintExportMeta } from './agentExports';
import { generateSpecDocFiles } from './specExports';

/** Who signs people in. An app that needs no accounts has null. */
type Accounts = AppPlan['accounts'];

// ─── Helpers ───────────────────────────────────────────────

function escHtmlText(str: string): string {
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

// ─── File generators ───────────────────────────────────────

function generateRootPackageJson(bp: Blueprint): string {
  const name = toKebabCase(bp.appName);
  return JSON.stringify(
    {
      name,
      version: '0.1.0',
      private: true,
      description: bp.description,
      scripts: {
        'dev:backend': 'cd backend && npm run dev',
        'dev:frontend': 'cd frontend && npm run dev',
        dev: 'concurrently "npm run dev:backend" "npm run dev:frontend"',
        build: 'cd backend && npm run build && cd ../frontend && npm run build',
        typecheck: 'cd backend && npm run typecheck && cd ../frontend && npm run typecheck',
        test: 'cd backend && npm test && cd ../frontend && npm test',
        install: 'cd backend && npm install && cd ../frontend && npm install',
      },
      devDependencies: {
        concurrently: '^8.2.2',
      },
    },
    null,
    2
  );
}

function generateBackendPackageJson(bp: Blueprint, accounts: Accounts): string {
  const name = toKebabCase(bp.appName) + '-backend';
  const isMongo = bp.architecture.database.toLowerCase().includes('mongo');
  const isFastify = bp.architecture.backend.toLowerCase().includes('fastify');

  const dependencies: Record<string, string> = {
    dotenv: '^16.3.1',
    zod: '^3.22.4',
  };
  
  const devDependencies: Record<string, string> = {
    '@types/node': '^20.10.0',
    'ts-node-dev': '^2.0.0',
    typescript: '^5.3.2',
  };

  if (isFastify) {
    dependencies['fastify'] = '^4.25.0';
    dependencies['@fastify/cors'] = '^9.0.0';
    dependencies['@fastify/helmet'] = '^11.1.1';
  } else {
    dependencies['express'] = '^4.18.2';
    dependencies['cors'] = '^2.8.5';
    dependencies['helmet'] = '^7.1.0';
    devDependencies['@types/express'] = '^4.17.21';
    devDependencies['@types/cors'] = '^2.8.17';
  }

  if (isMongo) {
    dependencies['mongoose'] = '^9.0.0';
  } else {
    dependencies['pg'] = '^8.20.0';
    devDependencies['@types/pg'] = '^8.20.0';
  }

  if (accounts === 'clerk') {
    dependencies['@clerk/backend'] = '^2.0.0';
  } else if (accounts === 'nextauth') {
    dependencies['next-auth'] = '^4.24.5';
  } else if (accounts) {
    dependencies['jsonwebtoken'] = '^9.0.2';
    devDependencies['@types/jsonwebtoken'] = '^9.0.5';
  }

  return JSON.stringify(
    {
      name,
      version: '0.1.0',
      private: true,
      scripts: {
        dev: 'ts-node-dev --respawn --transpile-only src/index.ts',
        build: 'tsc',
        typecheck: 'tsc --noEmit',
        test: 'tsc --noEmit',
        start: 'node dist/index.js',
      },
      dependencies: Object.fromEntries(Object.entries(dependencies).map(([name, version]) => [name, (dependencyVersions as Record<string,string>)[name] || version])),
      devDependencies: Object.fromEntries(Object.entries(devDependencies).map(([name, version]) => [name, (dependencyVersions as Record<string,string>)[name] || version])),
      overrides: { qs: '^6.16.0' },
    },
    null,
    2
  );
}

function generateBackendTsconfig(): string {
  return JSON.stringify(
    {
      compilerOptions: {
        target: 'ES2020',
        module: 'commonjs',
        lib: ['ES2020'],
        outDir: './dist',
        rootDir: './src',
        strict: true,
        esModuleInterop: true,
        skipLibCheck: true,
        forceConsistentCasingInFileNames: true,
        resolveJsonModule: true,
        sourceMap: true,
      },
      include: ['src/**/*'],
      exclude: ['node_modules', 'dist'],
    },
    null,
    2
  );
}

function generateBackendIndex(bp: Blueprint): string {
  const safeAppNameLiteral = JSON.stringify(`${bp.appName} API running on http://localhost:`);
  const isFastify = bp.architecture.backend.toLowerCase().includes('fastify');
  if (isFastify) {
    return `import 'dotenv/config';
import app from './app';

const PORT = parseInt(process.env.PORT || '3001', 10);

app.listen({ port: PORT, host: '0.0.0.0' })
  .then(() => console.log('\\n⚡ ' + ${safeAppNameLiteral} + PORT + '\\n'))
  .catch((error) => {
    console.error(error);
    process.exit(1);
  });
`;
  }

  return `import 'dotenv/config';
import app from './app';

const PORT = parseInt(process.env.PORT || '3001', 10);

app.listen(PORT, () => {
  console.log('\\n⚡ ' + ${safeAppNameLiteral} + PORT);
  console.log(\`   ENV: \${process.env.NODE_ENV || 'development'}\\n\`);
});
`;
}

function generateFrontendPackageJson(bp: Blueprint, accounts: Accounts): string {
  const name = toKebabCase(bp.appName) + '-frontend';
  const isNext = bp.architecture.frontend.toLowerCase().includes('next');

  const dependencies: Record<string, string> = {
    react: '^18.2.0',
    'react-dom': '^18.2.0',
    'lucide-react': '^0.300.0',
  };

  const devDependencies: Record<string, string> = {
    '@types/node': '^20.10.0',
    '@types/react': '^18.2.43',
    '@types/react-dom': '^18.2.17',
    autoprefixer: '^10.4.16',
    postcss: '^8.4.32',
    tailwindcss: '^3.3.6',
    typescript: '^5.3.2',
  };

  if (isNext) {
    dependencies['next'] = '^14.1.0';
  } else {
    dependencies['react-router-dom'] = '^7.18.2';
    devDependencies['@vitejs/plugin-react'] = '^4.2.1';
    devDependencies['vite'] = '^5.0.8';
  }

  if (accounts === 'clerk') dependencies['@clerk/react'] = '^6.0.0';
  if (accounts === 'nextauth') dependencies['next-auth'] = '^4.24.5';

  return JSON.stringify(
    {
      name,
      version: '0.1.0',
      private: true,
      type: isNext ? undefined : 'module',
      scripts: isNext
        ? {
            dev: 'next dev',
            build: 'next build --webpack',
            typecheck: 'tsc --noEmit',
            test: 'tsc --noEmit',
            start: 'next start',
          }
        : {
            dev: 'vite',
            build: 'tsc && vite build',
            typecheck: 'tsc --noEmit',
            test: 'tsc --noEmit',
            preview: 'vite preview',
          },
      dependencies: Object.fromEntries(Object.entries(dependencies).map(([name, version]) => [name, (dependencyVersions as Record<string,string>)[name] || version])),
      devDependencies: Object.fromEntries(Object.entries(devDependencies).map(([name, version]) => [name, (dependencyVersions as Record<string,string>)[name] || version])),
      overrides: { qs: '^6.16.0', ...(devDependencies.postcss ? { postcss: '$postcss', rolldown: '1.6.0' } : {}) },
    },
    null,
    2
  );
}

function generatePostcssConfig(isNext: boolean): string {
  const config = `{ plugins: { tailwindcss: {}, autoprefixer: {} } }`;
  return isNext ? `module.exports = ${config};\n` : `export default ${config};\n`;
}

const MAIN = `import React from 'react';
import ReactDOM from 'react-dom/client';
import App from './App';
import './index.css';

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>
);
`;

const indexHtml = (title: string) => `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>${escHtmlText(title)}</title>
</head>
<body>
  <div id="root"></div>
  <script type="module" src="/src/main.tsx"></script>
</body>
</html>
`;

/** The database while developing. The server itself runs with `npm run dev` and finds it under this address. */
function localDatabase(bp: Blueprint) {
  const name = toKebabCase(bp.appName).replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '') || 'app';
  return bp.architecture.database.toLowerCase().includes('mongo')
    ? { name, isMongo: true, url: `mongodb://admin:admin_password@localhost:27017/${name}_dev?authSource=admin` }
    : { name, isMongo: false, url: `postgresql://${name}:${name}_secret@localhost:5432/${name}_dev` };
}

function generateDockerCompose(bp: Blueprint): string {
  const { name, isMongo } = localDatabase(bp);
  // Only this computer can reach the database, because its password is written here.
  return isMongo ? `services:
  db:
    image: mongo:6.0
    environment:
      MONGO_INITDB_ROOT_USERNAME: admin
      MONGO_INITDB_ROOT_PASSWORD: admin_password
      MONGO_INITDB_DATABASE: ${name}_dev
    ports:
      - "127.0.0.1:27017:27017"
    volumes:
      - mongodata:/data/db

volumes:
  mongodata:
` : `services:
  db:
    image: postgres:15-alpine
    environment:
      POSTGRES_USER: "${name}"
      POSTGRES_PASSWORD: "${name}_secret"
      POSTGRES_DB: "${name}_dev"
    ports:
      - "127.0.0.1:5432:5432"
    volumes:
      - pgdata:/var/lib/postgresql/data

volumes:
  pgdata:
`;
}

/** Where the website runs while developing. */
const localWebsite = (bp: Blueprint) => `http://localhost:${bp.architecture.frontend.toLowerCase().includes('next') ? 3000 : 5173}`;

/** The settings that the sign-in of this app needs in its two halves, and what to enter for them. */
function signInSettings(bp: Blueprint, accounts: Accounts): { server: string[]; website: string[]; help: string } {
  const isNext = bp.architecture.frontend.toLowerCase().includes('next');
  if (!accounts) return { server: [], website: [], help: '' };
  if (accounts === 'clerk') {
    return {
      server: ['CLERK_SECRET_KEY=', `AUTHORIZED_PARTIES=${localWebsite(bp)}`],
      website: [`${clerkSetting(isNext)}=`],
      help: `People sign in with [Clerk](https://clerk.com). Create an application there and copy its two keys: the secret key belongs in \`backend/.env\` as \`CLERK_SECRET_KEY\`, and the publishable key in \`frontend/.env\` as \`${clerkSetting(isNext)}\`. When you publish the app, enter the address of the website as \`AUTHORIZED_PARTIES\`.`,
    };
  }
  const random = 'a random text of at least 32 characters. `openssl rand -hex 32` prints one.';
  if (accounts === 'nextauth') {
    return {
      server: ['NEXTAUTH_SECRET='],
      website: ['NEXTAUTH_SECRET=', `NEXTAUTH_URL=${localWebsite(bp)}`, 'API_URL=http://localhost:3001'],
      help: `Set \`NEXTAUTH_SECRET\` to ${random} It has to be the same in both files. People sign in with email and password. For other ways, such as Google or GitHub, add them to the providers in \`frontend/src/app/api/auth/[...nextauth]/route.ts\`. When you publish the app, enter the address of the website as \`NEXTAUTH_URL\` and the address of the server as \`API_URL\`.`,
    };
  }
  const instead = /next-?auth|auth\.js/i.test(bp.architecture.auth) ? ' NextAuth only works with Next.js, so this app signs people in itself, with email and password.' : '';
  return { server: ['JWT_SECRET=', 'JWT_ISSUER=buildx-app', 'JWT_AUDIENCE=buildx-api'], website: [], help: `Set \`JWT_SECRET\` to ${random}${instead}` };
}

function generateReadme(bp: Blueprint, accounts: Accounts): string {
  const { isMongo } = localDatabase(bp);
  const settings = signInSettings(bp, accounts);

  const schemaHeader = isMongo ? 'Field' : 'Column';
  const dbSchemaSection = bp.schema.map((t) => `### ${t.table}
| ${schemaHeader} | Type |
|---|---|
${t.columns.map((c) => `| ${c.name} | ${c.type} |`).join('\n')}`).join('\n\n');

  return `# ${bp.appName}

${bp.description}

**Target Users:** ${bp.targetUsers}
**Complexity:** ${bp.complexity}

> Generated by [BuildX](https://my-buildx.vercel.app) — AI-powered app blueprint generator.

## Tech Stack

| Layer | Technology |
|---|---|
| Frontend | ${bp.architecture.frontend} |
| Backend | ${bp.architecture.backend} |
| Database | ${bp.architecture.database} |
${accounts ? `| Auth | ${bp.architecture.auth} |\n` : ''}| Hosting | ${bp.architecture.hosting} |

## Getting Started

### Prerequisites
- Node.js 20+
- Docker for the database, or ${isMongo ? 'MongoDB 6+' : 'PostgreSQL 15+'} of your own

### Start the app

1. **Install the packages** of both parts from the main folder:
\`\`\`bash
npm install
\`\`\`

2. **Enter your settings:**
\`\`\`bash
cp backend/.env.example backend/.env
${settings.website.length ? 'cp frontend/.env.example frontend/.env\n' : ''}\`\`\`
${settings.help && `${settings.help}\n\n`}\`DATABASE_URL\` already fits the database of the next step. If you have your own, enter its address.

3. **Start the database:**
\`\`\`bash
docker compose up -d
\`\`\`

4. **Start the app:**
\`\`\`bash
npm run dev
\`\`\`

Backend: http://localhost:3001
Frontend: ${localWebsite(bp)}

## API Endpoints

| Method | Path | Description | Auth |
|---|---|---|---|
${bp.endpoints.map((ep) => `| ${ep.method} | \`${ep.path}\` | ${ep.description} | ${ep.auth ? '✅' : '—'} |`).join('\n')}

## Database Schema

The app creates ${isMongo ? 'one collection, `buildxrecords`' : 'one table, `buildx_records`'}, by itself and keeps all of its rows there. \`${isMongo ? 'backend/schema.js' : 'backend/schema.sql'}\` has what follows as ${isMongo ? 'Mongoose models' : 'SQL'}, in case you want to give every kind of row its own.

${dbSchemaSection}

## Screens

${bp.screens.map((s) => `- **${s.icon} ${s.name}** — ${s.components}`).join('\n')}

## Effort Estimation

- **Timeline:** ${bp.effort.time}
- **Complexity:** ${bp.effort.complexity}
- **Cost:** ${bp.effort.cost}
- **Team:** ${bp.effort.team}

---

*This project was scaffolded by BuildX AI Architect.*
`;
}

function generateEnvExample(bp: Blueprint, accounts: Accounts): string {
  const { server } = signInSettings(bp, accounts);
  return `# Database
DATABASE_URL=${localDatabase(bp).url}
${server.length ? `\n# Sign-in\n${server.join('\n')}\n` : ''}
# Server
PORT=3001
NODE_ENV=development
`;
}

/** The settings of the website, if it has any that somebody has to enter. */
function websiteSettings(bp: Blueprint, accounts: Accounts): Record<string, string> {
  const { website } = signInSettings(bp, accounts);
  return website.length ? { 'frontend/.env.example': `# Sign-in\n${website.join('\n')}\n` } : {};
}

function generateGitignore(): string {
  return `node_modules/
dist/
.next/
.env
.env.local
*.log
.DS_Store
`;
}

// ─── Main export ───────────────────────────────────────────

/** Map SQL column types to Mongoose schema types */
function sqlTypeToMongoose(sqlType: string): string {
  const t = sqlType.toUpperCase();
  if (t.includes('INT') || t.includes('SERIAL') || t.includes('FLOAT') ||
      t.includes('DOUBLE') || t.includes('DECIMAL') || t.includes('NUMERIC')) return 'Number';
  if (t.includes('BOOL')) return 'Boolean';
  if (t.includes('TIMESTAMP') || t.includes('DATE')) return 'Date';
  if (t.includes('JSON')) return 'Object';
  return 'String';
}

/**
 * Generate Mongoose model definitions from the blueprint schema.
 * Used for MongoDB projects so `schema.js` is never empty even when the
 * AI refinement left `code.sql` blank or still containing raw SQL.
 */
function generateMongooseSchema(bp: Blueprint): string {
  let out = `// Mongoose models generated by BuildX\nconst mongoose = require('mongoose');\nconst { Schema } = mongoose;\n`;

  for (const table of bp.schema) {
    const modelName = toPascalCase(table.table);
    out += `\nconst ${toCamelCase(table.table)}Schema = new Schema({\n`;
    const fields = table.columns
      .filter((col) => col.name.toLowerCase() !== 'id' && col.name.toLowerCase() !== '_id')
      .map((col) => {
        const fieldName = toCamelCase(col.name);
        const mType = sqlTypeToMongoose(col.type);
        const required = col.type.toUpperCase().includes('NOT NULL');
        const unique = col.type.toUpperCase().includes('UNIQUE');
        const opts: string[] = [`type: ${mType}`];
        if (required) opts.push('required: true');
        if (unique) opts.push('unique: true');
        return `  ${fieldName}: { ${opts.join(', ')} }`;
      });
    out += fields.join(',\n');
    out += `\n}, { timestamps: true });\n`;
    out += `const ${modelName} = mongoose.model('${modelName}', ${toCamelCase(table.table)}Schema);\n`;
  }

  const exportNames = bp.schema.map((t) => toPascalCase(t.table));
  out += `\nmodule.exports = { ${exportNames.join(', ')} };\n`;
  return out;
}

/** Detect whether a string looks like raw SQL (vs Mongoose/JS), or like the comment that stands in for it. */
function looksLikeSql(code: string): boolean {
  return /^\s*--|\bCREATE\s+TABLE\b|\bALTER\s+TABLE\b|\bINSERT\s+INTO\b/i.test(code);
}

/**
 * The files around an app: settings, packages, database, and the texts for people and AI tools.
 * What runs is written by codegen/appFiles.ts and codegen/serverFiles.ts.
 */
export function projectFiles(bp: Blueprint, accounts: Accounts, meta?: BlueprintExportMeta): Record<string, string> {
  const isMongo = bp.architecture.database.toLowerCase().includes('mongo');
  const isNext = bp.architecture.frontend.toLowerCase().includes('next');
  const code = (bp.code.sql || '').trim();
  const compilerOptions = {
    target: 'ES2020', lib: ['DOM', 'DOM.Iterable', 'ES2020'], module: 'ESNext', moduleResolution: 'Bundler', jsx: isNext ? 'preserve' : 'react-jsx',
    strict: true, esModuleInterop: true, skipLibCheck: true, resolveJsonModule: true, noEmit: true,
    ...(isNext ? { plugins: [{ name: 'next' }] } : { types: ['vite/client'] }),
  };
  return {
    'package.json': generateRootPackageJson(bp),
    'docker-compose.yml': generateDockerCompose(bp),
    'README.md': generateReadme(bp, accounts),
    '.gitignore': generateGitignore(),
    ...generateAgentExportFiles(bp, meta),
    ...generateSpecDocFiles(bp),
    'backend/package.json': generateBackendPackageJson(bp, accounts),
    'backend/tsconfig.json': generateBackendTsconfig(),
    'backend/.env.example': generateEnvExample(bp, accounts),
    'backend/src/index.ts': generateBackendIndex(bp),
    ...(isMongo
      ? { 'backend/schema.js': code && !looksLikeSql(code) ? code : generateMongooseSchema(bp) }
      : { 'backend/schema.sql': databaseSql(bp) }),
    'frontend/package.json': generateFrontendPackageJson(bp, accounts),
    ...websiteSettings(bp, accounts),
    'frontend/tsconfig.json': JSON.stringify({ compilerOptions, include: ['src', ...(isNext ? ['next-env.d.ts', '.next/types/**/*.ts'] : [])] }, null, 2),
    [`frontend/postcss.config.${isNext ? 'cjs' : 'js'}`]: generatePostcssConfig(isNext),
    ...(isNext
      ? { 'frontend/next-env.d.ts': '/// <reference types="next" />\n/// <reference types="next/image-types/global" />\n' }
      : { 'frontend/src/main.tsx': MAIN, 'frontend/index.html': indexHtml(bp.appName) }),
  };
}
