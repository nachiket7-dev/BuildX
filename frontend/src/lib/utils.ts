import { type ClassValue, clsx } from 'clsx';
import { twMerge } from 'tailwind-merge';
import type { HttpMethod } from './types';

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs));
}

/** Formats a count with the matching noun form, e.g. "1 table" or "3 tables". */
export function countLabel(count: number, singular: string, plural = `${singular}s`): string {
  return `${count} ${count === 1 ? singular : plural}`;
}

export function methodClass(method: HttpMethod): string {
  const map: Record<HttpMethod, string> = {
    GET: 'method-get',
    POST: 'method-post',
    PUT: 'method-put',
    PATCH: 'method-patch',
    DELETE: 'method-delete',
  };
  return map[method] ?? 'method-get';
}

export function complexityMetaClass(complexity: string): string {
  if (complexity === 'Low') return 'bp-meta bp-meta--complexity-low';
  if (complexity === 'High') return 'bp-meta bp-meta--complexity-high';
  return 'bp-meta bp-meta--complexity-medium';
}

/** @deprecated Use complexityMetaClass for blueprint header pills */
export function complexityColor(complexity: string): string {
  if (complexity === 'Low') return 'text-emerald-400 border-emerald-400/30 bg-emerald-400/10';
  if (complexity === 'High') return 'text-red-400 border-red-400/30 bg-red-400/10';
  return 'text-amber-400 border-amber-400/30 bg-amber-400/10';
}

/** Parse flow strings like "React → Express → PostgreSQL" into step labels */
export function parseFlow(flow: string): string[] {
  if (!flow?.trim()) return [];

  const normalized = flow
    .replace(/[\u2794\u279C\u27A1\u27F6\u2192\u21D2\u21E8]/g, ' → ')
    .replace(/\s*(?:->|=>)\s*/g, ' → ')
    .replace(/\s+to\s+/gi, ' → ');

  const steps = normalized
    .split('→')
    .map((s) => s.trim())
    .filter(Boolean);

  if (steps.length > 1) return steps;

  // Avoid splitting on bare ">" — it breaks paths and comparisons
  return steps.length === 1 ? steps : [];
}

export function flowStepRole(index: number, total: number): string {
  if (total <= 1) return 'End-to-end request path';
  if (index === 0) return 'Client / Frontend';
  if (index === total - 1) return 'Database / Storage';
  return 'API / Backend';
}

/** Prefer parsed flow steps; fall back to stack layers when flow is one blob */
export function resolveFlowSteps(flow: string, stack?: { frontend: string; backend: string; database: string }): string[] {
  const parsed = parseFlow(flow);
  if (parsed.length > 1) return parsed;

  if (stack) {
    const fromStack = [stack.frontend, stack.backend, stack.database]
      .map((s) => s.trim())
      .filter(Boolean);
    if (fromStack.length > 1) return fromStack;
  }

  return parsed.length ? parsed : ['Request flow'];
}

export const EXAMPLE_IDEAS = [
  {
    label: 'Food Delivery',
    idea: 'A food delivery app with restaurant listings, real-time order tracking, cart, reviews, and Stripe payments',
  },
  {
    label: 'CRM SaaS',
    idea: 'A SaaS CRM for small businesses with contacts, deal pipelines, email tracking, tasks, and team collaboration',
  },
  {
    label: 'EdTech Platform',
    idea: 'An online learning platform with video courses, quizzes, progress tracking, certificates, and instructor dashboards',
  },
  {
    label: 'Freelance Marketplace',
    idea: 'A freelance marketplace connecting clients with developers — with job postings, bids, contracts, and escrow payments',
  },
  {
    label: 'Real Estate',
    idea: 'A real estate platform with property listings, virtual tours, mortgage calculator, saved searches, and agent profiles',
  },
  {
    label: 'HealthTech',
    idea: 'A healthcare app with doctor listings, appointment booking, video consultations, prescriptions, and patient records',
  },
  {
    label: 'E-Commerce',
    idea: 'A multi-vendor e-commerce marketplace with product listings, inventory management, orders, reviews, and seller analytics',
  },
  {
    label: 'Social Fitness',
    idea: 'A fitness social app where users log workouts, track goals, follow friends, join challenges, and share achievements',
  },
] as const;

export const TABS = [
  { id: 'features', label: 'Features' },
  { id: 'plan', label: 'Plan' },
  { id: 'schema', label: 'Database' },
  { id: 'api', label: 'API Endpoints' },
  { id: 'security', label: 'Security' },
  { id: 'health', label: 'Consistency' },
  { id: 'ui', label: 'UI Screens' },
  { id: 'architecture', label: 'Architecture' },
  { id: 'diagrams', label: 'Diagrams' },
  { id: 'effort', label: 'Effort' },
] as const;

/**
 * Generate a cryptographically secure random state string for OAuth CSRF protection.
 * Uses crypto.getRandomValues for security instead of Math.random.
 */
export function generateOAuthState(): string {
  const bytes = new Uint8Array(24);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

/** Start the GitHub OAuth flow for either a new session or an account link. */
export function startGithubOAuth(mode: 'login' | 'link', redirectPath: string): void {
  sessionStorage.setItem('buildx_auth_redirect', redirectPath);
  if (mode === 'link') {
    sessionStorage.setItem('buildx_github_link', 'true');
  } else {
    sessionStorage.removeItem('buildx_github_link');
  }

  const state = generateOAuthState();
  sessionStorage.setItem('buildx_github_oauth_state', state);
  const clientId = import.meta.env.VITE_GITHUB_CLIENT_ID || '';
  const redirectUri = encodeURIComponent(window.location.origin + '/login/callback');
  window.location.href = `https://github.com/login/oauth/authorize?client_id=${clientId}&scope=user:email,repo&redirect_uri=${redirectUri}&state=${state}`;
}
