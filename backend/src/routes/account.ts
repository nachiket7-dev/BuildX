import { Router, type NextFunction, type Request, type Response } from 'express';
import rateLimit from 'express-rate-limit';
import { accountOf, emailOf, hashPassword, isNewPassword, isPasswordOf, PASSWORD_RULE } from '../lib/accounts';
import { generateResetToken, generateToken, recheckSignIns, requireAuth, userOfResetToken } from '../lib/auth';
import { getUserByEmail, getUserById, hasPassword, updateUser, type UserRow } from '../lib/db';
import { revokeGithubAccess } from '../lib/github';
import { mailService, sendMail, type Mail } from '../lib/mailer';
import { removeAccount } from '../lib/removal';

/** What people do with their own account: a new password, access to GitHub, and leaving. */

const router = Router();

const limit = (max: number, minutes: number, error: string, keyGenerator?: (req: Request) => string) =>
  rateLimit({ windowMs: minutes * 60_000, max, standardHeaders: true, legacyHeaders: false, message: { error }, ...(keyGenerator && { keyGenerator }) });

const changesLimit = limit(30, 15, 'Too many attempts. Try again in a few minutes.');
const linksLimit = limit(10, 60, 'Too many links were requested. Try again in an hour.');
/** Nobody should be able to fill somebody else's mailbox. */
const mailboxLimit = limit(3, 60, 'Several links are already on their way to this address. Look in your spam folder, or try again in an hour.', (req) => emailOf(req.body.email) ?? '');

const website = (path: string) =>
  (process.env.BUILDX_APP_URL || process.env.FRONTEND_URL || (process.env.NODE_ENV === 'production' ? 'https://my-buildx.vercel.app' : 'http://localhost:5173'))
    .trim().replace(/\/+$/, '') + path;

/** Sends a mail on the side. Nobody waits for it, and what goes wrong is only of use in the log. */
function mailLater(mail: Mail): void {
  if (mailService()) sendMail(mail).catch((error: Error) => console.error('[Account] A mail could not be sent:', error.message));
}

const tellAboutNewPassword = ({ email }: UserRow) => mailLater({
  to: email,
  subject: 'Your BuildX password was changed',
  before: 'The password of your BuildX account was changed a moment ago, and every other device was signed out.',
  button: { label: 'This was not me', url: website('/forgot-password') },
  after: 'If it was you, there is nothing to do.',
});

/** The account behind a request, or an answer that it is gone. */
const withAccount = (work: (user: UserRow, req: Request, res: Response) => Promise<void>) =>
  async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const user = await getUserById(req.user!.userId);
      if (user) await work(user, req, res);
      else res.status(401).json({ error: 'This account does not exist any more.' });
    } catch (error) {
      next(error);
    }
  };

/** Whether it really is this person: they know the password, or came back from GitHub a moment ago. */
async function isConfirmed(user: UserRow, req: Request, res: Response): Promise<boolean> {
  if (req.user!.freshFromGithub || await isPasswordOf(user, req.body.password)) return true;
  res.status(403).json({ error: hasPassword(user) ? 'This is not your current password.' : 'Confirm with GitHub first that it is you.' });
  return false;
}

/**
 * Sends a link to choose a new password. The answer is the same whether or not there is an account
 * with this address, and does not wait for the mail, so nobody can find out who has one.
 */
router.post('/password-reset', linksLimit, (req, res, next) => {
  if (!mailService()) {
    res.status(503).json({ error: 'This server cannot send email yet. If you use GitHub with the same email address, continue with GitHub, then choose a new password in your account.' });
  } else if (!emailOf(req.body.email)) {
    res.status(400).json({ error: 'Enter a valid email address.' });
  } else next();
}, mailboxLimit, (req: Request, res: Response) => {
  const to = emailOf(req.body.email)!;
  getUserByEmail(to).then((user) => user && mailLater({
    to,
    subject: 'Choose a new password for BuildX',
    before: 'Somebody asked for a new password for your BuildX account. If that was you, choose one with this link. It works once, and for one hour.',
    button: { label: 'Choose a new password', url: website(`/reset-password#token=${generateResetToken(user)}`) },
    after: 'If it was not you, ignore this email. Your password stays as it is.',
  })).catch((error: Error) => console.error('[Account] A reset link could not be made:', error.message));
  res.status(202).json({ success: true });
});

/** Saves the new password of somebody who came with such a link, and ends every sign-in from before. */
router.post('/password-reset/confirm', changesLimit, async (req: Request, res: Response, next: NextFunction): Promise<void> => {
  try {
    const { token, password } = req.body;
    if (!isNewPassword(password)) {
      res.status(400).json({ error: PASSWORD_RULE });
      return;
    }
    const user = typeof token === 'string' ? await userOfResetToken(token) : null;
    const changed = user && await updateUser(user.id, {
      password: await hashPassword(password),
      emailVerified: true,
      // Until now nobody had shown that the address is theirs, so this may be somebody else's GitHub account.
      ...(!user.emailVerified && { githubId: null, githubToken: null }),
    }, { endSessions: true, whilePassword: user.password });
    if (!changed) {
      res.status(410).json({ error: 'This link was already used, or is older than an hour.' });
      return;
    }
    recheckSignIns(changed.id);
    console.log(`[Account] New password for ${changed.id} through a link`);
    res.json({ success: true, email: changed.email });
    tellAboutNewPassword(changed);
  } catch (error) {
    next(error);
  }
});

router.use(requireAuth);

/** A new password, or the first one. This sign-in goes on, all others end. */
router.put('/password', changesLimit, withAccount(async (user, req, res) => {
  const { newPassword } = req.body;
  if (!isNewPassword(newPassword)) {
    res.status(400).json({ error: PASSWORD_RULE });
    return;
  }
  if (!await isConfirmed(user, req, res)) return;
  const changed = await updateUser(user.id, { password: await hashPassword(newPassword) }, { endSessions: true, whilePassword: user.password });
  if (!changed) {
    res.status(409).json({ error: 'Your password was changed somewhere else a moment ago. Reload the page.' });
    return;
  }
  recheckSignIns(user.id);
  console.log(`[Account] New password for ${user.id}`);
  res.json({ success: true, token: generateToken({ userId: user.id, email: user.email, version: changed.sessionVersion }), user: accountOf(changed) });
  tellAboutNewPassword(changed);
}));

/** Takes back the access to repositories. Signing in with GitHub still works. */
router.delete('/github/repositories', withAccount(async (user, _req, res) => {
  const revoked = !user.githubToken || await revokeGithubAccess(user.githubToken);
  const changed = await updateUser(user.id, { githubToken: null });
  res.json({ success: true, revoked, user: accountOf(changed ?? user) });
}));

/** Ends signing in with GitHub, for somebody who can still sign in with a password. */
router.delete('/github', withAccount(async (user, _req, res) => {
  if (!hasPassword(user)) {
    res.status(409).json({ error: 'Choose a password first. Without GitHub you could not sign in any more.' });
    return;
  }
  const revoked = !user.githubToken || await revokeGithubAccess(user.githubToken);
  const changed = await updateUser(user.id, { githubId: null, githubToken: null });
  res.json({ success: true, revoked, user: accountOf(changed ?? user) });
}));

/** Removes the account with everything in it. There is no way back. */
router.post('/delete', changesLimit, withAccount(async (user, req, res) => {
  if (!await isConfirmed(user, req, res)) return;
  await removeAccount(user);
  console.log(`[Account] Deleted ${user.id}`);
  res.status(204).end();
}));

export default router;
