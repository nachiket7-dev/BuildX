import { Router, Request, Response } from 'express';
import rateLimit from 'express-rate-limit';
import {
  createUser,
  getUserByEmail,
  getUserById,
  listBlueprints,
  renameBlueprint,
  getUserByGithubId,
  hasPassword,
  noPassword,
  updateUser,
  getChatMessages,
  getBlueprintOwnedByUser,
  type UserRow,
} from '../lib/db';
import { accountOf, emailOf, hashPassword, isNewPassword, isPasswordOf, PASSWORD_RULE } from '../lib/accounts';
import { generateToken, recheckSignIns, requireAuth } from '../lib/auth';
import { githubAccountOf, GithubError } from '../lib/github';
import { pageOf } from '../lib/paging';
import { removeProject } from '../lib/removal';

const router = Router();

const authLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 30,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Too many attempts. Try again in a few minutes.' },
});

const EMAIL_TAKEN = 'There is already an account with this email address. Sign in instead.';

/** What somebody gets who has just signed in. */
const signedIn = (user: UserRow, viaGithub = false) => ({
  success: true,
  token: generateToken({ userId: user.id, email: user.email, version: user.sessionVersion, viaGithub }),
  user: accountOf(user),
});

// ─────────────────────────────────────────────────────────────
// POST /api/auth/signup
// Body: { name, email, password }
// Returns: { success, token, user }
// ─────────────────────────────────────────────────────────────
router.post('/signup', authLimiter, async (req: Request, res: Response): Promise<void> => {
  const { name, password } = req.body;
  const email = emailOf(req.body.email);
  if (typeof name !== 'string' || name.trim().length < 2 || name.trim().length > 100) {
    res.status(400).json({ error: 'Enter your name, with 2 to 100 characters.' });
    return;
  }
  if (!email) {
    res.status(400).json({ error: 'Enter a valid email address.' });
    return;
  }
  if (!isNewPassword(password)) {
    res.status(400).json({ error: PASSWORD_RULE });
    return;
  }

  try {
    if (await getUserByEmail(email)) {
      res.status(409).json({ error: EMAIL_TAKEN });
      return;
    }
    const user = await getUserById(await createUser(name.trim(), email, await hashPassword(password)));
    if (!user) throw new Error('The new account could not be read');
    console.log(`[Auth] New account ${user.id}`);
    res.status(201).json(signedIn(user));
  } catch (err) {
    if ((err as { code?: string }).code === '23505') {
      res.status(409).json({ error: EMAIL_TAKEN });
      return;
    }
    console.error('[Auth] Signup error:', (err as Error).message);
    res.status(500).json({ error: 'Your account could not be created. Try again in a moment.' });
  }
});

// ─────────────────────────────────────────────────────────────
// POST /api/auth/login
// Body: { email, password }
// Returns: { success, token, user }
// ─────────────────────────────────────────────────────────────
router.post('/login', authLimiter, async (req: Request, res: Response): Promise<void> => {
  const email = emailOf(req.body.email);
  const { password } = req.body;
  if (!email || typeof password !== 'string' || !password) {
    res.status(400).json({ error: 'Enter your email address and your password.' });
    return;
  }

  try {
    const user = await getUserByEmail(email);
    if (!user || !await isPasswordOf(user, password)) {
      res.status(401).json({ error: 'The email address or the password is not right. If you joined with GitHub, continue with GitHub.' });
      return;
    }
    console.log(`[Auth] Sign-in of ${user.id}`);
    res.json(signedIn(user));
  } catch (err) {
    console.error('[Auth] Login error:', (err as Error).message);
    res.status(500).json({ error: 'You could not be signed in. Try again in a moment.' });
  }
});

// ─────────────────────────────────────────────────────────────
// GET /api/auth/me
// Headers: Authorization: Bearer <token>
// Returns: { success, user, confirmed }: whether they came from GitHub a moment ago
// ─────────────────────────────────────────────────────────────
router.get('/me', requireAuth, async (req: Request, res: Response): Promise<void> => {
  try {
    const user = await getUserById(req.user!.userId);
    if (!user) {
      res.status(401).json({ error: 'This account does not exist any more.' });
      return;
    }
    res.json({ success: true, user: accountOf(user), confirmed: Boolean(req.user!.freshFromGithub) });
  } catch (err) {
    console.error('[Auth] /me error:', (err as Error).message);
    res.status(500).json({ error: 'Your account could not be loaded. Try again in a moment.' });
  }
});

