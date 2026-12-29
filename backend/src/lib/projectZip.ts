import archiver from 'archiver';
import type { Response } from 'express';
import { generateAgentExportFiles, generateBlueprintJsonFile, type BlueprintExportMeta } from './agentExports';
import { starterFiles } from './codegen/foundation';
import { toKebabCase } from './codegen/words';
import { generateSpecDocFiles } from './specExports';
import type { Blueprint } from './types';

/** Sends a project as a zip file: the texts for AI tools only, the files that were saved, or the starter. */
export function streamProjectZip(
  bp: Blueprint,
  res: Response,
  savedFiles?: Record<string, string>,
  { mode = 'full', meta }: { mode?: 'full' | 'agent'; meta?: BlueprintExportMeta } = {},
): void {
  const slug = toKebabCase(bp.appName).replace(/[^a-z0-9-]/g, '') || 'project';
  const files = mode === 'agent' ? generateAgentExportFiles(bp, meta)
    : !savedFiles ? starterFiles(bp, meta)
      : {
        ...generateAgentExportFiles(bp, meta),
        ...generateSpecDocFiles(bp),
        ...savedFiles,
        ...(meta ? { 'blueprint.json': generateBlueprintJsonFile(bp, meta) } : {}),
      };

  res.setHeader('Content-Type', 'application/zip');
  res.setHeader('Content-Disposition', `attachment; filename="${slug}-${mode === 'agent' ? 'agent-kit' : 'scaffold'}.zip"`);
  const archive = archiver('zip', { zlib: { level: 6 } });
  archive.on('error', () => res.destroy());
  archive.pipe(res);
  for (const [name, content] of Object.entries(files)) {
    if (!name || name.startsWith('/') || name.includes('\\') || name.split('/').includes('..')) continue;
    archive.append(content, { name });
  }
  void archive.finalize();
}
