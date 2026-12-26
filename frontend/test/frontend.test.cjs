const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const ts = require("typescript");
const React = require("react");
const { renderToStaticMarkup } = require("react-dom/server");
// Compile the small units under test; no bundler, browser, or provider service required.
for (const extension of [".ts", ".tsx"])
  require.extensions[extension] = (module, filename) => {
    const output = ts.transpileModule(
      fs.readFileSync(filename, "utf8").replaceAll("import.meta.env", "({})"),
      {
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
const { FileSaveQueue } = require("../src/lib/fileSaveQueue.ts");
const { ProductDemo } = require("../src/components/landing/ProductDemo.tsx");
const { Input } = require("../src/components/ui/Input.tsx");
const { Textarea } = require("../src/components/ui/Textarea.tsx");
const { Button } = require("../src/components/ui/Button.tsx");
const tick = () => new Promise((resolve) => setImmediate(resolve));
test('download controls are absent in BuildX desktop and available in web browsers', () => {
  const { DesktopDownload } = require('../src/components/DesktopDownload.tsx');
  const { QueryClient, QueryClientProvider } = require('@tanstack/react-query');
  const originalNavigator = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
  const renderFor = (userAgent) => {
    Object.defineProperty(globalThis, 'navigator', { configurable: true, value: { userAgent } });
    return renderToStaticMarkup(React.createElement(QueryClientProvider,
      { client: new QueryClient() }, React.createElement(DesktopDownload)));
  };
  try {
    assert.equal(renderFor('Mozilla/5.0 Electron/44.5.0 BuildXDesktop/0.1.0'), '');
    assert.match(renderFor('Mozilla/5.0 Chrome/144.0 Safari/537.36'), /Download Desktop/);
    assert.match(renderFor('Mozilla/5.0 Electron/44.5.0'), /Download Desktop/);
  } finally {
    if (originalNavigator) Object.defineProperty(globalThis, 'navigator', originalNavigator);
    else delete globalThis.navigator;
  }
});

const { parseDesktopRelease } = require('../src/lib/desktopReleases.ts');
test('desktop downloads only advertise published desktop installers from this repository', () => {
  const asset = (name, url) => ({ name, browser_download_url: url, state: 'uploaded', size: 1024 });
  const base = 'https://github.com/nachiket7-dev/BuildX/releases/download/desktop-v0.1.0/';
  const release = { tag_name: 'desktop-v0.1.0', draft: false, prerelease: false, assets: [
    asset('BuildX-0.1.0-mac-universal.dmg', base + 'BuildX-0.1.0-mac-universal.dmg'),
    asset('BuildX-0.1.0-win-x64.exe', base + 'BuildX-0.1.0-win-x64.exe'),
  ] };
  const parsed = parseDesktopRelease([
    { ...release, draft: true }, { ...release, prerelease: true },
    { ...release, tag_name: 'v1.0.0' }, release,
  ]);
  assert.equal(parsed.version, '0.1.0');
  assert.equal(parsed.mac.url, base + 'BuildX-0.1.0-mac-universal.dmg');
  assert.equal(parsed.windows.url, base + 'BuildX-0.1.0-win-x64.exe');
  assert.equal(parseDesktopRelease([{ ...release, draft: true }]), null);
  assert.equal(parseDesktopRelease([]), null);
  const badAssets = [null, asset('BuildX-0.1.0-win-x64.exe', 'https://attacker.test/setup.exe')];
  assert.equal(parseDesktopRelease([{ ...release, assets: badAssets }]).windows, undefined);
  assert.equal(parseDesktopRelease([{ ...release, assets: [] }]).mac, undefined);
  assert.throws(() => parseDesktopRelease({}));
});

test("guided demo exposes playback and inspection without a live composer", () => {
  const markup = renderToStaticMarkup(React.createElement(ProductDemo));
  assert.match(markup, /<figure[^>]+aria-label=/);
  assert.match(markup, /Linkspace/);
  assert.match(markup, /Simulated outputs/);
  assert.match(markup, /Replay product demo/);
  assert.match(markup, /Demo generation stages/);
  assert.doesNotMatch(markup, /<(?:input|textarea|iframe|form)\b/);
});
const { agentState } = require("../src/lib/generationStages.ts");
test("agent progress never fabricates completion and respects correction events", () => {
  assert.equal(agentState([], "architect"), "waiting");
  const events = [
    { agent: "architect", status: "completed" },
    { agent: "api_dev", status: "thinking" },
  ];
  assert.equal(agentState(events, "architect"), "complete");
  assert.equal(agentState(events, "designer"), "waiting");
  assert.equal(
    agentState(
      [...events, { agent: "architect", status: "correcting" }],
      "architect",
    ),
    "active",
  );
});
test("field error descriptions point to rendered content and preserve caller descriptions", () => {
  for (const Component of [Input, Textarea]) {
    const markup = renderToStaticMarkup(
      React.createElement(Component, {
        id: "idea",
        label: "Idea",
        error: "Required",
        helperText: "Hidden help",
        "aria-describedby": "external",
      }),
    );
    assert.match(markup, /aria-describedby="external idea-error"/);
    assert.match(markup, /id="idea-error"/);
    assert.doesNotMatch(markup, /idea-helper/);
    assert.match(markup, /aria-invalid="true"/);
  }
});
test("loading buttons cannot submit repeatedly", () => {
  const markup = renderToStaticMarkup(
    React.createElement(Button, { loading: true, type: "submit" }, "Save"),
  );
  assert.match(markup, /disabled=""/);
  assert.match(markup, /aria-busy="true"/);
});
test("rapid edits coalesce to the latest content", async () => {
  const writes = [];
  const queue = new FileSaveQueue(
    async (path, content) => {
      writes.push([path, content]);
    },
    () => {},
    60000,
  );
  queue.schedule("App.tsx", "first");
  queue.schedule("App.tsx", "latest");
  await queue.flushAll();
  assert.deepEqual(writes, [["App.tsx", "latest"]]);
  assert.equal(queue.hasUnsaved(), false);
});
test("writes to a file remain ordered while the first request is delayed", async () => {
  const writes = [];
  let release;
  const queue = new FileSaveQueue(
    async (path, content) => {
      writes.push(content);
      if (content === "first")
        await new Promise((resolve) => {
          release = resolve;
        });
    },
    () => {},
    60000,
  );
  queue.schedule("App.tsx", "first");
  const pending = queue.flush("App.tsx");
  await tick();
  queue.schedule("App.tsx", "latest");
  await queue.flush("App.tsx");
  assert.deepEqual(writes, ["first"]);
  release();
  await pending;
  assert.deepEqual(writes, ["first", "latest"]);
  assert.equal(queue.hasUnsaved(), false);
});
test("failed saves stay dirty and retry preserves the latest edit", async () => {
  let fail = true;
  const writes = [];
  const states = [];
  const queue = new FileSaveQueue(
    async (path, content) => {
      if (fail) throw new Error("offline");
      writes.push(content);
    },
    (path, state) => states.push(state),
    60000,
  );
  queue.schedule("App.tsx", "keep me");
  await queue.flushAll();
  assert.equal(queue.hasUnsaved(), true);
  assert.equal(states.at(-1), "error");
  fail = false;
  await queue.flushAll();
  assert.deepEqual(writes, ["keep me"]);
  assert.equal(states.at(-1), "saved");
});
test("a delayed file does not prevent another file from saving", async () => {
  let release;
  const writes = [];
  const queue = new FileSaveQueue(
    async (path) => {
      if (path === "slow")
        await new Promise((resolve) => {
          release = resolve;
        });
      writes.push(path);
    },
    () => {},
    60000,
  );
  queue.schedule("slow", "a");
  queue.schedule("fast", "b");
  const pending = queue.flushAll();
  await tick();
  assert.deepEqual(writes, ["fast"]);
  release();
  await pending;
  assert.deepEqual(writes, ["fast", "slow"]);
});

const {
  AgentMessage,
  AgentRunStatus,
} = require("../src/components/AgentConversation.tsx");
test("agent replies never invent verification or default pipeline models", () => {
  const plain = renderToStaticMarkup(
    React.createElement(AgentMessage, {
      message: { role: "assistant", content: "Connection failed." },
    }),
  );
  assert.match(plain, /Connection failed/);
  assert.doesNotMatch(plain, /Verified|Gemini|Kimi|GLM|Nemotron|<details/);
  const recorded = renderToStaticMarkup(
    React.createElement(AgentMessage, {
      message: {
        role: "assistant",
        content: "Prepared changes.",
        thinkingSteps: ["Read the component"],
        telemetry: { planner: { modelUsed: "actual-model" } },
      },
    }),
  );
  assert.match(recorded, /Run details/);
  assert.match(recorded, /actual-model/);
  assert.match(recorded, /Read the component/);
  assert.doesNotMatch(recorded, /<details[^>]*\bopen/);
});
test("long requests retain their full text behind a disclosure and live status uses supplied events", () => {
  const content = "Runtime issue\n" + "Detailed diagnostic line.\n".repeat(25);
  const markup = renderToStaticMarkup(
    React.createElement(AgentMessage, { message: { role: "user", content } }),
  );
  assert.match(markup, /Show full request/);
  assert.ok(markup.includes(content));
  assert.doesNotMatch(markup, /<details[^>]*\bopen/);
  const running = renderToStaticMarkup(
    React.createElement(AgentRunStatus, {
      stage: "PLANNING",
      elapsedMs: 65000,
      steps: [],
      plan: "",
    }),
  );
  assert.match(running, /Planning the changes/);
  assert.match(running, /1:05/);
  assert.doesNotMatch(running, /Verified|Gemini|Kimi|GLM|Nemotron/);
});

const { DurableJobClient, jobProgressLabel } = require('../src/lib/durableJobs.ts');
function memoryStorage() {
  const data = new Map();
  return { getItem:key=>data.get(key)??null, setItem:(key,value)=>data.set(key,value),removeItem:key=>data.delete(key) };
}
const jsonResponse = (value,status=200) => new Response(JSON.stringify(value),{status});
test('delayed capacity retries update job progress without losing the recovery record',async()=>{
 const storage=memoryStorage();let polls=0;const progress=[];
 const client=new DurableJobClient('owner',storage,async(_url,init)=>{
  if(init?.method==='POST')return jsonResponse({jobId:'00000000-0000-4000-8000-000000000005'});
  polls++;
  if(polls===1)return jsonResponse({status:'queued',attempt:0});
  if(polls===2)return jsonResponse({status:'queued',attempt:1,nextAttemptAt:'2026-09-29T08:00:00.000Z'});
  return jsonResponse({status:'completed',attempt:2,result:{id:'done'}});
 },1);
 const record=client.begin('blueprint','/api/agent/blueprint-jobs',{idea:'test idea'});
 assert.deepEqual(await client.watch('blueprint',record,new AbortController().signal,job=>progress.push(job)),{id:'done'});
 assert.deepEqual(progress.map(job=>job.status),['queued','queued','completed']);
 assert.match(jobProgressLabel(progress[1]),/Waiting for AI capacity/);
 assert.ok(client.pending('blueprint'));
});
test('durable jobs recover an ambiguous submission using the same persisted key and isolate accounts', async()=>{
 const storage=memoryStorage();let first=true;const keys=[];
 const request=async(url,init)=>{
  if(init?.method==='POST'){
   keys.push(JSON.parse(init.body).key);
   if(first){first=false;throw new Error('Network lost after server accepted');}
   return jsonResponse({jobId:'00000000-0000-4000-8000-000000000001'});
  }
  return jsonResponse({status:'completed',result:{id:'project'},attempt:1});
 };
 const client=new DurableJobClient('owner',storage,request,1);
 const record=client.begin('blueprint','/api/agent/blueprint-jobs',{idea:'test idea'});
 await assert.rejects(client.watch('blueprint',record,new AbortController().signal),/Network lost/);
 const restarted=new DurableJobClient('owner',storage,request,1);
 assert.equal(new DurableJobClient('other',storage,request).pending('blueprint'),null);
 const pending=restarted.pending('blueprint');
 assert.deepEqual(await restarted.watch('blueprint',pending,new AbortController().signal),{id:'project'});
 assert.equal(keys[0],keys[1]);assert.ok(restarted.pending('blueprint'));
 restarted.forget('blueprint',pending);assert.equal(restarted.pending('blueprint'),null);
});
test('detachment never cancels server work; explicit Stop resolves the pending key and acknowledges cancellation', async()=>{
 const storage=memoryStorage();const requests=[];
 const client=new DurableJobClient('owner',storage,async(url,init)=>{
  requests.push(url);
  if(url.endsWith('/cancel'))return jsonResponse({cancelled:true});
  if(init?.method==='POST')return jsonResponse({jobId:'00000000-0000-4000-8000-000000000002'});
  return jsonResponse({status:'running',attempt:1});
 },1);
 const record=client.begin('blueprint','/api/agent/blueprint-jobs',{idea:'test idea'});
 const controller=new AbortController();
 await assert.rejects(client.watch('blueprint',record,controller.signal,()=>controller.abort()),{name:'AbortError'});
 assert.ok(client.pending('blueprint'));assert.ok(requests.every(url=>!url.endsWith('/cancel')));
 await client.stop('blueprint',record);assert.equal(client.pending('blueprint'),null);
 assert.ok(requests.some(url=>url.endsWith('/cancel')));
});
test('recovery rejects a different request; completed Stop retains the result and failed work permits a new request', async()=>{
 const storage=memoryStorage();let state='completed';
 const client=new DurableJobClient('owner',storage,async(url,init)=>{
  if(url.endsWith('/cancel'))return jsonResponse({cancelled:false});
  if(init?.method==='POST')return jsonResponse({jobId:'00000000-0000-4000-8000-000000000003'});
  return jsonResponse({status:state,attempt:1,result:{id:'saved'},error:state==='failed'?'Invalid candidate':undefined});
 });
 const record=client.begin('blueprint','/api/agent/blueprint-jobs',{idea:'original'});
 assert.throws(()=>client.begin('blueprint',record.endpoint,{idea:'different'}),/Another request/);
 await assert.rejects(client.stop('blueprint',record),/already completed/);
 assert.ok(client.pending('blueprint'));
 state='failed';await assert.rejects(client.watch('blueprint',record,new AbortController().signal),/Invalid candidate/);
 assert.equal(client.pending('blueprint'),null);
});
test('failure to persist a recovery key prevents any submission',()=>{
 let requested=false;
 const client=new DurableJobClient('owner',{getItem:()=>null,setItem:()=>{throw new Error('Storage unavailable');},removeItem:()=>{}},async()=>{requested=true;});
 assert.throws(()=>client.begin('blueprint','/api/agent/blueprint-jobs',{}),/Storage unavailable/);
 assert.equal(requested,false);
});
test('validation rejection releases recovery record but server failures retain its key', async()=>{
 const storage=memoryStorage();let status=400;
 const client=new DurableJobClient('owner',storage,async()=>jsonResponse({error:'Rejected'},status));
 const invalid=client.begin('blueprint','/api/agent/blueprint-jobs',{idea:'x'});
 await assert.rejects(client.submit('blueprint',invalid),/Rejected/);
 assert.equal(client.pending('blueprint'),null);
 status=503;
 const retry=client.begin('blueprint','/api/agent/blueprint-jobs',{idea:'Valid idea to recover'});
 await assert.rejects(client.submit('blueprint',retry),/Rejected/);
 assert.equal(client.pending('blueprint').key,retry.key);
});
test('specification jobs survive reload and expired artifacts release the local record', async()=>{
 const storage=memoryStorage();let expired=false;
 const client=new DurableJobClient('owner',storage,async(url,init)=>{
  if(init?.method==='POST')return jsonResponse({jobId:'00000000-0000-4000-8000-000000000004'});
  return expired?jsonResponse({error:'Artifacts expired'},410):jsonResponse({status:'completed',result:{id:'project',data:{description:'updated'}},attempt:1});
 });
 const record=client.begin('spec:project','/api/agent/project/spec-jobs',{kind:'refine',prompt:'Improve'});
 assert.equal(client.pending('spec:project').key,record.key);
 assert.equal((await client.watch('spec:project',record,new AbortController().signal)).data.description,'updated');
 expired=true;
 await assert.rejects(client.watch('spec:project',record,new AbortController().signal),/expired/);
 assert.equal(client.pending('spec:project'),null);
});
test('owned terminal history acknowledges an interrupted POST by request key, without clearing another request',()=>{
 const storage=memoryStorage();const client=new DurableJobClient('owner',storage,async()=>{throw new Error('No submission needed');});
 const pending=client.begin('workspace:test','/api/agent/test/jobs',{kind:'chat',prompt:'Change count'});
 client.acknowledge('workspace:test','00000000-0000-4000-8000-000000000001','different-key');
 assert.ok(client.pending('workspace:test'));
 client.acknowledge('workspace:test','00000000-0000-4000-8000-000000000001',pending.key);
 assert.equal(client.pending('workspace:test'),null);
});
test('live preview engine resolves Next.js entries, themes, aliases, JSON imports and CSS', () => {
  const {
    normalizePreviewFiles,
    resolveEntryFile,
    detectPreviewLightTheme,
    buildLivePreviewSrcDoc,
  } = require('../src/components/preview/BuildXLiveEngine.tsx');
  const darkFiles = normalizePreviewFiles({
    'frontend/src/app/page.tsx': "import '../app/globals.css';\nimport meta from '@/data/meta.json';\nexport default function Home() { return <div className='bg-slate-900 text-white'>{meta.title}</div>; }",
    'frontend/src/app/globals.css': 'body { color: #f8fafc; }',
    'frontend/src/data/meta.json': '{"title":"BuildX Live"}',
  });
  assert.equal(resolveEntryFile(darkFiles), 'src/app/page.tsx');
  assert.equal(detectPreviewLightTheme(darkFiles), false);
  const lightFiles = normalizePreviewFiles({
    'frontend/src/App.tsx': "export default function App() { return <div className='bg-white text-slate-900'>Hi</div>; }",
  });
  assert.equal(detectPreviewLightTheme(lightFiles), true);

  const srcDoc = buildLivePreviewSrcDoc(darkFiles, 'Test App', false, false);
  assert.match(srcDoc, /body \{ color: #f8fafc; \}/);
  assert.match(srcDoc, /BuildX Live/);
});
test('readSSEStream preserves event names, CRLF framing and multi-line data across chunks', async () => {
  const { readSSEStream } = require('../src/lib/api.ts');
  const chunks = [
    'event: ag',
    'ent_routing\r\n',
    'data: {"line":1,\r\n',
    'data: "ok":true}\r\n\r\nevent: log\r\ndata: alpha\r\ndata: beta\r\n\r\n',
  ];
  const encoder = new TextEncoder();
  const stream = new ReadableStream({
    start(controller) {
      for (const chunk of chunks) controller.enqueue(encoder.encode(chunk));
      controller.close();
    },
  });
  const events = [];
  for await (const evt of readSSEStream(new Response(stream))) {
    events.push(evt);
  }
  assert.equal(events.length, 2);
  assert.equal(events[0].event, 'agent_routing');
  assert.deepEqual(events[0].data, { line: 1, ok: true });
  assert.equal(events[1].event, 'log');
  assert.equal(events[1].data, 'alpha\nbeta');
});

test('ModelSelectorPill renders active model, configured indicator, and compact variant', () => {
  const { ModelProvider } = require('../src/hooks/useModel.tsx');
  const { ModelSelectorPill } = require('../src/components/ModelSelectorPill.tsx');

  const prevStorage = globalThis.localStorage;
  try {
    globalThis.localStorage = memoryStorage();
    const fullMarkup = renderToStaticMarkup(
      React.createElement(ModelProvider, null, React.createElement(ModelSelectorPill)),
    );
    assert.match(fullMarkup, /model-selector-pill/);
    assert.match(fullMarkup, /aria-label="Select AI model \(current: Auto\)"/);
    assert.match(fullMarkup, /Auto/);
    assert.match(fullMarkup, /Task routing/);
    assert.match(fullMarkup, /data-configured="pending"/);

    globalThis.localStorage.setItem('buildx_selected_model', 'gemma-4-31b-it');
    const compactMarkup = renderToStaticMarkup(
      React.createElement(
        ModelProvider,
        null,
        React.createElement(ModelSelectorPill, { compact: true, disabled: true }),
      ),
    );
    assert.match(compactMarkup, /model-selector-pill--compact/);
    assert.match(compactMarkup, /Gemma 4 31B/);
    assert.doesNotMatch(compactMarkup, /model-selector-pill__meta/);
    assert.match(compactMarkup, /disabled=""/);
  } finally {
    globalThis.localStorage = prevStorage;
  }
});

test('shouldShowEntrancePreloader restricts preloader to initial root visits', () => {
  const { shouldShowEntrancePreloader } = require('../src/App.tsx');
  assert.equal(shouldShowEntrancePreloader('/', false), true);
  assert.equal(shouldShowEntrancePreloader('/', true), false);
  assert.equal(shouldShowEntrancePreloader('/create', false), false);
  assert.equal(shouldShowEntrancePreloader('/gallery', false), false);
  assert.equal(shouldShowEntrancePreloader('/login', false), false);
  assert.equal(shouldShowEntrancePreloader('/agent/demo-id', false), false);
});

test('getCommandPaletteCatalog includes models across global and agent scopes', () => {
  const { getCommandPaletteCatalog, MODEL_ITEMS } = require('../src/components/CommandPalette.tsx');
  const globalCatalog = getCommandPaletteCatalog({
    scope: 'global',
    actions: [],
    fileItems: [],
  });
  assert.equal(globalCatalog.length, MODEL_ITEMS.length);
  assert.ok(
    globalCatalog.some(
      (item) => item.category === 'model' && item.action.type === 'model' && item.action.modelKey === 'gemini-4-hydrogen',
    ),
  );
});

test('Sidebar separates menu trigger from row button and GalleryPage uses Dropdown filter', () => {
  const fs = require('node:fs');
  const path = require('node:path');
  const { MemoryRouter } = require('react-router-dom');
  const { QueryClient, QueryClientProvider } = require('@tanstack/react-query');
  const { AuthContext } = require('../src/hooks/useAuth.ts');
  const { Sidebar } = require('../src/components/Sidebar.tsx');
  const { GalleryPage } = require('../src/components/GalleryPage.tsx');

  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  const sampleProject = {
    id: 'bp-1',
    idea: 'Invoice portal',
    appName: 'InvoiceDesk',
    description: 'Clean billing dashboard',
    complexity: 'Medium',
    createdAt: '2026-11-26T00:00:00Z',
    views: 12,
    endpointsCount: 3,
    schemaCount: 2,
    screensCount: 2,
    isPublic: true,
  };
  queryClient.setQueryData(['blueprints', 'list', 'mine', 'user-1'], [sampleProject]);
  queryClient.setQueryData(['blueprints', 'list', 'public', 'public'], [sampleProject]);

  const fakeAuth = {
    user: { id: 'user-1', name: 'Test User', email: 'test@example.com' },
    token: 'tok',
    isLoading: false,
    sessionError: null,
    retrySession: () => {},
    authReady: true,
    login: async () => {},
    signup: async () => {},
    loginWithGithub: async () => {},
    linkGithub: async () => {},
    logout: () => {},
    error: null,
    clearError: () => {},
  };

  const prevWindow = globalThis.window;
  let sidebarMarkup = '';
  let galleryMarkup = '';
  try {
    globalThis.window = {
      addEventListener: () => {},
      removeEventListener: () => {},
      scrollTo: () => {},
      location: { pathname: '/gallery', search: '' },
      matchMedia: () => ({
        matches: true,
        addEventListener: () => {},
        removeEventListener: () => {},
      }),
    };
    sidebarMarkup = renderToStaticMarkup(
      React.createElement(
        MemoryRouter,
        { initialEntries: ['/blueprint/bp-1'] },
        React.createElement(
          AuthContext.Provider,
          { value: fakeAuth },
          React.createElement(
            QueryClientProvider,
            { client: queryClient },
            React.createElement(Sidebar, { isOpen: true, onToggle: () => {} }),
          ),
        ),
      ),
    );
    const { ToastProvider } = require('../src/hooks/useToast.tsx');
    galleryMarkup = renderToStaticMarkup(
      React.createElement(
        ToastProvider,
        null,
        React.createElement(
          MemoryRouter,
          { initialEntries: ['/gallery'] },
          React.createElement(
            AuthContext.Provider,
            { value: fakeAuth },
            React.createElement(
              QueryClientProvider,
              { client: queryClient },
              React.createElement(GalleryPage),
            ),
          ),
        ),
      ),
    );
  } finally {
    globalThis.window = prevWindow;
  }
  assert.match(sidebarMarkup, /sidebar-item-row/);
  assert.match(sidebarMarkup, /Project options for InvoiceDesk/);
  assert.doesNotMatch(sidebarMarkup, /<button[^>]*>(?:(?!<\/button>).)*<button/);
  assert.match(galleryMarkup, /gallery-complexity-trigger/);
  assert.doesNotMatch(galleryMarkup, /<select/);

  const tokensCss = fs.readFileSync(path.resolve(__dirname, '../src/design-tokens.css'), 'utf8');
  const studioCss = fs.readFileSync(path.resolve(__dirname, '../src/studio.css'), 'utf8');
  const productCss = fs.readFileSync(path.resolve(__dirname, '../src/product.css'), 'utf8');
  assert.match(tokensCss, /--color-text-3:\s*#9494A3/i);
  assert.doesNotMatch(studioCss, /width:\s*108%/);
  assert.match(productCss, /\.workspace-diff-actions kbd[\s\S]*display:\s*inline-block/);
});

test('UI audit fixes: primitives, error states, routes, synthesizer, and CSS tokens stay intact', () => {
  const path = require('node:path');
  const { Avatar, AvatarGroup } = require('../src/components/ui/Avatar.tsx');
  const { ErrorBanner } = require('../src/components/ErrorBanner.tsx');
  const { SchemaUISynthesizer } = require('../src/components/preview/SchemaUISynthesizer.tsx');

  const textareaMarkup = renderToStaticMarkup(
    React.createElement(Textarea, { 'aria-label': 'Project notes' }),
  );
  assert.match(textareaMarkup, /min-h-\[80px\]/);
  assert.doesNotMatch(textareaMarkup, /\bmin-h-20\b/);

  const avatarGroupMarkup = renderToStaticMarkup(
    React.createElement(
      AvatarGroup,
      { max: 2 },
      React.createElement(Avatar, { fallback: 'A' }),
      React.createElement(Avatar, { fallback: 'B' }),
      React.createElement(Avatar, { fallback: 'C' }),
    ),
  );
  assert.match(avatarGroupMarkup, /\+1/);
  assert.match(avatarGroupMarkup, /aria-label="1 more"/);
  assert.match(avatarGroupMarkup, /z-index:2/);
  assert.doesNotMatch(avatarGroupMarkup, /z-\[\{index\}\]/);

  const errorMarkup = renderToStaticMarkup(
    React.createElement(ErrorBanner, {
      message: 'Generation timed out',
      onDismiss: () => {},
      onRetry: () => {},
    }),
  );
  assert.match(errorMarkup, /role="alert"/);
  assert.match(errorMarkup, /aria-label="Dismiss error"/);
  assert.match(errorMarkup, /Retry/);

  const sampleBlueprint = {
    appName: 'LedgerFlow',
    schema: [
      {
        table: 'invoices',
        columns: [
          { name: 'id', type: 'uuid' },
          { name: 'title', type: 'text' },
          { name: 'is_paid', type: 'boolean' },
          { name: 'status', type: 'text' },
        ],
      },
    ],
    screens: [
      { name: 'New Invoice', components: 'Form for invoices' },
      { name: 'Invoice Details', components: 'Inspector detail' },
      { name: 'Sign In', components: 'Auth login' },
    ],
  };
  const formMarkup = renderToStaticMarkup(
    React.createElement(SchemaUISynthesizer, {
      blueprint: sampleBlueprint,
      activeScreenId: 'New Invoice',
    }),
  );
  assert.match(formMarkup, /role="switch"/);
  assert.match(formMarkup, /Interactive schema preview/);
  assert.match(formMarkup, /<button[^>]*type="button"[^>]*>Save<\/button>/);

  const detailMarkup = renderToStaticMarkup(
    React.createElement(SchemaUISynthesizer, {
      blueprint: sampleBlueprint,
      activeScreenId: 'Invoice Details',
    }),
  );
  assert.match(detailMarkup, /bg-surface-1/);
  assert.doesNotMatch(detailMarkup, /bg-\[#0c0c10\]/);

  const authMarkup = renderToStaticMarkup(
    React.createElement(SchemaUISynthesizer, {
      blueprint: sampleBlueprint,
      activeScreenId: 'Sign In',
    }),
  );
  assert.match(authMarkup, /<button[^>]*type="button"[^>]*>Sign up<\/button>/);

  const srcDir = path.resolve(__dirname, '../src');
  const indexCss = fs.readFileSync(path.join(srcDir, 'index.css'), 'utf8');
  const appPanelsCss = fs.readFileSync(path.join(srcDir, 'app-panels.css'), 'utf8');
  const productCss = fs.readFileSync(path.join(srcDir, 'product.css'), 'utf8');
  const agentRunSrc = fs.readFileSync(path.join(srcDir, 'components/AgentRunHistory.tsx'), 'utf8');
  const desktopSrc = fs.readFileSync(path.join(srcDir, 'components/DesktopDownloadModal.tsx'), 'utf8');
  const appSrc = fs.readFileSync(path.join(srcDir, 'App.tsx'), 'utf8');
  const agentPageSrc = fs.readFileSync(path.join(srcDir, 'components/AgentPage.tsx'), 'utf8');

  assert.doesNotMatch(indexCss, /\.cm-merge-[ab]\s*[{.,#[]/);
  assert.doesNotMatch(agentPageSrc, /\.cm-merge-[ab]/);
  assert.match(indexCss, /\.cm-insertedLine\b/);
  assert.doesNotMatch(indexCss, /var\(--border\)/);
  assert.match(appPanelsCss, /\.method-get\b/);
  assert.match(appPanelsCss, /\.method-post\b/);
  assert.match(appPanelsCss, /\.method-delete\b/);
  assert.match(productCss, /\.workflow-section,\s*\n?\.faq-section\s*\{[\s\S]*max-width:\s*none/);

  assert.match(agentRunSrc, /ui\/Button/);
  assert.doesNotMatch(agentRunSrc, /<button\b/);
  assert.match(desktopSrc, /className="skeleton h-36 rounded-xl"/);
  assert.match(desktopSrc, /border-default bg-surface-1/);
  assert.match(appSrc, /path="\*"[\s\S]*Page not found/);
});

test('UI elevation upgrades: interactive tabs, studio layers, streaming progress, and agent UX', () => {
  const path = require('node:path');
  const { MemoryRouter } = require('react-router-dom');
  const { TabBar } = require('../src/components/TabBar.tsx');
  const { StreamingSections } = require('../src/components/StreamingSections.tsx');
  const { StreamingView } = require('../src/components/StreamingView.tsx');
  const { StudioBlueprint } = require('../src/components/StudioBlueprint.tsx');
  const { FAQSection } = require('../src/components/FAQSection.tsx');
  const { LandingHero } = require('../src/components/landing/LandingHero.tsx');
  const { QueryClient, QueryClientProvider } = require('@tanstack/react-query');

  const tabMarkup = renderToStaticMarkup(
    React.createElement(TabBar, {
      activeTab: 'schema',
      onChange: () => {},
      counts: { schema: 5, api: 12 },
    }),
  );
  assert.match(tabMarkup, /blueprint-tab-count/);
  assert.match(tabMarkup, />5</);
  assert.match(tabMarkup, />12</);

  const chipMarkup = renderToStaticMarkup(
    React.createElement(StreamingSections, {
      partial: { appName: 'Relay', schema: [] },
    }),
  );
  assert.match(chipMarkup, /streaming-chip--ready/);
  assert.match(chipMarkup, /streaming-chip__dot/);
  assert.doesNotMatch(chipMarkup, /[✓○]/);

  const streamingMarkup = renderToStaticMarkup(
    React.createElement(StreamingView, {
      progress: 48,
      partialBlueprint: { appName: 'Relay', schema: [{ table: 'users', columns: [{ name: 'id', type: 'uuid' }] }] },
      agentEvents: [],
    }),
  );
  assert.match(streamingMarkup, /role="progressbar"/);
  assert.match(streamingMarkup, /aria-valuenow="48"/);
  assert.match(streamingMarkup, /48%/);

  const mongoStudio = renderToStaticMarkup(
    React.createElement(StudioBlueprint, {
      stack: { framework: 'fastify', db: 'mongo', auth: 'jwt' },
    }),
  );
  assert.match(mongoStudio, /\/api\/v1\/projects/);
  assert.match(mongoStudio, /objectId/);

  const faqMarkup = renderToStaticMarkup(React.createElement(FAQSection));
  assert.match(faqMarkup, /<svg/);

  const heroMarkup = renderToStaticMarkup(
    React.createElement(
      MemoryRouter,
      { initialEntries: ['/'] },
      React.createElement(
        QueryClientProvider,
        { client: new QueryClient() },
        React.createElement(LandingHero, { ready: true }),
      ),
    ),
  );
  assert.match(heroMarkup, /landing-hero__aurora/);

  const agentConvMarkup = renderToStaticMarkup(
    React.createElement(AgentRunStatus, {
      stage: 'PLANNING',
      elapsedMs: 12000,
      steps: [],
      plan: '',
    }),
  );
  assert.match(agentConvMarkup, /agent-stage-dots/);

  const replyMarkup = renderToStaticMarkup(
    React.createElement(AgentMessage, {
      message: { role: 'assistant', content: 'Updated your validation rules.' },
    }),
  );
  assert.match(replyMarkup, /Copy message/);

  const srcDir = path.resolve(__dirname, '../src');
  const toastSrc = fs.readFileSync(path.join(srcDir, 'hooks/useToast.tsx'), 'utf8');
  const agentPageSrc = fs.readFileSync(path.join(srcDir, 'components/AgentPage.tsx'), 'utf8');
  assert.match(toastSrc, /AnimatePresence/);
  assert.match(toastSrc, /toast__timer/);
  assert.match(agentPageSrc, /agent-starter-prompts/);
  assert.match(agentPageSrc, /Select a file to inspect/);
});

test('API flow Mermaid diagrams sanitize escaped newlines, semicolons, long routes, and fallback cleanly', () => {
  const path = require('node:path');
  const { cleanMermaidChart, generateAPIFlow } = require('../src/lib/diagrams.ts');
  const { DiagramsPanel } = require('../src/components/DiagramsPanel.tsx');

  const escaped = '"sequenceDiagram\\n  participant User\\n  participant API\\n  User->>API: Load; data"';
  const cleaned = cleanMermaidChart(escaped);
  assert.match(cleaned, /^sequenceDiagram\n/);
  assert.doesNotMatch(cleaned, /\\n/);
  assert.doesNotMatch(cleaned, /Load; data/);

  const longFlow = generateAPIFlow([
    {
      method: 'POST',
      path: '/api/organizations/[organizationId]/projects/[projectId]/collaborators/permissions',
      description: 'Update team roles; validate permissions and audit trail entries cleanly',
      auth: true,
    },
  ]);
  assert.match(longFlow, /autonumber/);
  assert.match(longFlow, /rect rgba\(124, 124, 244, 0\.06\)/);
  assert.doesNotMatch(longFlow, /;/);

  const emptyFlow = generateAPIFlow([]);
  assert.match(emptyFlow, /GET \/api\/health/);

  const diagramsPanelSrc = fs.readFileSync(
    path.resolve(__dirname, '../src/components/DiagramsPanel.tsx'),
    'utf8',
  );
  assert.match(diagramsPanelSrc, /fallbackChart/);
  assert.match(diagramsPanelSrc, /noteBkgColor/);
  assert.match(diagramsPanelSrc, /mermaid-scroll overflow-x-auto/);
  assert.doesNotMatch(diagramsPanelSrc, /mermaid-\$\{id\}-\$\{Date\.now\(\)\}/);
});

test('UI transformation upgrade: motion primitives, schema relations, power panels, and Split Cortex IDE', () => {
  const path = require('node:path');
  const { MemoryRouter } = require('react-router-dom');
  const { BorderBeam } = require('../src/components/ui/BorderBeam.tsx');
  const { TextShimmer } = require('../src/components/ui/TextShimmer.tsx');
  const { AnimatedBeam } = require('../src/components/ui/AnimatedBeam.tsx');
  const { classifyColumnRole, deriveForeignKeys } = require('../src/lib/schemaRelations.ts');
  const {
    SchemaPanel,
    ApiPanel,
    UiPanel,
    ArchPanel,
    EffortPanel,
    synthesizeSchemaPayload,
  } = require('../src/components/BlueprintPanels.tsx');
  const { TabBar } = require('../src/components/TabBar.tsx');
  const { WorkspaceFileTree } = require('../src/components/WorkspaceFileTree.tsx');
  const { AuthContext } = require('../src/hooks/useAuth.ts');
  const { VFSProvider } = require('../src/context/VFSContext.tsx');
  const { LivePreview } = require('../src/components/LivePreview.tsx');
  const { AgentMessage, AgentRunStatus } = require('../src/components/AgentConversation.tsx');

  // 1. Obsidian Motion Primitives
  const beamHtml = renderToStaticMarkup(React.createElement(BorderBeam, { size: 320, duration: 8 }));
  assert.match(beamHtml, /bx-border-beam/);
  assert.match(beamHtml, /--beam-size:320px/);
  assert.match(beamHtml, /aria-hidden="true"/);

  const shimmerHtml = renderToStaticMarkup(
    React.createElement(TextShimmer, { active: true }, 'Generating routes'),
  );
  assert.match(shimmerHtml, /bx-text-shimmer--active/);
  assert.match(shimmerHtml, /Generating routes/);

  const animatedBeamHtml = renderToStaticMarkup(
    React.createElement(AnimatedBeam, {
      edges: [{ id: 'a-b', d: 'M 0 0 C 50 0, 50 50, 100 50' }],
    }),
  );
  assert.match(animatedBeamHtml, /bx-animated-beam__pulse/);

  // 2. Relational schema role & FK derivation
  assert.deepEqual(
    classifyColumnRole({ name: 'id', type: 'uuid PRIMARY KEY' }),
    { isPk: true, isFk: false, isUnique: false },
  );
  assert.deepEqual(
    classifyColumnRole({ name: 'team_id', type: 'uuid REFERENCES teams(id)' }),
    { isPk: false, isFk: true, isUnique: false },
  );
  const rels = deriveForeignKeys([
    { table: 'teams', columns: [{ name: 'id', type: 'uuid PRIMARY KEY' }] },
    { table: 'projects', columns: [{ name: 'id', type: 'uuid PRIMARY KEY' }, { name: 'team_id', type: 'uuid' }] },
  ]);
  assert.deepEqual(rels, [
    { fromTable: 'projects', fromColumn: 'team_id', toTable: 'teams' },
  ]);

  // 3. Blueprint Panels & Schema-Driven API Sandbox
  const bp = {
    appName: 'OrbitFlow',
    description: 'Team telemetry and project delivery workbench.',
    targetUsers: 'Engineering managers',
    complexity: 'Medium',
    features: { core: ['Live boards'], authentication: ['SSO'], admin: ['Audit log'], optional: [] },
    schema: [
      { table: 'workspaces', columns: [{ name: 'id', type: 'uuid PRIMARY KEY' }, { name: 'slug', type: 'text UNIQUE NOT NULL' }] },
      { table: 'tasks', columns: [{ name: 'id', type: 'uuid PRIMARY KEY' }, { name: 'workspace_id', type: 'uuid REFERENCES workspaces(id)' }, { name: 'status', type: 'text NOT NULL' }] },
    ],
    endpoints: [
      { method: 'GET', path: '/api/tasks', description: 'List tasks', auth: true },
      { method: 'POST', path: '/api/tasks', description: 'Create task', auth: true },
    ],
    screens: [
      { name: 'Tasks Overview', icon: '📊', components: 'KPI Header, Kanban Columns' },
    ],
    architecture: {
      frontend: 'React + Vite',
      backend: 'Fastify API',
      database: 'PostgreSQL',
      auth: 'JWT + RBAC',
      hosting: 'Fly.io',
      flow: 'Client -> Auth -> Fastify -> PostgreSQL',
    },
    effort: { time: '4 weeks', complexity: 'Medium', cost: '$16k', team: '2 engineers' },
  };

  const mockTaskPayload = synthesizeSchemaPayload(bp, 'GET', '/api/tasks', 'response', '200');
  assert.equal(mockTaskPayload.resource, 'tasks');
  assert.ok(Array.isArray(mockTaskPayload.items));
  assert.doesNotMatch(JSON.stringify(mockTaskPayload), /Leather Jacket/i);

  const mockUnauthorized = synthesizeSchemaPayload(bp, 'POST', '/api/tasks', 'response', '401');
  assert.equal(mockUnauthorized.error, 'unauthorized');

  const schemaHtml = renderToStaticMarkup(React.createElement(SchemaPanel, { blueprint: bp }));
  assert.match(schemaHtml, /Interactive ER/);
  assert.match(schemaHtml, /bx-schema-badge--pk/);
  assert.match(schemaHtml, /bx-schema-badge--fk/);
  assert.match(schemaHtml, /→ workspaces\.id/);

  const apiHtml = renderToStaticMarkup(React.createElement(ApiPanel, { blueprint: bp }));
  assert.match(apiHtml, /Schema-aware sandbox/);
  assert.match(apiHtml, /api-method-pills/);
  assert.doesNotMatch(apiHtml, /<select\b/);
  assert.match(apiHtml, /cURL \/ fetch/);

  const uiHtml = renderToStaticMarkup(React.createElement(UiPanel, { blueprint: bp }));
  assert.match(uiHtml, /ui-mini-wireframe/);
  assert.match(uiHtml, /Interactive preview/);

  const archHtml = renderToStaticMarkup(React.createElement(ArchPanel, { blueprint: bp }));
  assert.match(archHtml, /architecture-layers--infra/);
  assert.match(archHtml, /Topology Canvas/);

  const effortHtml = renderToStaticMarkup(React.createElement(EffortPanel, { blueprint: bp }));
  assert.match(effortHtml, /effort-bar-track/);
  assert.match(effortHtml, /effort-scope-counts/);
  assert.match(effortHtml, /PostgreSQL/);
  const pctMatches = [...effortHtml.matchAll(/<strong>(\d+)%<\/strong>/g)].map((m) => Number(m[1]));
  assert.equal(pctMatches.reduce((a, b) => a + b, 0), 100);

  const tabHtml = renderToStaticMarkup(
    React.createElement(TabBar, {
      activeTab: 'schema',
      onChange: () => {},
      counts: { features: 1, schema: 2, api: 2, ui: 1 },
    }),
  );
  assert.match(tabHtml, /blueprint-tab-schema/);
  assert.match(tabHtml, /<svg/);

  // 4. Cortex Workspace FileTree Telemetry, LivePreview Chrome, & Markdown Chat
  const treeHtml = renderToStaticMarkup(
    React.createElement(WorkspaceFileTree, {
      files: {
        'src/App.tsx': 'export function App() { return null; }',
        'src/api.ts': 'export const ok = true;',
      },
      activeFilePath: 'src/App.tsx',
      dirtyPaths: { 'src/api.ts': true },
      stagedPaths: { 'src/App.tsx': true },
      errorPath: 'src/App.tsx',
      onSelectFile: () => {},
    }),
  );
  assert.match(treeHtml, /Staged Changes/);
  assert.match(treeHtml, /aria-label="Staged diff"/);
  assert.match(treeHtml, /aria-label="Runtime error"/);
  assert.match(treeHtml, /aria-label="Unsaved changes"/);

  const mockAuthValue = {
    user: { id: 'u1', name: 'Test User', email: 'test@example.com' },
    token: 'test-token',
    isLoading: false,
    sessionError: null,
    retrySession: () => {},
    authReady: true,
    login: async () => {},
    signup: async () => {},
    loginWithGithub: async () => {},
    linkGithub: async () => {},
    logout: () => {},
    error: null,
    clearError: () => {},
  };

  const previewHtml = renderToStaticMarkup(
    React.createElement(
      AuthContext.Provider,
      { value: mockAuthValue },
      React.createElement(
        VFSProvider,
        null,
        React.createElement(LivePreview, {
          files: { 'src/App.tsx': 'export default function App() { return <div>Hi</div>; }' },
          appName: 'OrbitFlow',
          blueprint: bp,
        }),
      ),
    ),
  );
  assert.match(previewHtml, /Preview · (?:<\/?span[^>]*>|\s)*App Workspace/);
  assert.doesNotMatch(previewHtml, /LEFT_SIDEBAR_DASHBOARD/);
  assert.match(previewHtml, /Toggle preview console/);
  assert.match(previewHtml, /Expand preview fullscreen/);

  const msgHtml = renderToStaticMarkup(
    React.createElement(AgentMessage, {
      onSelectFile: () => {},
      message: {
        role: 'assistant',
        content: 'Updated `src/App.tsx`:\n```tsx\nconst x = 1;\n```',
        telemetry: { patches: [{ filePath: 'src/App.tsx', modelUsed: 'kimi-k3' }] },
      },
    }),
  );
  assert.match(msgHtml, /agent-code-block/);
  assert.match(msgHtml, /agent-inline-file/);
  assert.match(msgHtml, /agent-patch-chip/);

  const statusHtml = renderToStaticMarkup(
    React.createElement(AgentRunStatus, {
      stage: 'DIFF_GENERATION',
      elapsedMs: 5000,
      steps: ['Read workspace'],
      plan: 'Step 1',
    }),
  );
  assert.match(statusHtml, /agent-stage-stepper/);
  assert.match(statusHtml, /Patch/);
  assert.match(statusHtml, /Verify/);

  // 5. Verify Split IDE, Blueprint Context Drawer & React 18 safety in sources
  const srcRoot = path.resolve(__dirname, '../src');
  const agentPageSrc = fs.readFileSync(path.join(srcRoot, 'components/AgentPage.tsx'), 'utf8');
  assert.match(agentPageSrc, /from 'react-resizable-panels'/);
  assert.match(agentPageSrc, /value:\s*'split'/);
  assert.match(agentPageSrc, /buildx:open-palette/);
  assert.match(agentPageSrc, /agent-status-bar--unified/);
  assert.match(agentPageSrc, /bx-vaul-drawer/);

  const navSrc = fs.readFileSync(path.join(srcRoot, 'components/NavOverlay.tsx'), 'utf8');
  assert.match(navSrc, /from "vaul"/);
  assert.match(navSrc, /bx-vaul-body/);

  const indexHtmlSrc = fs.readFileSync(path.resolve(__dirname, '../index.html'), 'utf8');
  assert.match(indexHtmlSrc, /Plus\+Jakarta\+Sans/);

  // Confirm Header renders Command palette button safely under MemoryRouter
  const { Header } = require('../src/components/Header.tsx');
  const headerHtml = renderToStaticMarkup(
    React.createElement(
      AuthContext.Provider,
      { value: mockAuthValue },
      React.createElement(
        MemoryRouter,
        { initialEntries: ['/create'] },
        React.createElement(Header, {
          projectTitle: 'OrbitFlow',
          onOpenCommandPalette: () => {},
        }),
      ),
    ),
  );
  assert.match(headerHtml, /OrbitFlow/);
  assert.match(headerHtml, /⌘K/);
});

test('Material Icon Theme resolves files, named folders, and renders in Cortex IDE', () => {
  const path = require('node:path');
  const { resolveMaterialIcon } = require('../src/lib/resolveMaterialIcon.ts');
  const { FileTypeIcon } = require('../src/components/ui/FileTypeIcon.tsx');
  const { WorkspaceFileTree } = require('../src/components/WorkspaceFileTree.tsx');
  const { getCommandPaletteFileIcon } = require('../src/components/CommandPalette.tsx');
  const { AgentMessage } = require('../src/components/AgentConversation.tsx');
  const publicIconsDir = path.resolve(__dirname, '../public/material-icons');

  const cases = [
    ['src/App.tsx', {}, 'react_ts.svg'],
    ['src/App.test.tsx', {}, 'test-jsx.svg'],
    ['src/types.d.ts', {}, 'typescript-def.svg'],
    ['package.json', {}, 'nodejs.svg'],
    ['schema.prisma', {}, 'prisma.svg'],
    ['db.sql', {}, 'database.svg'],
    ['.env.production', {}, 'tune.svg'],
    ['Dockerfile', {}, 'docker.svg'],
    ['src', { isFolder: true, isOpen: false }, 'folder-src.svg'],
    ['src', { isFolder: true, isOpen: true }, 'folder-src-open.svg'],
    ['components', { isFolder: true, isOpen: true }, 'folder-components-open.svg'],
  ];

  for (const [name, opts, expectedFile] of cases) {
    const resolved = resolveMaterialIcon(name, opts);
    assert.equal(resolved.src, `/material-icons/${expectedFile}`);
    assert.ok(fs.existsSync(path.join(publicIconsDir, expectedFile)), `Missing SVG ${expectedFile}`);
  }

  const iconHtml = renderToStaticMarkup(
    React.createElement(FileTypeIcon, { name: 'App.tsx', size: 15 }),
  );
  assert.match(iconHtml, /src="\/material-icons\/react_ts\.svg"/);
  assert.match(iconHtml, /data-material-icon="react_ts"/);

  const treeHtml = renderToStaticMarkup(
    React.createElement(WorkspaceFileTree, {
      files: {
        'src/components/Hero.tsx': 'export const Hero = () => null;',
        'prisma/schema.prisma': 'datasource db { provider = "postgresql" }',
      },
      activeFilePath: 'src/components/Hero.tsx',
      onSelectFile: () => {},
    }),
  );
  assert.match(treeHtml, /\/material-icons\/folder-src-open\.svg/);
  assert.match(treeHtml, /\/material-icons\/folder-components-open\.svg/);
  assert.match(treeHtml, /\/material-icons\/react_ts\.svg/);
  assert.match(treeHtml, /\/material-icons\/prisma\.svg/);

  const msgHtml = renderToStaticMarkup(
    React.createElement(AgentMessage, {
      onSelectFile: () => {},
      message: {
        role: 'assistant',
        content: 'Updated `src/App.tsx`.',
        telemetry: { patches: [{ filePath: 'package.json', modelUsed: 'kimi-k3' }] },
      },
    }),
  );
  assert.match(msgHtml, /\/material-icons\/react_ts\.svg/);
  assert.match(msgHtml, /\/material-icons\/nodejs\.svg/);

  const paletteIconHtml = renderToStaticMarkup(getCommandPaletteFileIcon('vite.config.ts'));
  assert.match(paletteIconHtml, /\/material-icons\/vite\.svg/);

  const agentSrc = fs.readFileSync(path.resolve(__dirname, '../src/components/AgentPage.tsx'), 'utf8');
  assert.match(agentSrc, /<FileTypeIcon name=\{fileName\} size=\{13\} \/>/);
});

test('VFSContext and streaming hooks align on backend SSE payloads and JSON error messages', () => {
  const path = require('node:path');
  const codegenSrc = fs.readFileSync(path.resolve(__dirname, '../src/hooks/useCodeGeneration.ts'), 'utf8');
  const vfsSrc = fs.readFileSync(path.resolve(__dirname, '../src/context/VFSContext.tsx'), 'utf8');
  const streamBpSrc = fs.readFileSync(path.resolve(__dirname, '../src/hooks/useStreamBlueprint.ts'), 'utf8');

  // useCodeGeneration must handle actual engine SSE field names and avoid duplicate staging
  assert.match(codegenSrc, /data\.author\s*\|\|\s*data\.label/);
  assert.match(codegenSrc, /data\.modelUsed\s*\|\|\s*data\.model/);
  assert.match(codegenSrc, /data\.step\s*\|\|\s*data\.content/);
  assert.match(codegenSrc, /Array\.isArray\(data\.plan\)/);
  assert.match(codegenSrc, /data\.status\s*\|\|/);
  assert.match(codegenSrc, /stagedInStream\.has\(path\)/);
  assert.match(codegenSrc, /data\.error\s*\|\|\s*data\.message/);

  // VFSContext should extract JSON error details cleanly without leftover diagnostic logs
  assert.doesNotMatch(vfsSrc, /\[VFSContext:DIAG\]/);
  assert.match(vfsSrc, /parsedMessage\s*=\s*parsed\.error\s*\|\|\s*parsed\.message/);
  assert.doesNotMatch(vfsSrc, /activeFileContent:/);

  // useStreamBlueprint should surface status events and handle { error, message } error payloads
  assert.match(streamBpSrc, /data\.error\s*\|\|\s*data\.message/);
  assert.match(streamBpSrc, /case 'status':\s*\{/);
});

test('Live Preview Tier 1 & 2: tailwind config, mock API router, offline runtime, HMR, console & shims', async () => {
  const vm = require('node:vm');
  const path = require('node:path');
  const {
    extractTailwindExtend,
    buildLivePreviewSrcDoc,
    normalizePreviewFiles,
  } = require('../src/components/preview/BuildXLiveEngine.tsx');
  const {
    buildMockDbSeed,
    buildMockApiRouterScript,
  } = require('../src/components/preview/previewMockRouter.ts');

  // 1. extractTailwindExtend extracts custom theme.extend from tailwind.config.js
  const extendJson = extractTailwindExtend({
    'tailwind.config.js': `module.exports = { theme: { extend: { colors: { primary: '#ff5500' }, fontFamily: { display: ['Inter'] } } } }`,
  });
  const extendParsed = JSON.parse(extendJson);
  assert.equal(extendParsed.colors.primary, '#ff5500');
  assert.deepEqual(extendParsed.fontFamily.display, ['Inter']);

  // 2. buildMockDbSeed + buildMockApiRouterScript CRUD round-trip
  const blueprint = {
    appName: 'CRM',
    schema: [
      {
        name: 'users',
        columns: [
          { name: 'id', type: 'number' },
          { name: 'name', type: 'string' },
          { name: 'email', type: 'string' },
        ],
      },
    ],
    endpoints: [{ method: 'GET', path: '/api/users' }],
  };
  const seedScript = buildMockDbSeed(blueprint);
  const routerScript = buildMockApiRouterScript(blueprint);

  const postedMessages = [];
  const sandbox = {
    window: {
      parent: { postMessage: (msg) => postedMessages.push(msg) },
      fetch: async () => new Response('{}', { status: 200 }),
    },
    Response,
    Request,
    Date,
    JSON,
    Object,
    Array,
    Math,
  };
  sandbox.window.window = sandbox.window;
  vm.createContext(sandbox);
  vm.runInContext(seedScript, sandbox);
  vm.runInContext(routerScript, sandbox);

  assert.ok(Array.isArray(sandbox.window.__BUILDX_MOCK_DB__.users));
  assert.equal(sandbox.window.__BUILDX_MOCK_DB__.users.length, 6);

  const getRes = await sandbox.window.fetch('/api/users');
  assert.equal(getRes.status, 200);
  const initialUsers = await getRes.json();
  assert.equal(initialUsers.length, 6);

  const postRes = await sandbox.window.fetch('/api/users', {
    method: 'POST',
    body: JSON.stringify({ name: 'Ada Lovelace', email: 'ada@example.com' }),
  });
  assert.equal(postRes.status, 201);
  const created = await postRes.json();
  assert.equal(created.name, 'Ada Lovelace');

  const getAfterPost = await (await sandbox.window.fetch('/api/users')).json();
  assert.equal(getAfterPost.length, 7);
  assert.ok(postedMessages.some((m) => m.type === 'BUILDX_PREVIEW_CONSOLE' && m.entry.kind === 'net'));

  // 3. buildLivePreviewSrcDoc includes HMR handler, console intercept, zod shim, offline runtime fallback
  const files = normalizePreviewFiles({
    'frontend/src/App.tsx': 'export default function App() { return <div>Hello</div>; }',
  });
  const srcDoc = buildLivePreviewSrcDoc(files, 'CRM', false, { blueprint, runtimeOrigin: 'http://localhost:5173' });
  assert.match(srcDoc, /BUILDX_UPDATE_FILES/);
  assert.match(srcDoc, /BUILDX_PREVIEW_CONSOLE/);
  assert.match(srcDoc, /'zod':\s*zodShim/);
  assert.match(srcDoc, /'recharts':\s*rechartsShim/);
  assert.match(srcDoc, /http:\/\/localhost:5173\/preview-runtime\/react\.production\.min\.js/);
  assert.match(srcDoc, /onerror="this\.onerror=null;this\.src='https:\/\/unpkg\.com\/react@18\.2\.0/);

  // 4. VFSContext.tsx handles deletion tombstones
  const vfsSrc = fs.readFileSync(path.resolve(__dirname, '../src/context/VFSContext.tsx'), 'utf8');
  assert.match(vfsSrc, /if\s*\(incoming\s*===\s*''\)\s*\{\s*delete overlaid\[p\];/);
});

test('Task 1: PlanPanel and EffortPanel render stories, tasks, assumptions, and legacy blueprints safely', () => {
  const { PlanPanel, EffortPanel } = require('../src/components/BlueprintPanels.tsx');
  const legacyMarkup = renderToStaticMarkup(
    React.createElement(PlanPanel, {
      blueprint: {
        appName: 'LegacyApp',
        description: 'Older blueprint',
        targetUsers: 'Users',
        complexity: 'Low',
        features: { authentication: [], core: [], admin: [], optional: [] },
        schema: [],
        endpoints: [],
        screens: [],
        architecture: { frontend: 'React', backend: 'Express', database: 'Postgres', auth: 'JWT', hosting: 'Vercel', flow: 'FE -> BE' },
        code: { frontend: '', backend: '', sql: '' },
        effort: { time: '2 weeks', complexity: 'Low', cost: '$3k', team: '1 dev' },
      },
    }),
  );
  assert.match(legacyMarkup, /before structured user stories/);

  const plannedMarkup = renderToStaticMarkup(
    React.createElement(
      React.Fragment,
      null,
      React.createElement(PlanPanel, {
        blueprint: {
          appName: 'PlanApp',
          description: 'Planned blueprint',
          targetUsers: 'Teams',
          complexity: 'Medium',
          features: { authentication: [], core: ['Invoices'], admin: [], optional: [] },
          schema: [{ table: 'invoices', columns: [{ name: 'id', type: 'UUID' }] }],
          endpoints: [{ method: 'POST', path: '/api/invoices', description: 'Create invoice', auth: true }],
          screens: [{ name: 'Invoices', icon: 'layout', components: 'Table' }],
          architecture: { frontend: 'React', backend: 'Express', database: 'Postgres', auth: 'JWT', hosting: 'Vercel', flow: 'FE -> BE' },
          code: { frontend: '', backend: '', sql: '' },
          effort: { time: '1 week (~8h across 1 tasks)', complexity: 'Medium', cost: '$5k', team: '2 devs' },
          userStories: [
            {
              id: 'US-1',
              asA: 'Billing admin',
              iWant: 'issue an invoice',
              soThat: 'customers can pay',
              acceptanceCriteria: ['WHEN invoice is submitted THEN system SHALL persist status draft'],
              featureRef: 'Invoices',
            },
          ],
          tasks: [
            {
              id: 'T-1',
              title: 'Build invoice API & table',
              phase: 'Backend',
              estimatedHours: 8,
              dependencies: [],
              featureRef: 'Invoices',
              endpointRefs: ['/api/invoices'],
              tableRefs: ['invoices'],
              screenRefs: ['Invoices'],
            },
          ],
          assumptions: ['USD currency only for v1'],
          openQuestions: ['Require Stripe webhooks on launch?'],
        },
      }),
      React.createElement(EffortPanel, {
        blueprint: {
          appName: 'PlanApp',
          description: 'Planned blueprint',
          targetUsers: 'Teams',
          complexity: 'Medium',
          features: { authentication: [], core: [], admin: [], optional: [] },
          schema: [{ table: 'invoices', columns: [] }],
          endpoints: [{ method: 'POST', path: '/api/invoices', description: 'Create', auth: true }],
          screens: [{ name: 'Invoices', icon: 'layout', components: 'Table' }],
          architecture: { frontend: 'React', backend: 'Express', database: 'Postgres', auth: 'JWT', hosting: 'Vercel', flow: 'FE -> BE' },
          code: { frontend: '', backend: '', sql: '' },
          effort: { time: '1 week', complexity: 'Medium', cost: '$5k', team: '2 devs' },
          tasks: [{ id: 'T-1', title: 'Build invoice API & table', estimatedHours: 8, dependencies: [] }],
        },
      }),
    ),
  );
  assert.match(plannedMarkup, /WHEN invoice is submitted THEN system SHALL persist status draft/);
  assert.match(plannedMarkup, /Build invoice API &amp; table/);
  assert.match(plannedMarkup, /USD currency only for v1/);
  assert.match(plannedMarkup, /Require Stripe webhooks on launch\?/);
  assert.match(plannedMarkup, /T-1: Build invoice API &amp; table \(8h\)/);
});

test('Task 2: DeployModal and api.ts expose AI coding agent export option', () => {
  const path = require('node:path');
  const deploySrc = fs.readFileSync(path.resolve(__dirname, '../src/components/DeployModal.tsx'), 'utf8');
  const apiSrc = fs.readFileSync(path.resolve(__dirname, '../src/lib/api.ts'), 'utf8');
  assert.match(deploySrc, /id:\s*"agent"/);
  assert.match(deploySrc, /Export for AI coding agent/);
  assert.match(deploySrc, /downloadAgentExportZip/);
  assert.match(apiSrc, /export async function downloadAgentExportZip/);
  assert.match(apiSrc, /params\.set\('mode',\s*'agent'\)/);
});

test('Task 3: analyzeBlueprintSecurity and SecurityPanel generate RLS, secret checklist, and sequential ID warnings', () => {
  const { analyzeBlueprintSecurity } = require('../src/lib/securityReview.ts');
  const { SecurityPanel } = require('../src/components/BlueprintPanels.tsx');

  const supabaseBp = {
    appName: 'OrderDesk',
    description: 'Order management with Stripe payments',
    targetUsers: 'Sellers',
    complexity: 'Medium',
    stack: { framework: 'express', db: 'supabase', auth: 'jwt' },
    features: { authentication: ['JWT'], core: ['Orders'], admin: [], optional: [] },
    schema: [
      { table: 'orders', columns: [{ name: 'id', type: 'SERIAL', note: 'PK' }, { name: 'total', type: 'INTEGER' }] },
      { table: 'notes', columns: [{ name: 'id', type: 'UUID', note: 'PK' }, { name: 'user_id', type: 'UUID' }] },
    ],
    endpoints: [
      { method: 'GET', path: '/api/orders/:id', description: 'Fetch single order', auth: false },
      { method: 'POST', path: '/api/orders', description: 'Create order', auth: true },
    ],
    screens: [{ name: 'Orders', icon: 'layout', components: 'Table' }],
    architecture: { frontend: 'React', backend: 'Express', database: 'Supabase PostgreSQL', auth: 'JWT', hosting: 'Vercel', flow: 'FE -> BE' },
    code: { frontend: '', backend: '', sql: '' },
    effort: { time: '2 weeks', complexity: 'Medium', cost: '$5k', team: '2 devs' },
  };

  const review = analyzeBlueprintSecurity(supabaseBp);
  assert.equal(review.isSupabase, true);
  assert.ok(review.rlsSql && review.rlsSql.includes('ENABLE ROW LEVEL SECURITY'));
  assert.ok(review.rlsSql.includes('auth.uid()::text = user_id::text'));
  assert.ok(review.secrets.some((s) => s.envVar === 'SUPABASE_SERVICE_ROLE_KEY'));
  assert.ok(review.secrets.some((s) => s.envVar === 'STRIPE_SECRET_KEY'));
  assert.ok(review.warnings.some((w) => w.id === 'seq-id-orders'));

  const markup = renderToStaticMarkup(React.createElement(SecurityPanel, { blueprint: supabaseBp }));
  assert.match(markup, /Security Guidance Only/);
  assert.match(markup, /Supabase Row-Level Security/);
  assert.match(markup, /SUPABASE_SERVICE_ROLE_KEY/);
  assert.match(markup, /Sequential IDs on &quot;orders&quot;/);
});

test('Task 4: analyzeBlueprintConsistency detects orphan screens, features, endpoints, missing FKs, and renders HealthPanel', () => {
  const { analyzeBlueprintConsistency } = require('../src/lib/blueprintConsistency.ts');
  const { HealthPanel } = require('../src/components/BlueprintPanels.tsx');

  const bpWithOrphans = {
    appName: 'ClinicApp',
    description: 'Medical appointments',
    targetUsers: 'Clinics',
    complexity: 'Medium',
    features: {
      authentication: [],
      core: ['Appointments booking', 'Billing payouts'],
      admin: [],
      optional: [],
    },
    schema: [
      {
        table: 'appointments',
        columns: [
          { name: 'id', type: 'UUID', note: 'PK' },
          { name: 'doctor_id', type: 'UUID', note: 'FK references doctors' },
        ],
      },
    ],
    endpoints: [
      { method: 'GET', path: '/api/appointments', description: 'List appointments', auth: true },
      { method: 'POST', path: '/api/webhooks/sync', description: 'Sync ledger payload', auth: true },
    ],
    screens: [
      { name: 'Appointments', icon: 'layout', components: 'Calendar list' },
      { name: 'Analytics Gallery', icon: 'layout', components: 'Chart grid' },
    ],
    architecture: { frontend: 'React', backend: 'Express', database: 'Postgres', auth: 'JWT', hosting: 'Vercel', flow: 'FE -> BE' },
    code: { frontend: '', backend: '', sql: '' },
    effort: { time: '2 weeks', complexity: 'Medium', cost: '$5k', team: '2 devs' },
  };

  const report = analyzeBlueprintConsistency(bpWithOrphans);
  assert.ok(report.healthScore < 100 && report.healthScore >= 0);
  assert.ok(report.issues.some((i) => i.kind === 'missing-fk-table' && i.targetTab === 'schema'));
  assert.ok(report.issues.some((i) => i.kind === 'orphan-screen' && i.targetTab === 'ui'));
  assert.ok(report.issues.some((i) => i.kind === 'orphan-feature' && i.targetTab === 'features'));
  assert.ok(report.issues.some((i) => i.kind === 'orphan-endpoint' && i.targetTab === 'api'));

  const appointmentLink = report.links.find((l) => l.feature === 'Appointments booking');
  assert.ok(appointmentLink && appointmentLink.tables.includes('appointments'));
  assert.ok(appointmentLink && appointmentLink.screens.includes('Appointments'));

  const html = renderToStaticMarkup(
    React.createElement(HealthPanel, { blueprint: bpWithOrphans, onSelectTab: () => {} }),
  );
  assert.match(html, /Blueprint Health:/);
  assert.match(html, /Open Database/);
  assert.match(html, /Traceability Matrix/);
});

test('Task 5: BlueprintHistoryModal uses CodeMirror unifiedMergeView and BlueprintOutput wires Version history', () => {
  const nodePath = require('node:path');
  const modalSource = fs.readFileSync(
    nodePath.join(__dirname, '..', 'src', 'components', 'BlueprintHistoryModal.tsx'),
    'utf8',
  );
  assert.match(modalSource, /unifiedMergeView/);
  assert.match(modalSource, /EditorView\.editable\.of\(false\)/);
  assert.match(modalSource, /key=\{`diff-\$\{leftId\}-\$\{rightId\}-\$\{originalText\.length\}-\$\{modifiedText\.length\}`\}/);
  assert.match(modalSource, /Restore v\{/);
  assert.match(modalSource, /<Modal[\s\S]*title="Blueprint Version History"/);

  const outputSource = fs.readFileSync(
    nodePath.join(__dirname, '..', 'src', 'components', 'BlueprintOutput.tsx'),
    'utf8',
  );
  assert.match(outputSource, /BlueprintHistoryModal/);
  assert.match(outputSource, /Version history/);
  assert.match(outputSource, /historyOpen/);
});

test('Task 6: landing copy avoids six-agent claim, Gallery/Output wire Fork, CodeMirror/iconMap lazy-load', () => {
  const nodePath = require('node:path');
  const heroSource = fs.readFileSync(
    nodePath.join(__dirname, '..', 'src', 'components', 'landing', 'LandingHero.tsx'),
    'utf8',
  );
  assert.doesNotMatch(heroSource, /Six specialist/i);

  const gallerySource = fs.readFileSync(
    nodePath.join(__dirname, '..', 'src', 'components', 'GalleryPage.tsx'),
    'utf8',
  );
  assert.match(gallerySource, /Fork this blueprint/);
  assert.match(gallerySource, /forkBlueprint/);

  const outputSource = fs.readFileSync(
    nodePath.join(__dirname, '..', 'src', 'components', 'BlueprintOutput.tsx'),
    'utf8',
  );
  assert.match(outputSource, /Fork this blueprint/);
  assert.match(outputSource, /forkBlueprint/);

  const panelsSource = fs.readFileSync(
    nodePath.join(__dirname, '..', 'src', 'components', 'BlueprintPanels.tsx'),
    'utf8',
  );
  assert.doesNotMatch(panelsSource, /from "@uiw\/react-codemirror"/);
  assert.match(panelsSource, /lazy\(\(\) => import\("\.\/SchemaCodeEditor"\)\)/);

  const resolverSource = fs.readFileSync(
    nodePath.join(__dirname, '..', 'src', 'lib', 'resolveMaterialIcon.ts'),
    'utf8',
  );
  assert.doesNotMatch(resolverSource, /^import\s+\{[^}]*\}\s+from\s+'\.\/materialIconMap'/m);
  assert.match(resolverSource, /import\('\.\/materialIconMap'\)/);
});

test('Task 7: CreateProjectForm raises limit to 5000 chars and includes optional clarifying intake with Skip and generate', () => {
  const nodePath = require('node:path');
  const { MAX_IDEA_CHARS } = require('../src/components/CreateProjectForm.tsx');
  assert.equal(MAX_IDEA_CHARS, 5000);

  const formSource = fs.readFileSync(
    nodePath.join(__dirname, '..', 'src', 'components', 'CreateProjectForm.tsx'),
    'utf8',
  );
  assert.match(formSource, /Skip and generate/);
  assert.match(formSource, /Sharpen your brief/);
  assert.match(formSource, /id="intake-audience"/);
  assert.match(formSource, /id="intake-scope"/);
  assert.match(formSource, /id="intake-integrations"/);
  assert.match(formSource, /maxLength=\{MAX_IDEA_CHARS\}/);

  const apiSource = fs.readFileSync(
    nodePath.join(__dirname, '..', 'src', 'lib', 'api.ts'),
    'utf8',
  );
  assert.match(apiSource, /intake\?: IntakeAnswers/);
});

test('Task 8: Open Graph social preview metadata and Phone Studio read-only blueprint + chat layout exist', () => {
  const nodePath = require('node:path');
  const indexHtml = fs.readFileSync(
    nodePath.join(__dirname, '..', 'index.html'),
    'utf8',
  );
  assert.match(indexHtml, /property="og:title"/);
  assert.match(indexHtml, /property="og:description"/);
  assert.match(indexHtml, /name="twitter:card"/);

  const pageHeadSrc = fs.readFileSync(
    nodePath.join(__dirname, '..', 'src', 'components', 'PageHead.tsx'),
    'utf8',
  );
  assert.match(pageHeadSrc, /og:title/);
  assert.match(pageHeadSrc, /og:description/);
  assert.match(pageHeadSrc, /og:url/);

  const bpPageSrc = fs.readFileSync(
    nodePath.join(__dirname, '..', 'src', 'components', 'BlueprintPage.tsx'),
    'utf8',
  );
  assert.match(bpPageSrc, /Public Blueprint/);
  assert.match(bpPageSrc, /ogType=\{activeBlueprint \? 'article' : 'website'\}/);

  const agentPageSrc = fs.readFileSync(
    nodePath.join(__dirname, '..', 'src', 'components', 'AgentPage.tsx'),
    'utf8',
  );
  assert.match(agentPageSrc, /isPhoneLayout = useMediaQuery\('\(max-width: 767px\)'\)/);
  assert.match(agentPageSrc, /agent-workspace--phone/);
  assert.match(agentPageSrc, /Read-only mobile blueprint view \+ agent chat/);
});

test('Component 6: blueprintExport helpers, Build Coach verify flow, Prisma schema, and Effort cost sanitization', () => {
  const nodePath = require('node:path');
  const {
    deriveScreenPath,
    inferStackFromArchitecture,
    buildCanonicalBlueprintJson,
    getBuildCoachStudioUrl,
    sanitizeEffortCostDisplay,
    verifyBlueprintInBuildCoach,
  } = require('../src/lib/blueprintExport.ts');
  const { buildPrismaSchema, EffortPanel } = require('../src/components/BlueprintPanels.tsx');

  assert.equal(deriveScreenPath('Home'), '/');
  assert.equal(deriveScreenPath('Landing Page'), '/');
  assert.equal(deriveScreenPath('Sign In'), '/login');
  assert.equal(deriveScreenPath('UserProfile'), '/user-profile');

  const sampleBp = {
    appName: 'CoachShop',
    description: 'Order tracking storefront',
    targetUsers: 'Merchants',
    complexity: 'Medium',
    architecture: {
      frontend: 'Next.js 14 App Router',
      backend: 'Fastify API',
      database: 'Supabase PostgreSQL',
      auth: 'Clerk',
      hosting: 'Vercel',
      flow: 'Next -> Fastify -> Supabase',
    },
    features: {
      authentication: ['Clerk SSO'],
      core: ['Catalog'],
      admin: [],
      optional: [],
    },
    schema: [
      {
        table: 'orders',
        columns: [
          { name: 'id', type: 'UUID' },
          { name: 'customer_id', type: 'UUID' },
          { name: 'total_cents', type: 'INTEGER' },
        ],
      },
      {
        table: 'skus',
        columns: [
          { name: 'sku_code', type: 'TEXT', note: 'PK' },
          { name: 'id', type: 'TEXT' },
        ],
      },
    ],
    endpoints: [
      { method: 'GET', path: 'api/orders', description: 'List orders', auth: true },
    ],
    screens: [
      { name: 'Home', icon: 'home', components: 'Storefront' },
      { name: 'Order History', path: 'orders/history/', icon: 'list', components: 'Orders table' },
    ],
    code: { frontend: 'ignored', backend: 'ignored', sql: 'ignored' },
    diagrams: { er: 'erDiagram' },
    effort: { time: '3 weeks', complexity: 'Medium', cost: ',000', team: '2 devs' },
    githubUrl: 'https://github.com/acme/coach-shop',
  };

  assert.deepEqual(inferStackFromArchitecture(sampleBp), {
    framework: 'fastify',
    db: 'supabase',
    auth: 'clerk',
  });

  const jsonStr = buildCanonicalBlueprintJson(sampleBp, {
    buildxId: 'bp_999',
    buildxUrl: 'https://buildx.test/blueprint/bp_999',
  });
  const parsed = JSON.parse(jsonStr);
  assert.equal(parsed.code, undefined);
  assert.equal(parsed.diagrams, undefined);
  assert.equal(parsed.effort, undefined);
  assert.equal(parsed.endpoints[0].path, '/api/orders');
  assert.deepEqual(
    parsed.screens.map((s) => [s.name, s.path]),
    [
      ['Home', '/'],
      ['Order History', '/orders/history'],
    ],
  );
  assert.deepEqual(parsed.sourceBuildx, {
    id: 'bp_999',
    url: 'https://buildx.test/blueprint/bp_999',
    githubUrl: 'https://github.com/acme/coach-shop',
  });
  assert.equal(sampleBp.screens[0].path, undefined);

  assert.equal(
    getBuildCoachStudioUrl({ buildxId: 'bp 123', isPublic: true, baseUrl: 'https://coach.dev///' }),
    'https://coach.dev/new?buildxId=bp%20123&theme=night',
  );
  assert.equal(
    getBuildCoachStudioUrl({ buildxId: 'bp_123', isPublic: false, baseUrl: 'https://coach.dev/' }),
    'https://coach.dev/new?theme=night',
  );
  assert.equal(getBuildCoachStudioUrl({}), 'http://localhost:5173/new?theme=night');

  assert.equal(sanitizeEffortCostDisplay(undefined), 'Estimate on request');
  assert.equal(sanitizeEffortCostDisplay(''), 'Estimate on request');
  assert.equal(sanitizeEffortCostDisplay(',000'), 'Estimate on request');
  assert.equal(sanitizeEffortCostDisplay(' ,000 - $12,000'), 'Estimate on request');
  assert.equal(sanitizeEffortCostDisplay('$,000'), 'Estimate on request');
  assert.equal(sanitizeEffortCostDisplay('$ ,000'), 'Estimate on request');
  assert.equal(sanitizeEffortCostDisplay(' $8,000 '), '$8,000');

  const effortMarkup = renderToStaticMarkup(React.createElement(EffortPanel, { blueprint: sampleBp }));
  assert.match(effortMarkup, /Estimate on request/);
  assert.doesNotMatch(effortMarkup, />,\s*000</);

  const prisma = buildPrismaSchema(sampleBp.schema, false);
  assert.match(prisma, /id\s+String @default\(uuid\(\)\) @id/);
  assert.match(prisma, /customerId\s+String\? @default\(uuid\(\)\)/);
  assert.doesNotMatch(prisma, /@default\(uuid\(\)\)\?/);
  assert.match(prisma, /totalCents\s+Int\?/);
  assert.match(prisma, /skuCode\s+String @id @default\(autoincrement\(\)\)/);
  assert.match(prisma, /model Skus[\s\S]*id\s+String\?/);

  const mongoPrisma = buildPrismaSchema([{ table: 'items', columns: [{ name: 'id', type: 'UUID' }] }], true);
  assert.match(mongoPrisma, /id\s+String @id @default\(auto\(\)\) @map\("_id"\) @db\.ObjectId/);

  const prevWindow = globalThis.window;
  const prevNavigator = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
  try {
    const opened = [];
    const copied = [];
    const toasts = [];
    globalThis.window = {
      location: { origin: 'https://buildx.test' },
      open: (url, target, features) => opened.push({ url, target, features }),
    };
    Object.defineProperty(globalThis, 'navigator', {
      configurable: true,
      value: {
        clipboard: {
          writeText: (text) => {
            copied.push(text);
            return Promise.resolve();
          },
        },
      },
    });

    verifyBlueprintInBuildCoach({
      blueprint: sampleBp,
      blueprintId: 'bp_pub',
      isPublic: true,
      onToast: (msg, variant) => toasts.push({ msg, variant }),
    });
    assert.equal(copied.length, 0);
    assert.equal(toasts.length, 0);
    assert.deepEqual(opened[0], {
      url: 'http://localhost:5173/new?buildxId=bp_pub&theme=night',
      target: '_blank',
      features: 'noopener,noreferrer',
    });

    verifyBlueprintInBuildCoach({
      blueprint: sampleBp,
      blueprintId: 'bp_priv',
      isPublic: false,
      onToast: (msg, variant) => toasts.push({ msg, variant }),
    });
    assert.equal(copied.length, 1);
    assert.equal(JSON.parse(copied[0]).sourceBuildx.id, 'bp_priv');
    assert.equal(toasts[0].msg, 'Blueprint JSON copied — paste into Build Coach Studio');
    assert.deepEqual(opened[1], {
      url: 'http://localhost:5173/new?theme=night',
      target: '_blank',
      features: 'noopener,noreferrer',
    });
  } finally {
    globalThis.window = prevWindow;
    if (prevNavigator) Object.defineProperty(globalThis, 'navigator', prevNavigator);
    else delete globalThis.navigator;
  }

  const outputSource = fs.readFileSync(
    nodePath.join(__dirname, '..', 'src', 'components', 'BlueprintOutput.tsx'),
    'utf8',
  );
  assert.match(outputSource, /Verify in Build Coach/);
  assert.match(outputSource, /Copy Blueprint JSON/);
  assert.match(outputSource, /Download blueprint\.json/);

  const agentPageSource = fs.readFileSync(
    nodePath.join(__dirname, '..', 'src', 'components', 'AgentPage.tsx'),
    'utf8',
  );
  assert.match(agentPageSource, /Verify in Build Coach/);
  assert.match(agentPageSource, /Copy JSON/);
  assert.match(agentPageSource, /Download blueprint\.json/);
});

test('Agent chat upgrades, model health fixes, and UI bug-fix regressions hold', () => {
  const nodePath = require('node:path');
  const { AgentMessage, AgentRunStatus, formatAgentModelName } = require('../src/components/AgentConversation.tsx');
  const { BlueprintArtifact } = require('../src/components/landing/BlueprintArtifact.tsx');

  // 1. Upgraded markdown + file:line link + code block copy + model naming
  assert.equal(formatAgentModelName('qwen-4-35b'), 'Qwen 4 35B');
  assert.equal(formatAgentModelName('nemotron-3.5-lightning'), 'Nemotron 3.5 Lightning');
  assert.equal(formatAgentModelName('flint-v1-free'), 'Flint v1.1');
  assert.equal(formatAgentModelName('auto'), 'Auto');

  const richMsg = renderToStaticMarkup(
    React.createElement(AgentMessage, {
      onSelectFile: () => {},
      message: {
        role: 'assistant',
        model: 'qwen-4-35b',
        content: '### Changes Applied\n1. Inspect `src/App.tsx:42`\n> Preserved existing state\n```ts\nexport const ok = true;\n```',
      },
    }),
  );
  assert.match(richMsg, /agent-prose-heading--h3/);
  assert.match(richMsg, /agent-prose-bullet--ordered/);
  assert.match(richMsg, /agent-prose-quote/);
  assert.match(richMsg, /agent-inline-file/);
  assert.match(richMsg, /src\/App\.tsx:42/);
  assert.match(richMsg, /Copy code snippet/);
  assert.match(richMsg, /Qwen 4 35B/);

  const activeStatusHtml = renderToStaticMarkup(
    React.createElement(AgentRunStatus, {
      stage: 'DIFF_GENERATION',
      elapsedMs: 4200,
      model: 'qwen-4-35b',
      steps: ['Reading src/App.tsx', 'Applying patch to src/App.tsx'],
      plan: 'Update layout',
    }),
  );
  assert.match(activeStatusHtml, /agent-current-step/);
  assert.match(activeStatusHtml, /Applying patch to src\/App\.tsx/);
  assert.match(activeStatusHtml, /Qwen 4 35B/);

  // 2. Interactive landing artifact code switcher buttons
  const artifactCodeHtml = renderToStaticMarkup(
    React.createElement(BlueprintArtifact, { view: 'code' }),
  );
  assert.match(artifactCodeHtml, /role="tablist" aria-label="Sample generated files"/);
  assert.match(artifactCodeHtml, /role="tab" aria-selected="true"/);

  // 3. Verify AgentPage chat upgrades, CommandPalette empty ArrowUp guard, useModel groq check, and CSS fixes
  const srcDir = nodePath.resolve(__dirname, '../src');
  const agentPageSrc = fs.readFileSync(nodePath.join(srcDir, 'components/AgentPage.tsx'), 'utf8');
  assert.match(agentPageSrc, /agent-staged-banner/);
  assert.match(agentPageSrc, /agent-error-banner/);
  assert.match(agentPageSrc, /agent-jump-bottom/);
  assert.match(agentPageSrc, /agent-context-file-chip/);

  const paletteSrc = fs.readFileSync(nodePath.join(srcDir, 'components/CommandPalette.tsx'), 'utf8');
  assert.match(paletteSrc, /case 'ArrowUp':[\s\S]*if \(!flatItems\.length\) return;/);

  const useModelSrc = fs.readFileSync(nodePath.join(srcDir, 'hooks/useModel.tsx'), 'utf8');
  assert.match(useModelSrc, /providerHealth\?\.groq\?\.configured/);
  assert.match(useModelSrc, /Flint v1\.1/);

  const productCss = fs.readFileSync(nodePath.join(srcDir, 'product.css'), 'utf8');
  assert.match(productCss, /\.landing-output-rail > span:first-child/);
  const indexCss = fs.readFileSync(nodePath.join(srcDir, 'index.css'), 'utf8');
  assert.match(indexCss, /\.sidebar-item\s*\{[\s\S]*padding:\s*0\.5rem 2\.15rem 0\.5rem 0\.75rem/);
});

test('UI audit bug fixes: count wording, blur source rule, and single search focus outline', () => {
  const nodePath = require('node:path');
  const { countLabel } = require('../src/lib/utils.ts');
  assert.equal(countLabel(1, 'table'), '1 table');
  assert.equal(countLabel(0, 'table'), '0 tables');
  assert.equal(countLabel(1, 'story', 'stories'), '1 story');
  assert.equal(countLabel(2, 'story', 'stories'), '2 stories');

  // A hand-written -webkit- copy makes the CSS minifier drop the standard property, which
  // removes the blur from production in Chrome. The build adds the prefix by itself.
  const srcDir = nodePath.resolve(__dirname, '../src');
  for (const file of fs.readdirSync(srcDir).filter((name) => name.endsWith('.css')))
    assert.doesNotMatch(
      fs.readFileSync(nodePath.join(srcDir, file), 'utf8'),
      /-webkit-backdrop-filter\s*:/,
      `${file} must only use the standard backdrop-filter property`,
    );

  const palette = fs.readFileSync(nodePath.join(srcDir, 'components/CommandPalette.tsx'), 'utf8');
  assert.match(palette, /focus-visible:outline-none/);
});

test('styles use the shared design tokens instead of one-off values', async () => {
  const nodePath = require('node:path');
  const srcDir = nodePath.resolve(__dirname, '../src');
  const read = (file) => fs.readFileSync(nodePath.join(srcDir, file), 'utf8');
  const tokens = read('design-tokens.css');
  const scale = new Set([0, 1, 2, 4, 6, 8, 10, 12, 16, 20, 24, 32, 40, 48, 64, 80, 112]);
  // The logo is drawn to its own proportions; one row reserves room for its options button.
  const brand = /\.brand-(mark|lockup|wordmark|name|cross)|entrance-name|buildx-symbol|wordmark/;
  const problems = [];

  for (const file of fs.readdirSync(srcDir).filter((n) => n.endsWith('.css') && n !== 'design-tokens.css')) {
    const css = read(file).replace(/\/\*[\s\S]*?\*\//g, '');
    for (const [, selector, body] of css.matchAll(/([^{}]+)\{([^{}]*)\}/g))
      for (const line of body.split(';')) {
        const at = line.indexOf(':');
        const prop = line.slice(0, at).trim();
        const value = line.slice(at + 1).trim();
        if (at < 0 || !value) continue;
        const report = () => problems.push(`${file} ${selector.trim()} { ${prop}: ${value} }`);
        if (!/mask/.test(prop) && !prop.startsWith('--')) {
          const own = value.replace(/var\((--beam-[\w-]+),[^)]*\)/g, '');
          if (/#[0-9a-f]{3,8}\b|rgba?\(/i.test(own)) report();
        }
        if (brand.test(selector)) continue;
        if (/^font(-size)?$/.test(prop) && /(^|\s)[\d.]+(px|rem)(?=[\s/]|$)/.test(value)) report();
        if (/^(padding|margin|gap|row-gap|column-gap)/.test(prop) && !value.includes('(') && !value.includes('2.15rem'))
          for (const [, n, unit] of value.matchAll(/(?:^|\s)-?([\d.]+)(px|rem)(?=\s|$)/g))
            if (!scale.has(Number(n) * (unit === 'rem' ? 16 : 1)) && Number(n) < 121) report();
      }
  }
  assert.deepEqual(problems, []);

  // Every variable the styles use exists, and Tailwind's copies match the tokens.
  const all = fs.readdirSync(srcDir).filter((n) => n.endsWith('.css')).map(read).join('\n');
  const used = new Set([...all.matchAll(/var\((--(?:color|text|radius|tracking|white|black|accent|success|warning|danger|info)-[\w-]+)/g)].map((m) => m[1]));
  assert.deepEqual([...used].filter((name) => !tokens.includes(`${name}:`)), []);
  const tailwind = fs.readFileSync(nodePath.resolve(__dirname, '../tailwind.config.js'), 'utf8');
  for (const [name, shade] of [['accent', '500'], ['accent-hover', '400'], ['accent-active', '600'], ['text-2', '400'], ['surface-0', '950'], ['surface-2', '900'], ['surface-3', '800']]) {
    const hex = tokens.match(new RegExp(`--color-${name}:\\s*(#[0-9A-F]{6})`, 'i'))[1];
    assert.match(tailwind, new RegExp(`${shade}: "${hex}"`, 'i'), `${name} and Tailwind ${shade} must match`);
  }
});

test('motion: stylesheets and components share one set of timings', () => {
  const path = require('node:path');
  const src = path.join(__dirname, '..', 'src');
  const tokens = fs.readFileSync(path.join(src, 'design-tokens.css'), 'utf8');
  const { DURATION, EASE_OUT } = require('../src/lib/motion.ts');
  for (const [name, seconds] of Object.entries(DURATION)) {
    assert.equal(Number(tokens.match(new RegExp(`--dur-${name}: (\\d+)ms;`))?.[1]), Math.round(seconds * 1000), `--dur-${name}`);
  }
  assert.ok(tokens.includes(`--ease-out: cubic-bezier(${EASE_OUT.join(', ')});`));

  // Loops, the opening brand sequence and stagger delays set their own pace.
  const problems = [];
  for (const file of fs.readdirSync(src).filter((name) => name.endsWith('.css') && name !== 'design-tokens.css')) {
    const css = fs.readFileSync(path.join(src, file), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
    for (const [, selector, body] of css.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
      if (/entrance|brand-(piece|upper|cross|name)/.test(selector)) continue;
      for (const [, property, value] of body.matchAll(/(?:^|[;\s])(transition|animation):\s*([^;]+)/g)) {
        if (/infinite|^none/.test(value) || /architecture-signal/.test(value)) continue;
        const where = `${file} ${selector.trim().split('\n').pop()}: ${property}`;
        for (const part of value.split(/,(?![^(]*\))/)) {
          const first = part.trim().split(/\s+/).find((word) => /^[\d.]+m?s$|^var\(--dur-/.test(word));
          if (first && !first.startsWith('var(') && Number.parseFloat(first) !== 0) problems.push(`${where} uses ${first}`);
          if (/^all\b/.test(part.trim())) problems.push(`${where} animates everything`);
          if (/cubic-bezier|ease-in(?!-out)/.test(part)) problems.push(`${where} has its own curve`);
        }
      }
    }
  }
  assert.deepEqual(problems, []);
});

test('motion: dialogs, menus and tooltips have their own closing animation', () => {
  const path = require('node:path');
  const css = fs.readFileSync(path.join(__dirname, '..', 'src', 'experience.css'), 'utf8');
  const nameFor = (selector) => {
    const rule = [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)].find(([, list, body]) => list.includes(selector) && /animation: [a-z]/.test(body));
    return rule?.[2].match(/animation: ([\w-]+)/)?.[1];
  };
  for (const [part, open] of [['.ui-modal', 'open'], ['.ui-modal-overlay', 'open'], ['.ui-menu', 'open'], ['.ui-tooltip', 'delayed-open']]) {
    const enter = nameFor(`${part}[data-state="${open}"]`);
    const exit = nameFor(`${part}[data-state="closed"]`);
    assert.ok(enter && exit, part);
    assert.notEqual(enter, exit, `${part} would vanish in one frame: Radix skips an exit that reuses the enter keyframes`);
  }
});

test('every page can start loading its own code early, and only its own', () => {
  const { chunksForPath, loadAgentPage, loadAppShell, loadBlueprintPage, loadGalleryPage, loadLoginPage } =
    require('../src/lib/routeChunks.ts');
  const expected = {
    '/': [], '/home': [], '/preview/abc': [], '/login/callback': [], '/not-a-page': [], '/agents': [],
    '/login': [loadLoginPage], '/signin': [loadLoginPage], '/signup': [loadLoginPage], '/auth': [loadLoginPage],
    '/create': [loadAppShell, loadBlueprintPage], '/new': [loadAppShell, loadBlueprintPage],
    '/blueprints/new': [loadAppShell, loadBlueprintPage], '/blueprint/abc': [loadAppShell, loadBlueprintPage],
    '/gallery': [loadAppShell, loadGalleryPage], '/blueprints': [loadAppShell, loadGalleryPage],
    '/agent': [loadAppShell, loadAgentPage], '/agent/abc': [loadAppShell, loadAgentPage],
  };
  for (const [route, loaders] of Object.entries(expected)) assert.deepEqual(chunksForPath(route), loaders, route);
});

test('files are highlighted by extension, with TypeScript for anything unknown', () => {
  const { languageFor } = require('../src/lib/editorLanguage.ts');
  assert.deepEqual(
    ['a.tsx', 'a.ts', 'a.jsx', 'a.js', 'a.json', 'a.html', 'a.css', 'a.SQL', 'README.md', 'Dockerfile', 'constructor'].map(languageFor),
    ['tsx', 'ts', 'jsx', 'js', 'json', 'html', 'css', 'sql', 'tsx', 'tsx', 'tsx'],
  );
});

test('the start-up bundle never reaches the editor, diagram or drawer libraries', () => {
  const nodePath = require('node:path');
  const root = nodePath.resolve(__dirname, '../src');
  const heavy = /^(@codemirror|@uiw|@lezer|@xyflow|mermaid|vaul|@number-flow|@radix-ui|react-resizable-panels)(\/|$)/;
  const seen = new Set();
  const visit = (file, trail) => {
    if (seen.has(file)) return;
    seen.add(file);
    // Only static imports count: import() loads later, and types disappear when built.
    const source = fs.readFileSync(file, 'utf8');
    for (const [, name] of source.matchAll(/(?:^|\n)\s*(?:import|export)(?!\s+type\b)\s(?:[^'"();]*?\sfrom\s+)?['"]([^'"]+)['"]/g)) {
      const next = [...trail, name];
      assert.doesNotMatch(name, heavy, 'start-up now loads ' + next.join(' > '));
      if (!name.startsWith('.') || name.endsWith('.css')) continue;
      const base = nodePath.resolve(nodePath.dirname(file), name);
      const found = [base, base + '.ts', base + '.tsx', nodePath.join(base, 'index.ts')]
        .find((candidate) => fs.existsSync(candidate) && fs.statSync(candidate).isFile());
      if (found) visit(found, next);
    }
  };
  visit(nodePath.join(root, 'main.tsx'), ['main.tsx']);
  assert.ok(seen.size > 20, 'the import walk stopped early');

  // Naming these in the bundler settings drags React into them, so every page downloads them.
  const config = fs.readFileSync(nodePath.resolve(__dirname, '../vite.config.ts'), 'utf8');
  assert.doesNotMatch(config.replace(/\/\/.*/g, ''), /codemirror|xyflow|lezer/);
});

test('stylesheets contain no animation that nothing plays', () => {
  const nodePath = require('node:path');
  const root = nodePath.resolve(__dirname, '../src');
  const read = (pattern) => fs.readdirSync(root, { recursive: true })
    .filter((name) => pattern.test(name)).map((name) => fs.readFileSync(nodePath.join(root, name), 'utf8')).join('\n');
  const css = read(/\.css$/);
  const uses = css.replace(/@keyframes\s+[\w-]+/g, '') + read(/\.tsx?$/);
  const unused = [...css.matchAll(/@keyframes\s+([\w-]+)/g)].map((match) => match[1])
    .filter((name) => !new RegExp('(^|[^\\w-])' + name + '([^\\w-]|$)').test(uses));
  assert.deepEqual(unused, []);
});

test('layouts change only at the shared screen sizes', () => {
  const nodePath = require('node:path');
  const root = nodePath.resolve(__dirname, '../src');
  const steps = [480, 640, 768, 1024, 1280, 1440];
  const stray = [];
  for (const name of fs.readdirSync(root, { recursive: true }).filter((file) => /\.(css|tsx?)$/.test(file))) {
    const source = fs.readFileSync(nodePath.join(root, name), 'utf8');
    const queries = name.endsWith('.css')
      ? source.match(/@media[^{]+/g) || []
      : source.match(/\((?:min|max)-width: \d+px\)/g) || [];
    for (const query of queries)
      for (const [, edge, size] of query.matchAll(/(min|max)-width:\s*(\d+)px/g))
        if (!steps.includes(edge === 'min' ? Number(size) : Number(size) + 1)) stray.push(`${name}: ${query.trim()}`);
  }
  // The header drops the BuildX name on the very smallest phones, where the search button would cover it.
  assert.deepEqual(stray, ['experience.css: @media (max-width: 374px)']);
});

test('Gallery and Login settle into place, and keep still for people who ask for less motion', () => {
  const nodePath = require('node:path');
  const read = (name) => fs.readFileSync(nodePath.resolve(__dirname, '../src/components', name), 'utf8');
  assert.match(read('GalleryPage.tsx'), /<motion\.main[^>]*\{\.\.\.rise\(reducedMotion\)\}/);
  assert.match(read('LoginPage.tsx'), /<motion\.main[\s\S]*?initial=\{reducedMotion \? false : \{ opacity: 0 \}\}/);
  assert.match(read('LoginPage.tsx'), /className="auth-form-card" \{\.\.\.rise\(reducedMotion\)\}/);
});

test('the generating screen counts one item as one', () => {
  const { StreamingView } = require('../src/components/StreamingView.tsx');
  const labels = (count) => {
    const some = (make) => Array.from({ length: count }, (_, i) => make(i));
    const html = renderToStaticMarkup(React.createElement(StreamingView, {
      progress: 40,
      partialBlueprint: {
        schema: some((i) => ({ table: `t${i}`, columns: [] })),
        endpoints: some((i) => ({ method: 'GET', path: `/api/t${i}`, description: '' })),
        screens: some((i) => ({ name: `S${i}`, icon: 'layout', components: '' })),
      },
    }));
    const counts = html.slice(html.indexOf('generation-artifacts'), html.indexOf('generation-preview-grid'));
    return [...counts.matchAll(/<span>([A-Z][a-z]+)<\/span>/g)].map((match) => match[1]);
  };
  assert.deepEqual(labels(1), ['Table', 'Endpoint', 'Screen']);
  assert.deepEqual(labels(2), ['Tables', 'Endpoints', 'Screens']);
});
