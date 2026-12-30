# BuildX — AI App Architect

Turn an app idea into a structured blueprint, an editable full-stack workspace, and reviewable code changes.

BuildX combines product planning with a tool-using engineering agent. Describe an application, choose its stack, inspect the generated specification, and continue working in a browser-based editor with previews and agent-assisted changes.

**Current status:** active development. Builds and local regression tests pass. Live free-tier model reliability and staging integration checks remain release gates; generated output is a candidate to validate, not a guarantee of a working application.

## Features

- **Blueprint Studio:** generate and refine features, database schemas, API endpoints, UI screens, architecture, diagrams, and effort estimates.
- **Stack selection:** Next.js, Express, or Fastify; PostgreSQL, Supabase, or MongoDB; sign-in with email and password, Clerk, or NextAuth.
- **Engineering workspace:** opens on a preview that runs the whole app, with the project-agent chat next to it; file explorer, CodeMirror editor, and a persisted virtual file system. Changes can be tried in the preview and read line by line before they are saved, on phones too.
- **Checked agent changes:** repository inspection, acceptance criteria, scoped patches, a compile check of every change, optional sandbox checks, bounded repair, and a review by a separate model where one is available.
- **Progress and recovery:** streamed status and tool activity, model-attempt telemetry, cancellation, and optional durable jobs that retain checkpoints across interruptions.
- **Project management:** saved blueprints, a gallery that shows what each app looks like, sharing controls, ZIP export, and GitHub OAuth repository export.
- **Accounts:** sign-in with an email address or GitHub, a link by email for a forgotten password, and an account page for the password, the access to GitHub, and deleting everything.
- **Product experience:** dark interface, BX interlock identity, animated loading sequence, and a landing-page product demonstration separate from the real Studio prompt flow.

## Technology

| Layer | Implementation |
| --- | --- |
| Frontend | React 18, TypeScript, Vite, Tailwind CSS, Framer Motion |
| UI and editor | Carbon icons, Radix primitives, CodeMirror 6, Mermaid |
| Client data | TanStack React Query, workspace context, SSE/job clients |
| Backend | Node.js 22, Express, TypeScript, Zod |
| Persistence | PostgreSQL; explicit development-only JSON fallback |
| Authentication | JWT, bcrypt, GitHub OAuth; email through Brevo or Resend |
| AI providers | Google AI Studio, Groq, OpenRouter, prototype-only NVIDIA NIM |
| Agent execution | Tool loop, versioned skills, checkpoint storage, independent review |
| Code verification | Restricted Docker runner with a prebuilt toolchain |
| CI | GitHub Actions builds, lint, tests, queue/recovery checks, and tracked-file guards |

## How the agent works

