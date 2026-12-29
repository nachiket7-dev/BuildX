/** Names in blueprints, whatever way they are written: "gear_items", "GearItem" and "gear-items". */

export const words = (text: string): string[] =>
  text.replace(/([a-z0-9])([A-Z])/g, '$1 $2').toLowerCase().match(/[a-z0-9]+/g) ?? [];
export const capital = (word: string) => word.charAt(0).toUpperCase() + word.slice(1);
export const pascal = (parts: string[]) => parts.map(capital).join('').replace(/^(?=\d)/, 'N');
export const camel = (text: string) => text.charAt(0).toLowerCase() + text.slice(1);

const IRREGULAR: Record<string, string> = {
  people: 'person', children: 'child', women: 'woman', men: 'man', menus: 'menu', heroes: 'hero', potatoes: 'potato', tomatoes: 'tomato', quizzes: 'quiz',
  analyses: 'analysis', diagnoses: 'diagnosis', indices: 'index', aliases: 'alias', canvases: 'canvas', atlases: 'atlas', lenses: 'lens', gases: 'gas', caches: 'cache', niches: 'niche', headaches: 'headache', knives: 'knife',
};
/** The same for one and for many, or not a plural at all. */
const UNCHANGED = /^(media|series|species|news|analytics|clothes|lens|canvas|alias|atlas|bias|gas|sms|gps|dns|cms|aws|ios|os)$/;
/** Words that end in "ie" on their own, unlike "category". */
const WITH_IE = /^(movie|cookie|calorie|zombie|selfie|hoodie|brownie|smoothie|rookie|genie|pixie|veggie|foodie|birdie|indie|pie|tie|lie|die)s$/;

export function singular(word: string): string {
  if (IRREGULAR[word]) return IRREGULAR[word];
  if (UNCHANGED.test(word) || /(ss|us|is)$/.test(word)) return word;
  if (/ies$/.test(word) && !WITH_IE.test(word)) return word.replace(/ies$/, 'y');
  if (/(ch|sh|x|ss|zz)es$|(stat|\bb|bon|vir|camp|corp|foc|cens)uses$/.test(word)) return word.slice(0, -2);
  if (/(lea|shel|wol|loa|hal|cal|thie)ves$/.test(word)) return word.replace(/ves$/, 'f');
  return word.replace(/s$/, '');
}

/** Words that are not counted, so that there is no "a staff" and no "two equipments". */
export const UNCOUNTED = /^(staff|equipment|media|news|series|species|analytics|feedback|data|information|inventory|stock|history|progress|software|luggage|homework|merchandise|furniture)$/;

export const plural = (word: string): string => (UNCOUNTED.test(word) || singular(word) !== word ? word
  : /(?:man|person|child)$/.test(word) ? word.replace(/man$/, 'men').replace(/person$/, 'people').replace(/child$/, 'children')
    : `${word.replace(/([^aeiou])y$/, '$1ie').replace(/(s|x|z|ch|sh)$/, '$1e')}s`);

/** The same text for several: "Power-up" is "Power-ups". */
export const pluralOf = (text: string) => text.replace(/[A-Za-z]+$/, (word) => (/^.[a-z]*$/.test(word) ? word.charAt(0) + plural(word.toLowerCase()).slice(1) : word));

export const singularWords = (parts: string[]) => [...parts.slice(0, -1), ...parts.slice(-1).map(singular)];
/** The same for "gear_items", "GearItem" and "gear-items". */
export const key = (text: string) => singularWords(words(text)).join('');

export function unique(name: string, taken: Set<string>): string {
  let result = name;
  for (let count = 2; taken.has(result); count++) result = `${name}${count}`;
  taken.add(result);
  return result;
}

const COMMON = new Set('a an and are as at be by for from has in into is it its my of on one or own see set that the their then this to when where which with you your user users system shall page screen view list show shows'.split(' '));
const topics = (text: string) => new Set(words(text).map(singular).filter((word) => word.length > 2 && !COMMON.has(word)));

/** How much two texts are about the same things. */
export function overlap(a: string, b: string): number {
  const other = topics(b);
  return [...topics(a)].filter((word) => other.has(word)).length;
}

// ─── Names in files ────────────────────────────────────────

export function toKebabCase(str: string): string {
  return str
    .replace(/([a-z])([A-Z])/g, '$1-$2')
    .replace(/[\s_]+/g, '-')
    .toLowerCase();
}

export function toPascalCase(str: string): string {
  return str
    .replace(/[\s_\-]+(.)/g, (_, c) => c.toUpperCase())
    .replace(/^(.)/, (_, c) => c.toUpperCase());
}

export function toCamelCase(str: string): string {
  const pascal = toPascalCase(str);
  return pascal.charAt(0).toLowerCase() + pascal.slice(1);
}

export function toIdentifier(raw: string, prefix = 'item', pascal = false): string {
  const cleaned = raw.replace(/[^a-zA-Z0-9\s_-]+/g, ' ').trim();
  const base = pascal ? toPascalCase(cleaned) : toCamelCase(cleaned);
  if (!base) return prefix;
  return /^[0-9]/.test(base) ? `${prefix}${base}` : base;
}
