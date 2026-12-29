import ts from 'typescript';

/**
 * Next.js runs a file on its server unless it starts with 'use client', or is only used by files
 * that do. Code that needs a browser fails there. The compiler accepts it, but the build does not.
 */

export interface ServerProblem {
  source: ts.SourceFile;
  start: number;
  message: string;
}

const ENTRY = /(?:^|\/)app\/(?:.+\/)?(?:page|layout|template|loading|default|not-found)\.[jt]sx?$/;

const BROWSER_ONLY: Record<string, RegExp> = {
  react: /^(?:Component|PureComponent|createContext|use(?:State|Effect|LayoutEffect|InsertionEffect|Reducer|Ref|Context|Transition|DeferredValue|SyncExternalStore|ImperativeHandle|Optimistic|ActionState))$/,
  'next/navigation': /^use(?:Router|Pathname|Params|SearchParams|SelectedLayoutSegments?)$/,
};

function isForBrowser({ statements }: ts.SourceFile): boolean {
  const [first] = statements;
  return first !== undefined && ts.isExpressionStatement(first) && ts.isStringLiteral(first.expression) && first.expression.text === 'use client';
}

const isExported = (node: ts.Statement) => ts.canHaveModifiers(node) && Boolean(ts.getModifiers(node)?.some((modifier) => modifier.kind === ts.SyntaxKind.ExportKeyword));

/** Where a file says the title of its page, which only works on the server. */
const metadataOf = ({ statements }: ts.SourceFile) => statements.find((node) => isExported(node) && (
  ts.isVariableStatement(node) ? node.declarationList.declarations.some(({ name }) => ts.isIdentifier(name) && name.text === 'metadata')
    : ts.isFunctionDeclaration(node) && node.name?.text === 'generateMetadata'));

type Resolve = (specifier: string, from: ts.SourceFile) => ts.SourceFile | undefined;

const importsOf = ({ statements }: ts.SourceFile) => statements.flatMap((node) => {
  const from = (ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) && node.moduleSpecifier;
  if (!from || !ts.isStringLiteral(from)) return [];
  const clause = ts.isImportDeclaration(node) ? node.importClause : undefined;
  if (clause?.isTypeOnly || (ts.isExportDeclaration(node) && node.isTypeOnly)) return [];
  const named = clause?.namedBindings && ts.isNamedImports(clause.namedBindings) ? clause.namedBindings.elements.filter((item) => !item.isTypeOnly) : [];
  return [{ from: from.text, named, names: [...(clause?.name ? [clause.name.text] : []), ...named.map((item) => item.name.text)] }];
});

/** The first thing in a file that needs a browser. The others go away with it. */
function firstNeed(source: ts.SourceFile, resolve: Resolve): { node: ts.Node; reason: string } | undefined {
  const fromBrowser = new Set<string>();
  for (const { from, named, names } of importsOf(source)) {
    const hook = named.find((item) => BROWSER_ONLY[from]?.test((item.propertyName ?? item.name).text));
    if (hook) return { node: hook, reason: `\`${(hook.propertyName ?? hook.name).text}\` only works in the browser.` };
    const target = resolve(from, source);
    if (target && isForBrowser(target)) names.forEach((name) => fromBrowser.add(name));
  }
  const search = (node: ts.Node): { node: ts.Node; reason: string } | undefined => {
    if (ts.isCallExpression(node) && ts.isIdentifier(node.expression) && fromBrowser.has(node.expression.text)) {
      return { node, reason: `\`${node.expression.text}\` comes from a file that starts with 'use client', so it can only be called in the browser.` };
    }
    if (ts.isJsxAttribute(node) && /^on[A-Z]/.test(node.name.getText(source))) return { node, reason: `\`${node.name.getText(source)}\` only works in the browser.` };
    return ts.forEachChild(node, search);
  };
  return search(source);
}

export function serverProblems(sources: ts.SourceFile[], resolve: Resolve): ServerProblem[] {
  const onServer = new Set<ts.SourceFile>();
  const queue = sources.filter((source) => ENTRY.test(source.fileName));
  for (const source of queue) {
    if (onServer.has(source) || isForBrowser(source)) continue;
    onServer.add(source);
    queue.push(...importsOf(source).flatMap(({ from }) => resolve(from, source) ?? []));
  }
  return sources.flatMap((source): ServerProblem[] => {
    const metadata = metadataOf(source);
    if (isForBrowser(source)) return metadata ? [{ source, start: metadata.getStart(source), message: "A file that starts with 'use client' cannot export metadata. Export it from a layout.tsx or page.tsx without 'use client'." }] : [];
    const need = onServer.has(source) ? firstNeed(source, resolve) : undefined;
    return need ? [{
      source, start: need.node.getStart(source),
      message: `${need.reason} Next.js runs this file on its server. ${metadata ? "Move this part into a component of its own, in a file that starts with 'use client'." : "Start this file with 'use client'."}`,
    }] : [];
  });
}
