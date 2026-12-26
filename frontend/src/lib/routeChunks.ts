/** Page code, fetched on demand. One list, so a page can start loading before it is rendered. */
export const loadAppShell = () => import("../components/AppShell");
export const loadBlueprintPage = () => import("../components/BlueprintPage");
export const loadGalleryPage = () => import("../components/GalleryPage");
export const loadAgentPage = () => import("../components/AgentPage");
export const loadLoginPage = () => import("../components/LoginPage");

const ROUTES: [RegExp, (() => Promise<unknown>)[]][] = [
  [/^\/(create|new|builder|blueprints\/new|blueprint\/.+)\/?$/, [loadAppShell, loadBlueprintPage]],
  [/^\/(gallery|blueprints|dashboard|projects|community|explore)\/?$/, [loadAppShell, loadGalleryPage]],
  [/^\/(agent|ide|workspace)(\/|$)/, [loadAppShell, loadAgentPage]],
  [/^\/(login|auth|signin|signup)\/?$/, [loadLoginPage]],
];

/** The page code a path needs, or nothing for pages that are already in the start-up bundle. */
export function chunksForPath(pathname: string) {
  return ROUTES.find(([pattern]) => pattern.test(pathname))?.[1] ?? [];
}

function preload(pathname: string) {
  // The workspace is large and sends signed-out visitors to the login page.
  const signedOut = !localStorage.getItem("buildx_token");
  const target = signedOut && /^\/(agent|ide|workspace)(\/|$)/.test(pathname) ? "/login" : pathname;
  // A failure here is harmless: the page asks again, and reports it, when it renders.
  for (const load of chunksForPath(target)) load().catch(() => {});
}

/**
 * Fetches the current page's code at once instead of one layer at a time,
 * then each linked page's code when someone points at, focuses or touches its link.
 */
export function startRoutePreloading() {
  try {
    preload(window.location.pathname);
    const saveData = (navigator as { connection?: { saveData?: boolean } }).connection?.saveData;
    if (saveData) return;
    const onIntent = (event: Event) => {
      const link = event.target instanceof Element ? event.target.closest("a") : null;
      if (link?.href && link.origin === window.location.origin) preload(link.pathname);
    };
    for (const type of ["pointerover", "focusin", "touchstart"])
      document.addEventListener(type, onIntent, { passive: true });
  } catch {
    // Storage can be blocked; pages still load normally when opened.
  }
}
