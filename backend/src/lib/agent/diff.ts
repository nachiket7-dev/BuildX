interface Line { mark: ' ' | '-' | '+'; text: string; at: number }

/** Comparing more lines than that with each other would take too long. */
const LARGEST_TABLE = 4_000_000;
const AROUND = 5;

/** Both versions in one list. `at` is the number of the line in the new one. */
function compare(before: string[], after: string[]): Line[] {
  let start = 0;
  while (start < before.length && start < after.length && before[start] === after[start]) start++;
  let end = 0;
  while (end < Math.min(before.length, after.length) - start && before[before.length - 1 - end] === after[after.length - 1 - end]) end++;
  const old = before.slice(start, before.length - end);
  const now = after.slice(start, after.length - end);

  // How many lines both have in common from here on.
  const width = now.length + 1;
  const common = old.length * now.length > LARGEST_TABLE ? null : new Uint32Array((old.length + 1) * width);
  if (common) {
    for (let i = old.length - 1; i >= 0; i--) {
      for (let j = now.length - 1; j >= 0; j--) {
        common[i * width + j] = old[i] === now[j] ? common[(i + 1) * width + j + 1] + 1 : Math.max(common[(i + 1) * width + j], common[i * width + j + 1]);
      }
    }
  }
  const lines: Line[] = before.slice(0, start).map((text, index) => ({ mark: ' ', text, at: index + 1 }));
  let [i, j] = [0, 0];
  while (i < old.length || j < now.length) {
    const at = start + j + 1;
    if (common && i < old.length && j < now.length && old[i] === now[j]) { lines.push({ mark: ' ', text: now[j], at }); i++; j++; }
    else if (i < old.length && (j === now.length || !common || common[(i + 1) * width + j] >= common[i * width + j + 1])) lines.push({ mark: '-', text: old[i++], at });
    else lines.push({ mark: '+', text: now[j++], at });
  }
  return [...lines, ...after.slice(after.length - end).map((text, index): Line => ({ mark: ' ', text, at: after.length - end + index + 1 }))];
}

/** What changed in a text, with a few lines around it: "-" is gone, "+" is new. */
export function diffText(before: string, after: string): string {
  const lines = compare(before ? before.split('\n') : [], after ? after.split('\n') : []);
  const shown = new Set<number>();
  lines.forEach(({ mark }, index) => {
    if (mark !== ' ') for (let near = Math.max(0, index - AROUND); near <= index + AROUND; near++) shown.add(near);
  });
  return lines.flatMap(({ mark, text, at }, index) =>
    (shown.has(index) ? [...(shown.has(index - 1) ? [] : [`@@ line ${at} @@`]), `${mark}${text}`] : [])).join('\n');
}
