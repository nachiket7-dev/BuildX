/** A visit lasts half an hour. Whatever somebody loads again in that time belongs to it. */
const VISIT_MS = 30 * 60_000;
/** Who is at which project now. Nothing else is kept about a visit. */
const visits = new Set<string>();

/** Whether somebody has not been at a project for a while. Remembers that they are there now. */
export function isNewVisit(projectId: string, visitor: string): boolean {
  const visit = `${projectId} ${visitor}`;
  if (visits.has(visit)) return false;
  visits.add(visit);
  setTimeout(() => visits.delete(visit), VISIT_MS).unref();
  return true;
}
