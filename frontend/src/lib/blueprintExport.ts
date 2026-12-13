import type { Blueprint, StackSpec } from './types';

export interface BlueprintExportMeta {
  buildxId?: string;
  buildxUrl?: string;
}

export interface BuildCoachUrlOptions {
  buildxId?: string | null;
  isPublic?: boolean;
  baseUrl?: string;
}

export type BlueprintExportToastFn = (
  message: string,
  variant?: 'success' | 'error' | 'info',
) => void;

/** Normalize an explicit screen route path (ensuring a leading slash and no trailing slash). */
export function normalizeScreenPath(rawPath: unknown): string | undefined {
  if (typeof rawPath !== 'string') return undefined;
  const trimmed = rawPath.trim();
  if (!trimmed) return undefined;
  const normalized = `/${trimmed.replace(/^\/+/, '')}`;
  return normalized.length > 1 ? normalized.replace(/\/+$/, '') : normalized;
}

/** Derive a canonical route slug fallback from a screen name. */
export function deriveScreenPath(name: string): string {
  const raw = String(name || '').trim();
  if (!raw || /^(home|home\s*page|landing|landing\s*page|index)$/i.test(raw)) {
    return '/';
  }
  if (
    /^(login|log\s*in|sign\s*in|signin|auth|authentication)(\s*[/&]\s*(signup|sign\s*up|register))?$/i.test(
      raw,
    )
  ) {
    return '/login';
  }
  const slug = raw
    .replace(/([a-z0-9])([A-Z])/g, '$1-$2')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
  return slug ? `/${slug}` : '/';
}

/** Infer a canonical Build Coach stack spec from explicit blueprint stack or architecture prose. */
export function inferStackFromArchitecture(bp: Blueprint): StackSpec {
  const backend = (bp.architecture?.backend || '').toLowerCase();
  const frontend = (bp.architecture?.frontend || '').toLowerCase();
  const database = (bp.architecture?.database || '').toLowerCase();
  const authText = (bp.architecture?.auth || '').toLowerCase();

  const framework: StackSpec['framework'] =
    bp.stack?.framework === 'next' ||
    bp.stack?.framework === 'express' ||
    bp.stack?.framework === 'fastify'
      ? bp.stack.framework
      : backend.includes('fastify')
        ? 'fastify'
        : backend.includes('express')
          ? 'express'
          : backend.includes('next') || frontend.includes('next')
            ? 'next'
            : 'express';

  const db: StackSpec['db'] =
    bp.stack?.db === 'postgres' ||
    bp.stack?.db === 'supabase' ||
    bp.stack?.db === 'mongo'
      ? bp.stack.db
      : database.includes('supabase')
        ? 'supabase'
        : database.includes('mongo')
          ? 'mongo'
          : 'postgres';

  const auth: StackSpec['auth'] =
    bp.stack?.auth === 'jwt' ||
    bp.stack?.auth === 'clerk' ||
    bp.stack?.auth === 'nextauth'
      ? bp.stack.auth
      : authText.includes('clerk')
        ? 'clerk'
        : authText.includes('nextauth') ||
            authText.includes('next-auth') ||
            authText.includes('auth.js')
          ? 'nextauth'
          : 'jwt';

  return { framework, db, auth };
}

/** Build a compact, canonical Build Coach-compatible blueprint JSON string without code or diagrams. */
export function buildCanonicalBlueprintJson(
  bp: Blueprint,
  meta?: BlueprintExportMeta,
): string {
  const sourceBuildx: Record<string, string> = {};
  if (meta?.buildxId?.trim()) sourceBuildx.id = meta.buildxId.trim();
  if (meta?.buildxUrl?.trim()) sourceBuildx.url = meta.buildxUrl.trim();
  if (bp.githubUrl?.trim()) sourceBuildx.githubUrl = bp.githubUrl.trim();

  const payload = {
    appName: bp.appName,
    description: bp.description,
    targetUsers: bp.targetUsers,
    complexity: bp.complexity,
    stack: inferStackFromArchitecture(bp),
    architecture: bp.architecture,
    features: {
      authentication: bp.features?.authentication ?? [],
      core: bp.features?.core ?? [],
      admin: bp.features?.admin ?? [],
      optional: bp.features?.optional ?? [],
    },
    schema: bp.schema ?? [],
    endpoints: (bp.endpoints ?? []).map((ep) => ({
      ...ep,
      path: ep.path.startsWith('/') ? ep.path : `/${ep.path}`,
    })),
    screens: (bp.screens ?? []).map((screen) => ({
      ...screen,
      path: normalizeScreenPath(screen.path) ?? deriveScreenPath(screen.name),
    })),
    ...(bp.userStories?.length ? { userStories: bp.userStories } : {}),
    ...(bp.tasks?.length ? { tasks: bp.tasks } : {}),
    ...(bp.assumptions?.length ? { assumptions: bp.assumptions } : {}),
    ...(bp.openQuestions?.length ? { openQuestions: bp.openQuestions } : {}),
    ...(bp.productArchetype ? { productArchetype: bp.productArchetype } : {}),
    ...(bp.layoutParadigm ? { layoutParadigm: bp.layoutParadigm } : {}),
    ...(bp.primaryLandingScreenId
      ? { primaryLandingScreenId: bp.primaryLandingScreenId }
      : {}),
    ...(Object.keys(sourceBuildx).length > 0 ? { sourceBuildx } : {}),
  };

  return JSON.stringify(payload, null, 2) + '\n';
}

