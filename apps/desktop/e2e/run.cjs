// End-to-end run of the packaged-build desktop app against a fake OpenRouter: onboarding, an agent task with
// approvals, editor, search, Git commit, agents, skills, MCP, history, settings. Run: npm run e2e (needs a display; CI uses xvfb).
const { _electron: electron } = require('playwright-core');
const http = require('http'); const fs = require('fs'); const os = require('os'); const path = require('path'); const { execSync } = require('child_process');
const APP = path.join(__dirname, '..'); const D = fs.mkdtempSync(path.join(os.tmpdir(), 'colosseum-e2e-'));
const S = process.env.SHOTS || path.join(D, 'shots');
const log = [];
// Fake OpenRouter: /key, /models, and a scripted streaming agent run.
const free = { prompt: '0', completion: '0' };
const models = [
  { id: 'small/free:free', name: 'Small free', context_length: 32000, pricing: free, supported_parameters: ['tools'] },
  { id: 'nvidia/nemotron-nano-9b-v2:free', name: 'NVIDIA: Nemotron Nano 9B V2 (free)', context_length: 128000, pricing: free, supported_parameters: ['tools'] },
  { id: 'paid/huge', name: 'Paid huge', context_length: 1000000, pricing: { prompt: '0.00001', completion: '0.00001' }, supported_parameters: ['tools'] },
];
const steps = [
  { content: 'I will create the script.', tool: ['Write', { file_path: 'hello.js', content: 'console.log("Hello from COLOSSEUM")\n' }] },
  { content: 'Now I run it.', tool: ['Bash', { command: 'node hello.js' }] },
  { content: 'Done: hello.js prints "Hello from COLOSSEUM" and ran with exit code 0.' },
];
let n = 0;
const server = http.createServer(async (req, res) => {
  let body = ''; for await (const c of req) body += c;
  if (req.url === '/key') { res.statusCode = req.headers.authorization === 'Bearer sk-or-good' ? 200 : 401; return res.end('{}'); }
  if (req.url === '/models') return res.end(JSON.stringify({ data: models }));
  if (req.url === '/chat/completions') {
    const j = JSON.parse(body); log.push({ model: j.model, auth: req.headers.authorization, last: j.messages.at(-1) });
    const s = steps[n++] ?? { content: 'ok' };
    res.setHeader('content-type', 'text/event-stream');
    if (s.content) res.write(`data: ${JSON.stringify({ choices: [{ delta: { content: s.content } }] })}\n\n`);
    if (s.tool) res.write(`data: ${JSON.stringify({ choices: [{ delta: { tool_calls: [{ index: 0, id: 'call' + n, type: 'function', function: { name: s.tool[0], arguments: JSON.stringify(s.tool[1]) } }] } }] })}\n\n`);
    return res.end('data: [DONE]\n\n');
  }
  res.statusCode = 404; res.end();
});

