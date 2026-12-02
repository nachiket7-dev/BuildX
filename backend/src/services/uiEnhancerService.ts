import type { Blueprint } from '../lib/types';
import { completeWithPipelineFallback } from '../lib/llm/router';
import { UI_DESIGN_RULES } from '../prompts/uiGenerator';
import { cleanModelOutput } from '../lib/codegen/agent';
import { isPlausibleFrontendApp } from '../lib/codegen/skeletonizer';
import { validateFile } from '../lib/agent/validation';
import {
  getBlueprintOwnedByUser,
  getBlueprintFiles,
  saveBlueprintFilesAtomically,
} from '../lib/db';
import { getLanguageFromPath } from './vfsService';

export interface EnhanceUIResult {
  updatedFiles: Record<string, string>;
  modelUsed: string;
  usedFallback: boolean;
}

/**
 * Build the UI enhancement prompt with the existing blueprint context + current entry component.
 */
function buildEnhanceUiPrompt(
  blueprint: Blueprint,
  existingAppCode: string,
  targetPath: string,
  isNext: boolean,
): string {
  const appName = blueprint.appName ?? 'App';
  const description = blueprint.description ?? '';
  const schema = blueprint.schema ?? [];
  const endpoints = blueprint.endpoints ?? [];
  const screens = blueprint.screens ?? [];
  const features = blueprint.features;

  const schemaNames = schema.map((t: any) => t.table).join(', ');
  const endpointPaths = endpoints.slice(0, 8).map((e: any) => `${e.method} ${e.path}`).join(', ');
  const screenNames = screens.map((s: any) => s.name).join(', ');

  const coreFeatures = [
    ...(features?.authentication ?? []),
    ...(features?.core ?? []),
  ].slice(0, 6).join(', ');

  return `You are an expert React/Tailwind UI engineer upgrading a low-fidelity template to a cohesive, domain-authentic, anti-AI-slop interface.

APPLICATION CONTEXT:
- App Name: ${appName}
- Description: ${description}
- Target Entry File: ${targetPath}
- Domain Screens: ${screenNames || 'Dashboard, Users, Analytics, Settings'}
- Database Tables: ${schemaNames || 'users, records'}
- API Endpoints: ${endpointPaths || 'GET /api/v1/records, POST /api/v1/records'}
- Core Features: ${coreFeatures || 'User management, Data analytics, Reporting'}

EXISTING ${targetPath} (TO UPGRADE):
\`\`\`tsx
${existingAppCode.slice(0, 4000)}
\`\`\`

${UI_DESIGN_RULES}

TASK:
Upgrade ${targetPath} into a complete, self-contained TypeScript React component module that builds cleanly with Vite/Next.js AND renders directly in preview.

STRICT REQUIREMENTS:
1. Output ONLY raw TypeScript/TSX source code — no markdown fences, no commentary.
2. Start with ${isNext ? `'use client'; and ` : ''}explicit ES imports (e.g. \`import React, { useState, useEffect } from 'react';\` and \`lucide-react\` icons) and export the root component as \`export default function ${isNext ? 'Page' : 'App'}()\`.
3. Build around ${appName}'s actual primary job and screens (${screenNames.split(',').slice(0, 4).join(', ') || 'Overview, Records, Activity, Settings'}) with working navigation, search/filtering, interactive states, and domain-appropriate data views (charts, tables, catalogs, or consoles as fits the domain).
4. Use Tailwind CSS utility classes for styling and set an explicit background and text color on the root container matching the chosen domain theme.
5. Seed all data with realistic domain-specific values matching the ${appName} business context.

Output the upgraded ${targetPath} source code now:`;
}

/**
 * Core UI Enhancement Service
 * Calls the LLM to upgrade the primary frontend entry component in VFS.
 */
export async function enhanceVfsUi(blueprintId: string, userId: string): Promise<EnhanceUIResult> {
  // 1. Load owned blueprint metadata
  const rawBlueprint = await getBlueprintOwnedByUser(blueprintId, userId);
  if (!rawBlueprint) {
    throw new Error(`Blueprint ${blueprintId} not found or not owned by you`);
  }
  const blueprint: Blueprint = (rawBlueprint as any).parsedBlueprint || rawBlueprint;
  const isNext =
    blueprint.stack?.framework === 'next' ||
    Boolean(blueprint.architecture?.frontend?.toLowerCase().includes('next'));

  // 2. Load current VFS files to get existing entry content
  const existingFiles = await getBlueprintFiles(blueprintId);
  const existingFileMap: Record<string, string> = {};
  for (const f of existingFiles) {
    existingFileMap[f.path] = f.content;
  }

  // Find the primary entry file from priority list
  const priorityPaths = isNext
    ? [
        'frontend/src/app/page.tsx',
        'src/app/page.tsx',
        'frontend/src/App.tsx',
        'src/App.tsx',
        'App.tsx',
      ]
    : [
        'frontend/src/App.tsx',
        'src/App.tsx',
        'App.tsx',
        'frontend/src/App.jsx',
        'src/App.jsx',
        'frontend/src/app/page.tsx',
        'src/app/page.tsx',
      ];

  let appFilePath = priorityPaths.find((p) => Boolean(existingFileMap[p]));
  const existingAppCode = appFilePath ? existingFileMap[appFilePath] : '';

  if (!appFilePath) {
    appFilePath = isNext ? 'frontend/src/app/page.tsx' : 'frontend/src/App.tsx';
  }

  // 3. Build LLM prompt
  const messages = [
    {
      role: 'user' as const,
      content: buildEnhanceUiPrompt(blueprint, existingAppCode, appFilePath, isNext),
    },
  ];

  // 4. Call the UI-specialized PREVIEW_GENERATION pipeline (Gemini 4 Hydrogen / prototype Kimi K3 primary)
  const { text: enhancedCode, usedFallback, model: modelUsed } = await completeWithPipelineFallback(
    'PREVIEW_GENERATION',
    messages,
    { maxTokens: 6000, temperature: 0.25 }
  );

  const cleanedCode = cleanModelOutput(enhancedCode);
  if (!cleanedCode || cleanedCode.length < 100 || !isPlausibleFrontendApp(cleanedCode)) {
    throw new Error('LLM returned empty or invalid UI enhancement component module');
  }
  const diagnostics = validateFile(appFilePath, cleanedCode);
  if (diagnostics.length) {
    throw new Error(`UI enhancement output failed syntax validation: ${diagnostics[0]}`);
  }

  // 5. Persist updated entry component atomically with optimistic CAS check
  const language = getLanguageFromPath(appFilePath);
  await saveBlueprintFilesAtomically(
    blueprintId,
    [{ path: appFilePath, content: cleanedCode, language }],
    { expected: { [appFilePath]: existingAppCode } }
  );

  // 6. Return updated file tree so the frontend can hot-reload
  const updatedFiles: Record<string, string> = {
    ...existingFileMap,
    [appFilePath]: cleanedCode,
  };

  console.log(`[UIEnhancer] Upgraded ${appFilePath} for blueprint ${blueprintId} via ${modelUsed} (fallback: ${usedFallback})`);

  return { updatedFiles, modelUsed, usedFallback };
}
