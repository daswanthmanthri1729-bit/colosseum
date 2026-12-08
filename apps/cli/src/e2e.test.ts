// Runs the built CLI against a local fake of the OpenRouter API that streams replies like the real one.
import { spawn } from 'node:child_process';
import { mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';

const CLI = path.resolve(import.meta.dirname, '../dist/colosseum.js');
const MODEL = 'test/coder:free';
type Reply = { content?: string; tool?: [string, object] };

function fakeApi(replies: Reply[], pricing = { prompt: '0', completion: '0' }) {
  const requests: { auth?: string; body: { model: string; messages: { role: string; content: string }[] } }[] = [];
  const server = createServer(async (req, res) => {
    if (req.url === '/models') {
      res.setHeader('content-type', 'application/json');
      return res.end(JSON.stringify({ data: [{ id: MODEL, name: 'Test', context_length: 8000, pricing, supported_parameters: ['tools'] }] }));
    }
    let raw = '';
    for await (const c of req) raw += c;
    requests.push({ auth: req.headers.authorization, body: JSON.parse(raw) });
    const r = replies.shift() ?? { content: 'Out of script.' };
    res.setHeader('content-type', 'text/event-stream');
    res.write(': OPENROUTER PROCESSING\n\n');
    if (r.content) for (const word of r.content.split(/(?= )/)) res.write(`data: ${JSON.stringify({ choices: [{ delta: { content: word } }] })}\n\n`);
    if (r.tool) {
      const args = JSON.stringify(r.tool[1]);
      const half = Math.floor(args.length / 2);
      res.write(`data: ${JSON.stringify({ choices: [{ delta: { tool_calls: [{ index: 0, id: `call_${requests.length}`, function: { name: r.tool[0], arguments: args.slice(0, half) } }] } }] })}\n\n`);
      res.write(`data: ${JSON.stringify({ choices: [{ delta: { tool_calls: [{ index: 0, function: { arguments: args.slice(half) } }] } }] })}\n\n`);
    }
    res.end('data: [DONE]\n\n');
  });
  return { server, requests };
}

let server: Server | undefined;
afterEach(() => server?.close());

async function runCli(replies: Reply[], answers: string[], opts: { pricing?: { prompt: string; completion: string } } = {}) {
  const api = fakeApi(replies, opts.pricing);
  server = api.server;
  await new Promise<void>((r) => api.server.listen(0, '127.0.0.1', r));
  const port = (api.server.address() as AddressInfo).port;
  const project = await mkdtemp(path.join(os.tmpdir(), 'colosseum-e2e-'));
  await writeFile(path.join(project, 'app.js'), 'function greet(name) {\n  return "Hi " + name;\n}\nconsole.log(greet("world"));\n');
  await writeFile(path.join(project, 'COLOSSEUM.md'), 'Use double quotes in JavaScript.\n');
  const child = spawn(process.execPath, [CLI, '-p', 'Change the greeting to Hello and run the script', '--model', MODEL], {
    cwd: project,
    env: { ...process.env, COLOSSEUM_BASE_URL: `http://127.0.0.1:${port}`, OPENROUTER_API_KEY: 'sk-test', COLOSSEUM_HOME: project, NO_COLOR: '1' },
  });
  let stdout = '';
  child.stdout.on('data', (d) => {
    stdout += d;
    // Answer each permission prompt as it appears, like a person would.
    if (/Choose 1-3: $/.test(stdout) || /instead\? \(Enter to skip\) $/.test(stdout)) child.stdin.write(`${answers.shift() ?? ''}\n`);
  });
  child.stderr.on('data', (d) => (stdout += d));
  const code = await new Promise<number | null>((r) => child.on('close', r));
  return { code, stdout, project, requests: api.requests };
}

const script: Reply[] = [
  { content: 'Let me look.', tool: ['Glob', { pattern: '**/*.js' }] },
  { tool: ['Read', { file_path: 'app.js' }] },
  { tool: ['Edit', { file_path: 'app.js', old_string: '"Hi "', new_string: '"Hello, "' }] },
  { tool: ['Bash', { command: 'node app.js' }] },
  { content: 'Done: app.js now prints Hello, world.' },
];

describe('colosseum -p', () => {
  it('explores, edits with approval, runs the code, and reports', async () => {
    const { code, stdout, project, requests } = await runCli(structuredClone(script), ['1', '1']);
    expect(code, stdout).toBe(0);
    expect(await readFile(path.join(project, 'app.js'), 'utf8')).toContain('return "Hello, " + name;');
    expect(stdout).toContain('● Edit(app.js)');
    expect(stdout).toContain('-   return "Hi " + name;');
    expect(stdout).toContain('+   return "Hello, " + name;');
    expect(stdout).toContain('node app.js');
    expect(stdout).toContain('Done: app.js now prints Hello, world.');
    expect(requests).toHaveLength(5);
    expect(requests[0].auth).toBe('Bearer sk-test');
    const sys = requests[0].body.messages[0];
    expect(sys.role).toBe('system');
    expect(sys.content).toContain('Use double quotes in JavaScript.');
    const last = requests[4].body.messages;
    expect(last.at(-1)).toMatchObject({ role: 'tool', content: 'Exit code: 0\nHello, world' });
    expect(last.find((m) => m.role === 'tool')?.content).toBe('app.js');
  });

  it('sends the user feedback to the model when an edit is declined', async () => {
    const { code, project, requests } = await runCli(
      [script[2], { content: 'Understood.' }],
      ['3', 'keep Hi but add a comma'],
    );
    expect(code).toBe(0);
    expect(await readFile(path.join(project, 'app.js'), 'utf8')).toContain('"Hi "');
    expect(requests[1].body.messages.at(-1)?.content).toBe('The user did not allow you to change app.js. They said: keep Hi but add a comma');
  });

  it('refuses to call a model that is no longer free', async () => {
    const { code, stdout, requests } = await runCli(structuredClone(script), [], { pricing: { prompt: '0.000001', completion: '0' } });
    expect(code).toBe(1);
    expect(stdout).toContain('is no longer free');
    expect(requests).toHaveLength(0);
  });
});
