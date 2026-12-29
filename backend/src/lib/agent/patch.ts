/** The new text, or why the patch does not fit, with the lines of the file that come closest. */
export type Patched = { next: string } | { error: string; startLine?: number; content?: string };

/** Lines of a piece of code, without the empty ones around it. */
const linesOf = (text: string) => (text.trim() ? text.replace(/^(?:\s*\n)+/, '').trimEnd().split(/\r?\n/) : []);
const indentOf = (line: string) => /^\s*/.exec(line)![0];
/** Models that see code inside JSON copy its escaped quotes. */
const unescaped = (text: string) => text.replace(/\\(["\\])/g, '$1');

/** The same lines, if only their indentation or the spaces at their ends differ. */
function replaceLines(lines: string[], before: string[], after: string[]): string[] | null {
  const starts = lines.flatMap((_, at) => (before.every((line, index) => lines[at + index]?.trim() === line.trim()) ? [at] : []));
  if (starts.length !== 1) return null;
  const [start] = starts;
  // The first line often comes without its indentation, whatever the others have.
  const moved = after.map((line, index) => {
    const model = index ? before.length - 1 : 0;
    const here = indentOf(before[model]);
    return line.trim() && line.startsWith(here) ? indentOf(lines[start + model]) + line.slice(here.length) : line.trimEnd();
  });
  return [...lines.slice(0, start), ...moved, ...lines.slice(start + before.length)];
}

/** Where most of these lines are, in the same order. */
function closest(lines: string[], wanted: string[]): number | undefined {
  const votes = new Map<number, number>();
  wanted.forEach((line, index) => {
    if (line.trim().length < 4) return;
    lines.forEach((other, at) => { if (other.trim() === line.trim()) votes.set(at - index, (votes.get(at - index) ?? 0) + 1); });
  });
  return [...votes].sort(([, a], [, b]) => b - a)[0]?.[0];
}

/** Replaces the one place where `before` stands. Small slips in copying it do not matter as long as the place is certain. */
export function patchText(current: string, before: string, after: string): Patched {
  if (before === after) return { error: 'before and after are the same, so nothing would change. The new text belongs into after.' };
  if (!before.trim()) return { error: 'This file exists already, so before has to hold the text that is replaced.' };
  const places = current.split(before).length - 1;
  if (places === 1) return { next: current.replace(before, () => after) };
  if (places > 1) return { error: `Patch before matched ${places} occurrences; exactly one is required. Add the lines around the right one.` };

  const lineBreak = current.includes('\r\n') ? '\r\n' : '\n';
  const lines = current.split(lineBreak);
  for (const read of [(text: string) => text, unescaped]) {
    const next = replaceLines(lines, linesOf(read(before)), linesOf(read(after)));
    if (next) return { next: next.join(lineBreak) };
  }
  const [wanted, replacement] = [unescaped(before), unescaped(after)];
  if (current.split(wanted).length === 2) return { next: current.replace(wanted, () => replacement) };

  const size = before.split('\n').length;
  const at = closest(lines, before.split(/\r?\n/));
  return {
    error: 'Patch before matched 0 occurrences; exactly one is required. '
      + (at === undefined ? 'Re-read the file and copy its exact text.' : 'These lines of the file come closest. Copy their exact text.'),
    ...(at === undefined ? {} : { startLine: Math.max(0, at) + 1, content: lines.slice(Math.max(0, at), at + size + 2).join('\n').slice(0, 6000) }),
  };
}
