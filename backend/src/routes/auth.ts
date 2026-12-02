import { Router, Request, Response } from 'express';
import bcrypt from 'bcryptjs';
import rateLimit from 'express-rate-limit';
import {
  createUser,
  getUserByEmail,
  getUserById,
  listUserBlueprints,
  renameBlueprint,
  deleteBlueprint,
  getUserByGithubId,
  createGithubUser,
  linkUserGithub,
  getChatMessages,
  getBlueprintOwnedByUser,
} from '../lib/db';
import { generateToken, requireAuth } from '../lib/auth';

const router = Router();

const authLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 30,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Too many authentication attempts. Please try again later.' },
});

function fetchWithTimeout(url: string, options: RequestInit = {}, timeoutMs = 15000): Promise<globalThis.Response> {
  const controller = new AbortController();
  const id = setTimeout(() => controller.abort(), timeoutMs);
  return fetch(url, {
    ...options,
    signal: controller.signal as any,
  }).finally(() => clearTimeout(id));
}

const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

class GithubOAuthError extends Error {
  constructor(message: string, readonly status: number) {
    super(message);
  }
}

function getAllowedOAuthOrigins(): Set<string> {
  const raw = [
    ...(process.env.ALLOWED_ORIGINS || 'http://localhost:5173').split(','),
    process.env.FRONTEND_URL || '',
    process.env.NODE_ENV === 'production' ? 'https://my-buildx.vercel.app' : '',
  ];
  return new Set(raw.map((o) => o.trim().replace(/\/+$/, '')).filter(Boolean));
}

function validateOAuthRedirectUri(redirectUri: unknown): string | undefined {
  if (redirectUri === undefined || redirectUri === null || redirectUri === '') return undefined;
  if (typeof redirectUri !== 'string' || redirectUri.length > 500) {
    throw new GithubOAuthError('Invalid OAuth redirect_uri', 400);
  }
  let parsed: URL;
  try {
    parsed = new URL(redirectUri);
  } catch {
    throw new GithubOAuthError('Invalid OAuth redirect_uri', 400);
  }
  const origin = parsed.origin.replace(/\/+$/, '');
  const isDevLocalhost =
    process.env.NODE_ENV !== 'production' &&
    parsed.protocol === 'http:' &&
    (parsed.hostname === 'localhost' || parsed.hostname === '127.0.0.1');
  if (parsed.pathname !== '/login/callback' || (!isDevLocalhost && !getAllowedOAuthOrigins().has(origin))) {
    throw new GithubOAuthError('Invalid OAuth redirect_uri', 400);
  }
  return redirectUri;
}

async function exchangeGithubOAuthCode(
  code: string,
  redirectUri: unknown
): Promise<{ accessToken: string; userData: { id: number; login: string; name?: string; email?: string | null } }> {
  const validRedirectUri = validateOAuthRedirectUri(redirectUri);

  const clientId = process.env.GITHUB_CLIENT_ID;
  const clientSecret = process.env.GITHUB_CLIENT_SECRET;
  if (!clientId || !clientSecret) {
    console.error('[Auth] GitHub OAuth credentials not configured on backend');
    throw new GithubOAuthError('GitHub OAuth is not configured on the server', 500);
  }
  const tokenBody: Record<string, string> = {
    client_id: clientId,
    client_secret: clientSecret,
    code,
  };
  if (validRedirectUri) {
    tokenBody.redirect_uri = validRedirectUri;
  }

  const tokenRes = await fetchWithTimeout('https://github.com/login/oauth/access_token', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'Accept': 'application/json',
    },
    body: JSON.stringify(tokenBody),
  });

  if (!tokenRes.ok) {
    throw new GithubOAuthError(
      `GitHub token exchange failed: ${tokenRes.statusText}`,
      tokenRes.status >= 400 && tokenRes.status < 500 ? 400 : 502
    );
  }

  const tokenData = await tokenRes.json() as { access_token?: string; error?: string; error_description?: string };
  if (tokenData.error || !tokenData.access_token) {
    throw new GithubOAuthError(
      tokenData.error_description || tokenData.error || 'Failed to obtain access token',
      400
    );
  }

  const accessToken = tokenData.access_token;
  const userRes = await fetchWithTimeout('https://api.github.com/user', {
    headers: {
      'Authorization': `Bearer ${accessToken}`,
      'User-Agent': 'BuildX-App',
    },
  });

  if (!userRes.ok) {
    throw new GithubOAuthError(
      `GitHub user fetch failed: ${userRes.statusText}`,
      userRes.status === 401 ? 401 : 502
    );
  }

  const userData = await userRes.json() as { id: number; login: string; name?: string; email?: string | null };
  return { accessToken, userData };
}

