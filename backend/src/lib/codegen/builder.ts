import { ProviderCapacityError } from '../llm/providerFailure';
import type { LLMMessage } from '../llm/types';
import type { Blueprint } from '../types';
import { validateFile } from '../agent/validation';
import { asBlock, codeOf, contractProblems, filesIn, pageHabits, problemLines, serviceHabits, unfinished, withAppImports, withForgottenImports, withKnownIcons, withPlainClasses, withReadableChoices } from './answers';
import { LAYOUT_PATH } from './appFiles';
import { peopleTable, planApp, type AppScreen } from './appPlan';
import type { Answer, AskOptions } from './askModel';
import { compileCheck, type CompileReport } from './compileCheck';
import { buildContract, openTypes } from './contract';
import { choiceColumns, EXAMPLES_PATH, readExamples } from './examples';
import { foundation } from './foundation';
import { NEUTRAL_THEME, readTheme } from './kit';
import { themeFor } from './themes';
import { contractMessages, lookMessages, pageComponent, pageMessages, repairMessage, serviceMessages } from './prompts';
import { functionsMissing, resourcesOf, routesPath, servicePath } from './services';

/**
 * Builds an app from its blueprint, file by file. A complete simple app comes first, without AI.
 * Then the AI writes the parts that make it this app: its data, its look, every page, and what the
 * server has to work out. Each part is compiled together with the rest before it counts.
 *
 * Good models allow few requests a day, so one request asks for a few related files. Each of them
 * is still checked and handed over on its own, as soon as it is complete.
 */

/** "simple": the AI's version could not be used, so the app keeps the simple one. */
export type PartState = 'waiting' | 'writing' | 'checking' | 'fixing' | 'done' | 'simple';

export interface BuildPart {
  id: string;
  label: string;
  /** The file it is mainly about. */
  path: string;
  state: PartState;
}

export type BuildEvent =
  /** All parts, in their order. It comes again when their number changes. */
  | { type: 'parts'; parts: BuildPart[] }
  | { type: 'part'; id: string; state: PartState }
  /** All models are busy, so nothing happens for a while. */
  | { type: 'pause'; seconds: number };

/** What the AI wrote for a part, as code blocks. A later build can start from it. */
export interface FinishedPart {
  text: string;
  model: string;
}

export interface BuildOptions {
  blueprint: Blueprint;
  /** Parts from an earlier build of the same blueprint. */
  finished?: Record<string, FinishedPart>;
  signal: AbortSignal;
  /** When the build has to be over, in ms since 1970. */
  deadline: number;
  /** The model that the person chose, if they did. */
  model?: string;
  ask: (messages: LLMMessage[], options: AskOptions) => Promise<Answer>;
  check?: (files: Record<string, string>, only?: string[], signal?: AbortSignal) => Promise<CompileReport | null>;
  onEvent: (event: BuildEvent) => void;
  /** Null when the app keeps the simple version of this part. */
  onFinished: (id: string, part: FinishedPart | null) => void;
  /** Gets the whole app whenever it changed, one call after the other. */
  onFiles: (files: Record<string, string>) => Promise<void>;
}

export interface BuildResult {
  files: Record<string, string>;
  parts: BuildPart[];
  /** Whether all of the code was compiled, and what the compiler still says about it. */
  compiled: boolean;
  problems: string[];
  /** Why some parts are still waiting. */
  incomplete?: 'capacity' | 'time';
  /** How long until the first model can be asked again, in ms, as far as that is known. */
  retryAfterMs?: number;
}

/** Changes whenever parts of older builds no longer fit the files around them. */
export const BUILD_VERSION = 1;

const AT_ONCE = 3;
const FILES_PER_REQUEST = 3;
const ATTEMPTS = 3;
/** With less time left, no further files are started. */
const LEAST_TIME_MS = 60_000;

/** What came of an answer. Code can be usable and still have problems worth one more try. */
interface Review {
  text: string;
  problems: string[];
  usable: boolean;
}

