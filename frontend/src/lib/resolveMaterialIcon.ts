export interface ResolvedMaterialIcon {
  defKey: string;
  svgName: string;
  src: string;
}

interface MaterialIconDataShape {
  defaultFile: string;
  defaultFolder: string;
  defaultFolderExpanded: string;
  aliases: Record<string, string>;
  validDefs: readonly string[];
  fileNames: Record<string, string>;
  fileExtensions: Record<string, string>;
  folderNames: Record<string, string>;
  folderOpenDiff: Record<string, string>;
}

// Compact synchronous subset (~2 KB) for common web/Node project paths so initial
// bundles (CommandPalette, Shell) do not eagerly ship the 289 KB full icon map.
const CORE_ICON_DATA: MaterialIconDataShape = {
  defaultFile: 'file',
  defaultFolder: 'folder',
  defaultFolderExpanded: 'folder-open',
  aliases: {},
  validDefs: [
    'folder',
    'folder-open',
    'folder-src',
    'folder-src-open',
    'folder-components',
    'folder-components-open',
    'folder-lib',
    'folder-lib-open',
    'folder-routes',
    'folder-routes-open',
    'folder-views',
    'folder-views-open',
    'folder-app',
    'folder-app-open',
    'folder-public',
    'folder-public-open',
    'folder-test',
    'folder-test-open',
    'folder-docs',
    'folder-docs-open',
    'folder-server',
    'folder-server-open',
    'folder-client',
    'folder-client-open',
    'folder-migrations',
    'folder-migrations-open',
    'folder-hook',
    'folder-hook-open',
    'folder-utils',
    'folder-utils-open',
    'folder-css',
    'folder-css-open',
  ],
  fileNames: {
    'package.json': 'nodejs',
    'tsconfig.json': 'tsconfig',
    'vite.config.ts': 'vite',
    'vite.config.js': 'vite',
    'vite.config.mts': 'vite',
    '.gitignore': 'git',
    '.env': 'tune',
    dockerfile: 'docker',
    Dockerfile: 'docker',
    'readme.md': 'readme',
    'README.md': 'readme',
    'AGENTS.md': 'markdown',
    'tasks.md': 'markdown',
  },
  fileExtensions: {
    ts: 'typescript',
    tsx: 'react_ts',
    'test.ts': 'test-ts',
    'test.tsx': 'test-jsx',
    'spec.ts': 'test-ts',
    'spec.tsx': 'test-jsx',
    'd.ts': 'typescript-def',
    js: 'javascript',
    jsx: 'react',
    mjs: 'javascript',
    cjs: 'javascript',
    json: 'json',
    md: 'markdown',
    mdc: 'markdown',
    sql: 'database',
    prisma: 'prisma',
    css: 'css',
    html: 'html',
    yml: 'yaml',
    yaml: 'yaml',
    sh: 'console',
    py: 'python',
    svg: 'svg',
    png: 'image',
    env: 'tune',
    txt: 'document',
  },
  folderNames: {
    src: 'folder-src',
    components: 'folder-components',
    lib: 'folder-lib',
    routes: 'folder-routes',
    pages: 'folder-views',
    app: 'folder-app',
    public: 'folder-public',
    test: 'folder-test',
    tests: 'folder-test',
    docs: 'folder-docs',
    backend: 'folder-server',
    frontend: 'folder-client',
    migrations: 'folder-migrations',
    hooks: 'folder-hook',
    utils: 'folder-utils',
    styles: 'folder-css',
  },
  folderOpenDiff: {},
};

let activeIconData: MaterialIconDataShape = CORE_ICON_DATA;
let activeValidDefs = new Set<string>(CORE_ICON_DATA.validDefs);
let fullMapPromise: Promise<void> | null = null;
const listeners = new Set<() => void>();

export function loadMaterialIconMap(): Promise<void> {
  if (activeIconData !== CORE_ICON_DATA) return Promise.resolve();
  if (!fullMapPromise) {
    fullMapPromise = import('./materialIconMap')
      .then((mod) => {
        if (mod?.MATERIAL_ICON_DATA) {
          activeIconData = mod.MATERIAL_ICON_DATA as MaterialIconDataShape;
          activeValidDefs = new Set<string>(activeIconData.validDefs);
          listeners.forEach((cb) => cb());
        }
      })
      .catch(() => {
        // Keep CORE_ICON_DATA fallback if dynamic chunk fails
      });
  }
  return fullMapPromise;
}

export function subscribeMaterialIconMapLoaded(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

function toResult(defKey: string): ResolvedMaterialIcon {
  const svgName = activeIconData.aliases[defKey] ?? defKey;
  return {
    defKey,
    svgName,
    src: `/material-icons/${svgName}.svg`,
  };
}

/**
 * Resolve a file or folder path to its VS Code Material Icon Theme asset.
 */
export function resolveMaterialIcon(
  name: string,
  options: { isFolder?: boolean; isOpen?: boolean } = {},
): ResolvedMaterialIcon {
  const base = (name || '').trim().split('/').filter(Boolean).pop() || '';
  const lower = base.toLowerCase();
  const { isFolder = false, isOpen = false } = options;

  if (isFolder) {
    const baseDef =
      activeIconData.folderNames[base] ||
      activeIconData.folderNames[lower] ||
      activeIconData.defaultFolder;

    if (isOpen) {
      const explicitOpen =
        activeIconData.folderOpenDiff[base] ||
        activeIconData.folderOpenDiff[lower];
      if (explicitOpen && activeValidDefs.has(explicitOpen)) {
        return toResult(explicitOpen);
      }
      const openCandidate = `${baseDef}-open`;
      if (activeValidDefs.has(openCandidate)) {
        return toResult(openCandidate);
      }
      return toResult(activeIconData.defaultFolderExpanded);
    }

    return toResult(baseDef);
  }

  // Exact filename match first (e.g. package.json, tsconfig.json, .env, Dockerfile)
  const exactMatch =
    activeIconData.fileNames[base] || activeIconData.fileNames[lower];
  if (exactMatch) {
    return toResult(exactMatch);
  }

  // Fallback for env variants such as .env.staging or .env.production.local
  if (lower.startsWith('.env.') && activeIconData.fileNames['.env']) {
    return toResult(activeIconData.fileNames['.env']);
  }

  // Compound & simple extensions from longest suffix to shortest (e.g. test.tsx -> tsx)
  const parts = lower.split('.');
  for (let i = 1; i < parts.length; i += 1) {
    const extCandidate = parts.slice(i).join('.');
    const extMatch = activeIconData.fileExtensions[extCandidate];
    if (extMatch) {
      return toResult(extMatch);
    }
  }

  // Handle single-segment case-sensitive or lowercased names without dots (rare)
  if (lower.includes('.')) {
    const dotLast = lower.slice(lower.lastIndexOf('.') + 1);
    const tailMatch = activeIconData.fileExtensions[dotLast];
    if (tailMatch) return toResult(tailMatch);
  }

  return toResult(activeIconData.defaultFile);
}
