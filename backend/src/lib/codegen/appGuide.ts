import { FORMAT_SIGNATURES, hookSignatures, KIT_SIGNATURES, LOOK_CLASSES } from './kit';
import { PEOPLE_PATH } from './serverFiles';

/** Files that every generated app has, and no other project. */
const ALWAYS = ['backend/src/contract.ts', 'frontend/src/lib/types.ts', 'frontend/src/components/ui.tsx'];

const COMPONENTS = 'frontend/src/components/';
const NEXTAUTH_PATH = 'frontend/src/app/api/auth/[...nextauth]/route.ts';

/** How people sign in to an app, or an empty text if they do not. */
function signInGuide(files: Record<string, string>): string {
  if (!(`${COMPONENTS}SignInForm.tsx` in files)) return '';
  const way = NEXTAUTH_PATH in files
    ? `NextAuth does it. Its providers are in \`${NEXTAUTH_PATH}\`, and \`frontend/src/proxy.ts\` tells the server who is signed in. The server keeps the emails and passwords.`
    : /@clerk\/react/.test(files['frontend/src/lib/session.ts'] ?? '')
      ? `Clerk does it, with the package \`@clerk/react\` in the website and \`@clerk/backend\` on the server. \`${COMPONENTS}Accounts.tsx\` sets it up.`
      : 'the server keeps the accounts, with email and password.';
  return `- Signing in: ${way} The form is \`${COMPONENTS}SignInForm.tsx\`. \`useSignedIn()\` from \`frontend/src/lib/session.ts\` says whether someone is signed in, or null while that is unknown.`
    + (`${COMPONENTS}SignInLink.tsx` in files ? ` \`<SignInLink>\` leads to the form and back again.` : '');
}

/**
 * How a generated app is put together, for whoever changes it later: the AI in the chat, and the
 * tools that read AGENTS.md. Null for other projects.
 */
export function appGuide(files: Record<string, string>): string | null {
  const has = (path: string) => path in files;
  if (!ALWAYS.every(has)) return null;
  const tables = has('backend/src/runtime/tables.ts');
  const pages = has('frontend/src/app/layout.tsx')
    ? '- `frontend/src/components/screens/`: the pages. The files in `frontend/src/app/` only give them their addresses'
    : '- `frontend/src/pages/`: the pages. `frontend/src/App.tsx` gives them their addresses';
  return [
    '- `backend/src/contract.ts`: the types of everything that app and server exchange. `frontend/src/lib/types.ts` is a copy of it, so both change together.'
      + (tables ? ' A column that is stored is a required field of its row type, with `| null` if it can be empty. Optional fields are worked out for an answer and never stored.' : ''),
    ...(tables ? [`- \`backend/src/runtime/tables.ts\`: the stored columns of every table, their values in new rows, and \`CHOICES\`, the order in which a list is sorted by a column such as low, medium, high. A new column needs no migration: \`${has('backend/schema.js') ? 'backend/schema.js' : 'backend/schema.sql'}\` and \`backend/migrations/\` only describe the data.`] : []),
    '- `backend/src/services/`: a file for each resource, with a function for each address that checks the input with Zod and whom the data belongs to. `backend/src/routes/` says which address calls which function.'
      + (has('backend/src/runtime/auth.ts') ? ` The person who is signed in is \`user\`, which has only an \`id\`${has(PEOPLE_PATH) ? '; `personOf(user.id)` from `backend/src/runtime/people.ts` has the rest' : ''}. Nobody gets the email address or other contact details of others.` : ' This app has no accounts, so nobody signs in to it.'),
    '- `frontend/src/lib/api.ts`: a function for each address of the server. Pages load data with `useLoad` and send something with `useAction` from `frontend/src/lib/hooks.ts`. `frontend/src/lib/format.ts` turns dates, numbers and stored values into text.',
    `${pages}, and \`frontend/src/lib/navigation.ts\` is the menu. They are made of the components in \`frontend/src/components/ui.tsx\`.`,
    ...[signInGuide(files)].filter(Boolean),
    ...(has('frontend/src/lib/cart.ts') ? [`- \`frontend/src/lib/cart.ts\`: the cart in the browser, with \`useCart()\` and \`useCartItems()\`. \`<AddToCart>\` is its button. The server works out the prices and the state of an order itself.`] : []),
    '- `backend/examples.json`, if there is one: rows for the preview in BuildX. The app itself does not use them.',
    ...(tables ? ['- A new column goes into `contract.ts` and `types.ts` (the row and its `...Input`), `tables.ts` (with its `CHOICES` if it has some), the input check in the service, `examples.json`, and the pages that show it or ask for it.'] : []),
  ].join('\n');
}

/** The functions that this app has. It can be older than the newest of them. */
function formatSignatures(files: Record<string, string>): string {
  const own = files['frontend/src/lib/format.ts'];
  return FORMAT_SIGNATURES.split('\n').filter((line) => !own || own.includes(/^\w+/.exec(line)![0])).join('\n');
}

/** What its pages are made of, so that the AI in the chat can change them without reading those files. */
export const partsGuide = (files: Record<string, string>): string => `Components in frontend/src/components/ui.tsx:
${KIT_SIGNATURES}

Hooks in frontend/src/lib/hooks.ts:
${hookSignatures(/interface SharedState\b/.test(files['frontend/src/lib/types.ts'] ?? ''))}

Functions in frontend/src/lib/format.ts:
${formatSignatures(files)}

${LOOK_CLASSES} Icons come from lucide-react, with the ending Icon (MapPinIcon).`;
