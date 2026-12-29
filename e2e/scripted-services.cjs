// Stands in for GitHub and for the mail service, so signing in, exporting and mails run the real routes offline.
// The code that GitHub sends back says who was there and what they allowed: "ada user:email repo".
// Every other address is refused: no test may depend on the internet.
const { createHash } = require('node:crypto');

const mails = [];
const revoked = new Set();

const answer = (status, body, headers) => new Response(body === undefined ? null : JSON.stringify(body), { status, headers });
const sha = (text) => createHash('sha1').update(text).digest('hex');

function signInAtGithub(code) {
  const [login, ...scopes] = code.split(' ');
  return answer(200, { access_token: `gho_${login}_${scopes.join('+')}`, scope: scopes.join(','), token_type: 'bearer' });
}

function github(method, path, token, body) {
  if (/^\/applications\/[^/]+\/grant$/.test(path)) {
    revoked.add(body.access_token);
    return answer(204);
  }
  const [, login, scopes] = /^gho_([^_]+)_(.*)$/.exec(token) ?? [];
  if (!login || revoked.has(token)) return answer(401, { message: 'Bad credentials' });
  if (path === '/user') {
    const id = parseInt(sha(login).slice(0, 8), 16);
    return answer(200, { id, login, name: login[0].toUpperCase() + login.slice(1), email: null }, { 'x-oauth-scopes': scopes.replace(/\+/g, ', ') });
  }
  if (path === '/user/emails') return answer(200, [{ email: `${login}@example.com`, primary: true, verified: true }]);
  if (!/(^|\+)repo(\+|$)/.test(scopes)) return answer(403, { message: 'Resource not accessible' });
  if (path === '/user/repos') return answer(201, repository(`${login}/${body.name}`));
  const [, fullName, rest] = /^\/repos\/([^/]+\/[^/]+)(.*)$/.exec(path) ?? [];
  if (!fullName) return answer(404, { message: 'Not Found' });
  if (!rest) return answer(200, repository(fullName));
  const id = sha(`${method} ${path} ${JSON.stringify(body)}`);
  return answer(method === 'POST' ? 201 : 200, { sha: id, object: { sha: id }, tree: { sha: id } });
}

const repository = (fullName) => ({ name: fullName.split('/')[1], html_url: `https://github.com/${fullName}`, default_branch: 'main' });

function scriptServices() {
  globalThis.fetch = async (input, { method = 'GET', headers, body } = {}) => {
    const { host, pathname } = new URL(input);
    const data = body ? JSON.parse(body) : undefined;
    if (host === 'github.com' && pathname === '/login/oauth/access_token') return signInAtGithub(data.code);
    if (host === 'api.github.com') return github(method, pathname, new Headers(headers).get('authorization')?.split(' ')[1] ?? '', data);
    if (host === 'api.brevo.com') {
      mails.push({ to: data.to[0].email, subject: data.subject, html: data.htmlContent });
      return answer(201, { messageId: String(mails.length) });
    }
    throw new TypeError(`No test may ask ${host}`);
  };
}

module.exports = { scriptServices, mailsTo: (address) => mails.filter(({ to }) => to === address) };
