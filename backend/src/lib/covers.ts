import { createHash } from 'crypto';
import { coverOf, picturesOf, type AppCover, type AppPictures } from './codegen/cover';
import { getBlueprintFile, listBlueprintSources, parseBlueprintJson } from './db';
import type { Blueprint } from './types';

const MOST_KEPT = 500;
/** The files with the look of an app, for Next.js and for the rest. */
const THEME_FILES = ['frontend/src/app/globals.css', 'frontend/src/index.css'];

const kept = new Map<string, { key: string; cover: AppCover | null }>();

function draw(id: string, blueprint: string, css?: string): AppCover | null {
  try {
    return coverOf(parseBlueprintJson(blueprint, id), css);
  } catch {
    // A card can do without a picture.
    return null;
  }
}

/**
 * The covers of the projects on a page of a list, by their ids: a person's own, or the public ones. Each takes
 * a few milliseconds to work out, so it is kept until the project changes, and other requests get
 * their turn in between.
 */
export async function listCovers(userId: string | null, page = 0): Promise<Record<string, AppCover>> {
  const covers: Record<string, AppCover> = {};
  for (const { id, blueprint, file } of await listBlueprintSources(userId, page, THEME_FILES)) {
    const key = createHash('sha256').update(blueprint).update('\0').update(file ?? '').digest('base64');
    let entry = kept.get(id);
    if (entry?.key !== key) {
      await new Promise((resolve) => setImmediate(resolve));
      entry = { key, cover: draw(id, blueprint, file) };
      kept.delete(id);
      kept.set(id, entry);
      if (kept.size > MOST_KEPT) kept.delete(kept.keys().next().value!);
    }
    if (entry.cover) covers[id] = entry.cover;
  }
  return covers;
}

/** The pictures on the page of a project: its start page and each of its screens. Null if it cannot be drawn. */
export async function listPictures(id: string, blueprint: Blueprint): Promise<AppPictures | null> {
  const files = await Promise.all(THEME_FILES.map((file) => getBlueprintFile(id, file)));
  try {
    return picturesOf(blueprint, files.find(Boolean)?.content);
  } catch {
    return null;
  }
}
