import { createInterface } from 'node:readline/promises';
import { parseArgs } from 'node:util';
import { chat, dropUnansweredToolCalls, freeToolModels, OPENROUTER_URL, runAgent, type Message } from '@colosseum/core';
import { configPath, loadConfig, saveConfig } from './config';
import { buildSystemPrompt } from './prompt';
import { runTool, shellFor, TOOLS } from './tools';
import { makeAsker, out, paint, printToolCall, printToolResult, type SessionPermissions } from './ui';

const VERSION = '0.1.0';
const HELP = `COLOSSEUM ${VERSION}: an AI software engineer in your terminal, using free OpenRouter models.

Usage:
  colosseum                 start an interactive session in the current folder
  colosseum "task"          start a session with a first task
  colosseum -p "task"       run one task, print the result and exit

Options:
  -p, --print <task>        non-interactive mode
  -m, --model <id>          model to use (must be free right now)
      --accept-edits        apply file edits without asking (commands still ask)
  -v, --version             print the version
  -h, --help                show this help

Environment:
  OPENROUTER_API_KEY        API key (otherwise saved with /login)
  COLOSSEUM_BASE_URL        OpenAI-compatible API base (default ${OPENROUTER_URL})`;

const COMMANDS = `Commands:
  /model [id]   list free models or switch model
  /clear        start a fresh conversation
  /login        save an OpenRouter API key
  /help         show this list
  /exit         quit
Ctrl+C stops the current task. Ctrl+C on an empty prompt quits.`;

async function main() {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: {
      print: { type: 'string', short: 'p' },
      model: { type: 'string', short: 'm' },
      'accept-edits': { type: 'boolean' },
      version: { type: 'boolean', short: 'v' },
      help: { type: 'boolean', short: 'h' },
    },
  });
  if (values.help) return out(HELP);
  if (values.version) return out(VERSION);

  const root = process.cwd();
  const base = process.env.COLOSSEUM_BASE_URL ?? OPENROUTER_URL;
  const config = await loadConfig();
  const interactive = values.print === undefined;
  const rl = createInterface({ input: process.stdin, output: process.stdout, terminal: process.stdin.isTTY });
  let inputClosed = false;
  rl.on('close', () => (inputClosed = true));

  let apiKey = process.env.OPENROUTER_API_KEY || config.apiKey || '';
  if (!apiKey) {
    if (!interactive) throw new Error('No API key. Set OPENROUTER_API_KEY or run colosseum and use /login.');
    out(`Welcome to COLOSSEUM. Create a free API key at https://openrouter.ai/keys`);
    apiKey = await login(rl);
  }

  let model = values.model || config.model || '';
  if (!model) {
    const free = (await freeToolModels(base)).sort((a, b) => (b.context_length ?? 0) - (a.context_length ?? 0));
    if (!free.length) throw new Error('No free models with tool support are available right now. Try again later, or pass --model.');
    model = free[0].id;
    out(paint('dim', `Auto-selected ${model} (the largest context among free tool-capable models). Change it with /model.`));
  }

  const shell = shellFor();
  const { prompt, memoryFiles } = await buildSystemPrompt(root, shell.name);
  const system: Message = { role: 'system', content: prompt };
  let messages: Message[] = [system];
  const perms: SessionPermissions = { acceptEdits: values['accept-edits'] === true, allowedCommands: new Set() };
  const asker = makeAsker(rl, perms);
  let running: AbortController | undefined;

  rl.on('SIGINT', () => {
    if (running) {
      running.abort();
      out(paint('yellow', '\nStopping…'));
    } else {
      rl.close();
      process.exit(0);
    }
  });

  async function runTurn(text: string): Promise<boolean> {
    const controller = (running = new AbortController());
    const { signal } = controller;
    messages.push({ role: 'user', content: text });
    let lineOpen = false;
    try {
      await runAgent([...messages], {
        chat: (m) =>
          chat({
            apiKey,
            model,
            messages: m,
            tools: TOOLS,
            base,
            signal,
            onText: (t) => {
              if (!lineOpen) process.stdout.write(`\n${paint('cyan', '●')} `);
              lineOpen = true;
              process.stdout.write(t);
            },
          }),
        runTool: async (call) => {
          if (lineOpen) out();
          lineOpen = false;
          printToolCall(call);
          const result = await runTool(call, { root, ask: (req) => asker(req, signal), signal });
          printToolResult(call, result);
          return result;
        },
        onMessage: (m) => messages.push(m),
      });
      return true;
    } catch (e) {
      out(signal.aborted ? paint('yellow', '\nStopped.') : paint('red', `\n${(e as Error).message}`));
      messages = dropUnansweredToolCalls(messages);
      return false;
    } finally {
      if (lineOpen) out();
      running = undefined;
    }
  }

  if (!interactive) {
    const ok = await runTurn(values.print!);
    rl.close();
    process.exitCode = ok ? 0 : 1;
    return;
  }

  out(`\n${paint('bold', 'COLOSSEUM')} ${paint('dim', `v${VERSION}`)}`);
  out(paint('dim', `${model} · ${root}`));
  if (memoryFiles.length) out(paint('dim', `Project instructions: ${memoryFiles.join(', ')}`));
  out(paint('dim', 'Type a task, or /help for commands.'));

  let pending = positionals.join(' ').trim();
  while (!inputClosed) {
    let line = pending;
    pending = '';
    if (!line) {
      try {
        line = (await rl.question(`\n${paint('cyan', '>')} `)).trim();
      } catch {
        break; // input closed
      }
    }
    if (!line) continue;
    if (line.startsWith('/')) {
      const [cmd, ...rest] = line.slice(1).split(/\s+/);
      if (cmd === 'exit' || cmd === 'quit') break;
      else if (cmd === 'help') out(COMMANDS);
      else if (cmd === 'clear') {
        messages = [system];
        out(paint('dim', 'Started a fresh conversation.'));
      } else if (cmd === 'login') apiKey = await login(rl);
      else if (cmd === 'model') model = await chooseModel(rl, base, model, rest[0]);
      else out(`Unknown command /${cmd}. Type /help.`);
      continue;
    }
    await runTurn(line);
  }
  rl.close();
}