const expect = (ok, what) => { if (!ok) throw new Error(`Expected ${what}`); console.log(`ok - ${what}`); };
(async () => {
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  // Fake Supabase: Ada already has an account and one chat she made on her phone.
  const cloud = await (await import('../../../packages/core/testing/fake-supabase.mjs')).startFakeSupabase();
  global.CLOUD = cloud;
  cloud.users.set('ada@example.com', { password: 'correct horse', name: 'Ada' });
  cloud.chats.set('ada@example.com/phone-1', { owner: 'ada@example.com', id: 'phone-1', title: 'Started on my phone', updated_at: 5, messages: [{ role: 'user', content: 'Started on my phone' }, { role: 'assistant', content: 'Phone answer here.' }] });
  fs.mkdirSync(S, { recursive: true }); fs.mkdirSync(path.join(D, 'proj'));
  execSync('git init -q -b main && git -c user.email=t@t -c user.name=T commit -q --allow-empty -m "Initial commit"', { cwd: path.join(D, 'proj') });
  const app = await electron.launch({
    // COLOSSEUM_EXE: test an installed/packaged build instead of the dev build.
    executablePath: process.env.COLOSSEUM_EXE || require(require.resolve('electron', { paths: [APP] })), args: process.env.COLOSSEUM_EXE ? ['--no-sandbox'] : [APP, '--no-sandbox'], cwd: APP,
    env: { ...process.env, COLOSSEUM_BASE_URL: `http://127.0.0.1:${server.address().port}`, COLOSSEUM_USER_DATA: path.join(D, 'ud'), COLOSSEUM_SUPABASE_URL: cloud.url, COLOSSEUM_TEST_PICK_FOLDER: path.join(D, 'proj'), OPENROUTER_API_KEY: '', GIT_AUTHOR_NAME: 'Ada', GIT_AUTHOR_EMAIL: 'ada@example.com', GIT_COMMITTER_NAME: 'Ada', GIT_COMMITTER_EMAIL: 'ada@example.com' },
  });
  const page = await app.firstWindow(); global.P = page; await page.setViewportSize({ width: 1400, height: 880 });
  const errors = []; page.on('pageerror', (e) => errors.push(e.message)); page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
  const shot = (n) => page.screenshot({ path: `${S}/${n}.png` });
  const btn = (name, o = {}) => page.getByRole('button', { name, exact: true, ...o });
  await btn('Get started').click(); await shot('01-welcome-done');
  await page.getByPlaceholder('Optional').fill('Ada'); await btn('Continue').click();
  await page.getByText('Your development environment').waitFor(); await page.waitForTimeout(800); await shot('02-env'); await btn('Continue').click();
  await page.getByPlaceholder('sk-or-v1-…').fill('sk-or-bad'); await btn('Test and save').click();
  expect((await page.getByRole('alert').innerText()).includes('rejected'), 'a bad key is rejected');
  await page.getByPlaceholder('sk-or-v1-…').fill('sk-or-good'); await btn('Test and save').click();
  await page.getByRole('radiogroup', { name: 'Default model' }).waitFor();
  const offered = (await page.getByRole('radiogroup', { name: 'Default model' }).getByRole('radio').allInnerTexts()).join(' ');
  expect(offered.includes('Nemotron') && !offered.includes('Paid'), 'onboarding offers free models only');
  await page.getByRole('radio', { name: /Nemotron/ }).click(); await shot('03-model'); await btn('Continue').click();
  await btn('Continue').click(); await btn('Continue').click(); await btn('Launch COLOSSEUM').click();
  await btn('Open folder').click(); await page.getByText('proj').first().waitFor(); await shot('04-home');
  await page.getByRole('button', { name: 'AI Workspace' }).first().click();
  await page.getByRole('textbox', { name: 'Message' }).fill('Create hello.js that prints a greeting and run it');
  await btn('Send').click();
  await page.getByRole('dialog').waitFor({ timeout: 15000 }); await shot('05-approve-edit'); await btn('Allow').click();
  // Wait for the command's dialog itself: the file-change dialog may still be closing.
  await page.getByRole('dialog').filter({ hasText: 'node hello.js' }).waitFor({ timeout: 15000 }); expect(true, 'the command needs approval'); await shot('06-approve-command'); await btn('Allow').click();
  await page.getByText('ran with exit code 0').waitFor({ timeout: 20000 }); await page.waitForTimeout(500); await shot('07-workspace-done');
  expect(fs.readFileSync(path.join(D, 'proj/hello.js'), 'utf8') === 'console.log("Hello from COLOSSEUM")\n', 'the agent wrote hello.js');
  expect(log.length === 3 && log.every((l) => l.auth === 'Bearer sk-or-good' && l.model === 'nvidia/nemotron-nano-9b-v2:free'), 'every request used the saved key and the chosen free model');
  expect(String(log[2].last.content).includes('Hello from COLOSSEUM'), 'the command really ran and its output went back to the model');
  await page.getByRole('button', { name: 'Editor', exact: true }).first().click();
  await page.getByRole('list', { name: 'Project files' }).getByRole('button', { name: /hello\.js/ }).click();
  await page.locator('.monaco-editor .view-lines').getByText('Hello from COLOSSEUM').waitFor({ timeout: 15000 }); await shot('08-editor');
  await page.getByRole('tab', { name: 'Search' }).click(); await page.getByLabel('Search text').fill('COLOSSEUM'); await page.getByRole('button', { name: 'Search', exact: true }).last().click();
  await page.getByRole('list', { name: 'Search results' }).getByRole('button').first().waitFor({ timeout: 10000 }).catch(() => {});
  expect((await page.getByRole('list', { name: 'Search results' }).innerText()).includes('hello.js:1'), 'search finds the text');
  await page.getByRole('button', { name: 'Source Control' }).click(); await page.getByRole('button', { name: /hello\.js/ }).click();
  await page.getByText('+1').waitFor(); await shot('09-git');
  await page.getByLabel('Commit message').fill('Add hello.js'); await btn('Commit all changes').click();
  await page.getByText('No changes. The working tree matches the last commit.').waitFor();
  expect(execSync('git log --oneline', { cwd: path.join(D, 'proj') }).toString().includes('Add hello.js'), 'the commit landed');
  for (const [nav, n] of [['Agents', '10-agents'], ['Models', '11-models'], ['Skills', '12-skills'], ['MCP Servers', '13-mcp'], ['GitHub', '14-github'], ['History', '15-history'], ['Settings', '16-settings']]) {
    await page.getByRole('navigation', { name: 'Main' }).getByRole('button', { name: nav }).click(); await page.waitForTimeout(700);
    if (nav === 'Models') expect(!(await page.getByRole('list', { name: 'Free models' }).innerText()).includes('Paid'), 'the Models page hides paid models');
    if (nav === 'Skills') {
      await btn('New skill').click(); await page.getByRole('dialog').getByRole('textbox').nth(0).fill('write-changelog');
      await page.getByRole('dialog').getByRole('textbox').nth(1).fill('Use when asked for a changelog.'); await page.getByRole('dialog').getByRole('textbox').nth(2).fill('1. Read git log.\n2. Write CHANGELOG.md.');
      await btn('Create skill').click(); await page.getByRole('heading', { name: 'write-changelog' }).waitFor();
    }
    if (nav === 'Agents') {
      await btn('New agent').click(); await page.getByRole('dialog').getByRole('textbox').nth(0).fill('Test writer');
      await page.getByPlaceholder(/You write focused unit tests/).fill('Write and run unit tests.'); await btn('Save agent').click();
      await page.getByRole('heading', { name: 'Test writer' }).waitFor();
    }
    if (nav === 'History') expect((await page.locator('main').innerText()).includes('Create hello.js'), 'History lists the conversation');
    await shot(n);
  }
  await page.getByRole('radio', { name: /Light/ }).click(); await page.waitForTimeout(400); await shot('17-settings-light');
  await page.getByRole('navigation', { name: 'Main' }).getByRole('button', { name: 'AI Workspace' }).click(); await page.waitForTimeout(500); await shot('18-workspace-light');
  await page.keyboard.press('Control+k'); await page.keyboard.type('hello'); await page.waitForTimeout(300); await shot('19-palette');
  await page.keyboard.press('Escape'); await page.keyboard.press('Control+j');
  await page.locator('.xterm').waitFor(); await page.waitForTimeout(1500); await page.locator('.xterm').click();
  // This command works in bash and in PowerShell.
  await page.keyboard.type(`node -e "console.log('term-'+(40+2))"`);
  await page.keyboard.press('Enter');
  await page.locator('.xterm-rows').getByText('term-42').waitFor({ timeout: 10000 });
  expect(true, 'the terminal runs a real shell in the project folder'); await shot('20-terminal');
  await page.keyboard.press('Control+j');

  // COLOSSEUM account: log in, sync, and continue a chat that started on the phone.
  page.on('dialog', (d) => d.accept());
  await page.getByRole('navigation', { name: 'Main' }).getByRole('button', { name: 'Settings' }).click();
  await page.getByLabel('Email').fill('ada@example.com');
  await page.getByLabel('Password').fill('wrong password');
  await btn('Log in').click();
  expect((await page.getByRole('alert').first().innerText({ timeout: 10000 })).includes('incorrect'), 'a wrong account password is refused');
  await page.getByLabel('Password').fill('correct horse');
  await btn('Log in').click();
  await page.getByText('ada@example.com · chats sync with your other devices').waitFor({ timeout: 10000 });
  await shot('21-account');
  await page.getByRole('navigation', { name: 'Main' }).getByRole('button', { name: 'History' }).click();
  await page.getByText('Synced with your account.', { exact: false }).waitFor({ timeout: 10000 });
  const uploaded = [...cloud.chats.values()];
  expect(uploaded.some((c) => c.owner === 'ada@example.com' && c.messages.some((m) => String(m.content).includes('Hello from COLOSSEUM'))) && uploaded.every((c) => c.messages.every((m) => m.role !== 'system')),
    'the desktop conversation is uploaded to the account, without the desktop system prompt');
  await page.getByText('From your other devices', { exact: false }).waitFor();
  await shot('22-history-synced');
  await page.getByRole('button', { name: /^Started on my phone/ }).click();
  await page.getByText('Phone answer here.').waitFor({ timeout: 10000 });
  expect(true, 'a chat from the phone opens in the current project');

  expect(errors.length === 0, `no errors in the app (${errors.join('; ')})`);
  await app.close();
  server.close();
  cloud.close();
  console.log('All desktop end-to-end checks passed.');
})().catch(async (e) => { console.error('FAILED', e.message.split('\n')[0]); await global.P?.screenshot({ path: path.join(S, 'FAIL.png') }); console.error((await global.P?.locator('body').innerText())?.slice(0, 1500)); server.close(); process.exit(1); });
