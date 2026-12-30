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

const AGO = new Intl.RelativeTimeFormat('en', { numeric: 'auto' });

/** "3 days ago" in the first week, and after that the date: "on 12 Dec 2026". */
export function timeAgo(value: string, now = Date.now()): string {
  const minutes = Math.floor((now - new Date(value).getTime()) / 60_000);
  if (Number.isNaN(minutes)) return '';
  if (minutes < 1) return 'just now';
  if (minutes < 60) return AGO.format(-minutes, 'minute');
  if (minutes < 1440) return AGO.format(-Math.floor(minutes / 60), 'hour');
  if (minutes < 10_080) return AGO.format(-Math.floor(minutes / 1440), 'day');
  return `on ${new Date(value).toLocaleDateString([], { dateStyle: 'medium' })}`;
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

/** Parse flow strings like "React → Express → PostgreSQL" into step labels */
export function parseFlow(flow: string): string[] {
  if (!flow?.trim()) return [];

  const normalized = flow
    .replace(/[\u2794\u279C\u27A1\u27F6\u2192\u21D2\u21E8]/g, ' → ')
    .replace(/\s*(?:->|=>)\s*/g, ' → ');

  // "submits to backend" is one step, unless there are no arrows at all.
  const steps = normalized
    .split(normalized.includes('→') ? '→' : /\s+to\s+/i)
    .map((s) => s.trim())
    .filter(Boolean);

  if (steps.length > 1) return steps;

  // Avoid splitting on bare ">" — it breaks paths and comparisons
  return steps.length === 1 ? steps : [];
}

/** Where a step of the path happens, as far as its place and its name tell. */
export function flowStepPlace(step: string, index: number): 'browser' | 'server' | 'data' {
  if (/sql|postgres|mongo|redis|dynamo|firebase|firestore|supabase|database|\bdb\b|storage|\bs3\b/i.test(step)) return 'data';
  return index === 0 ? 'browser' : 'server';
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
  { id: 'api', label: 'Endpoints' },
  { id: 'security', label: 'Security' },
  { id: 'health', label: 'Consistency' },
  { id: 'ui', label: 'Screens' },
  { id: 'architecture', label: 'Architecture' },
  { id: 'diagrams', label: 'Diagrams' },
  { id: 'effort', label: 'Effort' },
] as const;
