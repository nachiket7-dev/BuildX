import { useEffect, useState } from "react";
import type { Extension } from "@codemirror/state";

const loadJavaScript = () => import("@codemirror/lang-javascript");
const script = (options?: { jsx?: boolean; typescript?: boolean }) => () =>
  loadJavaScript().then((m) => m.javascript(options));

const LOADERS: Record<string, () => Promise<Extension>> = {
  tsx: script({ jsx: true, typescript: true }),
  ts: script({ typescript: true }),
  jsx: script({ jsx: true }),
  js: script(),
  json: () => import("@codemirror/lang-json").then((m) => m.json()),
  html: () => import("@codemirror/lang-html").then((m) => m.html()),
  css: () => import("@codemirror/lang-css").then((m) => m.css()),
  sql: () => import("@codemirror/lang-sql").then((m) => m.sql()),
};
const NONE: Extension[] = [];
const loaded = new Map<string, Extension[]>();

/** The kind of highlighting a file gets; unknown files are treated as TypeScript. */
export function languageFor(filename: string) {
  const extension = filename.split(".").pop()?.toLowerCase() ?? "";
  return Object.hasOwn(LOADERS, extension) ? extension : "tsx";
}

// Most project files are TypeScript, so fetch that alongside the workspace.
loadJavaScript().catch(() => {});

/** Highlighting for a file. Text shows straight away and gains its colours once the language arrives. */
export function useEditorLanguage(filename: string | undefined): Extension[] {
  const language = filename ? languageFor(filename) : undefined;
  const [, setArrived] = useState(0);
  useEffect(() => {
    if (!language || loaded.has(language)) return;
    let active = true;
    LOADERS[language]()
      .then((extension) => {
        if (!loaded.has(language)) loaded.set(language, [extension]);
        if (active) setArrived((count) => count + 1);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [language]);
  return (language && loaded.get(language)) || NONE;
}
