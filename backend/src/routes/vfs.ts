import { Router, Request, Response } from 'express';
import rateLimit from 'express-rate-limit';
import { generateVFSFromBlueprint, getLanguageFromPath } from '../services/vfsService';
import { enhanceVfsUi } from '../services/uiEnhancerService';

import {
  getBlueprintForUser,
  getBlueprintOwnedByUser,
  getBlueprintFiles,

  saveBlueprintFilesAtomically,
} from '../lib/db';
import { acquireWorkspace } from '../lib/agent/store';
import { isWorkspacePath } from '../lib/agent/validation';
import { optionalAuth, requireAuth } from '../lib/auth';

const router = Router();

const enhanceLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: 10,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'UI enhancement rate limit hit. Please wait a minute before trying again.' },
});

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
    const spec = (blueprint as any).parsedBlueprint || blueprint;
    const vfsMap = generateVFSFromBlueprint(spec);
    const savedFiles = Object.entries(vfsMap).map(([path, content]) => ({ path, content, language: getLanguageFromPath(path) }));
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
    return res.status(500).json({ error: 'Failed to initialize VFS workspace' });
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

    const blueprint = await getBlueprintForUser(id, req.user?.userId || '', { incrementViews: false });
    if (!blueprint) {
      return res.status(404).json({ error: 'Blueprint not found or access denied' });
    }

    // Reading a workspace must never repair, unwrap, or overwrite saved files.
    const isOwner = Boolean(req.user?.userId && blueprint.userId === req.user.userId);
    const rawFiles = await getBlueprintFiles(id);
    const files = isOwner
      ? rawFiles
      : rawFiles.filter(f => !/(^|\/)\.env($|\.)/.test(f.path) && !f.path.startsWith('backend/'));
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
 */
const handleVfsFileUpdate = async (req: Request, res: Response) => {
  try {
    const { id } = req.params;
    const { path, content, expectedContent } = req.body ?? {};

    if (
      !id ||
      !isWorkspacePath(path) ||
      path.length > 512 ||
      path.startsWith('/') ||
      path.split('/').includes('..') ||
      path.includes('\0') ||
      typeof content !== 'string' ||
      content.length > 2_000_000
    ) {
      return res.status(400).json({ error: 'Blueprint ID, path, and content are required' });
    }

    const blueprint = await getBlueprintOwnedByUser(id, req.user!.userId);
    if (!blueprint) {
      return res.status(404).json({ error: 'Blueprint not found or not owned by you' });
    }

    const language = getLanguageFromPath(path);
    if (expectedContent !== undefined && typeof expectedContent !== 'string') return res.status(400).json({ error: 'expectedContent must be a string' });
    await saveBlueprintFilesAtomically(id, [{ path, content, language }], expectedContent !== undefined ? { expected: { [path]: expectedContent } } : undefined);

    return res.json({
      success: true,
      data: {
        file: {
          path,
          content,
          language,
        },
      },
    });
  } catch (err: any) {
    if (err.code === 'WORKSPACE_CONFLICT') return res.status(409).json({ error: err.message });
    console.error('[VFS File Update Error]', err);
    return res.status(500).json({ error: 'Failed to update VFS file' });
  }
};

router.put('/:id/vfs/file', requireAuth, handleVfsFileUpdate);
router.patch('/:id/vfs/file', requireAuth, handleVfsFileUpdate);

/**
 * POST /api/blueprints/:id/enhance-ui
 * Upgrade existing VFS App.tsx to a high-fidelity dark glassmorphic React interface.
 * The LLM rewrites the primary app component with KPI cards, charts, tables, and realistic mock data.
 */
router.post('/:id/enhance-ui', requireAuth, enhanceLimiter, async (req: Request, res: Response) => {
  if (process.env.AGENT_QUEUE_ENABLED === 'true') return res.status(409).json({error:'Use a queued agent request to stage UI changes for review.'});
  let release: (() => Promise<void>) | undefined;
  try {
    const { id } = req.params;
    if (!isValidBlueprintId(id)) {
      return res.status(400).json({ error: 'Valid Blueprint ID is required' });
    }

    const blueprint = await getBlueprintOwnedByUser(id, req.user!.userId);
    if (!blueprint) {
      return res.status(404).json({ error: 'Blueprint not found or not owned by you' });
    }

    release = await acquireWorkspace(id);
    const result = await enhanceVfsUi(id, req.user!.userId);

    // Build structured file list for frontend VFSContext sync
    const files = Object.entries(result.updatedFiles).map(([path, content]) => ({
      path,
      content,
      language: getLanguageFromPath(path),
    }));

    return res.json({
      success: true,
      data: {
        id,
        files,
        fileTree: result.updatedFiles,
        modelUsed: result.modelUsed,
        usedFallback: result.usedFallback,
      },
    });
  } catch (err: any) {
    if (err?.status === 409 || err?.code === 'WORKSPACE_CONFLICT') {
      return res.status(409).json({ error: err.message });
    }
    console.error('[VFS Enhance UI Error]', err);
    return res.status(500).json({ error: 'Failed to enhance UI' });
  } finally {
    await release?.();
  }
});

export default router;
