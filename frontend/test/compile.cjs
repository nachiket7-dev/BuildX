const fs = require("node:fs");
const ts = require("typescript");
// Compiles the small units under test; no bundler, browser, or provider service required.
for (const extension of [".ts", ".tsx"])
  require.extensions[extension] = (module, filename) => {
    const output = ts.transpileModule(
      fs.readFileSync(filename, "utf8").replaceAll("import.meta.env", "({})"),
      {
        fileName: filename,
        compilerOptions: {
          module: ts.ModuleKind.CommonJS,
          jsx: ts.JsxEmit.ReactJSX,
          target: ts.ScriptTarget.ES2022,
          esModuleInterop: true,
        },
      },
    ).outputText;
    module._compile(output, filename);
  };
