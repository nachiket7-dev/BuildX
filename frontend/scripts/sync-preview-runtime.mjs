import { copyFileSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "vite";

/**
 * Makes what the preview of generated apps runs on, in public/preview-runtime: React, our own code
 * for the frame, and copies of common libraries. See src/components/preview/frame.
 */
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const outDir = path.join(root, "public", "preview-runtime");
const frame = path.join(root, "src/components/preview/frame");
const require = createRequire(import.meta.url);

rmSync(outDir, { recursive: true, force: true });
mkdirSync(path.join(outDir, "libraries"), { recursive: true });

// Next to the package.json of each package, because their "exports" do not name these files.
for (const name of ["react", "react-dom"]) {
  const file = `${name}.production.min.js`;
  copyFileSync(path.join(path.dirname(require.resolve(`${name}/package.json`)), "umd", file), path.join(outDir, file));
}

const shared = { root, configFile: false, publicDir: false, logLevel: "warn", define: { "process.env.NODE_ENV": '"production"' } };

/** Our own code for the frame, as one script for the page. */
const frameScript = build({
  ...shared,
  build: {
    outDir,
    emptyOutDir: false,
    lib: { entry: path.join(frame, "index.ts"), name: "BuildXFrame", formats: ["iife"], fileName: () => "frame.js" },
    rolldownOptions: {
      external: ["react", "react-dom"],
      output: { globals: { react: "React", "react-dom": "ReactDOM" } },
    },
  },
});

/** Libraries are modules, and find the one React of the page through its import map. */
const names = JSON.parse(readFileSync(path.join(frame, "copies.json"), "utf8"));
const fileOf = (name) => name.replace(/^@/, "").replace(/\W/g, "-");
const libraries = build({
  ...shared,
  plugins: [{
    name: "whole-library",
    resolveId: (id) => (id.startsWith("library:") ? `\0${id}` : undefined),
    async load(id) {
      if (!id.startsWith("\0library:")) return undefined;
      const name = id.slice("\0library:".length);
      const hasDefault = "default" in (await import(name));
      return `export * from ${JSON.stringify(name)};${hasDefault ? ` export { default } from ${JSON.stringify(name)};` : ""}`;
    },
  }],
  build: {
    outDir: path.join(outDir, "libraries"),
    emptyOutDir: false,
    minify: true,
    modulePreload: false,
    rolldownOptions: {
      input: Object.fromEntries(names.map((name) => [fileOf(name), `library:${name}`])),
      external: ["react", "react-dom", "react/jsx-runtime"],
      preserveEntrySignatures: "strict",
      output: { format: "es", entryFileNames: "[name].js", chunkFileNames: "shared-[hash].js" },
    },
  },
});

const isName = (name) => /^[A-Za-z_$][\w$]*$/.test(name) && name !== "default";
const library = (name, content, names) =>
  writeFileSync(path.join(outDir, "libraries", `${fileOf(name)}.js`), `const all = ${content};\nexport default all;\nexport const { ${names.filter(isName).join(", ")} } = all;\n`);
library("react", "globalThis.React", Object.keys(require("react")));
library("react-dom", "globalThis.ReactDOM", [...Object.keys(require("react-dom")), "createRoot", "hydrateRoot"].filter((name, at, all) => all.indexOf(name) === at));
library("react/jsx-runtime", `((React) => {
  const jsx = (type, props, key) => React.createElement(type, key === undefined ? props : { ...props, key });
  return { jsx, jsxs: jsx, Fragment: React.Fragment };
})(globalThis.React)`, ["jsx", "jsxs", "Fragment"]);

await Promise.all([frameScript, libraries]);
console.log("[sync-preview-runtime] Built the preview runtime.");
