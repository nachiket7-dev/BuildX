import { latestBuild } from '../agent/store';
import { isSettingsFile } from '../agent/validation';
import { planApp, type AppScreen } from '../codegen/appPlan';
import { starterFiles } from '../codegen/foundation';
import { authorship, isWholeApp } from '../codegen/project';
import { getBlueprintFiles } from '../db';
import type { Blueprint } from '../types';

/** What a preview gets of a project. */

type Files = Record<string, string>;

interface PreviewedProject {
  id: string;
  /** The owner. */
  userId: string | null;
  parsedBlueprint: Blueprint;
}

const isShown = (path: string) => path.startsWith('frontend/') && !isSettingsFile(path);
const isServer = (path: string) => /^backend\/(?:src\/.+\.ts|examples\.json)$/.test(path);
const only = (files: Files, wanted: (path: string) => boolean): Files => Object.fromEntries(Object.entries(files).filter(([path]) => wanted(path)));

const savedFiles = async (id: string): Promise<Files> => Object.fromEntries((await getBlueprintFiles(id)).map(({ path, content }) => [path, content]));

/**
 * The server half of an app. A preview runs it in the browser, so whoever sees the preview can read
 * it. People other than the owner only get the project's own while BuildX wrote all of it, because
 * what a person writes there can be private. In its place they get one that is made from the blueprint.
 */
async function serverHalf({ id, userId, parsedBlueprint }: PreviewedProject, saved: Files, isOwner: boolean): Promise<Files> {
  const own = only(saved, isServer);
  if (isWholeApp(own) && userId) {
    if (isOwner) return own;
    const written = (await latestBuild(userId, id))?.written ?? {};
    const { isOurs } = await authorship({ userId, blueprintId: id, blueprint: parsedBlueprint, written }, own);
    if (Object.entries(own).every(([path, content]) => isOurs(path, content))) return own;
  }
  return only(starterFiles(parsedBlueprint), isServer);
}

export async function previewServer(project: PreviewedProject, isOwner: boolean): Promise<Files> {
  return serverHalf(project, await savedFiles(project.id), isOwner);
}

/** The app as it is saved, or as it is made from the blueprint while there is no code yet. */
export async function previewSource(project: PreviewedProject, isOwner: boolean) {
  const saved = await savedFiles(project.id);
  const isSaved = Object.keys(saved).length > 0;
  return {
    files: only(isSaved ? saved : starterFiles(project.parsedBlueprint), isShown),
    server: await serverHalf(project, saved, isOwner),
    isSaved,
  };
}

function examplesIn(server: Files): Record<string, { id?: unknown }[]> {
  try {
    return JSON.parse(server['backend/examples.json'] ?? '{}');
  } catch {
    // It can have been changed by hand.
    return {};
  }
}

/**
 * The app and the addresses of the screens of the blueprint that it has. The pages of older apps are
 * not connected and have no address, so in their place this is what is made from the blueprint now.
 */
export async function previewScreens(project: PreviewedProject, isOwner: boolean) {
  const { screens } = planApp(project.parsedBlueprint);
  const saved = await savedFiles(project.id);
  const isSaved = isWholeApp(saved);
  const app = isSaved ? saved : starterFiles(project.parsedBlueprint);
  const server = await serverHalf(project, app, isOwner);
  const examples = examplesIn(server);
  // A page about one entry shows an example.
  const addressOf = ({ route, page }: AppScreen) =>
    route.replace(/:\w+/g, encodeURIComponent(String(examples[page.table?.name ?? '']?.[0]?.id ?? 1)));
  return {
    files: only(app, isShown),
    server,
    screens: Object.fromEntries(screens.filter(({ file }) => file in app).map((screen) => [screen.name, addressOf(screen)])),
    isSaved,
  };
}
