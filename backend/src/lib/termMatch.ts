export interface TermGroup<T> {
  value: T;
  /** Terms that name the category on their own. */
  strong: string[];
  /** Everyday words that only count alongside other evidence. */
  weak: string[];
}

/**
 * Pick the group whose whole words best describe a product, or null when the evidence is thin.
 * `primary` says what the product is; `supporting` text counts half. Earlier groups win ties.
 */
export function matchTerms<T>(groups: TermGroup<T>[], primary: string, supporting = ''): T | null {
  const has = (text: string, term: string) => new RegExp(`\\b(?:${term})\\b`, 'i').test(text);
  const score = (terms: string[], weight: number) =>
    terms.reduce(
      (total, term) => total + (has(primary, term) ? weight : has(supporting, term) ? weight / 2 : 0),
      0,
    );

  let best: { value: T; total: number } | null = null;
  for (const { value, strong, weak } of groups) {
    const total = score(strong, 2) + score(weak, 1);
    if (total >= 2 && (!best || total > best.total)) best = { value, total };
  }
  return best?.value ?? null;
}
