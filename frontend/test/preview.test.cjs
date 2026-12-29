// The preview: what runs in its frame, and the page around it.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const React = require('react');
const { renderToStaticMarkup } = require('react-dom/server');
require('./compile.cjs');
const { clsx } = require('clsx');

const FRAME = '../src/components/preview/frame/';
const h = React.createElement;

// ─── The page around the frame ─────────────────────────────

test('the frame gets the website, and the server half only if the two were written for each other', () => {
  const { filesForFrame, workspacePath } = require('../src/components/preview/BuildXLiveEngine.tsx');
  const files = {
    'frontend/src/App.tsx': 'app', 'frontend/.env.local': 'secret', 'README.md': '', 'preview.html': '',
    'backend/src/routes/plants.ts': 'own', 'backend/examples.json': '{}', 'backend/package.json': '{}', 'backend/migrations/0001_init.sql': '',
  };
  assert.deepEqual(filesForFrame(files), { 'src/App.tsx': 'app' });
  const server = { 'backend/src/contract.ts': 'made from the plan', 'backend/src/routes/plants.ts': 'made from the plan' };
  assert.deepEqual(filesForFrame(files, server), { 'src/App.tsx': 'app', ...server }, 'an older project');
  const whole = { ...files, 'backend/src/contract.ts': 'own' };
  assert.deepEqual(filesForFrame(whole, server), { 'src/App.tsx': 'app', 'backend/src/routes/plants.ts': 'own', 'backend/examples.json': '{}', 'backend/src/contract.ts': 'own' });

  assert.equal(workspacePath('src/App.tsx', files), 'frontend/src/App.tsx');
  assert.equal(workspacePath('backend/src/routes/plants.ts', files), 'backend/src/routes/plants.ts');
});

test('an app says itself whether it is light, and older ones by the look of their first page', () => {
  const { isLightApp } = require('../src/components/preview/BuildXLiveEngine.tsx');
  const dark = 'export default function App() { return <div className="bg-zinc-950 text-white" />; }';
  assert.equal(isLightApp({ 'src/App.tsx': dark }), false);
  assert.equal(isLightApp({ 'src/App.tsx': dark, 'src/index.css': ':root { color-scheme: light; }' }), true);
  assert.equal(isLightApp({ 'src/app/page.tsx': dark, 'src/app/globals.css': ':root { color-scheme: dark; }' }), false);
  assert.equal(isLightApp({ 'src/App.tsx': "export default function App() { return <div className='bg-white text-slate-900'>Hi</div>; }" }), true);
  assert.equal(isLightApp({}), false);
});

