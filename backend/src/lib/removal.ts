import { recheckSignIns } from './auth';
import { stopRunsOf } from './agent/activeRuns';
import { deleteRunFiles } from './agent/store';
import { deleteBlueprint, deleteUser, type UserRow } from './db';
import { revokeGithubAccess } from './github';
import { stopPreviewSession } from './preview/runner';
import { stopRefinementsOf } from './refinementRuns';

/** Removes a project of a person with everything that was made for it. Returns false if there is none. */
export async function removeProject(id: string, userId: string): Promise<boolean> {
  await stopRunsOf(userId, id);
  if (!await deleteBlueprint(id, userId)) return false;
  await Promise.all([deleteRunFiles(userId, id), stopPreviewSession(id)]);
  return true;
}

/** Removes an account, its projects and everything that was made for them, and gives back its access to GitHub. */
export async function removeAccount({ id, githubToken }: UserRow): Promise<void> {
  stopRefinementsOf(id);
  await stopRunsOf(id);
  const projects = await deleteUser(id);
  recheckSignIns(id);
  await Promise.all([deleteRunFiles(id), ...projects.map(stopPreviewSession)]);
  if (githubToken && !await revokeGithubAccess(githubToken)) console.warn('[Account] GitHub did not confirm the end of an access');
}
