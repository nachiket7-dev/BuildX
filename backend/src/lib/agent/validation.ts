import ts from "typescript";
import { createHash } from "crypto";

const CODE_FILE = /\.[cm]?[jt]sx?$/;

/** Files such as `.env`, with passwords and keys of a person. */
export const isSettingsFile = (path: string) => /(^|\/)\.env($|\.)/.test(path);

export function isWorkspacePath(value: unknown): value is string {
  return (
    typeof value === "string" &&
    value.length > 0 &&
    value.length <= 512 &&
    !value.startsWith("/") &&
    !/[\\\0:]/.test(value) &&
    !value
      .split("/")
      .some(
        (part) =>
          !part ||
          part === "." ||
          part === ".." ||
          ["__proto__", "prototype", "constructor"].includes(part),
      )
  );
}

export function revision(files: Record<string, string>): string {
  return createHash("sha256")
    .update(
      JSON.stringify(
        Object.entries(files).sort(([a], [b]) => a.localeCompare(b)),
      ),
    )
    .digest("hex");
}

export function validateFile(path: string, content: string): string[] {
  if (!isWorkspacePath(path)) return ["Invalid workspace path"];
  if (content.length > 2_000_000) return ["File exceeds size limit"];
  if (path.endsWith(".json")) {
    try {
      JSON.parse(content);
      return [];
    } catch (error) {
      return [String(error)];
    }
  }
  if (CODE_FILE.test(path)) {
    const kind = /\.tsx$/.test(path)
      ? ts.ScriptKind.TSX
      : /\.jsx$/.test(path)
        ? ts.ScriptKind.JSX
        : /\.[cm]?js$/.test(path)
          ? ts.ScriptKind.JS
          : ts.ScriptKind.TS;
    const source = ts.createSourceFile(
      path,
      content,
      ts.ScriptTarget.Latest,
      true,
      kind,
    );
    const diagnostics = (
      source as ts.SourceFile & { parseDiagnostics: readonly ts.Diagnostic[] }
    ).parseDiagnostics;
    return diagnostics.map(
      (d) =>
        `${path}:${source.getLineAndCharacterOfPosition(d.start || 0).line + 1}: ${ts.flattenDiagnosticMessageText(d.messageText, " ")}`,
    );
  }
  return [];
}

const TS_EXTS = ["", ".ts", ".tsx", ".d.ts", ".mts", ".cts", ".js", ".jsx", ".mjs", ".cjs"];

function resolveVirtualRelativePath(
  fromPath: string,
  specifier: string,
  files: Record<string, string>,
): string | null {
  if (!specifier.startsWith(".")) return null;
  const parts = fromPath.split("/").slice(0, -1);
  // Bundlers let an import end in a hint such as "?url".
  for (const segment of specifier.replace(/\?.*$/, "").split("/")) {
    if (!segment || segment === ".") continue;
    if (segment === "..") {
      if (!parts.length) return null;
      parts.pop();
    } else {
      parts.push(segment);
    }
  }
  const base = parts.join("/");
  for (const ext of TS_EXTS) {
    if (Object.prototype.hasOwnProperty.call(files, base + ext)) return base + ext;
  }
  for (const ext of TS_EXTS.slice(1)) {
    const indexCandidate = base ? `${base}/index${ext}` : `index${ext}`;
    if (Object.prototype.hasOwnProperty.call(files, indexCandidate)) return indexCandidate;
  }
  // Support TypeScript ESM imports referencing .js when the workspace stores .ts/.tsx
  if (/\.[cm]?jsx?$/.test(base)) {
    const stem = base.replace(/\.[cm]?jsx?$/, "");
    for (const ext of [".ts", ".tsx", ".mts", ".cts"]) {
      if (Object.prototype.hasOwnProperty.call(files, stem + ext)) return stem + ext;
    }
  }
  return null;
}