// ─────────────────────────────────────────────────────────────
// GET /api/auth/my-blueprints
// Headers: Authorization: Bearer <token>
// Query: ?page=0 for the newest projects, and so on
// Returns: { success, data: BlueprintListItem[], more: boolean }
// ─────────────────────────────────────────────────────────────
router.get('/my-blueprints', requireAuth, async (req: Request, res: Response): Promise<void> => {
  try {
    const { items, more } = await listBlueprints(req.user!.userId, pageOf(req));
    res.json({ success: true, data: items, more });
  } catch (err) {
    console.error('[Auth] my-blueprints error:', (err as Error).message);
    res.status(500).json({ error: 'Failed to load blueprints' });
  }
});

// ─────────────────────────────────────────────────────────────
// GET /api/auth/chat/:id
// Headers: Authorization: Bearer <token>
// Returns: { success, data: ChatMessageRow[] }
// ─────────────────────────────────────────────────────────────
router.get('/chat/:id', requireAuth, async (req: Request, res: Response): Promise<void> => {
  try {
    const owned = await getBlueprintOwnedByUser(req.params.id, req.user!.userId);
    if (!owned) {
      res.status(404).json({ error: 'Blueprint not found or not owned by you' });
      return;
    }
    const messages = await getChatMessages(req.params.id, req.user!.userId);
    res.json({ success: true, data: messages });
  } catch (err) {
    console.error('[Auth] chat history error:', (err as Error).message);
    res.status(500).json({ error: 'Failed to load chat history' });
  }
});

// ─────────────────────────────────────────────────────────────
// PATCH /api/auth/blueprint/:id/rename
// Body: { title: string }
// ─────────────────────────────────────────────────────────────
router.patch('/blueprint/:id/rename', requireAuth, async (req: Request, res: Response): Promise<void> => {
  const { id } = req.params;
  if (!id || id.length < 6 || id.length > 16) {
    res.status(400).json({ error: 'Invalid blueprint ID' });
    return;
  }
  const { title } = req.body;
  if (!title || typeof title !== 'string' || title.trim().length < 1 || title.trim().length > 200) {
    res.status(400).json({ error: 'Title must be between 1 and 200 characters' });
    return;
  }
  try {
    const ok = await renameBlueprint(req.params.id, req.user!.userId, title.trim());
    if (!ok) {
      res.status(404).json({ error: 'Blueprint not found or not owned by you' });
      return;
    }
    res.json({ success: true });
  } catch (err) {
    console.error('[Auth] rename error:', (err as Error).message);
    res.status(500).json({ error: 'Failed to rename blueprint' });
  }
});

// ─────────────────────────────────────────────────────────────
// DELETE /api/auth/blueprint/:id
// ─────────────────────────────────────────────────────────────
router.delete('/blueprint/:id', requireAuth, async (req: Request, res: Response): Promise<void> => {
  try {
    const ok = await removeProject(req.params.id, req.user!.userId);
    if (!ok) {
      res.status(404).json({ error: 'Blueprint not found or not owned by you' });
      return;
    }
    res.status(204).send();
  } catch (err) {
    console.error('[Auth] delete error:', (err as Error).message);
    res.status(500).json({ error: 'Failed to delete blueprint' });
  }
});

/** Tells why something with GitHub did not work. Only a GithubError has words for the person. */
function githubFailed(res: Response, err: unknown, otherwise: string): void {
  if (err instanceof GithubError) {
    res.status(err.status).json({ error: err.message });
    return;
  }
  console.error('[Auth] GitHub error:', (err as Error).message);
  res.status(500).json({ error: otherwise });
}