/** Build the Build Coach Studio URL for either public direct import or manual paste fallback. */
export function getBuildCoachStudioUrl(options: BuildCoachUrlOptions = {}): string {
  const base = (
    options.baseUrl ||
    import.meta.env?.VITE_BUILD_COACH_URL ||
    'http://localhost:5173'
  ).replace(/\/+$/, '');
  if (options.buildxId && options.isPublic) {
    return `${base}/new?buildxId=${encodeURIComponent(options.buildxId)}&theme=night`;
  }
  return `${base}/new?theme=night`;
}

/** Sanitize malformed effort cost strings (such as ",000" or "$,000") for display. */
export function sanitizeEffortCostDisplay(raw: string | undefined): string {
  if (raw === null || raw === undefined) return 'Estimate on request';
  const trimmed = String(raw).trim();
  if (!trimmed || /^[,\s]+\d+/.test(trimmed) || /^\$\s*,+\s*\d+/.test(trimmed)) {
    return 'Estimate on request';
  }
  return trimmed;
}

/** Compute a URL-safe filename slug for downloaded blueprint artifacts. */
export function blueprintFileSlug(appName?: string): string {
  return (
    (appName || 'app')
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-|-$/g, '') || 'app'
  );
}

/** Build sourceBuildx metadata when a saved blueprint ID is present. */
export function buildBlueprintExportMeta(
  blueprintId?: string | null,
): BlueprintExportMeta {
  if (!blueprintId) return {};
  const origin =
    typeof window !== 'undefined' && window.location?.origin
      ? window.location.origin
      : '';
  return {
    buildxId: blueprintId,
    ...(origin ? { buildxUrl: `${origin}/blueprint/${blueprintId}` } : {}),
  };
}

/** Copy canonical blueprint.json to the system clipboard with user toast feedback. */
export async function copyBlueprintJson(
  blueprint: Blueprint,
  blueprintId?: string | null,
  onToast?: BlueprintExportToastFn,
): Promise<void> {
  const json = buildCanonicalBlueprintJson(
    blueprint,
    buildBlueprintExportMeta(blueprintId),
  );
  if (typeof navigator === 'undefined' || !navigator.clipboard?.writeText) {
    onToast?.('Clipboard unavailable — download blueprint.json instead', 'error');
    return;
  }
  try {
    await navigator.clipboard.writeText(json);
    onToast?.('Blueprint JSON copied to clipboard', 'success');
  } catch {
    onToast?.('Could not copy Blueprint JSON to clipboard', 'error');
  }
}

/** Download canonical blueprint.json as <slug>.blueprint.json in the browser. */
export function downloadBlueprintJsonFile(
  blueprint: Blueprint,
  blueprintId?: string | null,
  onToast?: BlueprintExportToastFn,
): void {
  const json = buildCanonicalBlueprintJson(
    blueprint,
    buildBlueprintExportMeta(blueprintId),
  );
  const filename = `${blueprintFileSlug(blueprint.appName)}.blueprint.json`;
  const blob = new Blob([json], { type: 'application/json;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = filename;
  document.body.appendChild(anchor);
  anchor.click();
  document.body.removeChild(anchor);
  URL.revokeObjectURL(url);
  onToast?.(`${filename} downloaded`, 'success');
}

/** Launch Build Coach Studio, copying blueprint.json first when the blueprint is private or unsaved. */
export function verifyBlueprintInBuildCoach(options: {
  blueprint: Blueprint;
  blueprintId?: string | null;
  isPublic?: boolean;
  onToast?: BlueprintExportToastFn;
}): void {
  const hasPublicId = Boolean(options.blueprintId && options.isPublic);
  const coachUrl = getBuildCoachStudioUrl({
    buildxId: options.blueprintId,
    isPublic: hasPublicId,
  });

  if (!hasPublicId) {
    const json = buildCanonicalBlueprintJson(
      options.blueprint,
      buildBlueprintExportMeta(options.blueprintId),
    );
    if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
      void navigator.clipboard.writeText(json).catch(() => {});
    }
    options.onToast?.(
      'Blueprint JSON copied — paste into Build Coach Studio',
      'success',
    );
  }

  if (typeof window !== 'undefined') {
    window.open(coachUrl, '_blank', 'noopener,noreferrer');
  }
}