async function login(rl: ReturnType<typeof createInterface>): Promise<string> {
  const key = (await rl.question('Paste your OpenRouter API key: ')).trim();
  if (process.stdout.isTTY) process.stdout.write('\x1b[1A\x1b[2K'); // erase the echoed key from the screen
  if (!key) throw new Error('No key entered.');
  await saveConfig({ apiKey: key });
  out(paint('green', `Key saved to ${configPath()} (ending …${key.slice(-4)}).`));
  return key;
}

async function chooseModel(rl: ReturnType<typeof createInterface>, base: string, current: string, wanted?: string): Promise<string> {
  let models;
  try {
    models = (await freeToolModels(base)).sort((a, b) => a.id.localeCompare(b.id));
  } catch (e) {
    out(paint('red', (e as Error).message));
    return current;
  }
  let pick = wanted ? models.find((m) => m.id === wanted) : undefined;
  if (wanted && !pick) {
    out(paint('red', `"${wanted}" is not a free tool-capable model right now.`));
    return current;
  }
  if (!pick) {
    out(paint('dim', 'Free models with tool support (prices checked just now):'));
    models.forEach((m, i) => out(`  ${String(i + 1).padStart(2)}. ${m.id === current ? paint('cyan', m.id) : m.id}${m.context_length ? paint('dim', `  ${Math.round(m.context_length / 1000)}k`) : ''}`));
    const n = Number(await rl.question('Number (Enter to keep current): ').catch(() => ''));
    pick = models[n - 1];
    if (!pick) return current;
  }
  await saveConfig({ model: pick.id });
  out(`Model set to ${pick.id}.`);
  return pick.id;
}

main().catch((e) => {
  out(paint('red', (e as Error).message));
  process.exit(1);
});
