import { savedToken, sessionEnded } from './session';

/** Everything that the website asks the server goes through here, in the name of whoever is signed in. */

// While developing, Vite passes /api on to localhost:3001. Online, VITE_API_URL is the address of the server.
const SERVER = import.meta.env.VITE_API_URL ?? '';
/** Some answers have to wait for an AI model. */
const PATIENCE_MS = 120_000;

/** Browsers report a lost connection as a TypeError, but in words for developers. */
const saying = (message: string) => (error: unknown): never => {
  throw error instanceof TypeError ? new TypeError(message) : error;
};

/** The server said no, and why. */
export class Refusal extends Error {
  constructor(message: string, readonly status: number, readonly data: Record<string, any> = {}) {
    super(message);
  }
}

/** A request whose answer the caller reads. */
export async function request(path: string, init: RequestInit = {}): Promise<Response> {
  const token = savedToken();
  const response = await fetch(SERVER + path, {
    ...init,
    headers: {
      ...(init.body && { 'Content-Type': 'application/json' }),
      ...(token && { Authorization: `Bearer ${token}` }),
    },
  }).catch(saying('The server cannot be reached. Check your connection, then try again.'));
  if (response.status === 401 && token) sessionEnded(token);
  return response;
}

/** The next part of an answer that comes bit by bit. */
export const readOn = (reader: ReadableStreamDefaultReader<Uint8Array>) =>
  reader.read().catch(saying('The connection was lost before the answer was complete. Try again.'));

/** Why the server said no, in its own words if it sent any. */
export async function refusalOf(response: Response): Promise<Refusal> {
  const data = await response.json().catch(() => null) ?? {};
  const details = Array.isArray(data.details) ? data.details.map(({ message }: { message: string }) => message).join(' ') : '';
  const message = [data.error || data.message, details].filter(Boolean).join(': ');
  if (message) return new Refusal(message, response.status, data);
  return new Refusal(
    response.status === 429
      ? 'That was a lot at once. Wait a minute, then try again.'
      : response.status >= 500
        ? 'The server has a problem at the moment. Try again in a minute.'
        : 'The server did not accept this. Reload the page, then try again.',
    response.status,
  );
}

interface Question extends Omit<RequestInit, 'body'> {
  body?: unknown;
}

/** Asks for something, and gives what the server answers. */
export async function ask<T = unknown>(path: string, { body, ...init }: Question = {}): Promise<T> {
  let response: Response;
  try {
    response = await request(path, {
      signal: AbortSignal.timeout(PATIENCE_MS),
      ...init,
      ...(body !== undefined && { body: JSON.stringify(body) }),
    });
  } catch (error) {
    if ((error as Error).name === 'TimeoutError') throw new Error('The server took too long to answer. Try again in a moment.');
    throw error;
  }
  if (!response.ok) throw await refusalOf(response);
  return (response.status === 204 ? undefined : await response.json()) as T;
}

/** What to tell somebody about a problem. */
export const messageOf = (error: unknown): string =>
  (error instanceof Error && error.message) || 'Something went wrong. Try again.';
