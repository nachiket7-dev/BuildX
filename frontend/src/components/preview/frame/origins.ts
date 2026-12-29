/** Remembers where in the project the elements on the page are written. */

export interface Place { path: string; line?: number }

const origins = new WeakMap<object, Place>();

/** What compiled code adds to the props of an element. React removes it again. */
export function placeOf(props: Record<string, unknown> | null): Place | undefined {
  const source = props?.__source as { fileName: string; lineNumber: number } | undefined;
  return source && { path: source.fileName, line: source.lineNumber };
}

export function remember(element: { props: object }, place: Place | undefined): void {
  if (place) origins.set(element.props, place);
}

interface Fiber { return: Fiber | null; memoizedProps: object | null }

/** React's own note about an element of the page, or about the closest one around it that has one. */
function fiberOf(element: Element | null): Fiber | undefined {
  for (let current = element; current; current = current.parentElement) {
    const name = Object.keys(current).find((key) => key.startsWith('__reactFiber$'));
    if (name) return (current as unknown as Record<string, Fiber>)[name];
  }
  return undefined;
}

/**
 * Where an element of the page is written. A button with a text comes from two places: the component
 * for buttons, and the page that says what is on it. The one with the text is meant.
 */
export function originOf(element: Element, files: Record<string, string>): Place | undefined {
  const places: Place[] = [];
  for (let fiber: Fiber | null | undefined = fiberOf(element); fiber; fiber = fiber.return) {
    const place = fiber.memoizedProps && origins.get(fiber.memoizedProps);
    if (place) places.push(place);
  }
  const text = (element.textContent ?? '').trim();
  return places.find(({ path }) => text.length > 2 && files[path]?.includes(text)) ?? places[0];
}
