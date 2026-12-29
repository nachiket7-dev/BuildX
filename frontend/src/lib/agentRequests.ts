import type { RuntimeErrorPayload } from '../context/VFSContext';
import { analyzeBlueprintConsistency } from './blueprintConsistency';
import type { Blueprint } from './types';

/** Requests that a button sends to the agent. */

export const IMPROVE_DESIGN =
  'Improve the design of this app: its visual hierarchy, spacing, contrast and behavior on small screens. Keep its colors and everything that works. Look at the actual files first, then check your changes.';

export function fixRequest({ title, message, path, line }: RuntimeErrorPayload): string {
  const place = path ? ` in ${path}${line ? `, line ${line}` : ''}` : '';
  return `Fix this error from the preview${place}: ${title && title !== 'App error' ? `${title}. ` : ''}${message}`;
}

const MOST = 3;
const sentence = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);
const plain = (text: string) => text.toLowerCase().replace(/[^a-z0-9]/g, '');

interface Known {
  problem: RuntimeErrorPayload | null;
  files: Record<string, string>;
  blueprint: { screens?: { name: string; components?: string }[]; features?: { optional?: string[] } } | null;
}

/**
 * What to ask the agent for next: an error first, then the pages of the blueprint that are not built
 * yet, then the ideas that the blueprint left for later.
 */
export function suggestions({ problem, files, blueprint }: Known): string[] {
  const unbuilt = Object.entries(files).filter(([, content]) => content.includes('title="This page is still to be built"')).map(([path]) => path);
  const pages = (blueprint?.screens ?? []).flatMap(({ name, components }) => {
    const isUnbuilt = unbuilt.some((path) => plain(path).includes(plain(name)));
    return isUnbuilt ? [`Build the ${name} page${components ? `: ${components}` : ''}`] : [];
  });
  const later = (blueprint?.features?.optional ?? []).map((feature) => `Add this feature: ${sentence(feature)}`);
  return [...(problem ? [fixRequest(problem)] : []), ...pages, ...later, 'Make the start page more inviting', 'Add a search to the longest list'].slice(0, MOST);
}

/**
 * Ideas for the next change to a blueprint: the features it left for later, then the screens that nothing
 * feeds with data, then changes that suit any app.
 */
export function refinements(blueprint: Blueprint): { label: string; request: string }[] {
  const later = (blueprint.features?.optional ?? []).map((feature) => ({
    label: sentence(feature),
    request: `Add this feature: ${sentence(feature)}`,
  }));
  const unconnected = analyzeBlueprintConsistency(blueprint).issues.flatMap(({ kind, subject }) =>
    kind === 'orphan-screen'
      ? [{ label: `Connect the ${subject} screen`, request: `Add the endpoints and tables that the ${subject} screen needs` }]
      : [],
  );
  const general = ['Add email notifications', 'Add an area for administrators', 'Add a search with filters']
    .map((request) => ({ label: request, request }));
  return [...later, ...unconnected, ...general].slice(0, MOST + 1);
}