The default runtime uses one engineering loop for blueprint creation, refinement, and workspace editing. New apps are written [file by file](#how-an-app-is-generated). The older stage orchestrator remains available through `AGENT_RUNTIME=legacy`; it is not the default execution architecture.

```text
Idea or change request
        ↓
Inspect context → Define acceptance criteria → Plan and edit
        ↑                                           ↓
        └──────────── Bounded repair ← Run checks ──┘
                                            ↓
                                  Independent review
                                            ↓
                               Reviewable candidate output
```

The host controls tools and execution limits. Models can inspect files, search, apply checked edits, request validation, and consult a read-only architect. Predefined skills cover repository inspection, safe changes, dependency verification, and independent review.

Key safeguards:

- A request is split into its single wishes first. The review has to quote the line of code for each of them, whether it is new or was there before; a wish without one goes back to the author.
- A question gets an answer, and no file changes.
- Maximum 40 model attempts per run plus 8 for its review, with up to three review repair cycles. A limit of 1,000,000 tokens stops runs that get out of hand; resent context counts towards it.
- For apps that BuildX generated, the agent starts with a map of their structure, reads all files a change touches with one step, and sends all edits with another.
- Source/path validation, protected files, revision-aware changes, and staged output rather than unchecked workspace replacement.
- The review starts with a fresh context, and a model that did not work on the change does it. Its failover stays bounded, and finished changes wait 75 seconds at most for it. If no such model answers, the author looks at its own work once more, also with a fresh context; Gemini 3.5 Flash-Lite does so before any other model is asked, because it leaves things out more often. Code that has not changed since a review is not reviewed again. The message says who reviewed the changes and which objections are left.
- Up to four changes of the author model when one fails or no longer exists; authentication/configuration errors and cancellation do not trigger another provider.
- Every change is compiled before it is handed over, also without a sandbox. Only problems that the change added count.
- Blueprint checks validate the specification contract. They do **not** claim an application build or runtime has passed.
- Code checks run inside the configured Docker sandbox. If Docker is missing or not running, or no toolchain is configured, a check reports **unavailable**: neither passed nor failed.

### How an app is generated

**Generate app code** starts without a model: BuildX writes a complete app from the blueprint (`backend/src/lib/codegen/`), with data types, server routes, sign-in, input checks, storage, a design kit, and a simple version of every page. This app compiles. Models then replace parts of it: the types with their computed fields, the look and the menu, the pages, and the server functions that do more than store and find rows.

- Up to three requests run at the same time, each for up to three files.
- Every file is compiled inside the app when it arrives. If it has errors, the model gets them back and corrects the file, twice at most. After that, the simple version stays.
- Every finished file is saved at once. After a stop or a failure, the next run writes only what is missing. Files that were edited in the meantime are never overwritten; the new version waits for a review.
- Projects from older versions of BuildX can be rebuilt the same way, as one change that waits for a review.

The compiler needs no installed packages. The type definitions that it knows are in `typeLibrary.json`, which `backend/sandbox/type-library.cjs` creates.

### How the preview works

The preview runs the project's own files in a locked frame of the browser (`frontend/src/components/preview/frame/`): pages, styles, and server code. Nothing is installed.

- The rows of `backend/examples.json` fill the app, and an example person is signed in. What people add lasts until the preview is reloaded. The app itself does not use that file.
- React, React Router, Tailwind CSS, and other common libraries are copies that come with BuildX (`frontend/scripts/sync-preview-runtime.mjs`). Icons and all other libraries come from public addresses, mostly `esm.sh`.
- Without server code that it can run, the preview uses a server that is made from the blueprint. Visitors of a shared project get that one, too, unless BuildX wrote all of the project's server code.

The pictures in the gallery are not screenshots. `backend/src/lib/codegen/cover.ts` works out from the blueprint what the start page of an app shows: its menu, its example rows, and its colors. The browser draws that small.

### Sign-in of generated apps

| Choice | What the app gets |
| --- | --- |
| Email and password | Its own accounts, with hashed passwords and signed tokens |
| Clerk | Clerk's pages and token checks. They need the two keys of a Clerk application |
| NextAuth | Accounts through NextAuth, with Next.js only. With another framework, the app gets its own accounts |

An app in which nothing needs an account, such as a game, has no sign-in at all. Where people see what others wrote, such as reviews, everyone has a name, and email addresses stay private.

When enabled, PostgreSQL-backed jobs add admission limits, workspace locking, checkpoints, cancellation, scheduled retries for provider-capacity failures, and recoverable candidate results.

## Model routing

The default configuration is `AGENT_MODEL_PROFILE=baseline`.

| Role | Default route |
| --- | --- |
| New apps | Gemini 4 Hydrogen, then Gemini Helium and other free models (`CODE_GENERATION` in `router.ts`) |
| Automatic author of changes | Gemini 4 Hydrogen |
| Author fallback | Gemini 3.5 Flash-Lite, then other free models |
| Independent review | A different eligible model, normally Gemma 4 31B |
| Additional independent-review option | Groq GPT-OSS 120B when earlier author participation excludes the Gemini choices |
| Explicit model selection | Preserved; does not automatically become a specialist task route |

Configure Google AI Studio for the default route and Groq for the optional GPT-OSS route. Verify that the provider accounts remain on their intended free plans. Free quotas can produce rate limits and outages; the harness handles failure without treating it as a successful result.

### Experimental free specialists

`AGENT_MODEL_PROFILE=free-specialists` is an **opt-in evaluation profile**, not the release default:

| Task | Candidate |
| --- | --- |
| Changes and app code | Flint v1.1 free |
| Blueprint author / coding reviewer, with development prototype opt-in | Nemotron 3.5 Super VL free |
| Read-only architect, with development prototype opt-in | Nemotron Ultra free |

Without prototype opt-in, blueprint authorship and review retain eligible baseline routes. NVIDIA hosted routes require `AGENT_ALLOW_PROTOTYPE_MODELS=true` and are blocked when `NODE_ENV=production`, including NVIDIA free variants on OpenRouter.

OpenRouter calls require explicit `:free` models, current zero pricing, supported capabilities, and available free quota. Requests enforce zero-price provider limits; there is no implicit paid OpenRouter fallback. A run allows at most six specialist attempts, including failures and review, with the consumed budget persisted before dispatch.

These candidates have not passed the application-quality gate. OpenRouter changes its free models often: the list in `backend/src/lib/llm/specialists.ts` is from December 2026, and before each call BuildX checks that the model is still free. Some providers of free models use what they receive for training, so evaluate them with public or synthetic projects.

## Accounts and privacy

- **Sessions:** a new password ends every other sign-in, also on other devices. A link for a new password works once and for one hour. It needs a [mail service](#optional-email); without one, the page says so and offers GitHub.
- **GitHub:** signing in only asks for the email address. Access to repositories is asked for at the first export, since GitHub has no smaller permission that could create a private repository. People can take it back on their account page, which also ends it at GitHub.
- **Deleting an account** removes its projects, their files, versions and chats, and what runs for them, at once. BuildX keeps no copy. Backups of the database are up to its host.
- **Limits:** a request may have 1 MB, and 10 MB when somebody who is signed in saves files. Sign-in, links for a new password and changes to an account are limited in number, too.
- **Privacy page:** `/privacy` (`frontend/src/components/PrivacyPage.tsx`) says in plain words what is stored and who gets to see it. It describes this code with its default services. It names nachiket7-dev on GitHub as the contact; whoever runs a copy has to name who is responsible there and how to reach them. The page has to change together with the code. It is not a legal document.
- **Terms of the AI services:** free plans may use what they receive to improve their products. [Google's terms](https://ai.google.dev/gemini-api/terms) allow apps for people in the European Economic Area, Switzerland and the United Kingdom only on a paid plan.

## Local setup

### Desktop app

BuildX also includes a small Electron wrapper for macOS and Windows. It opens the
existing website and requires internet access. Run `npm run dev`, then
`npm run desktop:dev` in another terminal. The landing page's **Download Desktop**
button offers installers once a desktop GitHub release is published.

See [desktop/README.md](desktop/README.md) for packaging, signing, release setup,
and a short explanation for a viva.

### Prerequisites

- Node.js 22 and npm.
- PostgreSQL for normal persistence and durable jobs.
- A Google AI Studio API key for the default model route; a Groq key for optional selection/review fallback.
- Docker for generated-code verification. Blueprint contract checks do not require Docker.

### Install

```sh
git clone https://github.com/nachiket7-dev/BuildX.git
cd BuildX
npm ci
cp backend/.env.example backend/.env
cp frontend/.env.example frontend/.env
```

Set these values in `backend/.env` using your own credentials:

| Variable | Purpose |
| --- | --- |
| `DATABASE_URL` | PostgreSQL connection string |
| `JWT_SECRET` | Strong randomly generated signing secret |
| `GEMINI_API_KEY` | Default Gemini author/reviewer routes |
| `GROQ_API_KEY` | Optional GPT-OSS selection and review route |
| `ALLOWED_ORIGINS` | Comma-separated frontend origins; locally `http://localhost:5173`. Production also permits the shipped `https://my-buildx.vercel.app` website used by Electron. |
| `AGENT_MODEL_PROFILE` | Keep `baseline` for the current default behavior |
| `AGENT_ALLOW_PROTOTYPE_MODELS` | Keep `false` unless evaluating prototype endpoints locally |

For specialist evaluation, add `OPENROUTER_API_KEY`; `OPEN_ROUTER_API_KEY` is also accepted. `NVIDIA_API_KEY` is needed only for direct NIM prototype evaluation. GitHub login/export additionally requires `GITHUB_CLIENT_ID`, `GITHUB_CLIENT_SECRET`, and matching `VITE_GITHUB_CLIENT_ID` in the frontend configuration. The callback URL of the GitHub OAuth App ends in `/login/callback`.

Keep `VITE_API_URL` empty locally so Vite proxies `/api` to port 3001. For a separately hosted frontend, set it to the deployed backend URL. Never place provider keys in `VITE_*` variables or commit `.env` files.

The optional `ALLOW_DB_FALLBACK=true` JSON store is for local development only; durable jobs require PostgreSQL.

### Start the application

```sh
npm run dev
```

Frontend: `http://localhost:5173` · API: `http://localhost:3001` · Health: `http://localhost:3001/health`

### Optional email

For links to a new password, set the key of one mail service and the address to send from in `backend/.env`:

| Variable | Purpose |
| --- | --- |
| `BREVO_API_KEY` or `RESEND_API_KEY` | Key of the mail service. Brevo works with one confirmed sender address, Resend needs a domain of your own |
| `MAIL_FROM` | The sender, such as `BuildX <hello@example.com>` |
| `BUILDX_APP_URL` | Address of the website, for the links in the mails |

Both are used through their web address, because hosts such as Render block the ports of mail servers on free plans. The server says at its start whether email is set up.

### Enable code verification

```sh
docker build -t buildx-checks:local backend/sandbox
```

Set `AGENT_SANDBOX_IMAGE=buildx-checks:local` in `backend/.env`, keep Docker running, and restart the backend. The runner uses an ephemeral workspace, restricted resources, and a prebuilt dependency set; the running agent cannot install arbitrary packages or access the network. Custom dependencies require a matching provisioned image. See `backend/sandbox/Dockerfile` for the verification toolchain.

### Optional durable worker

For local queue testing, set `AGENT_QUEUE_ENABLED=true` in the API/worker environment and `VITE_AGENT_QUEUE_ENABLED=true` in the frontend environment. Both backend processes must use the same PostgreSQL database and provider/sandbox configuration.

Start the worker before submitting queued jobs, then restart the API and frontend with their queue flags:

```sh
npm run build --workspace=backend
npm run worker --workspace=backend
```

The worker runs in a separate terminal/process. Keep queue flags disabled in deployed environments until staging verification has been completed.

## Validation

From the repository root:

```sh
npm run build
npm run lint
npm test --workspace=backend
npm test --workspace=frontend
npm run test:e2e
```

The browser tests (`test:e2e`) use the build of the backend, and Chrome or Brave on this computer.

Latest local check, **30 December 2026**: backend and frontend builds passed; **247 backend tests**, **107 frontend tests**, and **26 browser tests** passed. The frontend build reports large-chunk warnings. Test counts are a dated snapshot, not a live CI status.

Additional suites cover HTTP behavior, Docker checks, generated stack combinations, database persistence, identity flows, durable queues, and recovery drills (see `backend/test/`). `test:queue` also checks the lists, accounts and deletions with a real PostgreSQL, and `test:queue-engine` the code checks with a real Docker. Do not point disposable integration tests at a real application database.

Model evaluation lists tasks without making API calls by default:

```sh
npm run evaluate --workspace=backend -- --suite screening --limit 1
```

Live evaluation requires `--live`, verified prices, and an explicit free-only or spending policy. Protocol/tool-call success alone does not establish end-to-end task quality.

GitHub's **Release checks** workflow runs application checks and a separate disposable PostgreSQL/Docker recovery suite. Pushing source for review is separate from promoting a deployment.

## Repository layout

```text
backend/
  src/
    app.ts                  Express middleware and routes
    agent-worker.ts         Durable-job worker entry point
    agent-maintenance.ts    Retention and worker-health commands
    lib/agent/              Tool loop, skills, validation, sandbox, queue, checkpoints
    lib/llm/                Provider adapters, routing, eligibility and retry policy
    lib/codegen/            Generated-code workflows
    routes/                 Auth, blueprints, workspace and job endpoints
  evaluation/               Synthetic tasks and bounded live evaluation
  sandbox/                  Pinned Docker verification toolchain
  test/                     Integration and operational tests
frontend/
  src/
    brand/                  Shared BX identity assets
    components/             Landing, Studio, blueprint inspector, editor and agent UI
    context/                Virtual-file-system state
    hooks/                  Blueprint, generation, refinement and model flows
    lib/                    API and durable-job clients
  test/                     Frontend regression and workspace checks
e2e/                        Browser tests with a scripted AI model
.github/workflows/          Release checks
```

## Release scope and limitations

The current source is suitable for a reviewable GitHub checkpoint. It is not yet a verified replacement for a live production deployment:

- No tested free-tier route has completed the documented live end-to-end engineering fixture reliably enough for promotion.
- Deployed browser → API → worker → provider → sandbox validation, quota/load checks, and rollback rehearsal remain staging gates.
- Real Clerk tenant flows, GitHub OAuth/export, the delivery of mails, and generated-app external NextAuth sign-in need their account-backed checks; local Credentials tests do not cover external providers.
- MongoDB 7 persistence was tested locally; MongoDB 8 needs a compatible test host.
- The local Docker runner is a verification baseline, not a hardened public multi-tenant execution service.
