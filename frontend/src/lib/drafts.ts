import { savedToken } from './session';

/**
 * What somebody has typed but not sent or saved. It waits in this tab, also while they sign in again,
 * and goes once they sign out.
 */
type Draft = string | Record<string, string>;

const slot = (name: string) => `buildx_draft_${name}`;

export function readDraft<T extends Draft>(name: string, none: T): T {
  try {
    return JSON.parse(sessionStorage.getItem(slot(name)) ?? 'null') ?? none;
  } catch {
    return none;
  }
}

export function keepDraft(name: string, draft: Draft): void {
  const isEmpty = !(typeof draft === 'string' ? draft : Object.keys(draft).length);
  try {
    // Without a sign-in it would wait for whoever uses this computer next.
    if (isEmpty || !savedToken()) sessionStorage.removeItem(slot(name));
    else sessionStorage.setItem(slot(name), JSON.stringify(draft));
  } catch {
    // The browser gives it no room. The page still has it.
  }
}
