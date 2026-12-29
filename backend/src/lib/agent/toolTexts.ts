import type { ToolCall } from '../llm/types';

const isObject = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);
const hasCode = (value: unknown): value is { content: string } => isObject(value) && typeof value.content === 'string';
const isMatch = (value: unknown): value is { path: string; line: number; text: string } => isObject(value) && 'line' in value && 'text' in value;

/**
 * What a tool answers, as the model gets it. Code comes as it is, after a line about it: inside of JSON,
 * its quotes and line breaks look different, and models copy what they see into their patches.
 */
export function toolAnswer(output: unknown): string {
  if (Array.isArray(output) && output.some(hasCode)) return output.map(toolAnswer).join('\n\n');
  if (Array.isArray(output) && output.length && output.every(isMatch)) return output.map(({ path, line, text }) => `${path}:${line}: ${text}`).join('\n');
  if (!hasCode(output)) return JSON.stringify(output) ?? 'null';
  const { content, ...about } = output;
  return `${JSON.stringify(about)}\n${content}`;
}

const CHECKS: Record<string, string> = {
  typecheck: 'Checking that the code compiles', build: 'Building the project', test: 'Running the tests', security: 'Looking for security problems',
};
const names = (paths: string[]) => {
  // "page.tsx" alone says nothing in a Next app.
  const short = [...new Set(paths.map((path) => /(?:[^/]+\/)?(?:page|layout|route|index)\.\w+$|[^/]+$/.exec(path)?.[0] ?? path))];
  return short.length > 3 ? `${short.slice(0, 2).join(', ')} and ${short.length - 2} more files` : short.join(', ').replace(/, ([^,]+)$/, ' and $1');
};

/** What the tools of one turn do, for the person who is waiting. Null if there is nothing to tell. */
export function describeTools(calls: ToolCall[]): string | null {
  const read = calls.map(({ function: { name, arguments: text } }) => {
    let args: Record<string, any> = {};
    try { args = JSON.parse(text); } catch { /* The tool itself will complain. */ }
    return { name, args, paths: [args?.path, ...[args?.paths ?? []].flat(), ...[args?.patches ?? []].flat().map((patch) => patch?.path)].filter((path): path is string => typeof path === 'string') };
  });
  const those = (...tools: string[]) => read.filter(({ name }) => tools.includes(name));
  const pathsOf = (...tools: string[]) => those(...tools).flatMap(({ paths }) => paths);
  const edited = pathsOf('apply_patch', 'apply_patches', 'replace_file', 'delete_file');
  const seen = pathsOf('read_file', 'read_files', 'get_file_outline');
  if (those('finish').length) return 'Checking and reviewing the changes';
  if (edited.length) return `Changing ${names(edited)}`;
  if (those('run_check').length) return CHECKS[those('run_check')[0].args.kind] ?? 'Running a check';
  if (those('consult_architect').length) return 'Asking another model for advice';
  if (seen.length) return `Reading ${names(seen)}`;
  return those('search_code', 'find_relevant_files', 'list_files', 'get_project_context').length ? 'Searching the project' : null;
}