interface Task {
  id: string;
  label: string;
  path: string;
  /** Null when there is no complete code for it in the answer. */
  review: (answer: string) => Promise<Review | null>;
  /** Puts an accepted answer into the app. */
  use: (text: string) => void;
}

/** Tasks that the AI gets in one request. */
interface Group {
  tasks: Task[];
  messages: () => LLMMessage[];
}

/** As few lists as possible, of about the same length. */
function divide<T>(items: T[], most: number): T[][] {
  const count = Math.ceil(items.length / most);
  return Array.from({ length: count }, (_, index) => items.slice(Math.round((index * items.length) / count), Math.round(((index + 1) * items.length) / count)));
}

export async function buildApp(options: BuildOptions): Promise<BuildResult> {
  const { blueprint, deadline, ask, onEvent, onFinished, onFiles, check = compileCheck } = options;
  // One part that fails for good ends the others too, so nothing goes on after this function has ended.
  const stop = new AbortController();
  const signal = AbortSignal.any([options.signal, stop.signal]);
  const plan = planApp(blueprint);
  const states = new Map<string, PartState>();
  const written = new Map<string, string>();
  let contract = buildContract(plan);
  let theme = themeFor(blueprint);
  let base = foundation(blueprint, plan, contract, theme);
  let compiled = true;
  let incomplete: BuildResult['incomplete'];
  let retryAfterMs: number | undefined;

  const app = (changes: Record<string, string> = {}) => ({ ...base, ...Object.fromEntries(written), ...changes });

  const compile = async (files: Record<string, string>, only?: string[]): Promise<CompileReport> => {
    const report = await check(files, only, signal);
    signal.throwIfAborted();
    if (report) return report;
    // Without the compiler at least the syntax has to be right.
    compiled = false;
    const problems = (only ?? Object.keys(files)).flatMap((path) =>
      validateFile(path, files[path] ?? '').map((message) => ({ path, line: Number(/:(\d+): /.exec(message)?.[1] ?? 1), message: message.replace(/^.*?:\d+: /, '') })));
    return { problems, partly: [] };
  };

  /** Compiles a new version of one file within the app. Small things are corrected on the way. */
  const tryFile = async (path: string, code: string, dependents: string[] = []) => {
    let current = withPlainClasses(withAppImports(code, path, base));
    for (let round = 0; ; round++) {
      const report = await compile(app({ [path]: current }), [path, ...dependents]);
      const corrected = round < 2 ? withForgottenImports(withKnownIcons(current, report.problems), path, report.problems, base) : current;
      if (corrected === current) return { code: current, problems: [...problemLines(report, path), ...unfinished(current)] };
      current = corrected;
    }
  };

  // ─── Parts ───────────────────────────────────────────────

  let examples: string | null = null;
  const data: Task = {
    id: 'data',
    label: 'Data',
    path: 'frontend/src/lib/types.ts',
    review: async (answer) => {
      // A correction may leave out the examples.
      examples = readExamples(codeOf(answer, 'json'), plan) ?? examples;
      const proposal = codeOf(answer, 'ts', 'typescript', 'tsx');
      if (!proposal) return null;
      const next = buildContract(plan, proposal);
      const problems = contractProblems(proposal);
      if (!problems.length) problems.push(...problemLines(await compile(foundation(blueprint, plan, next, theme)), data.path));
      const open = openTypes(plan).map((endpoint) => endpoint.output).filter((name) => next.types.has(name) && !plan.tables.some((table) => table.type === name) && !next.extras.has(name));
      return {
        text: `${asBlock('ts', proposal)}${examples ? `\n\n${asBlock('json', examples)}` : ''}`,
        problems: [...problems, ...(open.length ? [`These types have no fields yet: ${open.join(', ')}.`] : [])],
        usable: !problems.length,
      };
    },
    use: (text) => {
      contract = buildContract(plan, codeOf(text, 'ts') ?? '');
      base = foundation(blueprint, plan, contract, theme);
      const rows = codeOf(text, 'json');
      if (rows) written.set(EXAMPLES_PATH, `${rows}\n`);
    },
  };

  let css = '';
  const look: Task = {
    id: 'look',
    label: 'Look and menu',
    path: LAYOUT_PATH,
    review: async (answer) => {
      // A correction may bring only the layout.
      css = codeOf(answer, 'css', 'scss') ?? css;
      const layout = codeOf(answer, 'tsx', 'jsx', 'typescript', 'ts');
      if (!layout) return null;
      const dependents = [plan.next ? 'frontend/src/app/layout.tsx' : 'frontend/src/App.tsx', 'frontend/src/components/AppShell.tsx'];
      const { code, problems } = await tryFile(LAYOUT_PATH, layout, dependents.filter((path) => base[path] !== undefined));
      if (!/\bnavigation\b/.test(code) || !/\{\s*children\s*\}/.test(code)) problems.push('It has to show the menu from `navigation`, and the page as {children}.');
      if (plan.accounts && !/\bsignOut\b/.test(code)) problems.push('People who are signed in need a way to sign out, as in the plain version.');
      const plain = Object.values(readTheme(css)).join() === Object.values(NEUTRAL_THEME).join();
      return {
        text: `${asBlock('css', css)}\n\n${asBlock('tsx', code)}`,
        problems: [...problems, ...pageHabits(code, plan), ...(plain ? ['The css block with the values of the variables is missing.'] : [])],
        usable: !problems.length,
      };
    },
    use: (text) => {
      theme = readTheme(codeOf(text, 'css') ?? '');
      base = foundation(blueprint, plan, contract, theme);
      written.set(LAYOUT_PATH, `${codeOf(text, 'tsx')}\n`);
    },
  };

  const page = (screen: AppScreen): Task & { screen: AppScreen } => {
    const name = pageComponent(screen, plan);
    return {
      id: `page:${screen.component}`,
      label: screen.name,
      path: screen.file,
      screen,
      review: async (answer) => {
        const sent = codeOf(answer, 'tsx', 'jsx', 'typescript', 'ts');
        if (!sent) return null;
        const source = withReadableChoices(sent, choiceColumns(written.get(EXAMPLES_PATH), plan, contract));
        const { code, problems } = await tryFile(screen.file, plan.next && !/^\s*['"]use client['"]/.test(source) ? `'use client';\n\n${source}` : source);
        if (!new RegExp(`export\\s+default\\s+(?:function\\s+)?${name}\\b`).test(code)) problems.push(`Its default export has to be the component ${name}.`);
        return { text: asBlock('tsx', code), problems: [...problems, ...pageHabits(code, plan)], usable: !problems.length };
      },
      use: (text) => { written.set(screen.file, `${codeOf(text, 'tsx')}\n`); },
    };
  };

  const service = (resource: string): Task & { resource: string } => {
    const path = servicePath(resource);
    return {
      id: `server:${resource}`,
      label: `Server: ${resource}`,
      path,
      resource,
      review: async (answer) => {
        const source = codeOf(answer, 'ts', 'typescript', 'tsx');
        if (!source) return null;
        const { code, problems } = await tryFile(path, source, [routesPath(resource)]);
        const habits = serviceHabits(code, base[path], functionsMissing(['part'], [resource], plan, contract), peopleTable(plan.tables));
        return { text: asBlock('ts', code), problems: [...problems, ...habits], usable: !problems.length };
      },
      use: (text) => { written.set(path, `${codeOf(text, 'ts')}\n`); },
    };
  };

  // The page that opens first is written first, then those in the menu.
  const rank = (screen: AppScreen) => (screen === plan.landing ? 0 : screen.inNavigation ? 1 : 2);
  const pages = plan.screens.filter((screen) => !screen.entrance).sort((a, b) => rank(a) - rank(b)).map(page);
  /** Which services the AI has to write follows from the data. */
  const services = () => resourcesOf(plan).filter((resource) => functionsMissing(['all', 'part', 'unclear'], [resource], plan, contract).length).map(service);
  const tasks = (): Task[] => [...(plan.endpoints.length ? [data] : []), look, ...pages, ...services()];
  const stateOf = (task: Task) => states.get(task.id) ?? 'waiting';
  const isOpen = (task: Task) => !['done', 'simple'].includes(stateOf(task));
  const parts = () => tasks().map((task) => ({ id: task.id, label: task.label, path: task.path, state: stateOf(task) }));

  const setState = (task: Task, state: PartState) => {
    if (stateOf(task) === state) return;
    states.set(task.id, state);
    onEvent({ type: 'part', id: task.id, state });
  };

  let publishing: Promise<void> = Promise.resolve();
  /** Hands over the app as it is when its turn comes. */
  const publish = () => (publishing = publishing.then(() => onFiles(app())));

  // ─── Writing ─────────────────────────────────────────────

  /** Ends the work on a part, with the AI's version or without one. */
  const settle = async (task: Task, part: FinishedPart | null) => {
    if (part) task.use(part.text);
    setState(task, part ? 'done' : 'simple');
    onFinished(task.id, part);
    await publish();
  };

  /** Asks until all files of a group are good, or have been tried often enough. */
  const write = async ({ tasks: list, messages }: Group) => {
    const request = messages();
    const avoid = new Set<string>();
    /** The best usable version of each file so far. */
    const drafts = new Map<Task, { part: FinishedPart; problems: number }>();
    const tries = new Map<Task, number>();
    let open = list;
    let conversation = request;

    /** Returns what is still wrong with a file, or null when it is settled. */
    const consider = async (task: Task, review: Review | null, model: string): Promise<string[] | null> => {
      const { text, problems, usable } = review ?? { text: '', problems: [], usable: false };
      const draft = drafts.get(task);
      const tried = (tries.get(task) ?? 0) + 1;
      tries.set(task, tried);
      if (usable && (!draft || problems.length < draft.problems)) drafts.set(task, { part: { text, model }, problems: problems.length });
      // Code that works gets one more try for the rest of its problems.
      if ((usable && !problems.length) || draft || tried === ATTEMPTS) {
        await settle(task, drafts.get(task)?.part ?? null);
        return null;
      }
      console.warn(`[Codegen] ${task.path} from ${model}, attempt ${tried}: ${problems.slice(0, 3).join(' | ').slice(0, 400) || 'no complete code'}`);
      if (tried === ATTEMPTS - 1) avoid.add(model);
      return problems;
    };

    for (let round = 0; open.length; round++) {
      const wanted = open;
      const problems = new Map<string, string[]>();
      const reviews = new Map<Task, Promise<void>>();
      for (const task of wanted) setState(task, tries.has(task) ? 'fixing' : 'writing');
      /** Checks the files that an answer has by now. */
      const read = (text: string, model: string, isWhole: boolean) => {
        const files = list.length > 1 ? filesIn(text, wanted.map((task) => task.path), isWhole) : new Map([[wanted[0].path, text]]);
        for (const task of wanted) {
          const source = files.get(task.path);
          if (source === undefined || reviews.has(task)) continue;
          setState(task, 'checking');
          const review = task.review(source).then((result) => consider(task, result, model)).then((rest) => { if (rest) problems.set(task.path, rest); });
          // It is waited for after the answer. Until then, nobody else notices that it failed.
          review.catch(() => {});
          reviews.set(task, review);
        }
      };

      let answer: Answer;
      try {
        answer = await ask(conversation, {
          signal, deadline, avoid, preferred: options.model,
          onWait: (ms) => onEvent({ type: 'pause', seconds: Math.ceil(ms / 1000) }),
          ...(list.length > 1 ? { onText: (text: string, model: string) => read(text, model, false) } : {}),
        });
      } catch (error) {
        signal.throwIfAborted();
        await Promise.all(reviews.values());
        // What works is better than waiting for something nicer.
        for (const task of wanted.filter(isOpen)) if (drafts.has(task)) await settle(task, drafts.get(task)!.part);
        if (wanted.some(isOpen)) throw error;
        return;
      }
      read(answer.text, answer.model, !answer.cutOff);
      await Promise.all(reviews.values());
      for (const task of wanted) {
        if (reviews.has(task)) continue;
        // An answer that broke off, or ended after one of its files, says nothing about the others.
        const rest = (answer.cutOff || reviews.size > 0) && round < ATTEMPTS + list.length ? [] : await consider(task, null, answer.model);
        if (rest) problems.set(task.path, rest);
      }
      open = wanted.filter(isOpen);
      if (open.length) conversation = [...request, { role: 'assistant', content: answer.text }, repairMessage(problems)];
    }
  };

  const run = async (group: Group) => {
    if (incomplete) return;
    if (deadline - Date.now() < LEAST_TIME_MS) {
      incomplete = 'time';
      return;
    }
    try {
      await write(group);
    } catch (error) {
      if (!signal.aborted && error instanceof ProviderCapacityError) {
        incomplete ??= deadline - Date.now() < LEAST_TIME_MS ? 'time' : 'capacity';
        retryAfterMs ??= error.retryAfterMs ?? undefined;
        for (const task of group.tasks.filter(isOpen)) setState(task, 'waiting');
        return;
      }
      if (!signal.aborted) stop.abort(error);
      throw error;
    }
  };

  /** Several at a time, in their order. */
  const runAll = async (groups: Group[]) => {
    const queue = [...groups];
    await Promise.all(Array.from({ length: AT_ONCE }, async () => {
      for (let group = queue.shift(); group; group = queue.shift()) await run(group);
    }));
  };

  // ─── From the simple app to the finished one ─────────────

  // The data comes first here too: it decides which other parts there are.
  for (const id of ['data', ...Object.keys(options.finished ?? {})]) {
    const [task, part] = [tasks().find((item) => item.id === id), options.finished?.[id]];
    if (!task || !part || !isOpen(task)) continue;
    task.use(part.text);
    states.set(id, 'done');
  }
  await publish();
  onEvent({ type: 'parts', parts: parts() });

  const theLook = async () => {
    if (isOpen(look)) await run({ tasks: [look], messages: () => lookMessages(plan, blueprint, base[LAYOUT_PATH]) });
  };
  const theRest = async () => {
    if (plan.endpoints.length && isOpen(data)) {
      await run({ tasks: [data], messages: () => contractMessages(plan, buildContract(plan), blueprint) });
      onEvent({ type: 'parts', parts: parts() });
    }
    await runAll([
      ...divide(pages.filter(isOpen), FILES_PER_REQUEST).map((list): Group => ({ tasks: list, messages: () => pageMessages(list.map(({ screen }) => screen), plan, contract, blueprint, app()) })),
      ...divide(services().filter(isOpen), FILES_PER_REQUEST).map((list): Group => ({ tasks: list, messages: () => serviceMessages(list.map(({ resource }) => resource), plan, contract, blueprint, app()) })),
    ]);
  };
  const outcomes = await Promise.allSettled([theLook(), theRest()]);
  options.signal.throwIfAborted();
  const failed = outcomes.find((outcome) => outcome.status === 'rejected');
  if (failed) throw stop.signal.reason ?? failed.reason;

  // Every part compiled on its own. If one does not fit the others after all, the simple version does.
  let report = await compile(app());
  const misfits = tasks().filter((task) => written.has(task.path) && report.problems.some((problem) => problem.path === task.path));
  if (misfits.length) {
    for (const task of misfits) {
      written.delete(task.path);
      setState(task, 'simple');
      onFinished(task.id, null);
    }
    await publish();
    report = await compile(app());
  }
  return {
    files: app(),
    parts: parts(),
    compiled,
    problems: report.problems.map((problem) => `${problem.path}, line ${problem.line}: ${problem.message}`),
    ...(incomplete ? { incomplete, retryAfterMs } : {}),
  };
}
