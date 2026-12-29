import express, { type Request, type RequestHandler, type Response } from 'express';

/**
 * Reads what the website sends, without giving away the memory of a small server. The size of a request
 * alone does not say how much it needs: three million empty objects are 10 MB of text and fill 440 MB.
 */

/** Far more than the largest project has. */
const MAX_VALUES = 50_000;

const [QUOTE, COMMA, LIST, ESCAPE, OBJECT] = Buffer.from('",[\\{');

/** Counts the values before they are read. What stands inside a text, such as a file, does not count. */
function countValues(_req: Request, _res: Response, body: Buffer, encoding: string): void {
  if (encoding !== 'utf-8') throw Object.assign(new Error(`Unexpected encoding ${encoding}`), { status: 415 });
  let values = 0;
  let inText = false;
  for (let at = 0; at < body.length; at++) {
    const byte = body[at];
    if (inText) {
      if (byte === ESCAPE) at++;
      else if (byte === QUOTE) inText = false;
    } else if (byte === QUOTE) inText = true;
    else if ((byte === COMMA || byte === LIST || byte === OBJECT) && ++values > MAX_VALUES) {
      throw Object.assign(new Error('Too many values in one request'), { status: 413 });
    }
  }
}

const reader = (limit: string): RequestHandler => express.json({ limit, verify: countValues as (...values: any[]) => void });

/** For everything but the files of a project. */
export const readBody = reader('1mb');
/** For the files of a project. Only for people who are signed in. */
export const readFiles = reader('10mb');
