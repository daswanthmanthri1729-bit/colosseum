// End-to-end run of the Android app's web build on an emulated Pixel 7, against fakes of OpenRouter and GitHub:
// splash, sign up, key check, chat with an approved edit, saved chats, GitHub import, file viewer, log out and back in.
// Run: npm run build && npm run e2e. Uses Chrome (CI) or the browser at CHROME_PATH.
const { chromium, devices } = require('playwright-core');
const http = require('http'); const fs = require('fs'); const path = require('path');
const DIST = path.join(__dirname, '..', 'dist');
const SHOTS = process.env.SHOTS;
const SUPABASE = fs.readFileSync(path.join(__dirname, '..', '..', '..', 'packages', 'core', 'src', 'cloud.ts'), 'utf8').match(/SUPABASE_URL = '([^']+)'/)[1];
const expect = (ok, what) => { if (!ok) throw new Error(`Expected ${what}`); console.log(`ok - ${what}`); };

// Static server for dist/, so the app runs from a real origin like it does in the Android WebView.
const types = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.png': 'image/png' };
const server = http.createServer((req, res) => {
  const p = path.join(DIST, decodeURIComponent(new URL(req.url, 'http://x').pathname));
  const file = p.startsWith(DIST) && fs.existsSync(p) && fs.statSync(p).isFile() ? p : path.join(DIST, 'index.html');
  res.setHeader('content-type', types[path.extname(file)] ?? 'application/octet-stream');
  fs.createReadStream(file).pipe(res);
});

