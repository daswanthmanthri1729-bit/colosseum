# COLOSSEUM

An AI software engineer that works on your code, powered by **free models from [OpenRouter](https://openrouter.ai)**.

| App | Folder | What it is |
|---|---|---|
| **Terminal agent** | `apps/cli` | Works like Claude Code: run `colosseum` in a project and it explores, edits, runs commands and tests. Windows, macOS, Linux. |
| **Desktop app** | `apps/desktop` | A full workspace for Windows, macOS and Linux: AI chat with agents, code editor, terminal, Git, skills, MCP servers, GitHub search and clone, history. |
| **Android app** | `apps/mobile` | A chat agent that edits files in the app's own workspace. It cannot run code. |
| Shared core | `packages/core` | OpenRouter client, the free-model check, the agent loop and the diff code, used by every app. |
| Shared tools | `packages/tools` | File, search and shell tools with the approval rules, used by the terminal and desktop apps. |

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
- **Saved chats:** every chat is saved after each answer. `/chats` lists them and `/resume <n>` continues one.
- **COLOSSEUM account:** `/account signup`, `/account login`, `/account logout`, `/account reset` (forgot password, with a code from the email). When logged in, chats sync with the Android and desktop apps on the same account (after the one-time `supabase/chats.sql` setup). Chats made while logged out stay on this computer. The login session is kept in `~/.colosseum/session.json`, readable only by you; the password is never shown while you type it, and your OpenRouter key never goes to the account.

**Free models only.** Only models OpenRouter currently prices at zero, with tool support, are offered. The price is checked again before every request. If your model stops being free, COLOSSEUM stops and asks you to pick another; it never switches to a paid one.

**Not built yet:** compacting long conversations, web fetch and search, sub-agents, MCP servers, `.gitignore`-aware search, and Markdown rendering. Free models are also much weaker than frontier models at long multi-step tasks.

## Desktop app

Download the installer from the latest **Desktop** workflow run (artifacts `colosseum-desktop-Windows`, `-macOS`, `-Linux`). The builds are not code-signed yet, so Windows SmartScreen and macOS Gatekeeper warn on first launch.

- **First run** walks through your name, the tools found on the computer, your OpenRouter key (checked before it is saved), a free default model, how much agents may do without asking, and the theme.
- **AI Workspace**: pick an agent (Developer, Tester, Debugger, Code Reviewer, Documentation, or your own) and describe the task. Every file change is shown as a diff and every command is shown before it runs, as your permission setting requires.
- **Editor** (Monaco) with search across files, a **terminal** in the project folder (Ctrl+J), **Source Control** (diff, commit, branches, history), **Agents**, **Models**, **Skills** (`SKILL.md` folders), **MCP Servers**, **GitHub** (search, read the README, clone after a confirmation), **History**, **Settings**, and a command palette (Ctrl+K).
- The OpenRouter key is encrypted with Windows DPAPI, the macOS Keychain, or the Linux keyring. On Linux without a keyring it is only obfuscated, and Settings says so.

Every push runs the desktop end-to-end test on all three systems: the packaged app goes through setup, an agent task with approvals (against a local fake of OpenRouter), the editor, search, a Git commit, the other pages and the terminal.

## Android app

Every push that touches the app runs the **Android APK** workflow; download `colosseum-debug-apk` from the run's artifacts and install it. It can read and edit files in its own workspace but cannot run commands, because Android does not give apps those tools.

First launch: a splash screen with the COLOSSEUM logo, then **Log in** or **Sign up**, then **Connect OpenRouter**. The key you paste is checked with OpenRouter before it is saved, and the app then picks the free model with tool support and the largest context (change it in Settings).

- Accounts use **Supabase Auth**, so the same email and password work on any phone. If the Supabase project has *Confirm email* turned on, sign-up sends a link and you log in after opening it. The project URL and publishable key are in `apps/mobile/src/config.ts`; the publishable key is meant to ship in the app, and the secret (service_role) key must never go there. The login session is kept in Android Keystore-backed storage.
- **Forgot password?** on the login screen emails a code; enter it with a new password to log back in. A code is used instead of a link because a link cannot open the app. One-time setup in Supabase: Authentication → Emails → *Reset Password*, add `{{ .Token }}` to the message so the email shows the code.
- **Saved chats sync** to your account, so they appear on every phone you log in on. One-time setup: in Supabase open *SQL Editor*, paste [`supabase/chats.sql`](supabase/chats.sql) and run it. It creates the `chats` table with Row Level Security, so each account can only read and change its own chats. The phone keeps working offline and syncs when you open *Saved chats*; the newer edit wins. Workspace files are not synced.
- **Continue with Google** appears once Google is turned on in Supabase (the app asks the project, so the button never shows when it cannot work). Login opens Google in the phone's browser and returns through the app link `dev.colosseum.app://login-callback`, using PKCE so only this app can finish the login. Setup: create an OAuth client (type *Web application*) in Google Cloud with the redirect URI `https://<project>.supabase.co/auth/v1/callback`, paste its ID and secret in Supabase → Authentication → Sign In / Providers → Google, and add `dev.colosseum.app://login-callback` under Authentication → URL Configuration → Redirect URLs.
- Your OpenRouter key is **never sent to Supabase**: it stays on the phone and is only sent to OpenRouter.
- Each account has its own OpenRouter key (Android Keystore-backed storage), its own saved chats and its own workspace files. Settings shows the account, lets you change the key, and has **Log out**.
- **Saved chats**: every chat is saved on the phone as you work; the clock button reopens or deletes them.
- **Import from GitHub** (Files → Import): copies the text files of a public repository into the workspace after showing its license and size. Up to 400 files and 8 MB; images, binaries and dependency folders are left out. Nothing is run.
- Open a file to **share** it with another app or **delete** it.

## Develop

```bash
npm install
npm test                      # all packages
npm run dev -w @colosseum/desktop          # desktop app with hot reload
xvfb-run -a npm run e2e -w @colosseum/desktop   # desktop end-to-end test (drop xvfb-run on Windows/macOS)
npm run dev -w @colosseum/mobile
npm run sync -w @colosseum/mobile   # then open apps/mobile/android in Android Studio
```

The CLI test suite includes an end-to-end run of the built `colosseum` command against a local fake of the OpenRouter API. CI runs it on Windows, macOS and Linux.
