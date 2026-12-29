import { DurableJobClient } from './durableJobs';
import { request } from './request';
import { savedToken } from './session';

export const queuedJobsEnabled = import.meta.env.VITE_AGENT_QUEUE_ENABLED === 'true';
export const jobClient = (owner: string) => new DurableJobClient(owner, localStorage, request);

/** The token identity scopes recovery storage; the server still verifies ownership. */
export function currentJobClient() {
  const token = savedToken();
  if (!token) throw new Error('Please sign in to run this job');
  try {
    const payload = JSON.parse(atob(token.split('.')[1].replace(/-/g, '+').replace(/_/g, '/')));
    if (typeof payload.userId !== 'string') throw new Error();
    return jobClient(payload.userId);
  } catch { throw new Error('Please sign in again before starting a job'); }
}
