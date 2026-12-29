import type { BlueprintExportMeta } from '../agentExports';
import { projectFiles } from '../scaffold';
import type { Blueprint } from '../types';
import { appFiles } from './appFiles';
import { appGuide } from './appGuide';
import { planApp, type AppPlan } from './appPlan';
import { buildContract, type Contract } from './contract';
import { makeExamples } from './exampleRows';
import { EXAMPLES_PATH } from './examples';
import type { Theme } from './kit';
import { serverFiles } from './serverFiles';
import { themeFor } from './themes';

/**
 * The complete app as BuildX writes it without AI: it compiles, runs, and has a working page for
 * every screen. The parts that the AI writes replace files of it one by one.
 */
export function foundation(bp: Blueprint, plan: AppPlan, contract: Contract, theme: Theme, meta?: BlueprintExportMeta): Record<string, string> {
  const examples = makeExamples(plan);
  const files: Record<string, string> = {
    ...projectFiles(bp, plan.accounts, meta),
    ...appFiles(plan, contract, bp, theme),
    ...serverFiles(plan, contract, bp),
    ...(examples ? { [EXAMPLES_PATH]: `${examples}\n` } : {}),
  };
  files['AGENTS.md'] = files['AGENTS.md'].replace(/(\n## Repository Structure & Conventions\n)[\s\S]*?(?=\n## )/, (_match, title: string) => `${title}${appGuide(files)}\n`);
  return files;
}

/** The app that a project starts with, and what people download as long as there is no other code. */
export function starterFiles(bp: Blueprint, meta?: BlueprintExportMeta): Record<string, string> {
  const plan = planApp(bp);
  return foundation(bp, plan, buildContract(plan), themeFor(bp), meta);
}
