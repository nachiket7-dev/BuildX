// Runs files of a generated app in this process. Packages come from backend/sandbox, and rows stay in memory.
const path = require('node:path');
const ts = require('typescript');

const sandbox = name => require(require.resolve(name, {paths: [path.join(__dirname, '../sandbox')]}));

function memory() {
  const rows = [];
  const at = (resource, id) => rows.findIndex(row => row.resource === resource && row.id === id);
  return {
    list: async (resource, _owner, id) => rows.filter(row => row.resource === resource && (!id || row.id === id)).map(row => row.data),
    find: async (resource, where = {}) => rows.filter(row => row.resource === resource && Object.entries(where).every(([key, value]) => row.data[key] === value)).map(row => row.data),
    insert: async (resource, _owner, data) => {
      if (at(resource, data.id) >= 0) throw Object.assign(new Error('duplicate key'), {code: '23505'});
      rows.push({resource, id: data.id, data});
      return data;
    },
    update: async (resource, _owner, id, data) => { const row = rows[at(resource, id)]; return row && Object.assign(row.data, data); },
    remove: async (resource, _owner, id) => { rows.splice(at(resource, id), 1); },
  };
}

/** Loads files of an app by their path. `modules` replaces packages, or files of the app without their ending. */
function appLoader(files, modules = {}) {
  const loaded = {};
  const known = {'backend/src/runtime/repository': memory(), ...modules};
  return function load(file) {
    if (known[file]) return known[file];
    const name = [file, `${file}.ts`, `${file}.tsx`].find(item => files[item] !== undefined);
    if (!name) return sandbox(file);
    if (!loaded[name]) {
      const mod = {exports: loaded[name] = {}};
      const {outputText} = ts.transpileModule(files[name], {compilerOptions: {module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true, jsx: ts.JsxEmit.ReactJSX}});
      new Function('module', 'exports', 'require', outputText)(mod, mod.exports, from => load(from.startsWith('.') ? path.posix.join(path.posix.dirname(name), from) : from));
      loaded[name] = mod.exports;
    }
    return loaded[name];
  };
}

module.exports = {appLoader, sandbox};
