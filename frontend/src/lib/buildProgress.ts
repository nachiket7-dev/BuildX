/** "simple": the AI's version could not be used, so the app keeps the simple one. */
export type PartState = 'waiting' | 'writing' | 'checking' | 'fixing' | 'done' | 'simple';

/** A file that the AI writes. */
export interface BuildPart {
  id: string;
  label: string;
  path: string;
  state: PartState;
}

export interface BuildProgress {
  /** Empty until the server knows them, and with servers that do not report them. */
  parts: BuildPart[];
  /** All files of the app, also those that the AI does not write. */
  files: number;
  /** Whether finished files go straight into the project. If not, all of them wait for a review. */
  direct: boolean;
  /** Until when all AI models are busy, in ms since 1970. */
  pausedUntil: number;
}

export const NO_PROGRESS: BuildProgress = { parts: [], files: 0, direct: false, pausedUntil: 0 };

/** The progress after one more event of the generation. */
export function withEvent(progress: BuildProgress, event: string, data: any): BuildProgress {
  switch (event) {
    case 'codegen_plan':
      return { ...progress, parts: data?.parts ?? [], files: data?.files ?? 0, direct: Boolean(data?.direct) };
    case 'codegen_part':
      return { ...progress, pausedUntil: 0, parts: progress.parts.map((part) => (part.id === data?.id ? { ...part, state: data.state } : part)) };
    case 'codegen_pause':
      return { ...progress, pausedUntil: Date.now() + (data?.seconds ?? 0) * 1000 };
    default:
      return progress;
  }
}

export const isActive = ({ state }: BuildPart) => state === 'writing' || state === 'checking' || state === 'fixing';
const isFinished = ({ state }: BuildPart) => state === 'done' || state === 'simple';

export const finishedParts = (parts: BuildPart[]) => parts.filter(isFinished).length;

/** The progress of a generation that ended early: nobody is working on anything any more. */
export const atRest = (progress: BuildProgress): BuildProgress =>
  ({ ...progress, pausedUntil: 0, parts: progress.parts.map((part) => (isActive(part) ? { ...part, state: 'waiting' } : part)) });

/** Whether an ended generation left something to go on from. */
export const leftSomething = ({ parts, direct }: BuildProgress) => direct || parts.some(({ state }) => state === 'done');

/** What is going on right now, in one line. */
export function currentWork(parts: BuildPart[]): string {
  const names = parts.filter(isActive).map(({ label }) => label);
  if (!names.length) return parts.every(isFinished) ? 'Checking the whole app' : '';
  if (names.length > 3) names.splice(2, names.length, `${names.length - 2} more`);
  return `Working on ${names.length > 1 ? `${names.slice(0, -1).join(', ')} and ${names.at(-1)}` : names[0]}`;
}
