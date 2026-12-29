import { Router, Request, Response } from 'express';
import { starterFiles } from '../lib/codegen/foundation';
import { getLanguageFromPath } from '../services/vfsService';
import {
  getBlueprintForUser,
  getBlueprintOwnedByUser,
  getBlueprintFiles,
  saveBlueprintFilesAtomically,
} from '../lib/db';
import { stagedChanges, type StagedChange } from '../lib/agent/changes';
import { isSettingsFile, isWorkspacePath } from '../lib/agent/validation';
import { optionalAuth, requireAuth } from '../lib/auth';
import { readFiles } from '../lib/requestBody';

const router = Router();

function isValidBlueprintId(id?: string): id is string {
  return Boolean(id && id.length >= 6 && id.length <= 16);
}

/**
 * POST /api/blueprints/:id/vfs/init
 * Initialize a missing VFS file tree without replacing saved work
 */
router.post('/:id/vfs/init', requireAuth, async (req: Request, res: Response) => {
  try {
    const { id } = req.params;
    if (!isValidBlueprintId(id)) {
      return res.status(400).json({ error: 'Valid Blueprint ID is required' });
    }

    const blueprint = await getBlueprintOwnedByUser(id, req.user!.userId);
    if (!blueprint) {
      return res.status(404).json({ error: 'Blueprint not found' });
    }

    // Initialization is idempotent: never regenerate scaffolds when files already exist.
    const existing = await getBlueprintFiles(id);
    if (existing.length) {
      return res.json({ success: true, data: { id, files: existing, fileTree: Object.fromEntries(existing.map(f => [f.path, f.content])) } });
    }
    const savedFiles = Object.entries(starterFiles(blueprint.parsedBlueprint)).map(([path, content]) => ({ path, content, language: getLanguageFromPath(path) }));
    await saveBlueprintFilesAtomically(id, savedFiles, { onlyIfEmpty: true });
    const authoritative = await getBlueprintFiles(id);

    return res.json({
      success: true,
      data: {
        id,
        files: authoritative,
        fileTree: Object.fromEntries(authoritative.map(file => [file.path, file.content])),
      },
    });
  } catch (err: any) {
    console.error('[VFS Init Error]', err);
    return res.status(500).json({ error: 'The project files could not be prepared. Please try again.' });
  }
});

/**
 * GET /api/blueprints/:id/vfs
 * Read the stored VFS snapshot without mutating it
 */
router.get('/:id/vfs', optionalAuth, async (req: Request, res: Response) => {
  try {
    const { id } = req.params;
    if (!id) {
      return res.status(400).json({ error: 'Blueprint ID is required' });
    }

    const blueprint = await getBlueprintForUser(id, req.user?.userId || '');
    if (!blueprint) {
      return res.status(404).json({ error: 'Blueprint not found or access denied' });
    }

    // Reading a workspace must never repair, unwrap, or overwrite saved files.
    const isOwner = Boolean(req.user?.userId && blueprint.userId === req.user.userId);
    const rawFiles = await getBlueprintFiles(id);
    const files = isOwner
      ? rawFiles
      : rawFiles.filter(f => !isSettingsFile(f.path) && !f.path.startsWith('backend/'));
    const fileTree = Object.fromEntries(files.map(file => [file.path, file.content]));

    return res.json({
      success: true,
      data: {
        id,
        files,
        fileTree,
      },
    });
  } catch (err: any) {
    console.error('[VFS Fetch Error]', err);
    return res.status(500).json({ error: 'Failed to fetch VFS files' });
  }
});

/**
 * PUT & PATCH /api/blueprints/:id/vfs/file
 * Update or create a single file in the VFS
 *
 * DELETE /api/blueprints/:id/vfs/file
 * Remove a single file. Repeating it is harmless.
 */