/** The code files that import one of these paths. */
export function importersOf(paths: string[], files: Record<string, string>): string[] {
  const wanted = new Set<string | null>(paths);
  if (!wanted.size) return [];
  return Object.keys(files).filter(
    (from) =>
      CODE_FILE.test(from) &&
      ts
        .preProcessFile(files[from])
        .importedFiles.some(({ fileName }) => wanted.has(resolveVirtualRelativePath(from, fileName, files))),
  );
}

const CONTRACT_DIAGNOSTIC_CODES = new Set([2305, 2614, 2613, 1192, 2459]);

/**
 * In-memory TypeScript relative-import and exported-symbol checker.
 * Used as a lightweight Stage-1 verification gate when no container sandbox is configured.
 */
export function validateWorkspaceSemantics(
  files: Record<string, string>,
  targetPaths?: string[],
): string[] {
  const codePaths = Object.keys(files).filter((p) => CODE_FILE.test(p));
  if (!codePaths.length) return [];

  const checkPaths = targetPaths?.length
    ? targetPaths.filter((p) => CODE_FILE.test(p) && Object.prototype.hasOwnProperty.call(files, p))
    : codePaths;
  if (!checkPaths.length) return [];

  const errors: string[] = [];
  const options: ts.CompilerOptions = {
    target: ts.ScriptTarget.ES2022,
    module: ts.ModuleKind.ESNext,
    moduleResolution: ts.ModuleResolutionKind.NodeJs,
    jsx: ts.JsxEmit.ReactJSX,
    allowJs: true,
    checkJs: false,
    noEmit: true,
    skipLibCheck: true,
    esModuleInterop: true,
    allowSyntheticDefaultImports: true,
  };

  const host: ts.CompilerHost = {
    getSourceFile(fileName, languageVersion) {
      const content = files[fileName];
      if (content === undefined) return undefined;
      return ts.createSourceFile(fileName, content, languageVersion, true);
    },
    getDefaultLibFileName: () => "__lib.d.ts",
    writeFile: () => {},
    getCurrentDirectory: () => "",
    getCanonicalFileName: (f) => f,
    useCaseSensitiveFileNames: () => true,
    getNewLine: () => "\n",
    fileExists: (f) => Object.prototype.hasOwnProperty.call(files, f),
    readFile: (f) => files[f],
    resolveModuleNames(moduleNames, containingFile) {
      return moduleNames.map((name) => {
        if (!name.startsWith(".")) return undefined;
        const resolved = resolveVirtualRelativePath(containingFile, name, files);
        // The compiler throws when it is given a stylesheet or an image. That these exist is checked below.
        if (!resolved || !CODE_FILE.test(resolved)) return undefined;
        return {
          resolvedFileName: resolved,
          isExternalLibraryImport: false,
        };
      });
    },
  };

  const program = ts.createProgram(codePaths, options, host);
  for (const filePath of checkPaths) {
    const sf = program.getSourceFile(filePath);
    if (!sf) continue;

    // 1. Verify every relative import/export resolves inside the workspace
    const visit = (node: ts.Node) => {
      if (
        (ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) &&
        node.moduleSpecifier &&
        ts.isStringLiteral(node.moduleSpecifier)
      ) {
        const spec = node.moduleSpecifier.text;
        if (spec.startsWith(".") && !resolveVirtualRelativePath(filePath, spec, files)) {
          const line = sf.getLineAndCharacterOfPosition(node.getStart(sf)).line + 1;
          errors.push(`${filePath}:${line}: Cannot find relative module '${spec}' in workspace`);
        }
      }
      ts.forEachChild(node, visit);
    };
    visit(sf);

    // 2. Check cross-file exported symbol contracts
    for (const diag of program.getSemanticDiagnostics(sf)) {
      if (!CONTRACT_DIAGNOSTIC_CODES.has(diag.code)) continue;
      const line = diag.start !== undefined ? sf.getLineAndCharacterOfPosition(diag.start).line + 1 : 1;
      errors.push(`${filePath}:${line}: ${ts.flattenDiagnosticMessageText(diag.messageText, " ")}`);
    }
  }

  return errors.slice(0, 40);
}