// ─────────────────────────────────────────────────────────────
// POST /api/auth/signup
// Body: { name, email, password }
// Returns: { success, token, user: { id, name, email } }
// ─────────────────────────────────────────────────────────────
router.post('/signup', authLimiter, async (req: Request, res: Response): Promise<void> => {
  const { name, email, password } = req.body;

  // Validate
  if (!name || typeof name !== 'string' || name.trim().length < 2 || name.trim().length > 100) {
    res.status(400).json({ error: 'Name must be between 2 and 100 characters' });
    return;
  }
  if (!email || typeof email !== 'string' || email.trim().length > 254 || !EMAIL_REGEX.test(email.trim())) {
    res.status(400).json({ error: 'Valid email is required' });
    return;
  }
  if (!password || typeof password !== 'string' || password.length < 6 || password.length > 128) {
    res.status(400).json({ error: 'Password must be between 6 and 128 characters' });
    return;
  }

  try {
    // Check if email already exists inside the guarded block so database
    // outages are converted into a controlled response.
    const existing = await getUserByEmail(email.toLowerCase().trim());
    if (existing) {
      res.status(409).json({ error: 'An account with this email already exists' });
      return;
    }

    const hashedPassword = await bcrypt.hash(password, 10);
    const id = await createUser(name.trim(), email.toLowerCase().trim(), hashedPassword);

    const token = generateToken({ userId: id, email: email.toLowerCase().trim() });

    console.log(`[Auth] New user: ${name.trim()} (${email.toLowerCase().trim()})`);
    res.status(201).json({
      success: true,
      token,
      user: { id, name: name.trim(), email: email.toLowerCase().trim() },
    });
  } catch (err) {
    const pgErr = err as { code?: string };
    if (pgErr.code === '23505') {
      res.status(409).json({ error: 'An account with this email already exists' });
      return;
    }
    console.error('[Auth] Signup error:', (err as Error).message);
    res.status(500).json({ error: 'Failed to create account' });
  }
});

// ─────────────────────────────────────────────────────────────
// POST /api/auth/login
// Body: { email, password }
// Returns: { success, token, user: { id, name, email } }
// ─────────────────────────────────────────────────────────────
router.post('/login', authLimiter, async (req: Request, res: Response): Promise<void> => {
  const { email, password } = req.body;

  if (
    typeof email !== 'string' ||
    typeof password !== 'string' ||
    !email.trim() ||
    email.length > 254 ||
    !password ||
    password.length > 128
  ) {
    res.status(400).json({ error: 'Valid email and password are required' });
    return;
  }

  try {
    const user = await getUserByEmail(email.toLowerCase().trim());
    if (!user) {
      res.status(401).json({ error: 'Invalid email or password' });
      return;
    }

    const match = await bcrypt.compare(password, user.password);
    if (!match) {
      res.status(401).json({ error: 'Invalid email or password' });
      return;
    }

    const token = generateToken({ userId: user.id, email: user.email });

    console.log(`[Auth] Login: ${user.name} (${user.email})`);
    res.json({
      success: true,
      token,
      user: { id: user.id, name: user.name, email: user.email },
    });
  } catch (err) {
    console.error('[Auth] Login error:', (err as Error).message);
    res.status(500).json({ error: 'Login failed' });
  }
});

// ─────────────────────────────────────────────────────────────
// GET /api/auth/me
// Headers: Authorization: Bearer <token>
// Returns: { success, user: { id, name, email } }
// ─────────────────────────────────────────────────────────────
router.get('/me', requireAuth, async (req: Request, res: Response): Promise<void> => {
  try {
    const user = await getUserById(req.user!.userId);
    if (!user) {
      res.status(404).json({ error: 'User not found' });
      return;
    }

    res.json({
      success: true,
      user: {
        id: user.id,
        name: user.name,
        email: user.email,
        githubLinked: Boolean(user.githubId),
      },
    });
  } catch (err) {
    console.error('[Auth] /me error:', (err as Error).message);
    res.status(500).json({ error: 'Failed to load account' });
  }
});