const handleVfsFileUpdate = async (req: Request, res: Response) => {
  try {
    const { id } = req.params;
    const { path, content, expectedContent } = req.body ?? {};
    const removing = req.method === 'DELETE';

    if (!id || !isWorkspacePath(path) || (!removing && (typeof content !== 'string' || content.length > 2_000_000))) {
      return res.status(400).json({ error: removing ? 'Blueprint ID and path are required' : 'Blueprint ID, path, and content are required' });
    }

    const blueprint = await getBlueprintOwnedByUser(id, req.user!.userId);
    if (!blueprint) {
      return res.status(404).json({ error: 'Blueprint not found or not owned by you' });
    }

    if (expectedContent !== undefined && typeof expectedContent !== 'string') return res.status(400).json({ error: 'expectedContent must be a string' });
    const file = removing ? null : { path, content, language: getLanguageFromPath(path) };
    await saveBlueprintFilesAtomically(id, file ? [file] : [], {
      ...(expectedContent !== undefined ? { expected: { [path]: expectedContent } } : {}),
      ...(removing ? { remove: [path] } : {}),
    });

    return res.json({ success: true, data: { file } });
  } catch (err: any) {
    if (err.code === 'WORKSPACE_CONFLICT') return res.status(409).json({ error: err.message });
    console.error('[VFS File Update Error]', err);
    return res.status(500).json({ error: 'The file could not be saved. Please try again.' });
  }
};

/** Many changes that a person accepted at once. */
const MAX_CHANGES = 500;

const isChange = ([path, change]: [string, StagedChange | null]) =>
  isWorkspacePath(path) && typeof change?.original === 'string' && typeof change.modified === 'string' && change.modified.length <= 2_000_000;

/**
 * POST /api/blueprints/:id/vfs/changes
 * Saves accepted changes in one step: all of them, or none if a file is no longer what it was
 */
router.post('/:id/vfs/changes', requireAuth, readFiles, async (req: Request, res: Response) => {
  try {
    const { id } = req.params;
    const changes = Object.entries((req.body?.changes ?? {}) as Record<string, StagedChange>);
    if (!changes.length || changes.length > MAX_CHANGES || !changes.every(isChange)) return res.status(400).json({ error: 'These changes cannot be saved.' });
    if (!(await getBlueprintOwnedByUser(id, req.user!.userId))) return res.status(404).json({ error: 'Blueprint not found or not owned by you' });

    const kept = changes.filter(([, change]) => !change.deleted);
    await saveBlueprintFilesAtomically(id, kept.map(([path, { modified }]) => ({ path, content: modified, language: getLanguageFromPath(path) })), {
      expected: Object.fromEntries(changes.map(([path, { original }]) => [path, original])),
      remove: changes.filter(([, change]) => change.deleted).map(([path]) => path),
    });
    return res.json({ success: true });
  } catch (err: any) {
    if (err.code === 'WORKSPACE_CONFLICT') return res.status(409).json({ error: err.message });
    console.error('[VFS Changes Error]', err);
    return res.status(500).json({ error: 'The changes could not be saved. Please try again.' });
  }
});

/**
 * POST /api/blueprints/:id/vfs/starter
 * What would change if the app was built again from its blueprint. Saves nothing.
 */
router.post('/:id/vfs/starter', requireAuth, async (req: Request, res: Response) => {
  try {
    const { id } = req.params;
    const blueprint = await getBlueprintOwnedByUser(id, req.user!.userId);
    if (!blueprint) return res.status(404).json({ error: 'Blueprint not found or not owned by you' });
    const saved = Object.fromEntries((await getBlueprintFiles(id)).map((file) => [file.path, file.content]));
    const settings = Object.entries(saved).filter(([path]) => isSettingsFile(path));
    return res.json({ success: true, data: { stagedDiffs: stagedChanges(saved, { ...Object.fromEntries(settings), ...starterFiles(blueprint.parsedBlueprint) }) } });
  } catch (err: any) {
    console.error('[VFS Starter Error]', err);
    return res.status(500).json({ error: 'The app could not be built. Please try again.' });
  }
});

router.put('/:id/vfs/file', requireAuth, readFiles, handleVfsFileUpdate);
router.patch('/:id/vfs/file', requireAuth, readFiles, handleVfsFileUpdate);
router.delete('/:id/vfs/file', requireAuth, readFiles, handleVfsFileUpdate);

export default router;
