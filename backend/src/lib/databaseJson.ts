/**
 * JSON for a JSONB column. PostgreSQL refuses half an emoji, which is what is left where a text was
 * cut in the wrong place, and the character zero.
 */
export const databaseJson = (value: unknown): string =>
  JSON.stringify(value)?.replace(/(?<!\\)((?:\\\\)*)\\u(?:d[89a-f][0-9a-f]{2}|0000)/g, '$1\uFFFD');
