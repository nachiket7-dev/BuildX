import { findTargetTableName } from './schemaRelations';
import type { Blueprint, TabId } from './types';

export interface TraceabilityLink {
  feature: string;
  category: string;
  endpoints: string[];
  tables: string[];
  screens: string[];
}

export type ConsistencyIssueKind =
  | 'missing-fk-table'
  | 'orphan-screen'
  | 'orphan-feature'
  | 'orphan-endpoint'
  | 'unreferenced-table';

export interface ConsistencyIssue {
  id: string;
  kind: ConsistencyIssueKind;
  severity: 'error' | 'warning' | 'info';
  title: string;
  detail: string;
  targetTab: TabId;
  subject: string;
}

export interface BlueprintConsistencyReport {
  healthScore: number;
  links: TraceabilityLink[];
  issues: ConsistencyIssue[];
  metrics: {
    totalFeatures: number;
    totalEndpoints: number;
    totalTables: number;
    totalScreens: number;
    connectedFeatures: number;
  };
}

const STOP_WORDS = new Set([
  'with', 'from', 'that', 'this', 'your', 'user', 'users', 'page', 'view',
  'screen', 'list', 'item', 'items', 'data', 'manage', 'management', 'create',
  'update', 'delete', 'read', 'fetch', 'system', 'based', 'support', 'panel',
  'dashboard', 'modal', 'form', 'table', 'card', 'api', 'app', 'and', 'for', 'the',
]);

const EXTERNAL_ID_STEMS = new Set([
  'stripe', 'stripe_customer', 'stripe_payment', 'clerk', 'oauth', 'github',
  'google', 'apple', 'external', 'provider', 'webhook', 'session', 'device',
  'transaction', 'checkout', 'subscription', 'price', 'product',
]);

function tokenize(text: string): string[] {
  const words = text
    .toLowerCase()
    .replace(/([a-z])([A-Z])/g, '$1 $2')
    .split(/[^a-z0-9]+/)
    .map((w) => w.trim())
    .filter((w) => w.length >= 3 && !STOP_WORDS.has(w));
  const stems = new Set<string>();
  for (const w of words) {
    stems.add(w);
    if (w.endsWith('ies') && w.length > 4) stems.add(w.slice(0, -3) + 'y');
    else if (w.endsWith('s') && w.length > 3) stems.add(w.slice(0, -1));
  }
  return [...stems];
}

function sharesToken(aTokens: string[], bTokens: string[]): boolean {
  if (!aTokens.length || !bTokens.length) return false;
  const bSet = new Set(bTokens);
  return aTokens.some((t) => bSet.has(t));
}

function isAuthOrInfraRoute(path: string): boolean {
  return /\/(?:health|status|auth|login|signup|register|logout|callback|webhook|metrics)(?:\/|$)/i.test(path);
}

function isAuthOrShellScreen(name: string): boolean {
  return /\b(?:login|signup|sign-up|register|auth|forgot|reset|landing|home|settings|profile|onboarding)\b/i.test(name);
}