(async () => {
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const browser = await chromium.launch(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : { channel: 'chrome' });
  const errors = [];
  const routes = []; // every fake below, so a second phone can use the same fake servers
  const phone = async () => {
    const p = await (await browser.newContext({ ...devices['Pixel 7'] })).newPage();
    p.on('pageerror', (e) => errors.push(e.message));
    p.on('console', (m) => m.type() === 'error' && !/status of 40[013]/.test(m.text()) && errors.push(m.text()));
    p.on('dialog', (d) => d.accept()); // confirm() prompts
    for (const [pattern, handler] of routes) await p.route(pattern, handler);
    return p;
  };
  const page = await phone();
  const on = (pattern, handler) => (routes.push([pattern, handler]), page.route(pattern, handler));
  const shot = (n) => SHOTS && page.screenshot({ path: path.join(SHOTS, `${n}.png`) });

  const cors = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*' };
  const free = { prompt: '0', completion: '0' };
  const chats = [];
  const replies = [
    { role: 'assistant', content: 'Creating it.', tool_calls: [{ id: 'c1', type: 'function', function: { name: 'write_file', arguments: JSON.stringify({ path: 'hello/main.py', content: 'print("hi")\n' }) } }] },
    { role: 'assistant', content: 'Created hello/main.py.' },
  ];
  await on('https://openrouter.ai/api/v1/**', async (r) => {
    const req = r.request(); const url = req.url();
    if (req.method() === 'OPTIONS') return r.fulfill({ status: 204, headers: cors });
    if (url.endsWith('/models')) return r.fulfill({ headers: cors, json: { data: [
      { id: 'small/free:free', name: 'Small free', context_length: 32000, pricing: free, supported_parameters: ['tools'] },
      { id: 'big/free:free', name: 'Big free', context_length: 128000, pricing: free, supported_parameters: ['tools'] },
      { id: 'paid/huge', name: 'Paid', context_length: 1e6, pricing: { prompt: '1', completion: '1' }, supported_parameters: ['tools'] },
    ] } });
    if (url.endsWith('/key')) return r.fulfill({ status: req.headers().authorization === 'Bearer sk-or-good' ? 200 : 401, json: {}, headers: cors });
    if (url.endsWith('/chat/completions')) {
      chats.push({ auth: req.headers().authorization, model: req.postDataJSON().model });
      return r.fulfill({ headers: cors, json: { choices: [{ message: replies[chats.length - 1] ?? { role: 'assistant', content: 'ok' } }] } });
    }
    r.fulfill({ status: 404, headers: cors });
  });
  // Fake Supabase Auth: the endpoints supabase-js calls for sign up, password login and logout.
  const users = new Map();
  const b64 = (o) => Buffer.from(JSON.stringify(o)).toString('base64url');
  const session = (email) => {
    const exp = Math.floor(Date.now() / 1000) + 3600;
    const user = { id: `id-${email}`, aud: 'authenticated', role: 'authenticated', email, user_metadata: { name: users.get(email).name }, app_metadata: {}, created_at: new Date().toISOString() };
    return { access_token: `${b64({ alg: 'HS256' })}.${b64({ sub: user.id, email, exp })}.sig`, token_type: 'bearer', expires_in: 3600, expires_at: exp, refresh_token: 'r', user };
  };
  await on(`${SUPABASE}/auth/v1/**`, async (r) => {
    const req = r.request(); const url = new URL(req.url());
    if (req.method() === 'OPTIONS') return r.fulfill({ status: 204, headers: cors });
    if (url.pathname.endsWith('/settings')) return r.fulfill({ headers: cors, json: { external: { email: true, google: true }, disable_signup: false } });
    const body = req.postDataJSON() ?? {};
    const fail = (code, msg) => r.fulfill({ status: 400, headers: cors, json: { code: 400, error_code: code, msg } });
    if (url.pathname.endsWith('/signup')) {
      if (users.has(body.email)) return fail('user_already_exists', 'User already registered');
      const confirm = body.email.startsWith('confirm');
      users.set(body.email, { password: body.password, name: body.data?.name, confirmed: !confirm });
      return r.fulfill({ headers: cors, json: confirm ? { id: 'x', email: body.email, user_metadata: body.data } : session(body.email) });
    }
    if (url.pathname.endsWith('/token')) {
      const u = users.get(body.email);
      if (!u || u.password !== body.password) return fail('invalid_credentials', 'Invalid login credentials');
      if (!u.confirmed) return fail('email_not_confirmed', 'Email not confirmed');
      return r.fulfill({ headers: cors, json: session(body.email) });
    }
    if (url.pathname.endsWith('/recover')) {
      if (users.has(body.email)) users.get(body.email).code = '123456';
      return r.fulfill({ headers: cors, json: {} });
    }
    if (url.pathname.endsWith('/verify')) {
      const u = users.get(body.email);
      if (!u || body.type !== 'recovery' || u.code !== body.token) return r.fulfill({ status: 403, headers: cors, json: { code: 403, error_code: 'otp_expired', msg: 'Token has expired or is invalid' } });
      delete u.code;
      return r.fulfill({ headers: cors, json: session(body.email) });
    }
    if (url.pathname.endsWith('/user') && req.method() === 'PUT') {
      const email = JSON.parse(Buffer.from(req.headers().authorization.split('.')[1], 'base64url')).email;
      users.get(email).password = body.password;
      return r.fulfill({ headers: cors, json: session(email).user });
    }
    if (url.pathname.endsWith('/logout')) return r.fulfill({ status: 204, headers: cors });
    r.fulfill({ status: 404, headers: cors, json: {} });
  });
  // Fake Supabase table `chats`, with the same rule as the real one: each account only sees its own rows.
  const cloud = new Map();
  await on(`${SUPABASE}/rest/v1/chats**`, async (r) => {
    const req = r.request(); const url = new URL(req.url());
    if (req.method() === 'OPTIONS') return r.fulfill({ status: 204, headers: { ...cors, 'access-control-allow-methods': '*' } });
    let owner;
    try { owner = JSON.parse(Buffer.from(req.headers().authorization.split('.')[1], 'base64url')).email; } catch {}
    if (!owner) return r.fulfill({ status: 401, headers: cors, json: { message: 'not logged in' } });
    const id = url.searchParams.get('id')?.replace(/^eq\./, '');
    const key = (i) => `${owner}/${i}`;
    if (req.method() === 'GET') {
      const rows = [...cloud.values()].filter((x) => x.owner === owner).map(({ owner: _, ...row }) => row);
      if (id) {
        const row = rows.find((x) => x.id === id);
        return row ? r.fulfill({ headers: cors, json: row }) : r.fulfill({ status: 406, headers: cors, json: { code: 'PGRST116', message: 'no rows' } });
      }
      return r.fulfill({ headers: cors, json: rows.map(({ id, title, updated_at }) => ({ id, title, updated_at })) });
    }
    if (req.method() === 'POST') {
      for (const row of [].concat(req.postDataJSON())) cloud.set(key(row.id), { ...row, owner });
      return r.fulfill({ status: 201, headers: cors, body: '' });
    }
    if (req.method() === 'DELETE') return cloud.delete(key(id)), r.fulfill({ status: 204, headers: cors });
    r.fulfill({ status: 405, headers: cors });
  });
  await on('https://api.github.com/**', (r) => {
    const url = r.request().url();
    if (url.endsWith('/repos/acme/demo')) return r.fulfill({ headers: cors, json: { full_name: 'acme/demo', description: 'A demo app', default_branch: 'main', license: { spdx_id: 'MIT' }, stargazers_count: 42 } });
    if (url.includes('/repos/acme/demo/git/trees/main')) return r.fulfill({ headers: cors, json: { truncated: false, tree: [
      { path: 'README.md', type: 'blob', size: 20 }, { path: 'src', type: 'tree' }, { path: 'src/app.js', type: 'blob', size: 30 }, { path: 'logo.png', type: 'blob', size: 900 },
    ] } });
    r.fulfill({ status: 404, headers: cors, json: {} });
  });
  await on('https://raw.githubusercontent.com/**', (r) => {
    const files = { 'README.md': '# Demo\n', 'src/app.js': 'console.log("demo");\n' };
    const p = r.request().url().split('/acme/demo/main/')[1];
    return files[p] ? r.fulfill({ headers: cors, body: files[p] }) : r.fulfill({ status: 404, headers: cors });
  });

  await page.goto(`http://127.0.0.1:${server.address().port}/`);
  await page.getByRole('status', { name: 'Loading COLOSSEUM' }).waitFor();
  await shot('1-splash');
  expect(await page.getByText('Code with free open models').isVisible(), 'the splash screen shows');

  await page.getByRole('heading', { name: 'Welcome back' }).waitFor();
  await page.context().route(`${SUPABASE}/auth/v1/authorize**`, (r) => r.fulfill({ body: 'Google sign-in page' }));
  const [google] = await Promise.all([page.waitForEvent('popup'), page.getByRole('button', { name: 'Continue with Google' }).click()]);
  await google.waitForURL(/authorize/);
  const auth = new URL(google.url());
  expect(
    auth.searchParams.get('provider') === 'google' && auth.searchParams.get('redirect_to') === 'dev.colosseum.app://login-callback' && auth.searchParams.get('code_challenge_method') === 's256' && !!auth.searchParams.get('code_challenge'),
    'Continue with Google opens Google sign-in that returns to the app, protected by PKCE',
  );
  await google.close();

  await page.getByRole('button', { name: 'Sign up' }).click();
  await page.getByLabel('Name').fill('Cy');
  await page.getByLabel('Email').fill('confirm@example.com');
  await page.getByLabel('Password').fill('correct horse');
  await page.getByRole('button', { name: 'Sign up' }).click();
  await page.getByText('We sent a confirmation link to confirm@example.com').waitFor({ timeout: 20000 });
  await page.getByLabel('Password').fill('correct horse');
  await page.getByRole('button', { name: 'Log in' }).click();
  expect((await page.getByRole('alert').innerText({ timeout: 20000 })).includes('Confirm your email'), 'sign up asks to confirm the email when the server requires it');

  await page.getByRole('button', { name: 'Sign up' }).click();
  await page.getByLabel('Name').fill('Ada');
  await page.getByLabel('Email').fill('ada@example.com');
  await page.getByLabel('Password').fill('correct horse');
  await page.getByRole('button', { name: 'Sign up' }).click();

  await page.getByRole('heading', { name: 'Connect OpenRouter' }).waitFor({ timeout: 20000 });
  await page.getByLabel('OpenRouter API key').fill('sk-or-bad');
  await page.getByRole('button', { name: 'Continue' }).click();
  expect((await page.getByRole('alert').innerText()).includes('rejected'), 'a bad key is rejected');
  await page.getByLabel('OpenRouter API key').fill('sk-or-good');
  await page.getByRole('button', { name: 'Continue' }).click();
  await page.getByText('big/free:free', { exact: true }).waitFor();
  expect(true, 'the free model with the largest context is picked, not the paid one');

  await page.getByRole('textbox', { name: 'Message' }).fill('Write a hello script');
  await page.getByRole('button', { name: 'Send' }).click();
  await page.getByRole('dialog').waitFor();
  await page.getByRole('button', { name: 'Apply change' }).click();
  await page.getByText('Created hello/main.py.').waitFor();
  expect(chats.every((c) => c.auth === 'Bearer sk-or-good' && c.model === 'big/free:free'), 'chat uses the saved key and the free model');

  await page.getByRole('button', { name: 'New chat' }).click();
  await page.getByRole('button', { name: 'Saved chats' }).click();
  await page.getByRole('dialog', { name: 'Saved chats' }).getByText('Write a hello script').click();
  await page.getByText('Created hello/main.py.').waitFor();
  expect(true, 'a saved chat reopens with its messages');

  await page.getByRole('button', { name: 'Files' }).click();
  await page.getByRole('button', { name: 'Import' }).click();
  await page.getByLabel('Repository').fill('https://github.com/acme/demo');
  await page.getByRole('button', { name: 'Check' }).click();
  await page.getByRole('button', { name: 'Import 2 files' }).waitFor();
  await shot('2-import');
  expect((await page.getByRole('dialog').innerText()).includes('MIT'), 'the import shows the license before anything is downloaded');
  await page.getByRole('button', { name: 'Import 2 files' }).click();
  await page.getByText('Imported 2 files from acme/demo into demo/.').waitFor();
  expect(await page.getByRole('button', { name: 'demo/src/app.js' }).isVisible(), 'imported files appear in the workspace');

  await page.getByRole('button', { name: 'demo/src/app.js' }).click();
  expect((await page.locator('pre:visible').innerText()).includes('console.log("demo")'), 'an imported file opens');
  await page.getByRole('button', { name: 'Delete file' }).click();
  await page.getByRole('button', { name: 'demo/README.md' }).waitFor();
  await page.getByRole('button', { name: 'demo/src/app.js' }).waitFor({ state: 'detached', timeout: 5000 });
  expect(true, 'a file can be deleted');

  await page.getByRole('button', { name: 'Settings' }).click();
  await page.getByRole('button', { name: 'Log out' }).click();
  await page.getByRole('heading', { name: 'Welcome back' }).waitFor();
  await page.getByLabel('Email').fill('ada@example.com');
  await page.getByLabel('Password').fill('wrong password');
  await page.getByRole('button', { name: 'Log in' }).click();
  expect((await page.getByRole('alert').innerText({ timeout: 20000 })).includes('incorrect'), 'a wrong password is refused');
  await page.getByRole('button', { name: 'Forgot password?' }).click();
  await page.getByRole('button', { name: 'Send code' }).click(); // the email carries over from the login form
  await page.getByLabel('Code from the email').fill('000000');
  await page.getByLabel('New password').fill('a new password');
  await page.getByRole('button', { name: 'Set new password' }).click();
  expect((await page.getByRole('alert').innerText({ timeout: 20000 })).includes('wrong or has expired'), 'a wrong reset code is refused');
  await page.getByLabel('Code from the email').fill('123456');
  await page.getByRole('button', { name: 'Set new password' }).click();
  await page.getByRole('textbox', { name: 'Message' }).waitFor({ timeout: 20000 });
  expect(true, 'a password reset with the emailed code logs in, with the key remembered');

  await page.getByRole('button', { name: 'Settings' }).click();
  await page.getByRole('button', { name: 'Log out' }).click();
  await page.getByLabel('Email').fill('ada@example.com');
  await page.getByLabel('Password').fill('a new password');
  await page.getByRole('button', { name: 'Log in' }).click();
  await page.getByRole('textbox', { name: 'Message' }).waitFor({ timeout: 20000 });
  expect(true, 'logging back in with the new password goes straight to chat');

  // A second account on the same phone starts with an empty workspace and no chats.
  await page.getByRole('button', { name: 'Settings' }).click();
  await page.getByRole('button', { name: 'Log out' }).click();
  await page.getByRole('button', { name: 'Sign up' }).click();
  await page.getByLabel('Name').fill('Bob');
  await page.getByLabel('Email').fill('bob@example.com');
  await page.getByLabel('Password').fill('another secret');
  await page.getByRole('button', { name: 'Sign up' }).click();
  await page.getByLabel('OpenRouter API key').fill('sk-or-good', { timeout: 20000 });
  await page.getByRole('button', { name: 'Continue' }).click();
  await page.getByRole('button', { name: 'Saved chats' }).click();
  await page.getByText('No saved chats yet.').waitFor();
  await page.getByRole('button', { name: 'Close' }).click();
  await page.getByRole('button', { name: 'Files' }).click();
  await page.getByText('No files yet.').waitFor();
  expect(true, "another account on the phone cannot see the first account's files or chats");

  // Ada logs in on a second phone: her saved chat is there; the OpenRouter key is not (it never leaves a phone).
  const phone2 = await phone();
  await phone2.goto(page.url());
  await phone2.getByLabel('Email').fill('ada@example.com', { timeout: 20000 });
  await phone2.getByLabel('Password').fill('a new password');
  await phone2.getByRole('button', { name: 'Log in' }).click();
  await phone2.getByLabel('OpenRouter API key').fill('sk-or-good', { timeout: 20000 });
  await phone2.getByRole('button', { name: 'Continue' }).click();
  await phone2.getByRole('button', { name: 'Saved chats' }).click();
  await phone2.getByText('Synced with your account.').waitFor();
  await phone2.getByRole('dialog', { name: 'Saved chats' }).getByText('Write a hello script').click();
  await phone2.getByText('Created hello/main.py.').waitFor();
  expect([...cloud.values()].every((c) => c.owner === 'ada@example.com'), 'a saved chat syncs to the same account on another phone, and only to that account');

  expect(errors.length === 0, `no errors in the app (${errors.join('; ')})`);
  await browser.close();
  server.close();
  console.log('All Android end-to-end checks passed.');
})().catch((e) => {
  console.error('FAILED', e.message.split('\n')[0]);
  process.exit(1);
});