// ─────────────────────────────────────────────────────────────
// POST /api/auth/github/callback
// Body: { code, redirect_uri }
// Returns: { success, token, user, passwordRemoved }
// Signs somebody in, and never keeps GitHub's key: signing in needs no access to repositories.
// ─────────────────────────────────────────────────────────────
router.post('/github/callback', authLimiter, async (req: Request, res: Response): Promise<void> => {
  const { code, redirect_uri } = req.body;
  if (!code || typeof code !== 'string') {
    res.status(400).json({ error: 'GitHub did not send a code to sign in with. Please start again.' });
    return;
  }

  try {
    const github = await githubAccountOf(code, redirect_uri);
    const [email] = github.emails;
    if (!email) {
      res.status(400).json({ error: 'Your GitHub account has no confirmed email address. Confirm one at GitHub, then try again.' });
      return;
    }

    let user = await getUserByGithubId(github.id);
    let passwordRemoved = false;
    if (!user) {
      const existing = await getUserByEmail(email);
      if (existing?.githubId) {
        res.status(409).json({ error: 'Your BuildX account is connected to another GitHub account. Use that one, or sign in with your password.' });
        return;
      }
      if (!existing) {
        user = await getUserById(await createUser(github.name, email, null, github.id));
        console.log(`[Auth] New account ${user?.id} through GitHub`);
      } else if (existing.emailVerified) {
        user = await updateUser(existing.id, { githubId: github.id });
      } else {
        // Anybody can sign up with somebody else's address. Now that GitHub says whose it is, the
        // password and the sign-ins from before must not open this person's account any more.
        passwordRemoved = hasPassword(existing);
        user = await updateUser(existing.id, { githubId: github.id, githubToken: null, emailVerified: true, password: noPassword() }, { endSessions: true });
        recheckSignIns(existing.id);
      }
    }
    if (!user) throw new Error('The account could not be read after signing in');

    console.log(`[Auth] Sign-in of ${user.id} through GitHub`);
    res.json({ ...signedIn(user, true), passwordRemoved });
  } catch (err) {
    githubFailed(res, err, 'You could not be signed in with GitHub. Try again in a moment.');
  }
});

// ─────────────────────────────────────────────────────────────
// POST /api/auth/github/link
// Headers: Authorization: Bearer <token>
// Body: { code, redirect_uri, confirm? }
// Returns: { success, user, token? }
// Connects a GitHub account to the person who is signed in, and keeps GitHub's key if it opens their
// repositories. With `confirm`, it only checks that they are the person of the connected account.
// ─────────────────────────────────────────────────────────────
router.post('/github/link', authLimiter, requireAuth, async (req: Request, res: Response): Promise<void> => {
  const { code, redirect_uri, confirm } = req.body;
  if (!code || typeof code !== 'string') {
    res.status(400).json({ error: 'GitHub did not send a code to sign in with. Please start again.' });
    return;
  }

  try {
    const github = await githubAccountOf(code, redirect_uri);
    const before = await getUserById(req.user!.userId);
    const isSame = before?.githubId === github.id;
    if (confirm && !isSame) {
      res.status(409).json({ error: 'That is not the GitHub account that is connected here. Sign in to GitHub with the connected one, then try again.' });
      return;
    }
    const other = await getUserByGithubId(github.id);
    if (other && other.id !== req.user!.userId) {
      res.status(409).json({ error: 'This GitHub account is already connected to another BuildX account.' });
      return;
    }

    const user = before && await updateUser(before.id, {
      githubId: github.id,
      // A key of the account that was connected before does not fit the new one.
      ...(github.repositories ? { githubToken: github.token } : !isSame && { githubToken: null }),
      ...(github.emails.includes(before.email) && { emailVerified: true }),
    });
    if (!user) throw new Error('The account could not be changed');

    console.log(`[Auth] GitHub connected to ${user.id}${github.repositories ? ', with repositories' : ''}`);
    // Only the account that was connected before proves who this is.
    res.json(isSame ? signedIn(user, true) : { success: true, user: accountOf(user) });
  } catch (err) {
    githubFailed(res, err, 'GitHub could not be connected. Try again in a moment.');
  }
});

export default router;
