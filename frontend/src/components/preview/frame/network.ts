const TOO_LONG_MS = 15_000;

const inTime = <Value>(loading: Promise<Value>): Promise<Value> =>
  Promise.race([loading, new Promise<never>((_, reject) => { setTimeout(() => reject(new Error('It took too long.')), TOO_LONG_MS); })]);

/** Uses the first address that works. */
export async function firstOf<Value>(addresses: string[], load: (address: string) => Promise<Value>): Promise<Value> {
  const [address, ...others] = addresses;
  try {
    return await inTime(load(address));
  } catch (error) {
    if (!others.length) throw error;
    return firstOf(others, load);
  }
}

const added = (tag: HTMLElement) => new Promise<void>((resolve, reject) => {
  tag.addEventListener('load', () => resolve());
  tag.addEventListener('error', () => reject(new Error('It could not be loaded.')));
  document.head.append(tag);
});

export const addScript = (src: string, crossOrigin: string | null = null) => added(Object.assign(document.createElement('script'), { src, crossOrigin }));
export const addStylesheet = (href: string) => added(Object.assign(document.createElement('link'), { rel: 'stylesheet', href }));
