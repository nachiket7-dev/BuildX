import type { Request } from 'express';

/** Which page of a list is asked for. The first is 0. */
export const pageOf = ({ query }: Request): number => Math.min(Math.max(Math.trunc(Number(query.page)) || 0, 0), 10_000);
