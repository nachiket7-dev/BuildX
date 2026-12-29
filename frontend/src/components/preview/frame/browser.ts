import { randomUUID } from './people';

/**
 * The frame has no address of its own, so that the app in it cannot reach BuildX. A browser takes a
 * few things away from such a page. Apps get them back from here, and they last until the preview
 * is loaded again. For `window.location` and `window.history`, see router.ts.
 */

function memoryStorage(): Storage {
  const data = new Map<string, string>();
  return {
    getItem: (key) => data.get(String(key)) ?? null,
    setItem: (key, value) => { data.set(String(key), String(value)); },
    removeItem: (key) => { data.delete(String(key)); },
    clear: () => data.clear(),
    key: (index) => [...data.keys()][index] ?? null,
    get length() { return data.size; },
  };
}

function memoryCookies(): PropertyDescriptor {
  const cookies = new Map<string, string>();
  return {
    get: () => [...cookies].map(([name, value]) => `${name}=${value}`).join('; '),
    set(text: unknown) {
      const [pair, ...rules] = String(text).split(';').map((part) => part.trim());
      const [name, ...value] = pair.split('=');
      const isOver = rules.some((rule) => /^max-age=(?:0|-)/i.test(rule) || Date.parse(/^expires=(.+)/i.exec(rule)?.[1] ?? '') < Date.now());
      if (isOver) cookies.delete(name);
      else cookies.set(name, value.join('='));
    },
  };
}

/** The clipboard needs a permission that the frame does not have. The old way of copying does not. */
async function copyText(text: string): Promise<void> {
  const field = document.createElement('textarea');
  field.value = text;
  field.style.cssText = 'position:fixed;opacity:0';
  document.body.append(field);
  field.select();
  document.execCommand('copy');
  field.remove();
}

function isRefused(read: () => unknown): boolean {
  try {
    return read() == null;
  } catch {
    return true;
  }
}

/**
 * What an app reads from `process.env` and `import.meta.env`. Its own settings are not known here.
 * Without the last three, an app would only say that nobody can sign in yet.
 */
export const environment = {
  NODE_ENV: 'development', MODE: 'development', DEV: true, PROD: false, SSR: false, BASE_URL: '/',
  VITE_CLERK_PUBLISHABLE_KEY: 'preview', NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY: 'preview', NEXTAUTH_SECRET: 'preview',
};

export function completeBrowser(): void {
  const give = (target: object, name: string, description: PropertyDescriptor) =>
    Object.defineProperty(target, name, { configurable: true, ...description });
  if (isRefused(() => window.localStorage)) give(window, 'localStorage', { value: memoryStorage() });
  if (isRefused(() => window.sessionStorage)) give(window, 'sessionStorage', { value: memoryStorage() });
  if (isRefused(() => document.cookie)) give(document, 'cookie', memoryCookies());
  if (isRefused(() => crypto.randomUUID)) give(crypto, 'randomUUID', { value: randomUUID });
  give(navigator, 'clipboard', { value: { writeText: copyText, readText: async () => '' } });
  give(window, 'process', { value: { env: environment } });
}