// ─────────────────────────────────────────────────────────────
// GET /api/auth/my-blueprints
// Headers: Authorization: Bearer <token>
// Returns: { success, data: BlueprintListItem[] }
// ─────────────────────────────────────────────────────────────
router.get('/my-blueprints', requireAuth, async (req: Request, res: Response): Promise<void> => {
  try {
    const items = await listUserBlueprints(req.user!.userId);
    res.json({ success: true, data: items });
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
    const ok = await deleteBlueprint(req.params.id, req.user!.userId);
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

// ─────────────────────────────────────────────────────────────
// POST /api/auth/github/callback
// Body: { code }
// Returns: { success, token, user: { id, name, email } }
// ─────────────────────────────────────────────────────────────
router.post('/github/callback', authLimiter, async (req: Request, res: Response): Promise<void> => {
  const { code, redirect_uri } = req.body;

  if (!code || typeof code !== 'string') {
    res.status(400).json({ error: 'OAuth authorization code is required' });
    return;
  }

  try {
    const { accessToken, userData } = await exchangeGithubOAuthCode(code, redirect_uri);
    const githubId = String(userData.id);
    const githubName = userData.name || userData.login;

    // Fetch GitHub emails and enforce verified-email ownership before account lookup/linking
    let email = '';
    const emailsRes = await fetchWithTimeout('https://api.github.com/user/emails', {
      headers: {
        'Authorization': `Bearer ${accessToken}`,
        'User-Agent': 'BuildX-App',
      },
    });
    if (emailsRes.ok) {
      const emailsData = await emailsRes.json() as Array<{ email: string; primary: boolean; verified: boolean }>;
      const verifiedMatch = userData.email
        ? emailsData.find((e) => e.verified && e.email.toLowerCase() === userData.email!.toLowerCase())
        : undefined;
      const primaryEmail =
        verifiedMatch ||
        emailsData.find((e) => e.primary && e.verified) ||
        emailsData.find((e) => e.verified);
      if (primaryEmail) {
        email = primaryEmail.email;
      }
    }

    if (!email) {
      res.status(400).json({ error: 'A verified primary email is required on your GitHub account' });
      return;
    }

    const normalizedEmail = email.toLowerCase().trim();

    // Authenticate user
    let user = await getUserByGithubId(githubId);

    if (user) {
      // User exists with this GitHub account — update/refresh token
      await linkUserGithub(user.id, githubId, accessToken);
    } else {
      // Check if a user with this email already exists
      const existingUser = await getUserByEmail(normalizedEmail);
      if (existingUser) {
        if (existingUser.githubId && existingUser.githubId !== githubId) {
          res.status(409).json({ error: 'This email is already linked to a different GitHub account' });
          return;
        }
        // Link GitHub to this existing email account
        await linkUserGithub(existingUser.id, githubId, accessToken);
        user = await getUserByGithubId(githubId);
      } else {
        // Create new user
        await createGithubUser(githubName, normalizedEmail, githubId, accessToken);
        user = await getUserByGithubId(githubId);
      }
    }

    if (!user) {
      throw new Error('Failed to retrieve user record after authentication');
    }

    const token = generateToken({ userId: user.id, email: user.email });

    console.log(`[Auth] GitHub Login: ${user.name} (${user.email})`);
    res.json({
      success: true,
      token,
      user: { id: user.id, name: user.name, email: user.email },
    });
  } catch (err) {
    if (err instanceof GithubOAuthError) {
      res.status(err.status).json({ error: err.message });
      return;
    }
    const errMsg = (err as Error).message;
    console.error('[Auth] GitHub OAuth error:', errMsg);
    res.status(500).json({ error: 'GitHub authentication failed' });
  }
});

// ─────────────────────────────────────────────────────────────
// POST /api/auth/github/link
// Headers: Authorization: Bearer <token>
// Body: { code }
// Links a GitHub account to the currently authenticated user
// ─────────────────────────────────────────────────────────────
router.post('/github/link', authLimiter, requireAuth, async (req: Request, res: Response): Promise<void> => {
  const { code, redirect_uri } = req.body;

  if (!code || typeof code !== 'string') {
    res.status(400).json({ error: 'OAuth authorization code is required' });
    return;
  }

  try {
    const { accessToken, userData } = await exchangeGithubOAuthCode(code, redirect_uri);
    const githubId = String(userData.id);

    // Check if this GitHub account is already linked to another user
    const existingGhUser = await getUserByGithubId(githubId);
    if (existingGhUser && existingGhUser.id !== req.user!.userId) {
      res.status(409).json({ error: 'This GitHub account is already linked to a different BuildX account' });
      return;
    }

    // Link to current user
    await linkUserGithub(req.user!.userId, githubId, accessToken);

    console.log(`[Auth] GitHub linked for user ${req.user!.userId}`);
    res.json({ success: true, githubLinked: true });
  } catch (err) {
    if (err instanceof GithubOAuthError) {
      res.status(err.status).json({ error: err.message });
      return;
    }
    const errMsg = (err as Error).message;
    console.error('[Auth] GitHub link error:', errMsg);
    res.status(500).json({ error: 'Failed to link GitHub account' });
  }
});

export default router;
