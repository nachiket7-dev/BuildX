import { useEffect, useRef, useState, useMemo } from 'react';
import { Loader2 } from '../ui/icons';
import type { RuntimeErrorPayload } from '../../context/VFSContext';
import { BUILTIN_ICON_PATHS } from './lucideIconPaths';
import { buildMockDbSeed, buildMockApiRouterScript } from './previewMockRouter';
import type { Blueprint } from '../../lib/types';

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export interface ConsoleEntry {
  kind: 'log' | 'info' | 'warn' | 'error' | 'net';
  args: string;
  ts: number;
}

interface BuildXLiveEngineProps {
  files: Record<string, string>;
  appName?: string;
  onErrorStateChange?: (error: RuntimeErrorPayload | null) => void;
  onConsoleMessage?: (entry: ConsoleEntry) => void;
  blueprint?: Partial<Blueprint> | null;
  isInspecting?: boolean;
  isVisible?: boolean;
  resetMockDbNonce?: number;
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function normalizePreviewFiles(files: Record<string, string>): Record<string, string> {
  const map: Record<string, string> = {};
  for (const [rawPath, content] of Object.entries(files || {})) {
    if (
      rawPath === 'preview.html' ||
      rawPath.endsWith('.sql') ||
      rawPath.endsWith('.prisma') ||
      rawPath.endsWith('.md') ||
      rawPath.startsWith('backend/')
    ) {
      continue;
    }
    const cleanPath = rawPath.startsWith('frontend/')
      ? rawPath.replace('frontend/', '')
      : rawPath.startsWith('/')
        ? rawPath.slice(1)
        : rawPath;
    map[cleanPath] = content;
    if (cleanPath.startsWith('src/')) {
      map[cleanPath.replace('src/', '')] = content;
    }
  }
  return map;
}

export function resolveEntryFile(files: Record<string, string>): string | undefined {
  const keys = Object.keys(files);
  const preferred = [
    'src/App.tsx',
    'App.tsx',
    'src/App.jsx',
    'App.jsx',
    'src/app/page.tsx',
    'app/page.tsx',
    'src/app/page.jsx',
    'app/page.jsx',
  ];
  for (const candidate of preferred) {
    if (files[candidate]) return candidate;
  }
  const appMatch = keys.find((k) => /(?:^|\/)App\.(?:tsx|jsx)$/.test(k));
  if (appMatch) return appMatch;
  const pageMatch = keys.find((k) => /(?:^|\/)app\/page\.(?:tsx|jsx)$/.test(k));
  if (pageMatch) return pageMatch;
  return keys.find(
    (k) =>
      /\.(?:tsx|jsx)$/.test(k) &&
      !/(?:^|\/)(?:index|main|layout|_app|_document)\.(?:tsx|jsx)$/.test(k),
  );
}

const LIGHT_SURFACE_RE =
  /\bbg-(?:white|stone-50|stone-100|neutral-50|neutral-100|slate-50|slate-100|zinc-50|zinc-100|gray-50|gray-100|amber-50)(?![/\w-])/;
const DARK_SURFACE_RE =
  /\bbg-(?:zinc-950|zinc-900|slate-950|slate-900|neutral-950|neutral-900|gray-950|gray-900|stone-950|stone-900|black|\[#09090b\]|\[#0A0A0B\]|\[#090a0f\])(?![/\w-])/;

export function detectPreviewLightTheme(files: Record<string, string>): boolean {
  const entryKey = resolveEntryFile(files);
  const targetSource = entryKey ? files[entryKey] : Object.values(files).join('\n');
  if (!targetSource) return false;
  const rootMatch = targetSource.match(/return\s*\(\s*<[^>]+className=(?:"([^"]*)"|'([^']*)'|\{`([^`]*)`\})/);
  const rootClasses = rootMatch ? rootMatch[1] || rootMatch[2] || rootMatch[3] || '' : '';
  if (rootClasses) {
    if (DARK_SURFACE_RE.test(rootClasses)) return false;
    if (LIGHT_SURFACE_RE.test(rootClasses)) return true;
  }
  const hasLight = LIGHT_SURFACE_RE.test(targetSource);
  const hasDark = DARK_SURFACE_RE.test(targetSource);
  return hasLight && !hasDark;
}

/**
 * Extract theme.extend from tailwind.config.* in the VFS.
 * Returns a JSON-safe object literal string for injection into tailwind.config.
 */
export function extractTailwindExtend(files: Record<string, string>): string {
  const configCandidates = ['tailwind.config.js', 'tailwind.config.cjs', 'tailwind.config.ts', 'tailwind.config.mjs'];
  for (const candidate of configCandidates) {
    const src = files[candidate];
    if (!src) continue;
    const keyMatch = src.match(/\bextend\s*:\s*\{/);
    if (!keyMatch || keyMatch.index === undefined) continue;

    const startIdx = src.indexOf('{', keyMatch.index);
    let depth = 0;
    let inString: string | null = null;
    let endIdx = -1;

    for (let i = startIdx; i < src.length; i++) {
      const ch = src[i];
      if (inString) {
        if (ch === '\\') { i++; continue; }
        if (ch === inString) inString = null;
        continue;
      }
      if (ch === "'" || ch === '"' || ch === '`') {
        inString = ch;
        continue;
      }
      if (ch === '{') depth++;
      else if (ch === '}') {
        depth--;
        if (depth === 0) {
          endIdx = i;
          break;
        }
      }
    }

    if (endIdx > startIdx) {
      try {
        const raw = src.slice(startIdx, endIdx + 1).replace(/,\s*([\]}])/g, '$1');
        const extendObj = new Function(`"use strict"; return (${raw})`)();
        return JSON.stringify(extendObj);
      } catch {
        // Fall through to default
      }
    }
  }
  // Default brand colours
  return JSON.stringify({ colors: { brand: { 500: '#7C7CF4', 600: '#6464E8' } } });
}

// ---------------------------------------------------------------------------
// Main srcDoc builder
// ---------------------------------------------------------------------------

export function buildLivePreviewSrcDoc(
  normalizedFiles: Record<string, string>,
  appName = 'BuildX App',
  isLightTheme = false,
  optionsOrLegacyBool?: boolean | { blueprint?: Partial<Blueprint> | null; runtimeOrigin?: string },
): string {
  // Handle legacy 4-arg call: buildLivePreviewSrcDoc(files, name, isLight, false)
  const options = typeof optionsOrLegacyBool === 'object' && optionsOrLegacyBool !== null
    ? optionsOrLegacyBool
    : {};
  const blueprint = (options as any).blueprint ?? null;
  const runtimeOrigin = (options as any).runtimeOrigin ?? '';

  const safeJsonFiles = JSON.stringify(normalizedFiles).replace(/</g, '\\u003c');
  const safeTitle = escapeHtml(appName);
  const tailwindExtend = extractTailwindExtend(normalizedFiles);
  const mockDbSeedScript = buildMockDbSeed(blueprint);
  const mockRouterScript = buildMockApiRouterScript(blueprint);
  const iconPathsJson = JSON.stringify(BUILTIN_ICON_PATHS);

  return `<!DOCTYPE html>
<html lang="en"${isLightTheme ? '' : ' class="dark"'}>
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>${safeTitle}</title>

  <!-- Storage & environment shims: sandboxed opaque origin cannot access localStorage -->
  <script>
    (function () {
      function memoryStorage() {
        var data = {};
        return {
          getItem: function (k) { var s = String(k); return Object.prototype.hasOwnProperty.call(data, s) ? data[s] : null; },
          setItem: function (k, v) { data[String(k)] = String(v); },
          removeItem: function (k) { delete data[String(k)]; },
          clear: function () { data = {}; },
          key: function (i) { var ks = Object.keys(data); return i < ks.length ? ks[i] : null; },
          get length() { return Object.keys(data).length; }
        };
      }
      ['localStorage', 'sessionStorage'].forEach(function (name) {
        var usable = false;
        try {
          var s = window[name];
          if (s) { s.setItem('__buildx_probe__', '1'); s.removeItem('__buildx_probe__'); usable = true; }
        } catch (e) { usable = false; }
        if (!usable) {
          try {
            Object.defineProperty(window, name, { value: memoryStorage(), configurable: true });
          } catch (e) { /* ignore */ }
        }
      });
      if (typeof window.process === 'undefined') {
        window.process = { env: { NODE_ENV: 'development', NEXT_PUBLIC_API_URL: '' } };
      }
    })();
  </script>

  <!-- Mock DB seed & API router (runs before any app code) -->
  <script>${mockDbSeedScript}</script>
  <script>${mockRouterScript}</script>

  <!-- Console intercept: relay log/warn/error/info to parent -->
  <script>
    (function() {
      ['log', 'info', 'warn', 'error'].forEach(function(level) {
        var orig = console[level];
        console[level] = function() {
          var args = Array.prototype.slice.call(arguments);
          orig.apply(console, args);
          var text = args.map(function(a) {
            try { return typeof a === 'string' ? a : JSON.stringify(a); } catch(e) { return String(a); }
          }).join(' ');
          window.parent.postMessage({
            type: 'BUILDX_PREVIEW_CONSOLE',
            entry: { kind: level, args: text, ts: Date.now() }
          }, '*');
        };
      });
    })();
  </script>

  <!-- Tailwind CSS CDN with workspace config injection -->
  <script src="https://cdn.tailwindcss.com"></script>
  <script>
    if (window.tailwind) {
      tailwind.config = {
        darkMode: 'class',
        theme: { extend: ${tailwindExtend} }
      };
    }
  </script>

  <!-- React 18: local runtime with CDN fallback -->
  <script src="${runtimeOrigin}/preview-runtime/react.production.min.js"
    onerror="this.onerror=null;this.src='https://unpkg.com/react@18.2.0/umd/react.production.min.js'">
  </script>
  <script src="${runtimeOrigin}/preview-runtime/react-dom.production.min.js"
    onerror="this.onerror=null;this.src='https://unpkg.com/react-dom@18.2.0/umd/react-dom.production.min.js'">
  </script>
  <script>window.react = window.React;</script>

  <!-- Lucide React icons with CDN fallback -->
  <script src="https://unpkg.com/lucide-react@0.294.0/dist/umd/lucide-react.js"
    onerror="this.onerror=null;this.src='https://cdn.jsdelivr.net/npm/lucide-react@0.294.0/dist/umd/lucide-react.min.js';">
  </script>

  <!-- Babel Standalone transpiler with CDN fallback -->
  <script src="https://unpkg.com/@babel/standalone@7.24.4/babel.min.js"
    onerror="this.onerror=null;this.src='https://cdn.jsdelivr.net/npm/@babel/standalone@7.24.4/babel.min.js';">
  </script>

  <!-- TypeScript fallback loader (lazy — only loaded if Babel unavailable) -->
  <script>
    window.__BUILDX_LOAD_TS_FALLBACK__ = function() {
      return new Promise(function(resolve, reject) {
        if (window.ts) { resolve(); return; }
        var s = document.createElement('script');
        s.src = '${runtimeOrigin}/preview-runtime/typescript.js';
        s.onload = resolve;
        s.onerror = function() {
          s.src = 'https://unpkg.com/typescript@5.3.3/lib/typescript.js';
          s.onload = resolve;
          s.onerror = reject;
          document.head.appendChild(s);
        };
        document.head.appendChild(s);
      });
    };
  </script>

  <style>
    html, body {
      overflow-x: clip;
    }
    body {
      background-color: ${isLightTheme ? '#fafaf9' : '#0A0A0B'};
      color: ${isLightTheme ? '#1c1917' : '#f8fafc'};
      font-family: ui-sans-serif, system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif;
      margin: 0;
      padding: 0;
      min-height: 100vh;
    }
    ::-webkit-scrollbar { width: 6px; height: 6px; }
    ::-webkit-scrollbar-track { background: ${isLightTheme ? 'rgba(0,0,0,0.04)' : 'rgba(0,0,0,0.2)'}; }
    ::-webkit-scrollbar-thumb { background: ${isLightTheme ? 'rgba(0,0,0,0.18)' : 'rgba(255,255,255,0.15)'}; border-radius: 4px; }
  </style>

  <!-- Universal Prototype & Click-to-Code Scripts -->
  <script>
    window.switchScreen = function(screenId) {
      if (!screenId) return;
      var cleanId = String(screenId).toLowerCase().replace(/^screen-/, '');
      var allScreens = document.querySelectorAll('[id^="screen-"], [data-screen], .screen-container, main > div, section[id]');
      for (var i = 0; i < allScreens.length; i++) {
        var s = allScreens[i];
        if (s.id && (s.id.startsWith('screen-') || s.id === cleanId || s.getAttribute('data-screen'))) {
          s.style.display = 'none';
          s.classList.add('hidden');
        }
      }
      var target = document.getElementById('screen-' + cleanId) ||
                   document.getElementById(cleanId) ||
                   document.querySelector('[data-screen="' + cleanId + '"]');
      if (target) {
        target.style.display = 'block';
        target.classList.remove('hidden');
      }
    };

    window.toggleCartDrawer = function() {
      var drawer = document.getElementById('cart-drawer') ||
                   document.querySelector('[data-drawer="cart"]') ||
                   document.querySelector('.cart-drawer') ||
                   document.getElementById('screen-menu');
      if (drawer) {
        if (drawer.classList.contains('hidden') || drawer.style.display === 'none') {
          drawer.classList.remove('hidden');
          drawer.style.display = 'block';
        } else {
          drawer.classList.add('hidden');
          drawer.style.display = 'none';
        }
      }
    };

    window.filterCategory = function() {};
    window.addToCart = function() {
      var badge = document.querySelector('[data-cart-count], .cart-badge');
      if (badge) {
        var count = parseInt(badge.textContent || '0', 10) + 1;
        badge.textContent = String(count);
      }
    };
  </script>
</head>
<body class="${isLightTheme ? 'bg-stone-50 text-stone-900' : 'bg-[#0A0A0B] text-slate-100'} min-h-screen">
  <div id="root"></div>
  <script type="application/json" id="__buildx_files__">${safeJsonFiles}</script>

  <!-- Runtime & In-Memory Transpiler Script -->
  <script>
    (function() {
      var files = {};
      try {
        var dataEl = document.getElementById('__buildx_files__');
        files = dataEl && dataEl.textContent ? JSON.parse(dataEl.textContent) : {};
      } catch (e) {
        console.error('[VFS] Failed to decode files payload:', e);
      }

      var moduleCache = {};
      var injectedStyles = {};
      var isInspectActive = false;
      var currentRoot = null;
      var lastGoodJsx = null;

      function reportError(title, message, path, line, column) {
        window.parent.postMessage({
          type: 'BUILDX_SANDBOX_ERROR',
          error: {
            title: title || 'Runtime Error',
            message: message || 'An unexpected error occurred during execution',
            path: path || 'App.tsx',
            line: line || 1,
            column: column || 1
          }
        }, '*');
      }

      if (typeof window.React === 'undefined' || typeof window.ReactDOM === 'undefined' || typeof window.Babel === 'undefined') {
        var missingMsg = 'Preview runtime libraries (React/Babel CDN) failed to load. Check network access.';
        reportError('Preview Runtime Unavailable', missingMsg, 'preview.html');
        document.getElementById('root').innerHTML = '<div class="p-6 m-4 rounded-xl bg-red-950/40 border border-red-500/30 text-red-300 font-mono text-xs">' + missingMsg + '</div>';
        return;
      }

      window.onerror = function(msg, url, lineNo, columnNo, error) {
        var errorMsg = error && error.message ? error.message : String(msg);
        reportError('Execution Error', errorMsg, url, lineNo, columnNo);
        return false;
      };

      window.addEventListener('unhandledrejection', function(event) {
        reportError('Unhandled Promise Rejection', event.reason ? event.reason.message || String(event.reason) : 'Promise rejected');
      });

      var hoveredEl = null;

      window.addEventListener('message', function(e) {
        if (!e.data) return;

        // Inspect mode toggle
        if (e.data.type === 'BUILDX_SET_INSPECT_MODE' || e.data.type === 'BUILDX_SET_INSPECTING') {
          isInspectActive = Boolean(e.data.active !== undefined ? e.data.active : e.data.isInspecting);
          if (!isInspectActive && hoveredEl) {
            hoveredEl.style.outline = '';
            hoveredEl.style.outlineOffset = '';
            hoveredEl.style.backgroundColor = '';
            hoveredEl.style.cursor = '';
            hoveredEl = null;
          }
        }

        // HMR: in-place file update — no full reload
        if (e.data.type === 'BUILDX_UPDATE_FILES') {
          var updatedFiles = e.data.files;
          if (!updatedFiles) return;
          // Merge updated files into VFS
          for (var fp in updatedFiles) {
            if (Object.prototype.hasOwnProperty.call(updatedFiles, fp)) {
              if (updatedFiles[fp] === null || updatedFiles[fp] === '') {
                delete files[fp];
              } else {
                files[fp] = updatedFiles[fp];
              }
            }
          }
          // Invalidate module cache for changed files
          for (var cp in updatedFiles) {
            if (Object.prototype.hasOwnProperty.call(updatedFiles, cp)) {
              delete moduleCache[cp];
              // Also invalidate src/ alias
              if (cp.startsWith('src/')) delete moduleCache[cp.replace('src/', '')];
              else delete moduleCache['src/' + cp];
            }
          }
          // Also clear css styles for changed css files
          for (var sp in updatedFiles) {
            if (Object.prototype.hasOwnProperty.call(updatedFiles, sp) && (sp.endsWith('.css'))) {
              delete injectedStyles[sp];
              var existingStyle = document.querySelector('[data-vfs-css="' + sp + '"]');
              if (existingStyle) existingStyle.remove();
            }
          }
          try {
            remountApp();
          } catch(hmrErr) {
            reportError('HMR Error', hmrErr.message, 'hmr');
          }
        }

        // Reset mock DB from parent
        if (e.data.type === 'BUILDX_RESET_MOCK_DB') {
          if (typeof window.__BUILDX_RESET_MOCK_DB__ === 'function') {
            window.__BUILDX_RESET_MOCK_DB__();
          }
        }
      });

      document.addEventListener('mouseover', function(e) {
        if (!isInspectActive) return;
        var target = e.target;
        if (!target || target === document.body || target === document.documentElement) return;
        if (hoveredEl && hoveredEl !== target) {
          hoveredEl.style.outline = '';
          hoveredEl.style.outlineOffset = '';
          hoveredEl.style.backgroundColor = '';
          hoveredEl.style.cursor = '';
        }
        hoveredEl = target;
        hoveredEl.style.outline = '2px solid #38BDF8';
        hoveredEl.style.outlineOffset = '2px';
        hoveredEl.style.backgroundColor = 'rgba(56, 189, 248, 0.12)';
        hoveredEl.style.cursor = 'crosshair';
      }, true);

      document.addEventListener('mouseout', function(e) {
        if (!isInspectActive) return;
        var target = e.target;
        if (target && target.style) {
          target.style.outline = '';
          target.style.outlineOffset = '';
          target.style.backgroundColor = '';
          target.style.cursor = '';
        }
      }, true);

      document.addEventListener('click', function(e) {
        if (!isInspectActive) return;
        e.preventDefault();
        e.stopPropagation();
        var target = e.target;
        if (!target) return;

        if (target.style) {
          target.style.outline = '';
          target.style.outlineOffset = '';
          target.style.backgroundColor = '';
          target.style.cursor = '';
        }

        window.parent.postMessage({
          type: 'buildx:preview-element-click',
          element: {
            tagName: target.tagName ? target.tagName.toLowerCase() : '',
            textContent: (target.textContent || '').trim().slice(0, 80),
            id: target.id || '',
            className: typeof target.className === 'string' ? target.className : '',
            placeholder: target.getAttribute ? target.getAttribute('placeholder') || '' : '',
            title: target.getAttribute ? target.getAttribute('title') || '' : '',
            ariaLabel: target.getAttribute ? target.getAttribute('aria-label') || '' : ''
          }
        }, '*');
      }, true);

      // ---------------------------------------------------------------------------
      // Built-in module shims
      // ---------------------------------------------------------------------------

      var BUILTIN_ICON_PATHS = ${iconPathsJson};

      var LucideIconProxy = new Proxy({}, {
        get: function(target, prop) {
          if (typeof prop !== 'string' || prop === '__esModule' || prop === 'default') {
            return target[prop];
          }
          if (window.LucideReact && window.LucideReact[prop]) {
            return window.LucideReact[prop];
          }
          var cleanKey = prop.replace(/[-_\\s]+/g, '').toLowerCase();
          if (window.LucideReact) {
            for (var k in window.LucideReact) {
              if (k.toLowerCase() === cleanKey) {
                return window.LucideReact[k];
              }
            }
          }
          var svgInnerHtml = BUILTIN_ICON_PATHS[cleanKey];
          return function LucideIcon(props) {
            props = props || {};
            var size = props.size || 18;
            var color = props.color || 'currentColor';
            var className = props.className || '';
            var strokeWidth = props.strokeWidth || 2;
            if (svgInnerHtml) {
              return React.createElement('svg', {
                xmlns: 'http://www.w3.org/2000/svg',
                width: size, height: size,
                viewBox: '0 0 24 24',
                fill: 'none',
                stroke: color,
                strokeWidth: strokeWidth,
                strokeLinecap: 'round', strokeLinejoin: 'round',
                className: 'lucide lucide-' + cleanKey + ' ' + className,
                style: props.style,
                dangerouslySetInnerHTML: { __html: svgInnerHtml }
              });
            }
            return React.createElement('svg', {
              xmlns: 'http://www.w3.org/2000/svg',
              width: size, height: size,
              viewBox: '0 0 24 24',
              fill: 'none', stroke: color,
              strokeWidth: strokeWidth,
              strokeLinecap: 'round', strokeLinejoin: 'round',
              className: 'lucide lucide-fallback ' + className,
              style: props.style
            }, React.createElement('polygon', { points: '12 2 15 9 22 12 15 15 12 22 9 15 2 12 9 9' }));
          };
        }
      });

      var MotionProxy = new Proxy({}, {
        get: function(_, tag) {
          if (typeof tag !== 'string') return undefined;
          return function MotionElement(props) {
            props = props || {};
            return React.createElement(tag, props, props.children);
          };
        }
      });

      var axiosShim = {
        get: function(url, cfg) { return fetch(url || '/', cfg).then(function(r) { return r.json().then(function(d) { return { data: d }; }); }).catch(function() { return { data: {} }; }); },
        post: function(url, data, cfg) { return fetch(url || '/', Object.assign({ method: 'POST', body: JSON.stringify(data), headers: { 'Content-Type': 'application/json' } }, cfg)).then(function(r) { return r.json().then(function(d) { return { data: d }; }); }).catch(function() { return { data: {} }; }); },
        put: function(url, data, cfg) { return fetch(url || '/', Object.assign({ method: 'PUT', body: JSON.stringify(data), headers: { 'Content-Type': 'application/json' } }, cfg)).then(function(r) { return r.json().then(function(d) { return { data: d }; }); }).catch(function() { return { data: {} }; }); },
        patch: function(url, data, cfg) { return fetch(url || '/', Object.assign({ method: 'PATCH', body: JSON.stringify(data), headers: { 'Content-Type': 'application/json' } }, cfg)).then(function(r) { return r.json().then(function(d) { return { data: d }; }); }).catch(function() { return { data: {} }; }); },
        delete: function(url, cfg) { return fetch(url || '/', Object.assign({ method: 'DELETE' }, cfg)).then(function(r) { return r.json().then(function(d) { return { data: d }; }); }).catch(function() { return { data: {} }; }); },
        interceptors: {
          request: { use: function() { return 0; }, eject: function() {} },
          response: { use: function() { return 0; }, eject: function() {} }
        },
        create: function() { return axiosShim; }
      };

      // Zod shim
      function zodType(config) {
        config = config || {};
        var schema = {
          _config: config,
          _type: 'zod',
          optional: function() { return Object.assign({}, schema, { _optional: true }); },
          nullable: function() { return Object.assign({}, schema, { _nullable: true }); },
          default: function(v) { return Object.assign({}, schema, { _default: v }); },
          min: function(n, msg) { return Object.assign({}, schema, { _min: n }); },
          max: function(n, msg) { return Object.assign({}, schema, { _max: n }); },
          length: function(n) { return Object.assign({}, schema, { _length: n }); },
          email: function() { return Object.assign({}, schema); },
          url: function() { return Object.assign({}, schema); },
          regex: function() { return Object.assign({}, schema); },
          trim: function() { return Object.assign({}, schema); },
          transform: function(fn) { return Object.assign({}, schema, { _transform: fn }); },
          refine: function() { return Object.assign({}, schema); },
          describe: function() { return Object.assign({}, schema); },
          parse: function(val) { return val; },
          safeParse: function(val) { return { success: true, data: val }; }
        };
        return schema;
      }

      var zodShim = {
        object: function(shape) {
          var s = zodType({ shape: shape });
          s.shape = shape;
          s.extend = function(ext) { return zodShim.object(Object.assign({}, shape, ext)); };
          s.pick = function() { return s; };
          s.omit = function() { return s; };
          s.partial = function() { return s; };
          return s;
        },
        string: function() { return zodType({ kind: 'string' }); },
        number: function() { return zodType({ kind: 'number' }); },
        boolean: function() { return zodType({ kind: 'boolean' }); },
        date: function() { return zodType({ kind: 'date' }); },
        array: function(inner) { return zodType({ kind: 'array', inner: inner }); },
        enum: function(vals) { return zodType({ kind: 'enum', values: vals }); },
        union: function(types) { return zodType({ kind: 'union', types: types }); },
        literal: function(val) { return zodType({ kind: 'literal', value: val }); },
        any: function() { return zodType({ kind: 'any' }); },
        unknown: function() { return zodType({ kind: 'unknown' }); },
        void: function() { return zodType({ kind: 'void' }); },
        null: function() { return zodType({ kind: 'null' }); },
        undefined: function() { return zodType({ kind: 'undefined' }); },
        record: function() { return zodType({ kind: 'record' }); },
        infer: function() { return {}; },
        ZodError: function(msg) { this.message = msg; this.errors = []; },
        z: null
      };
      zodShim.z = zodShim;

      // react-hook-form shim
      var reactHookFormShim = {
        useForm: function(opts) {
          var values = (opts && opts.defaultValues) ? Object.assign({}, opts.defaultValues) : {};
          var errors = {};
          return {
            register: function(name, rules) {
              return {
                name: name,
                ref: function() {},
                onChange: function(e) { values[name] = e && e.target ? e.target.value : e; },
                onBlur: function() {}
              };
            },
            handleSubmit: function(fn) {
              return function(e) {
                if (e && e.preventDefault) e.preventDefault();
                fn(values, e);
              };
            },
            watch: function(name) { return name ? values[name] : values; },
            formState: { errors: errors, isSubmitting: false, isDirty: false, isValid: true },
            setValue: function(name, val) { values[name] = val; },
            getValues: function(name) { return name ? values[name] : values; },
            reset: function(newVals) { values = newVals || {}; errors = {}; },
            setError: function(name, err) { errors[name] = err; },
            clearErrors: function(name) { if (name) delete errors[name]; else errors = {}; },
            trigger: function() { return Promise.resolve(true); },
            control: {}
          };
        },
        Controller: function(props) {
          return props.render ? props.render({ field: { value: '', onChange: function() {}, onBlur: function() {}, name: props.name || '', ref: function() {} }, fieldState: { error: null, invalid: false } }) : null;
        },
        FormProvider: function(props) { return props.children; },
        useFormContext: function() { return reactHookFormShim.useForm(); }
      };

      // @tanstack/react-query shim
      var QueryClient = function() {
        return {
          invalidateQueries: function() {},
          setQueryData: function() {},
          getQueryData: function() { return undefined; },
          clear: function() {}
        };
      };
      var reactQueryShim = {
        QueryClient: QueryClient,
        QueryClientProvider: function(props) { return props.children; },
        useQuery: function(opts) {
          var key = Array.isArray(opts) ? opts : (opts && opts.queryKey) || [];
          return { data: undefined, isLoading: false, isFetching: false, error: null, isError: false, isSuccess: false, refetch: function() {} };
        },
        useMutation: function(opts) {
          return {
            mutate: function(vars) { if (opts && opts.mutationFn) opts.mutationFn(vars).then(function(d) { if (opts.onSuccess) opts.onSuccess(d); }).catch(function(e) { if (opts.onError) opts.onError(e); }); },
            mutateAsync: function(vars) { return opts && opts.mutationFn ? opts.mutationFn(vars) : Promise.resolve(); },
            isLoading: false, isError: false, isSuccess: false, error: null, data: undefined,
            reset: function() {}
          };
        },
        useQueryClient: function() { return new QueryClient(); },
        useInfiniteQuery: function() { return { data: undefined, isLoading: false, error: null, fetchNextPage: function() {}, hasNextPage: false }; }
      };

      // recharts shim
      function rechartsStub(name) {
        return function(props) {
          return React.createElement('div', { className: 'recharts-stub flex items-center justify-center p-4 text-xs text-zinc-400 font-mono border border-zinc-700/40 rounded bg-zinc-900/30', style: props.style }, name + ' Chart');
        };
      }
      var rechartsShim = {
        ResponsiveContainer: function(props) { return React.createElement('div', { style: { width: props.width || '100%', height: props.height || 300 } }, props.children); },
        BarChart: rechartsStub('Bar'),
        LineChart: rechartsStub('Line'),
        AreaChart: rechartsStub('Area'),
        PieChart: rechartsStub('Pie'),
        ComposedChart: rechartsStub('Composed'),
        RadarChart: rechartsStub('Radar'),
        ScatterChart: rechartsStub('Scatter'),
        Bar: function() { return null; },
        Line: function() { return null; },
        Area: function() { return null; },
        Pie: function() { return null; },
        Cell: function() { return null; },
        XAxis: function() { return null; },
        YAxis: function() { return null; },
        CartesianGrid: function() { return null; },
        Tooltip: function() { return null; },
        Legend: function() { return null; },
        Radar: function() { return null; },
        PolarGrid: function() { return null; },
        PolarAngleAxis: function() { return null; }
      };

      // date-fns shim
      var dateFnsShim = {
        format: function(date, fmt) {
          var d = date instanceof Date ? date : new Date(date);
          if (isNaN(d.getTime())) return 'Invalid Date';
          return fmt
            .replace('yyyy', d.getFullYear())
            .replace('MM', String(d.getMonth() + 1).padStart(2, '0'))
            .replace('dd', String(d.getDate()).padStart(2, '0'))
            .replace('HH', String(d.getHours()).padStart(2, '0'))
            .replace('mm', String(d.getMinutes()).padStart(2, '0'))
            .replace('ss', String(d.getSeconds()).padStart(2, '0'));
        },
        formatDistanceToNow: function(date) {
          var diff = Date.now() - new Date(date).getTime();
          var mins = Math.floor(diff / 60000);
          if (mins < 60) return mins + ' minutes ago';
          var hrs = Math.floor(mins / 60);
          if (hrs < 24) return hrs + ' hours ago';
          return Math.floor(hrs / 24) + ' days ago';
        },
        parseISO: function(s) { return new Date(s); },
        addDays: function(date, n) { var d = new Date(date); d.setDate(d.getDate() + n); return d; },
        subDays: function(date, n) { var d = new Date(date); d.setDate(d.getDate() - n); return d; },
        startOfDay: function(date) { var d = new Date(date); d.setHours(0,0,0,0); return d; },
        endOfDay: function(date) { var d = new Date(date); d.setHours(23,59,59,999); return d; },
        isAfter: function(a, b) { return new Date(a) > new Date(b); },
        isBefore: function(a, b) { return new Date(a) < new Date(b); },
        differenceInDays: function(a, b) { return Math.floor((new Date(a) - new Date(b)) / 86400000); },
        differenceInHours: function(a, b) { return Math.floor((new Date(a) - new Date(b)) / 3600000); }
      };

      var BuiltInModules = {
        'react': window.React,
        'react-dom': window.ReactDOM,
        'react-dom/client': window.ReactDOM,
        'lucide-react': LucideIconProxy,
        'framer-motion': {
          motion: MotionProxy,
          AnimatePresence: function(props) { return props.children; },
          useReducedMotion: function() { return false; },
          useAnimation: function() { return { start: function() {}, stop: function() {}, set: function() {} }; }
        },
        'clsx': function() {
          var args = Array.prototype.slice.call(arguments);
          return args.filter(Boolean).join(' ');
        },
        'tailwind-merge': {
          twMerge: function() {
            var args = Array.prototype.slice.call(arguments);
            return args.filter(Boolean).join(' ');
          }
        },
        'axios': axiosShim,
        'zod': zodShim,
        'react-hook-form': reactHookFormShim,
        '@tanstack/react-query': reactQueryShim,
        'recharts': rechartsShim,
        'date-fns': dateFnsShim,
        'next/link': {
          __esModule: true,
          default: function NextLink(props) {
            props = props || {};
            return React.createElement('a', { href: props.href || '#', className: props.className, onClick: function(e) { e.preventDefault(); if (props.onClick) props.onClick(e); } }, props.children);
          }
        },
        'next/navigation': {
          useRouter: function() { return { push: function() {}, replace: function() {}, back: function() {}, refresh: function() {} }; },
          usePathname: function() { return '/'; },
          useSearchParams: function() { return new URLSearchParams(); }
        },
        'react-router-dom': {
          BrowserRouter: function(props) { return props.children; },
          Routes: function(props) { return props.children; },
          Route: function(props) { return props.element || null; },
          Link: function(props) {
            props = props || {};
            return React.createElement('a', { href: props.to || '#', className: props.className, onClick: function(e) { e.preventDefault(); } }, props.children);
          },
          useNavigate: function() { return function() {}; },
          useLocation: function() { return { pathname: '/' }; },
          useParams: function() { return {}; }
        }
      };

      // ---------------------------------------------------------------------------
      // Module resolution
      // ---------------------------------------------------------------------------

      function resolveFilePath(importPath, currentFile) {
        var normalized = importPath;
        if (importPath.startsWith('@/') || importPath.startsWith('~/')) {
          normalized = importPath.slice(2);
        } else if (importPath.startsWith('.')) {
          var currentDir = currentFile ? currentFile.substring(0, currentFile.lastIndexOf('/')) : '';
          var parts = (currentDir ? currentDir + '/' + importPath : importPath).split('/');
          var resolvedParts = [];
          for (var i = 0; i < parts.length; i++) {
            var p = parts[i];
            if (p === '.' || p === '') continue;
            if (p === '..') {
              resolvedParts.pop();
            } else {
              resolvedParts.push(p);
            }
          }
          normalized = resolvedParts.join('/');
        } else {
          return importPath;
        }

        var candidates = [
          normalized,
          normalized + '.tsx', normalized + '.ts',
          normalized + '.jsx', normalized + '.js',
          normalized + '/index.tsx', normalized + '/index.ts',
          normalized + '/index.jsx', normalized + '/index.js',
          'src/' + normalized,
          'src/' + normalized + '.tsx', 'src/' + normalized + '.ts',
          'src/' + normalized + '.jsx', 'src/' + normalized + '.js'
        ];

        for (var c = 0; c < candidates.length; c++) {
          if (files[candidates[c]] !== undefined) return candidates[c];
        }
        return normalized;
      }

      function injectCss(cssKey, rawCss) {
        if (injectedStyles[cssKey]) return;
        injectedStyles[cssKey] = true;
        // Resolve @import './...' relative to cssKey
        var cssDir = cssKey.substring(0, cssKey.lastIndexOf('/'));
        var resolved = rawCss.replace(/@import\\s+['"](\\.\\/.+?)['"];?/g, function(_, relPath) {
          var absPath = resolveFilePath(relPath, cssKey);
          var importedCss = files[absPath];
          if (importedCss) {
            return importedCss;
          }
          return '';
        });
        var cleaned = resolved.replace(/@tailwind\\s+(?:base|components|utilities)\\s*;?/g, '').trim();
        if (!cleaned) return;
        var styleEl = document.createElement('style');
        styleEl.setAttribute('data-vfs-css', cssKey);
        styleEl.textContent = cleaned;
        document.head.appendChild(styleEl);
      }

      function customRequire(moduleName, currentFile) {
        if (BuiltInModules[moduleName]) return BuiltInModules[moduleName];

        var resolvedKey = resolveFilePath(moduleName, currentFile);
        if (moduleCache[resolvedKey]) return moduleCache[resolvedKey].exports;

        var code = files[resolvedKey];
        if (code === undefined) {
          var cleanMod = moduleName.replace(/^[@~]\\//, '').replace(/^\\.?\\//, '');
          var match = Object.keys(files).find(function(k) {
            return (
              k === cleanMod ||
              k.endsWith('/' + cleanMod) ||
              k.endsWith('/' + cleanMod + '.tsx') ||
              k.endsWith('/' + cleanMod + '.ts') ||
              k.endsWith('/' + cleanMod + '.jsx') ||
              k.endsWith('/' + cleanMod + '.js')
            );
          });
          if (match) { resolvedKey = match; code = files[match]; }
        }

        if (code === undefined) {
          console.warn('[VFS Module] Stubbing unresolvable module:', moduleName);
          var stubFn = function StubComponent() {
            return React.createElement('div', { className: 'p-4 rounded-xl bg-zinc-900/60 border border-zinc-700/40 text-zinc-300 text-xs font-mono' },
              'Module ' + moduleName + ' loaded'
            );
          };
          return stubFn;
        }

        if (resolvedKey.endsWith('.css') || moduleName.endsWith('.css')) {
          injectCss(resolvedKey, code);
          return {};
        }

        if (resolvedKey.endsWith('.json') || moduleName.endsWith('.json')) {
          try {
            var parsedJson = JSON.parse(code);
            moduleCache[resolvedKey] = { exports: parsedJson };
            return parsedJson;
          } catch (jsonErr) {
            reportError('JSON Parse Error', jsonErr.message, resolvedKey);
            throw jsonErr;
          }
        }

        // Handle .html entry files
        if (resolvedKey.endsWith('.html') || moduleName.endsWith('.html')) {
          moduleCache[resolvedKey] = { exports: { __html: code } };
          return { __html: code };
        }

        var module = { exports: {} };
        moduleCache[resolvedKey] = module;

        try {
          var sanitizedCode = code.replace(/\\bimport\\.meta\\.env\\b/g, 'process.env');
          var transpiled = Babel.transform(sanitizedCode, {
            presets: [
              ['env', { modules: 'commonjs' }],
              'react',
              'typescript'
            ],
            filename: resolvedKey
          }).code;

          var moduleFn = new Function('exports', 'require', 'module', 'React', 'ReactDOM', transpiled);
          var localRequire = function(path) { return customRequire(path, resolvedKey); };
          moduleFn(module.exports, localRequire, module, window.React, window.ReactDOM);
        } catch (err) {
          delete moduleCache[resolvedKey];
          console.error('[VFS Transpile Error] in ' + resolvedKey + ':', err);
          reportError('Transpilation Error', err.message, resolvedKey, err.loc ? err.loc.line : 1, err.loc ? err.loc.column : 1);
          throw err;
        }

        return module.exports;
      }

      // ---------------------------------------------------------------------------
      // Mount / remount
      // ---------------------------------------------------------------------------

      function findEntryKey() {
        var entryCandidates = [
          'src/App.tsx', 'App.tsx',
          'src/App.jsx', 'App.jsx',
          'src/app/page.tsx', 'app/page.tsx',
          'src/app/page.jsx', 'app/page.jsx'
        ];
        var appKey = entryCandidates.find(function(k) { return files[k] !== undefined; });
        if (!appKey) appKey = Object.keys(files).find(function(k) { return /(?:^|\\/)App\\.(?:tsx|jsx)$/.test(k); });
        if (!appKey) appKey = Object.keys(files).find(function(k) { return /(?:^|\\/)app\\/page\\.(?:tsx|jsx)$/.test(k); });
        if (!appKey) appKey = Object.keys(files).find(function(k) {
          return /\\.(?:tsx|jsx)$/.test(k) && !/(?:^|\\/)(?:index|main|layout|_app|_document)\\.(?:tsx|jsx)$/.test(k);
        });
        // Fallback: .html entry
        if (!appKey) appKey = Object.keys(files).find(function(k) { return k.endsWith('.html') && k !== 'preview.html'; });
        return appKey;
      }

      function remountApp() {
        var appKey = findEntryKey();
        if (!appKey) {
          document.getElementById('root').innerHTML = '<div class="p-8 text-center text-zinc-400 font-mono text-xs">No primary React component found to render.</div>';
          return;
        }

        // HTML passthrough
        if (appKey.endsWith('.html')) {
          var htmlContent = files[appKey] || '';
          var bodyMatch = htmlContent.match(/<body[^>]*>([\\s\\S]*?)<\\/body>/i);
          document.getElementById('root').innerHTML = bodyMatch ? bodyMatch[1] : htmlContent;
          window.parent.postMessage({ type: 'BUILDX_PREVIEW_MOUNTED' }, '*');
          return;
        }

        var appModule = customRequire(appKey);
        var RootComponent = appModule.default || appModule.App || appModule;

        if (typeof RootComponent !== 'function' && !(typeof RootComponent === 'object' && RootComponent !== null)) {
          throw new Error('Component at ' + appKey + ' did not export a valid React component.');
        }

        // Reuse existing React root or create a new one (flicker-free in-place update)
        try {
          var jsx = React.createElement(RootComponent);
          lastGoodJsx = jsx;
          if (!currentRoot) {
            currentRoot = ReactDOM.createRoot(document.getElementById('root'));
          }
          currentRoot.render(jsx);
          window.parent.postMessage({ type: 'BUILDX_PREVIEW_MOUNTED' }, '*');
        } catch (renderErr) {
          // On render error, re-render last good state if available
          if (lastGoodJsx && currentRoot) {
            try { currentRoot.render(lastGoodJsx); } catch(e) {}
          }
          throw renderErr;
        }
      }

      try {
        remountApp();
      } catch (err) {
        var appKey = findEntryKey();
        reportError('Mount Error', err.message, appKey || 'App.tsx');
        document.getElementById('root').innerHTML = '<div class="p-6 m-4 rounded-xl bg-red-950/40 border border-red-500/30 text-red-300 font-mono text-xs"><strong class="text-red-200">Runtime Exception:</strong> ' + err.message + '</div>';
      }
    })();
  </script>
</body>
</html>`;
}

// ---------------------------------------------------------------------------
// React component
// ---------------------------------------------------------------------------

export function BuildXLiveEngine({
  files,
  appName = 'BuildX App',
  onErrorStateChange,
  onConsoleMessage,
  blueprint,
  isInspecting = false,
  isVisible = true,
  resetMockDbNonce = 0,
}: BuildXLiveEngineProps) {
  const iframeRef = useRef<HTMLIFrameElement>(null);
  const [isCompiling, setIsCompiling] = useState(true);
  const [debouncedFiles, setDebouncedFiles] = useState(files);
  const isInspectingRef = useRef(isInspecting);
  isInspectingRef.current = isInspecting;
  // Track whether the iframe has been mounted once (for HMR vs full reload)
  const mountedRef = useRef(false);

  // Debounce file changes — first mount goes through srcDoc, subsequent via postMessage HMR
  useEffect(() => {
    if (!isVisible) return;
    const timer = setTimeout(() => {
      setDebouncedFiles(files);
    }, 250);
    return () => clearTimeout(timer);
  }, [files, isVisible]);

  const normalizedFiles = useMemo(() => normalizePreviewFiles(debouncedFiles), [debouncedFiles]);
  const isLightTheme = useMemo(() => detectPreviewLightTheme(normalizedFiles), [normalizedFiles]);

  // Compute runtimeOrigin (Vite dev: '', production: may be served under a path)
  const runtimeOrigin = typeof window !== 'undefined' ? window.location.origin : '';

  // Build initial srcDoc — only regenerated on truly new sessions (blueprint/appName change)
  const srcDoc = useMemo(
    () =>
      buildLivePreviewSrcDoc(normalizedFiles, appName, isLightTheme, {
        blueprint,
        runtimeOrigin,
      }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [appName, isLightTheme, blueprint, runtimeOrigin],
  );

  // On subsequent file changes after first mount, use HMR postMessage instead of full reload
  useEffect(() => {
    if (!mountedRef.current) return; // first mount handled by srcDoc change
    const iframe = iframeRef.current;
    if (!iframe?.contentWindow) return;
    iframe.contentWindow.postMessage(
      { type: 'BUILDX_UPDATE_FILES', files: normalizedFiles },
      '*',
    );
  }, [normalizedFiles]);

  useEffect(() => {
    setIsCompiling(true);
    mountedRef.current = false;
  }, [srcDoc]);

  useEffect(() => {
    iframeRef.current?.contentWindow?.postMessage(
      { type: 'BUILDX_SET_INSPECT_MODE', active: isInspecting },
      '*',
    );
  }, [isInspecting]);

  useEffect(() => {
    if (!resetMockDbNonce) return;
    iframeRef.current?.contentWindow?.postMessage(
      { type: 'BUILDX_RESET_MOCK_DB' },
      '*',
    );
  }, [resetMockDbNonce]);

  useEffect(() => {
    const handleMessage = (event: MessageEvent) => {
      if (iframeRef.current?.contentWindow && event.source !== iframeRef.current.contentWindow) {
        return;
      }
      const { data } = event;
      if (!data?.type) return;

      if (data.type === 'BUILDX_SANDBOX_ERROR' && data.error) {
        onErrorStateChange?.(data.error);
      } else if (data.type === 'BUILDX_PREVIEW_MOUNTED') {
        setIsCompiling(false);
        mountedRef.current = true;
        onErrorStateChange?.(null);
        iframeRef.current?.contentWindow?.postMessage(
          { type: 'BUILDX_SET_INSPECT_MODE', active: isInspectingRef.current },
          '*',
        );
      } else if (data.type === 'BUILDX_PREVIEW_CONSOLE' && data.entry) {
        onConsoleMessage?.(data.entry as ConsoleEntry);
      }
    };

    window.addEventListener('message', handleMessage);
    return () => window.removeEventListener('message', handleMessage);
  }, [onErrorStateChange, onConsoleMessage]);

  const bgClass = isLightTheme ? 'bg-stone-50' : 'bg-zinc-950';

  return (
    <div className={`relative w-full h-full min-h-0 ${bgClass} flex flex-col overflow-hidden`}>
      {/* Isolated In-Memory Render Iframe.
          No allow-same-origin: combined with allow-scripts it lets framed content
          remove its own sandbox, and this frame runs AI-generated code while the
          JWT sits in localStorage. The parent/frame channel is postMessage only,
          so an opaque origin costs us nothing. */}
      <iframe
        ref={iframeRef}
        srcDoc={srcDoc}
        title={appName}
        sandbox="allow-scripts allow-forms allow-popups allow-modals"
        className={`w-full h-full flex-1 border-0 ${bgClass}`}
        onLoad={() => {
          setIsCompiling(false);
          iframeRef.current?.contentWindow?.postMessage(
            { type: 'BUILDX_SET_INSPECT_MODE', active: isInspectingRef.current },
            '*',
          );
        }}
      />

      {/* Loading Overlay */}
      <div
        aria-hidden={!isCompiling}
        className={`absolute inset-0 ${
          isLightTheme ? 'bg-stone-50/90 text-stone-600' : 'bg-zinc-950/90 text-zinc-300'
        } backdrop-blur-sm flex flex-col items-center justify-center gap-3 z-10 pointer-events-none transition-opacity duration-200 ${
          isCompiling ? 'opacity-100' : 'opacity-0'
        }`}
      >
        <Loader2 size={24} className="text-accent-hover animate-spin" aria-hidden />
        <div className="flex flex-col items-center gap-1">
          <span className="text-xs font-mono font-medium">Transpiling Virtual File System...</span>
          <span className="text-[11px] font-mono opacity-75">Running Babel ES6/TSX & Tailwind Runtime</span>
        </div>
      </div>
    </div>
  );
}
