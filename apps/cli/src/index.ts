import { createInterface } from 'node:readline/promises';
import { parseArgs } from 'node:util';
import {
  chat, currentUser, dropUnansweredToolCalls, freeToolModels, logIn, logOut, newChatId, OPENROUTER_URL, requestPasswordReset, resetPassword, runAgent, signUp, titleFor, withSystem,
  type ChatSummary, type Message, type User,
} from '@colosseum/core';
import { chatsFor, supabase } from './account';
import { configPath, loadConfig, saveConfig } from './config';
import { buildSystemPrompt, runTool, shellFor, TOOLS, type SessionPermissions } from '@colosseum/tools';
import { makeAsker, out, paint, printToolCall, printToolResult } from './ui';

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
  /chats        list saved chats (synced with your account when logged in)
  /resume <n>   continue saved chat number n from /chats
  /account      show the COLOSSEUM account; /account login | signup | logout | reset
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
  const db = supabase();
  let user: User | null = await currentUser(db.auth).catch(() => null);
  let chats = chatsFor(user, db);
  let chatId = newChatId();
  let listed: ChatSummary[] = [];
  // Saved after every turn, so a chat survives closing the terminal; with an account it also syncs.
  const saveChat = async () => {
    if (!messages.some((m) => m.role === 'user')) return;
    await (chats.synced ?? chats.store)
      .save({ id: chatId, title: titleFor(messages), updatedAt: Date.now(), messages })
      .catch((e) => out(paint('yellow', `Could not save this chat: ${(e as Error).message}`)));
  };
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
      await saveChat();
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
  out(paint('dim', user ? `Account: ${user.email} (chats sync)` : 'Not logged in to a COLOSSEUM account: chats stay on this computer. See /account.'));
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
        chatId = newChatId();
        out(paint('dim', 'Started a fresh conversation.'));
      } else if (cmd === 'chats') {
        const r = chats.synced ? await chats.synced.list() : { chats: await chats.store.list(), error: undefined };
        listed = r.chats;
        if (r.error) out(paint('yellow', `Not synced: ${r.error}`));
        else if (chats.synced) out(paint('dim', 'Synced with your account.'));
        if (!listed.length) out('No saved chats yet.');
        listed.forEach((c, i) => out(`  ${String(i + 1).padStart(2)}. ${c.id === chatId ? paint('cyan', c.title) : c.title}${paint('dim', `  ${new Date(c.updatedAt).toLocaleString()}`)}`));
        if (listed.length) out(paint('dim', 'Continue one with /resume <number>.'));
      } else if (cmd === 'resume') {
        const pick = listed[Number(rest[0]) - 1];
        if (!pick) out('Run /chats first, then /resume <number>.');
        else {
          const saved = await chats.store.load(pick.id);
          messages = withSystem(system, dropUnansweredToolCalls(saved.messages));
          chatId = saved.id;
          out(paint('dim', `Continuing “${saved.title}” (${messages.length - 1} messages). Earlier tool results are part of it; files on this computer may differ.`));
        }
      } else if (cmd === 'account') {
        const before = user;
        user = await account(rl, db.auth, rest[0], user).catch((e) => (out(paint('red', (e as Error).message)), user));
        if (user?.email !== before?.email) {
          chats = chatsFor(user, db);
          chatId = newChatId(); // the current chat stays with the account it was made under
          messages = [system];
        }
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

/** Reads a line without showing it, for passwords: prints the prompt, then hides everything readline echoes but newlines. */
async function askSecret(rl: ReturnType<typeof createInterface>, q: string): Promise<string> {
  if (!process.stdin.isTTY) return rl.question(q);
  process.stdout.write(q);
  const write = process.stdout.write;
  process.stdout.write = ((chunk: string | Uint8Array, ...rest: never[]) =>
    /^\r?\n$/.test(String(chunk)) ? write.call(process.stdout, chunk, ...rest) : true) as typeof process.stdout.write;
  try {
    return await rl.question('');
  } finally {
    process.stdout.write = write;
  }
}

async function account(rl: ReturnType<typeof createInterface>, auth: ReturnType<typeof supabase>['auth'], action: string | undefined, user: User | null): Promise<User | null> {
  if (action === 'logout') {
    await logOut(auth);
    out(paint('dim', 'Logged out. Chats you make now stay on this computer.'));
    return null;
  }
  if (action === 'login') {
    const email = await rl.question('Email: ');
    const u = await logIn(email, await askSecret(rl, 'Password: '), auth);
    out(paint('green', `Logged in as ${u.email}. Your chats sync with your other devices.`));
    return u;
  }
  if (action === 'signup') {
    const name = await rl.question('Name: ');
    const email = await rl.question('Email: ');
    const u = await signUp(name, email, await askSecret(rl, 'Password (8+ characters): '), auth);
    if (!u) out(`We sent a confirmation link to ${email.trim()}. Open it, then run /account login.`);
    else out(paint('green', `Account created. Logged in as ${u.email}.`));
    return u ?? user;
  }
  if (action === 'reset') {
    const email = await rl.question('Email: ');
    await requestPasswordReset(email, auth);
    out(`If ${email.trim()} has an account, we emailed it a code.`);
    const u = await resetPassword(email, await rl.question('Code from the email: '), await askSecret(rl, 'New password: '), auth);
    out(paint('green', `Password changed. Logged in as ${u.email}.`));
    return u;
  }
  out(user ? `Logged in as ${user.name} <${user.email}>. Chats sync with your other devices.` : 'Not logged in. Chats stay on this computer.');
  out(paint('dim', 'Use /account login, /account signup, /account logout, or /account reset (forgot password).'));
  return user;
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
