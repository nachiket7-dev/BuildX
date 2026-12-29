import ts from 'typescript';

const ESCAPES: Record<string, string> = { n: '\n', r: '', t: '\t', '"': '"', '\\': '\\' };
const UNTERMINATED_STRING = 1002;

/**
 * Some models escape an answer twice, which leaves the two characters "\n" where a line break
 * belongs. Text with real line breaks is not one of those: there, "\n" is part of a string.
 */
export function undoDoubleEscaping(text: string): string {
  if (/[\r\n]/.test(text) || !/\\[nt"]/.test(text)) return text;
  return text.replace(/\\([nrt"\\])/g, (_match, char: string) => ESCAPES[char]);
}

function syntaxProblems(code: string, kind: 'ts' | 'tsx'): readonly ts.Diagnostic[] {
  const source = ts.createSourceFile(`code.${kind}`, code, ts.ScriptTarget.Latest);
  return (source as ts.SourceFile & { parseDiagnostics: readonly ts.Diagnostic[] }).parseDiagnostics;
}

/**
 * Undoes double escaping in code, and joins strings that older versions of BuildX broke over two
 * lines. Code that cannot be made valid this way is not changed any further.
 */
export function repairCode(code: string, kind: 'ts' | 'tsx'): string {
  const text = undoDoubleEscaping(code);
  let joined = text;
  // Starter files are small. The limits keep a huge or hopeless text from holding up the server.
  for (let i = 0; i < 20 && text.length < 100_000; i++) {
    const problems = syntaxProblems(joined, kind);
    if (!problems.length) return joined;
    const broken = problems.find(problem => problem.code === UNTERMINATED_STRING);
    const lineEnd = broken?.start === undefined ? -1 : joined.indexOf('\n', broken.start);
    if (lineEnd < 0) break;
    joined = `${joined.slice(0, lineEnd)}\\n${joined.slice(lineEnd + 1)}`;
  }
  // A valid one-line file can contain "\n" too.
  return text === code || syntaxProblems(code, kind).length ? text : code;
}