test('the page of the frame holds the project, and nothing in the project can break out of it', () => {
  const { pageForFrame } = require('../src/components/preview/BuildXLiveEngine.tsx');
  const files = {
    'src/App.tsx': "import { Star } from 'lucide-react';\nexport default () => '</script><script>alert(1)</script>';",
    'package.json': '{ "dependencies": { "lucide-react": "0.400.0" } }',
    'tailwind.config.js': "module.exports = { plugins: [require('@tailwindcss/forms')] };",
  };
  const page = pageForFrame(files, { appName: 'Ann & <Co>', standIn: true, address: '/plants', origin: 'https://buildx.example' });
  assert.match(page, /<title>Ann &#38; &#60;Co&#62;<\/title>/);
  assert.doesNotMatch(page, /<script>alert/);
  const project = JSON.parse(/<script type="application\/json" id="project">(.*?)<\/script>/s.exec(page)[1]);
  assert.deepEqual(project, { files, standIn: true, address: '/plants' });

  // The frame has no origin, so its scripts need `crossorigin` to pass on the details of an error.
  for (const name of ['react.production.min.js', 'react-dom.production.min.js', 'frame.js'])
    assert.match(page, new RegExp(`<script crossorigin="anonymous" src="https://buildx\\.example/preview-runtime/${name.replaceAll('.', '\\.')}"></script>`));
  const { imports } = JSON.parse(/<script type="importmap">(.*?)<\/script>/s.exec(page)[1]);
  assert.equal(imports['@tanstack/react-query'], 'https://buildx.example/preview-runtime/libraries/tanstack-react-query.js');
  assert.match(page, /lucide-react@0\.400\.0/, 'the version of the project');
  assert.match(page, /https:\/\/cdn\.tailwindcss\.com\/3\.4\.17\?plugins=forms/);
  assert.match(pageForFrame({ 'src/index.css': '@import "tailwindcss";' }), /@tailwindcss\/browser@4/);
  assert.match(page, /<html lang="en" class="dark">/);
  assert.match(pageForFrame({}, { isLight: true }), /<html lang="en">/);
});

test('what the frame needs is built with the website', () => {
  const copies = require('../src/components/preview/frame/copies.json');
  const script = fs.readFileSync(path.join(__dirname, '../scripts/sync-preview-runtime.mjs'), 'utf8');
  assert.match(script, /copies\.json/);
  const { dependencies, devDependencies, scripts } = require('../package.json');
  for (const name of copies) assert.ok(name in dependencies, `${name} is a copy of the version that BuildX uses`);
  assert.ok('sucrase' in devDependencies);
  for (const step of ['predev', 'prebuild']) assert.match(scripts[step], /sync-preview-runtime\.mjs/);
});

test('the preview offers what works for the project, and tells what it shows', () => {
  const { VFSProvider } = require('../src/context/VFSContext.tsx');
  const { AuthContext } = require('../src/hooks/useAuth.ts');
  const { LivePreview } = require('../src/components/LivePreview.tsx');
  const show = (props) => {
    const before = globalThis.window;
    globalThis.window = { location: { origin: 'http://localhost' }, matchMedia: () => ({ matches: false, addEventListener() {}, removeEventListener() {} }) };
    try {
      return renderToStaticMarkup(h(AuthContext.Provider, { value: { user: null, token: null, authReady: true } },
        h(VFSProvider, null, h(LivePreview, { files: { 'src/App.tsx': 'export default () => <div>Hi</div>;' }, server: null, appName: 'OrbitFlow', ...props }))));
    } finally {
      globalThis.window = before;
    }
  };
  const page = show({ onAskAgent() {}, onChoose() {}, notice: 'Not saved yet' });
  assert.match(page, /<iframe[^>]+sandbox="allow-scripts allow-forms allow-popups allow-modals"/, 'without the right to be part of BuildX');
  for (const name of ['Inspect', 'Desktop', 'Tablet', 'Phone', 'Reload preview', 'Toggle preview console', 'Expand preview fullscreen'])
    assert.match(page, new RegExp(`aria-label="${name}"`));
  assert.match(page, /Improve design/);
  assert.match(page, /Not saved yet/);
  assert.doesNotMatch(page, /Real server/, 'only where BuildX can run one');
  assert.match(show({ startsOnPhone: true }), /style="width:390px/);
  assert.doesNotMatch(show({ server: undefined }), /<iframe/, 'waits for the server of an older project');
  assert.match(show({ files: {} }), /no files yet/);
});

test('the agent is asked for what the project needs next', () => {
  const { fixRequest, suggestions } = require('../src/lib/agentRequests.ts');
  const problem = { title: 'Syntax error', message: 'A bracket is missing.', path: 'frontend/src/App.tsx', line: 4 };
  assert.equal(fixRequest(problem), 'Fix this error from the preview in frontend/src/App.tsx, line 4: Syntax error. A bracket is missing.');
  assert.equal(fixRequest({ title: 'App error', message: 'x is null' }), 'Fix this error from the preview: x is null');

  const blueprint = { screens: [{ name: 'Game Board', components: 'Snake, Score' }, { name: 'High Scores' }], features: { optional: ['dark mode', 'sounds', 'levels'] } };
  const files = {
    'frontend/src/pages/GameBoardPage.tsx': '<EmptyState title="This page is still to be built" />',
    'frontend/src/pages/HighScoresPage.tsx': '<Rows />',
  };
  assert.deepEqual(suggestions({ problem: null, files, blueprint }), ['Build the Game Board page: Snake, Score', 'Add this feature: Dark mode', 'Add this feature: Sounds']);
  assert.equal(suggestions({ problem, files, blueprint })[0], fixRequest(problem));
  assert.equal(suggestions({ problem: null, files: {}, blueprint: null }).length, 2, 'something to begin with');
});

test('the project page suggests changes that fit the blueprint', () => {
  const { refinements } = require('../src/lib/agentRequests.ts');
  const blueprint = {
    appName: 'Plant diary',
    features: { mvp: ['Add plants'], optional: ['photo of the week'] },
    schema: [{ table: 'plants', columns: [{ name: 'id', type: 'uuid', constraints: 'PK' }], description: 'Plants' }],
    endpoints: [{ method: 'GET', path: '/api/plants', auth: 'JWT', description: 'All plants' }],
    screens: [{ name: 'Plants', description: 'All plants', components: 'Plant list' }, { name: 'Weather forecast', description: 'Rain and sun', components: 'Forecast' }],
  };
  const ideas = refinements(blueprint);
  assert.deepEqual(ideas[0], { label: 'Photo of the week', request: 'Add this feature: Photo of the week' });
  assert.ok(ideas.some(({ label }) => label === 'Connect the Weather forecast screen'), JSON.stringify(ideas));
  assert.equal(ideas.length, 4, 'the bar has room for four');
  assert.equal(refinements({ appName: 'Empty' }).length, 3, 'and something for a plan without details');
});

// ─── Code and its mistakes ─────────────────────────────────

test('code of a project is compiled with its lines in place, and its elements say where they are', () => {
  const { compile } = require(`${FRAME}project.ts`);
  const code = compile('src/App.tsx', "import { useId } from 'react';\nimport type { Plant } from './types';\n\nexport default function App({ plant }: { plant: Plant }) {\n  const mode = import.meta.env.MODE;\n  return <h1 title={typeof useId}>{plant.name ?? mode}</h1>;\n}\n");
  assert.equal(code.split('\n').findIndex((line) => line.includes('createElement')), 5);
  assert.match(code, /lineNumber: 6/);
  const module = { exports: {} };
  new Function('exports', 'require', 'module', 'React', 'importMeta', code)(module.exports, (name) => (assert.equal(name, 'react'), React), module, React, { env: { MODE: 'development' } });
  assert.equal(renderToStaticMarkup(h(module.exports.default, { plant: { name: 'Basil' } })), '<h1 title="function">Basil</h1>');
  assert.equal(renderToStaticMarkup(h(module.exports.default, { plant: {} })), '<h1 title="function">development</h1>');
  // The app gets its own address and not the one of BuildX.
  assert.match(compile('src/go.ts', 'window.location.href = "/a"; window.history.back();'), /appLocation\.href = "\/a"; appHistory\.back\(\)/);
});

/** A project in the frame, without the browser around it. */
async function openProject(files, { builtIn = {}, replaced = {} } = {}) {
  const { Project } = require(`${FRAME}project.ts`);
  const project = new Project(files, { react: React, ...builtIn }, replaced);
  await project.prepare(['src/main.tsx']);
  return project;
}

test('files of a project find each other the way its build tool finds them', async () => {
  const files = {
    'src/main.tsx': "import App from './App';\nexport const page = <App />;",
    'src/App.tsx': "import meta from '@/data/meta.json';\nimport { Title } from '~ui/title.js';\nimport { helper } from 'lib/helper';\nimport raw from './notes.txt?raw';\nimport photo from './photo.png';\nexport default () => <Title>{[meta.title, helper(), raw, photo.slice(0, 18)].join(' ')}</Title>;",
    'src/data/meta.json': '{"title":"BuildX"}',
    'src/kit/title.tsx': "export * from './heading';",
    'src/kit/heading/index.tsx': 'export const Title = ({ children }) => <h1>{children}</h1>;',
    'src/lib/helper.ts': "import { ready } from './circle';\nexport const helper = () => ready();\nexport const word = 'live';",
    'src/lib/circle.ts': "import { word } from './helper';\nexport const ready = () => word;",
    'src/notes.txt': 'notes',
    'tsconfig.json': '{ "compilerOptions": { "paths": { "~ui/*": ["./src/kit/*"] } } }',
  };
  const project = await openProject(files);
  assert.equal(renderToStaticMarkup(project.load('src/main.tsx').page), '<h1>BuildX live notes data:image/svg+xml</h1>');
  assert.equal(project.missingFile, undefined);
  assert.equal(project.find('./App', 'src/main.tsx'), 'src/App.tsx');
  assert.equal(project.find('/src/App.tsx'), 'src/App.tsx');
  assert.equal(project.find('react', 'src/main.tsx'), undefined);
});

test('a file that is missing does not take the whole page away, and is named', async () => {
  const project = await openProject({
    'src/main.tsx': "import { Card } from '../components/Card';\nimport { Chart } from './widgets/Chart';\nexport const page = <main><Card /><Chart /></main>;",
    'src/components/Card.tsx': 'export const Card = () => <p>Card</p>;',
  });
  const markup = renderToStaticMarkup(project.load('src/main.tsx').page);
  assert.match(markup, /<p>Card<\/p>/, 'the one that is probably meant');
  assert.match(markup, /This file does not exist: \.\/widgets\/Chart\./);
  assert.deepEqual(project.missingFile, { path: 'src/main.tsx', line: 1, name: '../components/Card' });
});

test('an error while the project loads belongs to the file that it came out of', async () => {
  const project = await openProject({
    'src/main.tsx': "import './App';",
    'src/App.tsx': "import './lib/data';",
    'src/lib/data.ts': "\nthrow new Error('Stop here');",
  });
  assert.throws(() => project.load('src/main.tsx'), /Stop here/);
  assert.equal(project.broken.path, 'src/lib/data.ts');
});

test('an error becomes one readable sentence with its place in the project', () => {
  const { readError } = require(`${FRAME}errors.ts`);
  const files = {
    'src/App.tsx': "import { Header } from './Header';\n\nexport default function App() {\n  return <main><Header /></main>;\n}\n",
    'src/pages/[id] page.tsx': 'export const Trail = () => null;\n',
  };
  const read = (error, details = {}) => {
    const { title, message, path: file, line } = readError(error, { files, ...details });
    return [title, message, file, line];
  };
  const react = (number, ...values) =>
    `Minified React error #${number}; visit https://reactjs.org/docs/error-decoder.html?invariant=${number}${values.map((value) => `&args[]=${encodeURIComponent(value)}`).join('')} for the full message or use the non-minified dev environment for full errors and additional helpful warnings.`;

  // The first line of the stack that belongs to the project, as Chrome and as Firefox and Safari write it.
  const chrome = 'TypeError: x\n    at Mo (http://localhost/preview-runtime/react-dom.production.min.js:1:1)\n    at Trail (buildx:///src/pages/%5Bid%5D%20page.tsx:12:9)\n    at App (buildx:///src/App.tsx:4:9)';
  assert.deepEqual(read({ message: 'x is null', stack: chrome }), ['App error', 'x is null', 'src/pages/[id] page.tsx', 12]);
  assert.deepEqual(read({ message: 'x is null', stack: 'App@buildx:///src/App.tsx:4:9\n' }), ['App error', 'x is null', 'src/App.tsx', 4]);
  // Without a place of its own, the components around it say where it is.
  assert.deepEqual(read({ message: 'x is null' }, { componentStack: '\n    at p\n    at Trail\n    at App' }), ['App error', 'x is null', 'src/pages/[id] page.tsx', 1]);

  const suspects = { 31: { path: 'src/App.tsx', line: 4 }, 130: { path: 'src/App.tsx', line: 4 } };
  assert.deepEqual(read({ message: react(31, 'object with keys {id}', '') }, { suspects }), ['App error', 'This value cannot be shown as text: object with keys {id}. Show one of its fields instead.', 'src/App.tsx', 4]);
  assert.deepEqual(read({ message: react(130, 'undefined', '') }, { suspects }), ['App error', 'The component <Header> does not exist. Check its name and its import.', 'src/App.tsx', 4]);
  assert.match(read({ message: react(9999) })[1], /^Minified React error/, 'better than nothing');
  assert.equal(read({ message: '(0 , _helper.build) is not a function' })[1], 'build is not a function');
  assert.equal(read('Script error.')[1], 'Something went wrong, but the browser hides the details of this error.');
  assert.deepEqual(read(new SyntaxError('Unexpected token } in JSON at line 3'), { path: 'src/data.json' }), ['Syntax error', 'Unexpected token } in JSON at line 3', 'src/data.json', 3]);
});

test('a mistake in the code is explained where it was made', () => {
  const { compile } = require(`${FRAME}project.ts`);
  const { readError } = require(`${FRAME}errors.ts`);
  const mistake = (code, file = 'src/App.tsx') => {
    try {
      compile(file, code);
    } catch (error) {
      const { title, message, line } = readError(error, { files: { [file]: code }, path: file });
      assert.equal(title, 'Syntax error');
      return [message, line];
    }
    throw new Error('This code has no mistake.');
  };
  assert.deepEqual(mistake('const a = 1;\nconst b = (\n  <div>\n    <p>Hi\n  </div>\n);\n'), ['<p> is opened here, but not closed.', 4]);
  assert.deepEqual(mistake('const [name, setName] = useState<string>("");\nexport default () => <section>\n  {name}\n'), ['<section> is opened here, but not closed.', 2], 'a type is not an element');
  assert.deepEqual(mistake('const a = [1, 2;\n', 'src/a.ts'), ['Something is missing here, such as "," or a closing bracket.', 1]);
  assert.match(mistake('const a = 1;\nconst b = a +* 2;\n', 'src/a.ts')[0], /^"\*" is not expected here\./);
});

test('an element on the page leads to the line where it is written', () => {
  const { originOf, placeOf, remember } = require(`${FRAME}origins.ts`);
  assert.equal(placeOf(null), undefined);
  const make = (type, file, line, props = {}) => {
    const element = h(type, props);
    remember(element, placeOf({ __source: { fileName: file, lineNumber: line } }));
    return element.props;
  };
  // <Button>Save</Button> of a page draws a <button> in the file of the component.
  const page = { memoizedProps: make('main', 'src/Page.tsx', 3), return: null };
  const component = { memoizedProps: make('Button', 'src/Page.tsx', 5), return: page };
  const drawn = { memoizedProps: make('button', 'src/ui.tsx', 9), return: component };
  const files = { 'src/ui.tsx': 'return <button {...props} />', 'src/Page.tsx': '<Button>Save</Button>' };
  const button = { textContent: 'Save', parentElement: null, __reactFiber$abc: drawn };
  assert.deepEqual(originOf(button, files), { path: 'src/Page.tsx', line: 5 }, 'the place with its text');
  assert.deepEqual(originOf({ ...button, textContent: '9.50' }, files), { path: 'src/ui.tsx', line: 9 });
  assert.deepEqual(originOf({ textContent: '', parentElement: button }, files), { path: 'src/ui.tsx', line: 9 }, 'something that a library drew');
});

// ─── Libraries ─────────────────────────────────────────────

test('icons are found under every name that Lucide gives them, and unknown ones also have a picture', () => {
  const { iconsOf } = require(`${FRAME}icons.ts`);
  const Star = () => h('svg', { className: 'star' });
  const icons = iconsOf({ Star, createLucideIcon: 'make' });
  assert.deepEqual([icons.Star, icons.StarIcon, icons.LucideStar, icons.icons.Star, icons.createLucideIcon], [Star, Star, Star, Star, 'make']);
  const warnings = [];
  const { warn } = console;
  console.warn = (text) => warnings.push(text);
  try {
    assert.equal(icons.Sparkle, icons.Sparkle, 'React must see one component');
    assert.match(renderToStaticMarkup(h(icons.Sparkle, { size: 16, className: 'mr-2' })), /^<svg width="16" height="16".* class="mr-2">/);
  } finally {
    console.warn = warn;
  }
  assert.deepEqual(warnings, ['lucide-react has no icon with the name "Sparkle".']);
});

test('a library that cannot be loaded only takes away what comes from it', () => {
  const { addressesOfIcons, missingModule, packageOf } = require(`${FRAME}libraries.ts`);
  assert.deepEqual(['@radix-ui/react-slot', 'date-fns/format', 'clsx'].map(packageOf), ['@radix-ui/react-slot', 'date-fns', 'clsx']);
  assert.match(addressesOfIcons('^0.468.0')[0], /lucide-react@\^0\.468\.0\//);
  assert.match(addressesOfIcons('latest')[0], /lucide-react@0\.300\.0\//);
  const charts = missingModule('charts', 'The library charts could not be loaded into the preview.');
  assert.match(renderToStaticMarkup(h(charts.BarChart)), /could not be loaded/);
  assert.throws(() => charts.format(1), /"format" of charts is needed here/);
  assert.equal(clsx('a', false), 'a');
});

// ─── The server of a generated app inside the preview ──────

/** A small app in the form that the generator writes. Its files are here what they export. */
function previewApp(extra = {}) {
  const { replacements } = require(`${FRAME}server.ts`);
  const repository = replacements['backend/src/runtime/repository.ts'];
  const auth = replacements['backend/src/runtime/auth.ts'];
  const plants = { create: (row) => repository.insert('plants', row.user_id, { photo_url: null, ...row }), list: () => repository.find('plants') };
  const route = (method, address, run) => ({ method, path: address, run: async (request) => run(request) });
  const seen = [];
  const exported = {
    'backend/src/runtime/tables.ts': { tables: { plants, ...extra.tables }, filterRows: (rows, query) => rows.filter((row) => !query.room || row.room === query.room) },
    'backend/src/runtime/people.ts': { personOf: async (id) => { await repository.insert('users', id, { id }); } },
    'backend/src/runtime/handler.ts': {
      async respond({ run }, request) {
        seen.push(request);
        try {
          return { status: 200, body: await run(request) };
        } catch (error) {
          return error.status ? { status: error.status, body: { error: error.message } } : { status: 500, body: { error: 'Something went wrong on the server.' } };
        }
      },
    },
    'backend/src/routes/plants.ts': {
      routes: [
        route('GET', '/api/plants/:id', ({ params }) => ({ id: params.id })),
        route('GET', '/api/plants/recent', () => 'recent'),
        route('GET', '/api/plants', () => plants.list()),
        route('POST', '/api/plants', ({ body }) => plants.create({ user_id: 'me', ...body })),
        route('DELETE', '/api/plants/:id', () => { throw Object.assign(new Error('Not yours'), { status: 403 }); }),
        route('PUT', '/api/plants/:id', () => { throw new TypeError('broken code'); }),
      ],
    },
    ...extra.exported,
  };
  const files = { 'backend/src/contract.ts': '', 'src/lib/session.ts': 'const KEY = "fern.token";\n', ...Object.fromEntries(Object.keys(exported).map((file) => [file, ''])), ...extra.files };
  const reported = [];
  const load = (file) => (file.endsWith('.json') ? JSON.parse(files[file]) : exported[file]);
  return { app: { files, load, report: (error) => reported.push(error.message), ...extra.app }, reported, seen, auth };
}

/** The frame has no origin of its own, and counts its addresses from the page of BuildX. */
async function inPreview(run) {
  const server = require(`${FRAME}server.ts`);
  const before = { window: globalThis.window, document: globalThis.document };
  const storage = () => {
    const data = new Map();
    return { getItem: (key) => data.get(key) ?? null, setItem: (key, value) => data.set(key, value), clear: () => data.clear() };
  };
  globalThis.window = { location: { origin: 'null' }, localStorage: storage(), sessionStorage: storage() };
  globalThis.document = { baseURI: 'https://buildx.example/agent/1' };
  try {
    server.startOver({});
    await run(server);
  } finally {
    Object.assign(globalThis, before);
  }
}

test('requests of a generated app are answered by its own server inside the preview', () => inPreview(async (server) => {
  const { app, reported, seen } = previewApp();
  const lines = [];
  const send = async (address, init) => {
    const response = await server.request(app, address, init, (line) => lines.push(line));
    return [response.status, await response.json()];
  };
  assert.deepEqual(await send('/api/plants'), [200, []]);
  assert.deepEqual(await send('/api/plants/recent'), [200, 'recent'], 'a fixed address goes before a variable one');
  assert.deepEqual(await send('/api/plants/a%20b?room=Kitchen', { headers: { Authorization: 'Bearer x', 'X-Today': '2026-05-03' } }), [200, { id: 'a b' }]);
  const { params, query, authorization, today } = seen.at(-1);
  assert.deepEqual({ params, query, authorization, today }, { params: { id: 'a b' }, query: { room: 'Kitchen' }, authorization: 'Bearer x', today: '2026-05-03' });
  await send('/api/plants', { method: 'post', body: JSON.stringify({ id: 'p1', name: 'Basil' }) });
  assert.deepEqual((await send('/api/plants'))[1], [{ id: 'p1', user_id: 'me', name: 'Basil', photo_url: null }]);
  assert.deepEqual(await send('/api/nowhere'), [404, { error: 'This address does not exist.' }]);
  assert.match(lines.at(-1), /^GET \/api\/nowhere → 404 \(\d+ms\)$/, 'the console lists it');

  // A file that the main file of the server does not use has no part in the app.
  app.files['backend/src/routes/old.ts'] = '';
  app.files['backend/src/app.ts'] = "import { routes as plantsRoutes } from './routes/plants';";
  assert.deepEqual(await send('/api/plants/recent'), [200, 'recent']);

  // An answer for people is not a mistake in the code. Anything else is shown with its reason.
  assert.equal((await send('/api/plants/p1', { method: 'DELETE' }))[0], 403);
  assert.deepEqual(reported, []);
  assert.equal((await send('/api/plants/p1', { method: 'PUT' }))[0], 500);
  assert.deepEqual(reported, ['broken code']);

  // However an app writes the address of its server, it is this one.
  for (const input of ['http://localhost:3001/api/plants/recent', new URL('http://127.0.0.1:8080/api/plants/recent'), new Request('https://buildx.example/api/plants/recent'), 'https://api.example.com/api/plants/recent'])
    assert.deepEqual(await send(input), [200, 'recent'], String(input.url ?? input));
  for (const input of ['https://api.weather.dev/api/plants', '/logo.svg', 'data:text/plain,hi']) assert.equal(server.request(app, input), null, input);
  assert.equal(server.request({ ...app, files: { 'src/App.tsx': '' } }, '/api/plants'), null, 'a project without a server');
}));

test('pages of older projects get an answer, whatever they ask for', () => inPreview(async (server) => {
  const rows = [{ id: 'p1', user_id: 'me', name: 'Basil', room: 'Kitchen' }, { id: 'p2', user_id: 'me', name: 'Fern', room: 'Hall' }];
  const { app, reported } = previewApp({ app: { standIn: true }, tables: { plant_photos: {} }, files: { 'backend/examples.json': JSON.stringify({ plants: rows }) } });
  const send = async (address, init) => {
    const response = await server.request(app, address, init);
    return [response.status, await response.json()];
  };
  const names = async (address) => (await send(address))[1].map(({ name }) => name).sort();
  for (const address of ['/api/plants', '/api/v1/plants', '/plants', 'http://localhost:5000/plants']) assert.deepEqual(await names(address), ['Basil', 'Fern'], address);
  assert.deepEqual(await names('/api/plant?room=Hall'), ['Fern'], 'a similar name of the table');

  // Rows can be read with and without { data }, and look the same as JSON.
  const [, list] = await send('/api/plants');
  assert.equal(list.data.length, 2);
  assert.doesNotMatch(JSON.stringify(list), /"data"/);

  // Nobody is asked to sign in, and any way to do it works.
  const [, session] = await send('/api/auth/login', { method: 'POST', body: '{"email":"a@b.co","password":"x"}' });
  assert.equal(session.user.email, 'alex@example.com');
  assert.ok(session.token);
  assert.equal((await send('/api/auth/me'))[1].id, 'me');

  // A table that the plan does not have is made when something is put into it.
  const [status, note] = await send('/api/notes', { method: 'POST', body: '{"text":"Water them"}' });
  assert.deepEqual([status, note.text], [201, 'Water them']);
  assert.equal((await send(`/api/notes/${note.id}/done`, { method: 'POST', body: '{"done":true}' }))[1].done, true);
  assert.equal((await send(`/api/notes/${note.id}`))[1].done, true);
  await send(`/api/notes/${note.id}`, { method: 'DELETE' });
  assert.deepEqual((await send('/api/notes'))[1], []);
  assert.equal((await send('/api/notes/nobody'))[0], 404);
  // What belongs to one row stays with it.
  await send('/api/plants/p1/photos', { method: 'POST', body: '{"url":"a.png"}' });
  assert.equal((await send('/api/plants/p1/photos'))[1].length, 1);
  assert.equal((await send('/api/plants/p2/photos'))[1].length, 0);
  assert.deepEqual(reported, []);
  assert.equal(server.request(app, '/logo.svg'), null, 'files are not questions');
}));

test('the newest rows come first in the preview, also without a date', () => inPreview(async (server) => {
  const plants = [{ id: 'p9', user_id: 'me' }, { id: 'p1', user_id: 'me' }, { id: 'p5', user_id: 'me' }];
  const { app } = previewApp({ files: { 'backend/examples.json': JSON.stringify({ plants }) } });
  const ids = async () => (await (await server.request(app, '/api/plants')).json()).map(({ id }) => id);
  assert.deepEqual(await ids(), ['p9', 'p1', 'p5'], 'examples in the order of their file');
  for (const id of ['b', 'c', 'a']) await server.request(app, '/api/plants', { method: 'POST', body: JSON.stringify({ id }) });
  assert.deepEqual(await ids(), ['a', 'c', 'b', 'p9', 'p1', 'p5']);
  await server.request(app, '/api/plants', { method: 'POST', body: JSON.stringify({ id: 'later', created_at: '2026-05-04' }) });
  await server.request(app, '/api/plants', { method: 'POST', body: JSON.stringify({ id: 'earlier', created_at: '2026-05-03' }) });
  assert.deepEqual((await ids()).slice(0, 2), ['later', 'earlier'], 'a date counts more');
}));

test('the preview fills an app with its example rows, and brings them back after a reset', () => inPreview(async (server) => {
  const examples = { plants: [{ id: 'p1', user_id: 'me', last_watered_on: 'today-3', next_visit: 'now+48h', opens: 'today+1T09:30', photo_url: 'picture:🌵', tags: ['today', 'now'] }], gone: [{ id: 'x' }] };
  const { app, reported } = previewApp({ files: { 'backend/examples.json': JSON.stringify(examples) } });
  const list = async () => (await server.request(app, '/api/plants')).json();
  const inDays = (days) => { const day = new Date(); day.setDate(day.getDate() + days); return day; };
  const day = inDays(-3);
  const [plant] = await list();
  assert.equal(plant.last_watered_on, `${day.getFullYear()}-${String(day.getMonth() + 1).padStart(2, '0')}-${String(day.getDate()).padStart(2, '0')}`, 'the day where the person is');
  assert.ok(Math.abs(Date.parse(plant.next_visit) - Date.now() - 48 * 3_600_000) < 5_000);
  const tomorrow = inDays(1);
  tomorrow.setHours(9, 30, 0, 0);
  assert.equal(plant.opens, tomorrow.toISOString());
  assert.match(decodeURIComponent(plant.photo_url), /^data:image\/svg\+xml,<svg .*>🌵<\/text><\/svg>$/);
  assert.deepEqual(plant.tags, ['today', 'now']);

  // What people do stays while files change, until they reset it or the examples are new.
  await server.request(app, '/api/plants', { method: 'POST', body: '{"id":"p2"}' });
  assert.equal((await list()).length, 2);
  window.localStorage.setItem('cart', '[1]');
  server.startOver(app.files);
  assert.equal((await list()).length, 1);
  assert.deepEqual([window.localStorage.getItem('cart'), window.localStorage.getItem('fern.token')], [null, 'preview.me']);
  app.files['backend/examples.json'] = '{"plants":[]}';
  assert.equal((await list()).length, 0);
  assert.deepEqual(reported, []);
  app.files['backend/examples.json'] = '{"plants":[';
  assert.deepEqual(await list(), [], 'the app works without them');
  assert.equal(reported.length, 1);
}));

test('people can sign in, sign up and leave in the preview without a real account', () => inPreview(async (server) => {
  const { app, auth } = previewApp();
  server.begin(app.files);
  assert.equal(await auth.authenticate(`Bearer ${window.localStorage.getItem('fern.token')}`), 'me');
  await assert.rejects(auth.authenticate(undefined));
  await assert.rejects(auth.authenticate('Bearer preview.someone'));
  const person = { email: 'Ada@example.com', password: 'twelve letters' };
  assert.equal((await auth.identity('/login', person)).status, 401);
  assert.equal((await auth.identity('/signup', { ...person, password: 'short' })).status, 400);
  const { status, body } = await auth.identity('/signup', person);
  assert.deepEqual([status, body.user.email, await auth.authenticate(`Bearer ${body.token}`)], [201, 'ada@example.com', body.user.id]);
  assert.equal((await auth.identity('/signup', person)).status, 409);
  assert.equal((await auth.identity('/login', { ...person, password: 'another secret' })).status, 401);
  assert.equal((await auth.identity('/login', person)).body.user.id, body.user.id);
}));

test('an app with Clerk has the example person, who can leave and come back', () => inPreview(async () => {
  const { signInModules, giveClerk } = require(`${FRAME}signIn.ts`);
  const { appLocation, forgetPlace } = require(`${FRAME}router.ts`);
  const { forgetPeople } = require(`${FRAME}people.ts`);
  const clerk = signInModules['@clerk/react'];
  assert.equal(signInModules['@clerk/nextjs'], clerk, 'code for its other packages works, too');
  function App() {
    const { isSignedIn, userId } = clerk.useAuth();
    const { user } = clerk.useUser();
    return h(clerk.ClerkProvider, { signInUrl: '/login' },
      `${isSignedIn} ${userId} ${user?.primaryEmailAddress.emailAddress} `,
      h(clerk.SignedIn, null, 'in'), h(clerk.SignedOut, null, 'out'), h(clerk.ClerkFailed, null, 'failed'));
  }
  const show = () => renderToStaticMarkup(h(App));
  forgetPeople();
  giveClerk();
  try {
    assert.equal(show(), 'true me alex@example.com in');
    assert.equal(await clerk.getToken(), 'preview.me', 'the server of the app knows this pass');
    await window.Clerk.signOut();
    assert.equal(show(), 'false null undefined out');
    assert.equal(await clerk.getToken(), null);

    // Its form is a button here, which leads back to where the person came from.
    const form = clerk.SignIn({ fallbackRedirectUrl: '/recipes/new' });
    form.props.children.find((child) => child.type === 'button').props.onClick();
    assert.equal(show(), 'true me alex@example.com in');
    assert.equal(appLocation.pathname, '/recipes/new');
    assert.match(renderToStaticMarkup(h(clerk.OrganizationSwitcher)), /only appears in the finished app/, 'whatever is not here says so');
  } finally {
    forgetPeople();
    forgetPlace();
  }
}));

test('an app with NextAuth checks people with its own settings', () => inPreview(async (server) => {
  const { signInModules, readSettings } = require(`${FRAME}signIn.ts`);
  const { appLocation, forgetPlace } = require(`${FRAME}router.ts`);
  const { forgetPeople } = require(`${FRAME}people.ts`);
  const { signIn, signOut, getSession, useSession } = signInModules['next-auth/react'];
  const { app, auth, seen } = previewApp({ files: { 'src/proxy.ts': "import { getToken } from 'next-auth/jwt';" } });
  const given = [];
  const ask = async (values) => {
    given.push(values);
    const { status, body } = await auth.identity(values.isNew === 'true' ? '/signup' : '/login', values);
    if (status >= 400) throw new Error(body.error);
    return body.user;
  };
  const Credentials = signInModules['next-auth/providers/credentials'].default;
  readSettings({ 'src/app/api/auth/[...nextauth]/route.ts': '' }, () => ({ GET: signInModules['next-auth'].default({ pages: { signIn: '/login' }, providers: [Credentials({ authorize: ask })] }) }));
  const status = () => renderToStaticMarkup(h(() => useSession().status));
  const passed = async () => { await server.request(app, '/api/plants'); return seen.at(-1).authorization ?? undefined; };
  try {
    server.startOver({});
    forgetPeople();
    assert.equal(status(), 'authenticated');
    assert.equal(await passed(), 'Bearer preview.me', 'the website says for its server who is signed in');
    await signOut({ redirect: false });
    assert.deepEqual([status(), await getSession(), await passed()], ['unauthenticated', null, undefined]);

    const ada = { email: 'ada@example.com', password: 'twelve letters' };
    assert.deepEqual(await signIn('credentials', { ...ada, isNew: false, redirect: false }), { ok: false, error: 'This email and password do not fit together.', status: 401, url: null });
    assert.equal((await signIn('credentials', { ...ada, isNew: true, redirect: false })).ok, true);
    assert.equal(given.at(-1).isNew, 'true', 'NextAuth sends everything as text');
    const { user } = await getSession();
    assert.equal(user.email, 'ada@example.com');
    assert.equal(await passed(), `Bearer preview.${user.id}`);
    assert.equal((await auth.profileOf(await passed())).username, 'ada');

    await signOut({ callbackUrl: '/bye' });
    assert.equal(appLocation.pathname, '/bye');
    await signIn();
    assert.equal(appLocation.pathname, '/login', 'the page that the app has for it');
  } finally {
    forgetPeople();
    forgetPlace();
    readSettings({}, () => ({}));
  }
}));

// ─── Pages and addresses ───────────────────────────────────

test('the preview knows the pages, layouts and links of a Next.js app', () => {
  const { nextApp } = require(`${FRAME}next.ts`);
  const { modules } = require(`${FRAME}index.ts`);
  const { MemoryRouter } = require('react-router-dom');
  const Link = modules['next/link'].default;
  const { useParams, usePathname, useSearchParams } = modules['next/navigation'];
  const layout = (name) => ({ default: ({ children }) => h(name, null, children) });
  const exported = {
    'src/app/layout.tsx': layout('main'),
    'src/app/page.tsx': { default: () => h(Link, { href: { pathname: '/products', query: { sort: 'name' } }, prefetch: false }, 'Products') },
    'src/app/(shop)/products/layout.tsx': layout('section'),
    'src/app/(shop)/products/[id]/page.tsx': { default: () => h('p', null, useParams().id, ' at ', usePathname(), ' as ', useSearchParams().get('view')) },
    'src/app/not-found.tsx': { default: () => 'Nothing here' },
  };
  const App = nextApp(Object.fromEntries(Object.keys(exported).map((file) => [file, ''])), (file) => exported[file]);
  const at = (address) => renderToStaticMarkup(h(MemoryRouter, { initialEntries: [address] }, h(App))).replace(/<!-- -->|<!--\/?\$-->/g, '');
  assert.equal(at('/'), '<main><a href="/products?sort=name" data-discover="true">Products</a></main>');
  assert.equal(at('/products/7?view=grid'), '<main><section><p>7 at /products/7 as grid</p></section></main>');
  assert.equal(at('/nowhere'), '<main>Nothing here</main>');
});

test('an app keeps working whichever way it sets up its router', () => {
  const { router, withAddress } = require(`${FRAME}router.ts`);
  const page = h(router.Routes, null, h(router.Route, { path: '/', element: 'Home' }), h(router.Route, { path: '/list', element: 'List' }));
  const show = (app) => renderToStaticMarkup(withAddress(app)).replace(/<!-- -->/g, '');
  assert.equal(show(page), 'Home', 'a router is always there');
  assert.equal(show(h(router.BrowserRouter, null, page)), 'Home');
  assert.equal(show(h(router.HashRouter, null, page)), 'Home');
  assert.equal(show(h(router.MemoryRouter, { initialEntries: ['/list'] }, page)), 'List', 'one with an address of its own');
  assert.equal(show(h(router.RouterProvider, { router: router.createBrowserRouter([{ path: '/', element: 'Data router' }]) })), 'Data router');
});

test('the app has an address of its own, and links to other sites leave it', () => {
  const { appHistory, appLocation, forgetPlace, goTo, insideApp } = require(`${FRAME}router.ts`);
  assert.deepEqual(['/plants?room=1#top', 'https://your-app.example/plants', 'https://buildx.example/', 'mailto:a@b.co'].map(insideApp), ['/plants?room=1#top', '/plants', null, null]);
  try {
    goTo('/plants?room=1');
    assert.deepEqual([appLocation.pathname, appLocation.search, appLocation.href], ['/plants', '?room=1', 'https://your-app.example/plants?room=1']);
    assert.equal(insideApp('?room=2'), '/plants?room=2', 'counted from where the person is');
    appHistory.pushState({}, '', '/orders/7');
    assert.equal(appLocation.pathname, '/orders/7');
  } finally {
    forgetPlace();
  }
  assert.equal(appLocation.pathname, '/');
});
