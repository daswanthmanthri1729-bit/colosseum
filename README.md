# COLOSSEUM

An AI software engineer that works on your code, powered by **free models from [OpenRouter](https://openrouter.ai)**.

| App | Folder | What it is |
|---|---|---|
| **Terminal agent** | `apps/cli` | Works like Claude Code: run `colosseum` in a project and it explores, edits, runs commands and tests. Windows, macOS, Linux. |
| **Android app** | `apps/mobile` | A chat agent that edits files in the app's own workspace. It cannot run code. |
| Shared core | `packages/core` | OpenRouter client, the free-model check, the agent loop and the diff code, used by both apps. |

## Terminal agent

Requires Node.js 22.13 or newer.

```bash
git clone https://github.com/daswanthmanthri1729-bit/colosseum.git
cd colosseum
npm install
npm run build -w @colosseum/cli
npm install -g ./apps/cli
```

Then, inside any project folder:

```bash
colosseum
```

On first run it asks for an OpenRouter API key (create one free at https://openrouter.ai/keys), or set `OPENROUTER_API_KEY`.

**Tools the model can use**

| Tool | What it does | Needs your approval |
|---|---|---|
| `Read` | Read a file with line numbers | Only for files that look like secrets (`.env`, keys) |
| `Glob` | Find files by pattern | No |
| `Grep` | Search file contents | No (secret files are skipped) |
| `Edit` | Replace exact text in a file | Yes, shown as a diff |
| `Write` | Create or overwrite a file | Yes, shown as a diff |
| `Bash` | Run a command (PowerShell on Windows, bash elsewhere) | Yes |

For each approval you can choose **Yes**, **Yes for the rest of this session** (all edits, or that exact command), or **No** with a note telling the agent what to do instead. File tools only work inside the folder you started in. `--accept-edits` skips edit approvals; commands always ask.

**More**

- `colosseum -p "task"` runs one task and exits. `colosseum "task"` starts a session with a first task.
- `/model` lists free models and switches, `/clear` starts over, `/login` saves a key, `/exit` quits. Ctrl+C stops a running task.
- Project instructions: `COLOSSEUM.md`, `CLAUDE.md` or `AGENTS.md` in the project folder are given to the model. They cannot override the approval rules.
- Settings live in `~/.colosseum/config.json`, which is readable only by you on macOS and Linux.

**Free models only.** Only models OpenRouter currently prices at zero, with tool support, are offered. The price is checked again before every request. If your model stops being free, COLOSSEUM stops and asks you to pick another; it never switches to a paid one.

**Not built yet:** saving and resuming sessions, compacting long conversations, web fetch and search, sub-agents, MCP servers, `.gitignore`-aware search, and Markdown rendering. Free models are also much weaker than frontier models at long multi-step tasks.

## Android app

Every push that touches the app runs the **Android APK** workflow; download `colosseum-debug-apk` from the run's artifacts and install it. It can read and edit files in its own workspace but cannot run commands, because Android does not give apps those tools.

First launch: a splash screen with the COLOSSEUM logo, then **Log in** or **Sign up**, then **Connect OpenRouter**. The key you paste is checked with OpenRouter before it is saved, and the app then picks the free model with tool support and the largest context (change it in Settings).

- Accounts are stored **on the phone only**: there is no COLOSSEUM server, so an account does not carry over to another device. Passwords are hashed (PBKDF2-SHA256, 600,000 rounds, random salt) and never stored.
- Each account has its own OpenRouter key, kept in Android Keystore-backed storage. Settings shows the account, lets you change the key, and has **Log out**.

## Develop

```bash
npm install
npm test                      # all packages
npm run dev -w @colosseum/mobile
npm run sync -w @colosseum/mobile   # then open apps/mobile/android in Android Studio
```

The CLI test suite includes an end-to-end run of the built `colosseum` command against a local fake of the OpenRouter API. CI runs it on Windows, macOS and Linux.