export function analyzeBlueprintConsistency(blueprint: Blueprint): BlueprintConsistencyReport {
  const issues: ConsistencyIssue[] = [];
  const schema = blueprint.schema || [];
  const endpoints = blueprint.endpoints || [];
  const screens = blueprint.screens || [];
  const tasks = blueprint.tasks || [];

  const featureEntries: Array<{ category: string; label: string; tokens: string[] }> = [];
  for (const [category, list] of Object.entries(blueprint.features || {})) {
    if (!Array.isArray(list)) continue;
    for (const label of list) {
      if (typeof label === 'string' && label.trim()) {
        featureEntries.push({ category, label: label.trim(), tokens: tokenize(label) });
      }
    }
  }

  const tableEntries = schema.map((t) => ({
    table: t.table,
    tokens: tokenize(`${t.table} ${(t.columns || []).map((c) => c.name).join(' ')}`),
    nameTokens: tokenize(t.table),
  }));

  const endpointEntries = endpoints.map((ep) => ({
    label: `${ep.method} ${ep.path}`,
    method: ep.method,
    path: ep.path,
    tokens: tokenize(`${ep.path} ${ep.description || ''}`),
  }));

  const screenEntries = screens.map((sc) => ({
    name: sc.name,
    tokens: tokenize(`${sc.name} ${sc.components || ''}`),
  }));

  // 1. Foreign keys pointing to missing tables
  const tableNames = schema.map((t) => t.table);
  for (const table of schema) {
    for (const col of table.columns || []) {
      const colLower = col.name.toLowerCase();
      const noteAndType = `${col.note || ''} ${col.type || ''}`;
      const explicitMatch =
        noteAndType.match(/references\s+([a-zA-Z0-9_]+)/i) ||
        noteAndType.match(/\bref\s*:\s*([a-zA-Z0-9_]+)/i) ||
        noteAndType.match(/\bFK\b(?:\s*(?:->|to)\s*([a-zA-Z0-9_]+))?/i);

      if (explicitMatch) {
        const rawTarget = explicitMatch[1] || colLower.replace(/_id$/i, '');
        if (rawTarget && rawTarget !== table.table.toLowerCase()) {
          const resolved = findTargetTableName(rawTarget, tableNames);
          if (!resolved) {
            issues.push({
              id: `missing-fk-${table.table}-${col.name}`,
              kind: 'missing-fk-table',
              severity: 'error',
              title: `Foreign key "${table.table}.${col.name}" references missing table`,
              detail: `Expected target table matching "${rawTarget}" was not found in schema.`,
              targetTab: 'schema',
              subject: `${table.table}.${col.name}`,
            });
          }
        }
      } else if (colLower.endsWith('_id') && colLower !== 'id' && colLower !== '_id') {
        const stem = colLower.replace(/_id$/, '');
        if (stem && !EXTERNAL_ID_STEMS.has(stem)) {
          const resolved = findTargetTableName(stem, tableNames);
          if (!resolved && schema.length > 0) {
            issues.push({
              id: `missing-fk-${table.table}-${col.name}`,
              kind: 'missing-fk-table',
              severity: 'warning',
              title: `Column "${table.table}.${col.name}" may reference missing table "${stem}"`,
              detail: `No table matching "${stem}" exists in schema. Add the table or mark as an external ID.`,
              targetTab: 'schema',
              subject: `${table.table}.${col.name}`,
            });
          }
        }
      }
    }
  }

  // 2. Endpoint -> Table matching (flag endpoints touching no table)
  const touchedTables = new Set<string>();
  for (const ep of endpointEntries) {
    const matchedTables = tableEntries.filter((t) => sharesToken(ep.tokens, t.nameTokens));
    for (const t of matchedTables) touchedTables.add(t.table);

    // Also count task references if present
    const linkedByTask = tasks.some(
      (task) =>
        task.endpointRefs?.some((r) => r.includes(ep.path)) &&
        Boolean(task.tableRefs?.length),
    );

    if (matchedTables.length === 0 && !linkedByTask && !isAuthOrInfraRoute(ep.path) && tableEntries.length > 0) {
      issues.push({
        id: `orphan-ep-${ep.label}`,
        kind: 'orphan-endpoint',
        severity: 'warning',
        title: `Endpoint "${ep.label}" touches no schema table`,
        detail: `No table name matched route "${ep.path}" or its description.`,
        targetTab: 'api',
        subject: ep.label,
      });
    }
  }

  // 3. Screen -> Endpoint matching (flag screens with no endpoint)
  for (const sc of screenEntries) {
    const matchedEndpoints = endpointEntries.filter((ep) => sharesToken(sc.tokens, ep.tokens));
    const linkedByTask = tasks.some(
      (task) =>
        task.screenRefs?.some((r) => r.toLowerCase() === sc.name.toLowerCase()) &&
        Boolean(task.endpointRefs?.length),
    );
    if (matchedEndpoints.length === 0 && !linkedByTask && !isAuthOrShellScreen(sc.name) && endpointEntries.length > 0) {
      issues.push({
        id: `orphan-screen-${sc.name}`,
        kind: 'orphan-screen',
        severity: 'warning',
        title: `Screen "${sc.name}" has no matching API endpoint`,
        detail: `No API route matched screen "${sc.name}" or its components.`,
        targetTab: 'ui',
        subject: sc.name,
      });
    }
  }

  // 4. Feature -> Endpoint -> Table -> Screen traceability links & orphan features
  const links: TraceabilityLink[] = [];
  let connectedFeatures = 0;

  for (const feat of featureEntries) {
    const matchedEndpoints = endpointEntries
      .filter(
        (ep) =>
          sharesToken(feat.tokens, ep.tokens) ||
          tasks.some(
            (t) =>
              t.featureRef?.toLowerCase() === feat.label.toLowerCase() &&
              t.endpointRefs?.some((r) => r.includes(ep.path)),
          ),
      )
      .map((ep) => ep.label);

    const matchedTables = tableEntries
      .filter(
        (tbl) =>
          sharesToken(feat.tokens, tbl.nameTokens) ||
          tasks.some(
            (t) =>
              t.featureRef?.toLowerCase() === feat.label.toLowerCase() &&
              t.tableRefs?.some((r) => r.toLowerCase() === tbl.table.toLowerCase()),
          ),
      )
      .map((tbl) => tbl.table);

    const matchedScreens = screenEntries
      .filter(
        (sc) =>
          sharesToken(feat.tokens, sc.tokens) ||
          tasks.some(
            (t) =>
              t.featureRef?.toLowerCase() === feat.label.toLowerCase() &&
              t.screenRefs?.some((r) => r.toLowerCase() === sc.name.toLowerCase()),
          ),
      )
      .map((sc) => sc.name);

    if (matchedEndpoints.length || matchedTables.length || matchedScreens.length) {
      connectedFeatures += 1;
    }

    links.push({
      feature: feat.label,
      category: feat.category,
      endpoints: matchedEndpoints,
      tables: matchedTables,
      screens: matchedScreens,
    });

    if (
      feat.category !== 'optional' &&
      matchedScreens.length === 0 &&
      screens.length > 0 &&
      feat.tokens.length > 0
    ) {
      issues.push({
        id: `orphan-feature-${feat.category}-${feat.label}`,
        kind: 'orphan-feature',
        severity: 'info',
        title: `Feature "${feat.label}" has no matching UI screen`,
        detail: `Consider adding or mapping a screen in UI Screens (or a task with screenRefs) for this ${feat.category} feature.`,
        targetTab: 'features',
        subject: feat.label,
      });
    }
  }

  // 5. Tables not touched by any endpoint or screen
  for (const tbl of tableEntries) {
    if (!touchedTables.has(tbl.table) && !screenEntries.some((sc) => sharesToken(tbl.nameTokens, sc.tokens))) {
      issues.push({
        id: `unref-table-${tbl.table}`,
        kind: 'unreferenced-table',
        severity: 'info',
        title: `Table "${tbl.table}" is not referenced by any endpoint or screen`,
        detail: `Verify whether "${tbl.table}" needs CRUD routes or an admin screen.`,
        targetTab: 'schema',
        subject: tbl.table,
      });
    }
  }

  // Compute bounded 0..100 health score
  let penalty = 0;
  for (const issue of issues) {
    penalty += issue.severity === 'error' ? 14 : issue.severity === 'warning' ? 7 : 3;
  }
  if (!schema.length) penalty += 15;
  if (!endpoints.length) penalty += 15;
  if (!screens.length) penalty += 15;
  const healthScore = Math.max(0, Math.min(100, 100 - penalty));

  return {
    healthScore,
    links,
    issues,
    metrics: {
      totalFeatures: featureEntries.length,
      totalEndpoints: endpoints.length,
      totalTables: schema.length,
      totalScreens: screens.length,
      connectedFeatures,
    },
  };
}
