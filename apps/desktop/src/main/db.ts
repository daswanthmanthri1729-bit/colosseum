import { DatabaseSync } from 'node:sqlite';
import { newChatId, type ChatStore, type ChatSummary, type Message, type SavedChat } from '@colosseum/core';
import type { Agent, ConversationSummary, McpServer, Project } from '../shared/api';

const SCHEMA = `
CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS projects (path TEXT PRIMARY KEY, name TEXT NOT NULL, opened_at INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS conversations (
  id INTEGER PRIMARY KEY AUTOINCREMENT, root TEXT NOT NULL, title TEXT NOT NULL, agent_id TEXT NOT NULL,
  model TEXT NOT NULL, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS messages (
  conversation_id INTEGER NOT NULL REFERENCES conversations(id) ON DELETE CASCADE, seq INTEGER NOT NULL, json TEXT NOT NULL,
  PRIMARY KEY (conversation_id, seq));
CREATE TABLE IF NOT EXISTS agents (
  id TEXT PRIMARY KEY, name TEXT NOT NULL, description TEXT NOT NULL, prompt TEXT NOT NULL, model TEXT NOT NULL,
  tools TEXT NOT NULL, builtin INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS mcp_servers (id TEXT PRIMARY KEY, json TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS skill_state (name TEXT PRIMARY KEY, enabled INTEGER NOT NULL);
`;

export const BUILTIN_AGENTS: Agent[] = [
  {
    id: 'developer', name: 'Developer', builtin: true, model: '',
    description: 'Builds features end to end: explores, edits, runs and tests.',
    prompt: 'You are the Developer agent. Implement what the user asks completely, then run the tests or build to check your work.',
    tools: ['Read', 'Glob', 'Grep', 'Edit', 'Write', 'Bash', 'Skill', 'MCP'],
  },
  {
    id: 'debugger', name: 'Debugger', builtin: true, model: '',
    description: 'Reproduces a bug, finds the root cause, fixes it and proves the fix.',
    prompt: 'You are the Debugger agent. First reproduce the problem with a command. Find the root cause before editing. After the fix, rerun the reproduction and the tests.',
    tools: ['Read', 'Glob', 'Grep', 'Edit', 'Bash', 'Skill'],
  },
  {
    id: 'reviewer', name: 'Code Reviewer', builtin: true, model: '',
    description: 'Reviews code for bugs, security and clarity. Read-only.',
    prompt: 'You are the Code Reviewer agent. You can only read. Report concrete bugs, security problems and risky code, each with the file, line, a failing case and a fix. Do not invent problems.',
    tools: ['Read', 'Glob', 'Grep', 'Skill'],
  },
  {
    id: 'tester', name: 'Tester', builtin: true, model: '',
    description: 'Writes and runs tests; reports real results only.',
    prompt: 'You are the Testing agent. Find the test setup, add focused tests for the requested behaviour, run them, and report exactly what passed and failed. Never report a test as passing unless you ran it.',
    tools: ['Read', 'Glob', 'Grep', 'Edit', 'Write', 'Bash'],
  },
  {
    id: 'docs', name: 'Documentation', builtin: true, model: '',
    description: 'Writes READMEs, guides and code comments from the actual code.',
    prompt: 'You are the Documentation agent. Read the code first and document only what it really does. Keep it short and concrete.',
    tools: ['Read', 'Glob', 'Grep', 'Edit', 'Write'],
  },
];

export class Db {
  private db: DatabaseSync;

  constructor(file: string) {
    this.db = new DatabaseSync(file);
    this.db.exec('PRAGMA foreign_keys = ON; PRAGMA journal_mode = WAL;');
    this.db.exec(SCHEMA);
    // Sync columns, added to databases created before accounts existed. A conversation from another device has root ''.
    const cols = (this.db.prepare('PRAGMA table_info(conversations)').all() as { name: string }[]).map((c) => c.name);
    if (!cols.includes('cloud_id')) {
      this.db.exec('ALTER TABLE conversations ADD COLUMN cloud_id TEXT; ALTER TABLE conversations ADD COLUMN synced_at INTEGER; ALTER TABLE conversations ADD COLUMN account TEXT;');
      const set = this.db.prepare('UPDATE conversations SET cloud_id = ? WHERE id = ?');
      for (const { id } of this.db.prepare('SELECT id FROM conversations').all() as { id: number }[]) set.run(newChatId(), id);
      this.db.exec('CREATE UNIQUE INDEX conversations_cloud_id ON conversations (cloud_id)');
    }
    const insert = this.db.prepare('INSERT OR IGNORE INTO agents VALUES (?, ?, ?, ?, ?, ?, 1)');
    for (const a of BUILTIN_AGENTS) insert.run(a.id, a.name, a.description, a.prompt, a.model, JSON.stringify(a.tools));
  }

  close() {
    this.db.close();
  }

  getSetting(key: string): string | undefined {
    return (this.db.prepare('SELECT value FROM settings WHERE key = ?').get(key) as { value: string } | undefined)?.value;
  }

  setSetting(key: string, value: string | undefined) {
    if (value === undefined) this.db.prepare('DELETE FROM settings WHERE key = ?').run(key);
    else this.db.prepare('INSERT INTO settings VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value').run(key, value);
  }

  touchProject(path: string, name: string): Project {
    const openedAt = Date.now();
    this.db.prepare('INSERT INTO projects VALUES (?, ?, ?) ON CONFLICT(path) DO UPDATE SET opened_at = excluded.opened_at').run(path, name, openedAt);
    return { path, name, openedAt };
  }

  projects(): Project[] {
    return (this.db.prepare('SELECT path, name, opened_at FROM projects ORDER BY opened_at DESC').all() as { path: string; name: string; opened_at: number }[]).map(
      (r) => ({ path: r.path, name: r.name, openedAt: r.opened_at }),
    );
  }

  hasProject(path: string): boolean {
    return this.db.prepare('SELECT 1 FROM projects WHERE path = ?').get(path) !== undefined;
  }

  removeProject(path: string) {
    this.db.prepare('DELETE FROM projects WHERE path = ?').run(path);
  }

  createConversation(root: string, title: string, agentId: string, model: string): number {
    const now = Date.now();
    const r = this.db.prepare('INSERT INTO conversations (root, title, agent_id, model, created_at, updated_at, cloud_id) VALUES (?, ?, ?, ?, ?, ?, ?)').run(root, title, agentId, model, now, now, newChatId());
    return Number(r.lastInsertRowid);
  }

  conversation(id: number): ConversationSummary | undefined {
    const r = this.db.prepare('SELECT * FROM conversations WHERE id = ?').get(id) as ConvRow | undefined;
    return r && toSummary(r);
  }

  conversations(root?: string): ConversationSummary[] {
    const rows = (root
      ? this.db.prepare('SELECT * FROM conversations WHERE root = ? ORDER BY updated_at DESC').all(root)
      : this.db.prepare('SELECT * FROM conversations ORDER BY updated_at DESC LIMIT 500').all()) as unknown as ConvRow[];
    return rows.map(toSummary);
  }

  /** Moves a conversation from another device into a project, so it can be continued there. */
  adoptConversation(id: number, root: string) {
    this.db.prepare("UPDATE conversations SET root = ? WHERE id = ? AND root = ''").run(root, id);
  }

  cloudId(id: number): string | undefined {
    return (this.db.prepare('SELECT cloud_id FROM conversations WHERE id = ?').get(id) as { cloud_id: string } | undefined)?.cloud_id;
  }

  /**
   * This computer's conversations as a chat store for one account. Conversations another account synced are left out,
   * so logging in with a different account never uploads or deletes them; never-synced ones join the first account to sync.
   */
  chatsFor(account: string): ChatStore {
    const mine = 'cloud_id = ? AND (account IS NULL OR account = ?)';
    const row = (id: string) => this.db.prepare(`SELECT * FROM conversations WHERE ${mine}`).get(id, account) as (ConvRow & { synced_at: number | null }) | undefined;
    return {
      list: async () =>
        (this.db.prepare('SELECT cloud_id, title, updated_at, synced_at FROM conversations WHERE account IS NULL OR account = ?').all(account) as { cloud_id: string; title: string; updated_at: number; synced_at: number | null }[]).map(
          (r): ChatSummary => ({ id: r.cloud_id, title: r.title, updatedAt: r.updated_at, syncedAt: r.synced_at ?? undefined }),
        ),
      load: async (id) => {
        const r = row(id);
        if (!r) throw new Error('Conversation not found.');
        return { id, title: r.title, updatedAt: r.updated_at, syncedAt: r.synced_at ?? undefined, messages: this.messages(r.id) };
      },
      save: async (chat: SavedChat) => {
        this.db.exec('BEGIN');
        try {
          let id = row(chat.id)?.id;
          if (id === undefined)
            id = Number(this.db.prepare("INSERT INTO conversations (root, title, agent_id, model, created_at, updated_at, cloud_id) VALUES ('', ?, 'developer', '', ?, ?, ?)").run(chat.title, chat.updatedAt, chat.updatedAt, chat.id).lastInsertRowid);
          this.db.prepare('UPDATE conversations SET title = ?, updated_at = ?, synced_at = ?, account = ? WHERE id = ?').run(chat.title, chat.updatedAt, chat.syncedAt ?? null, account, id);
          this.db.prepare('DELETE FROM messages WHERE conversation_id = ?').run(id);
          const insert = this.db.prepare('INSERT INTO messages VALUES (?, ?, ?)');
          chat.messages.filter((m) => m.role !== 'system').forEach((m, i) => insert.run(id, i, JSON.stringify(m)));
          this.db.exec('COMMIT');
        } catch (e) {
          this.db.exec('ROLLBACK');
          throw e;
        }
      },
      remove: async (id) => void this.db.prepare(`DELETE FROM conversations WHERE ${mine}`).run(id, account),
    };
  }

  deleteConversation(id: number) {
    this.db.prepare('DELETE FROM conversations WHERE id = ?').run(id);
  }

  messages(id: number): Message[] {
    return (this.db.prepare('SELECT json FROM messages WHERE conversation_id = ? ORDER BY seq').all(id) as { json: string }[]).map((r) => JSON.parse(r.json));
  }

  /** Replaces the stored messages of a conversation in one transaction, so a crash never leaves half a history. */
  saveMessages(id: number, messages: Message[], model: string) {
    this.db.exec('BEGIN');
    try {
      this.db.prepare('DELETE FROM messages WHERE conversation_id = ?').run(id);
      const insert = this.db.prepare('INSERT INTO messages VALUES (?, ?, ?)');
      messages.forEach((m, i) => insert.run(id, i, JSON.stringify(m)));
      this.db.prepare('UPDATE conversations SET updated_at = ?, model = ? WHERE id = ?').run(Date.now(), model, id);
      this.db.exec('COMMIT');
    } catch (e) {
      this.db.exec('ROLLBACK');
      throw e;
    }
  }

  agents(): Agent[] {
    return (this.db.prepare('SELECT * FROM agents ORDER BY builtin DESC, name').all() as unknown as AgentRow[]).map((r) => ({
      id: r.id, name: r.name, description: r.description, prompt: r.prompt, model: r.model, tools: JSON.parse(r.tools), builtin: r.builtin === 1,
    }));
  }

  saveAgent(a: Agent) {
    const builtin = this.agents().find((x) => x.id === a.id)?.builtin ?? false;
    this.db
      .prepare('INSERT INTO agents VALUES (?, ?, ?, ?, ?, ?, ?) ON CONFLICT(id) DO UPDATE SET name=excluded.name, description=excluded.description, prompt=excluded.prompt, model=excluded.model, tools=excluded.tools')
      .run(a.id, a.name, a.description, a.prompt, a.model, JSON.stringify(a.tools), builtin ? 1 : 0);
  }

  deleteAgent(id: string) {
    this.db.prepare('DELETE FROM agents WHERE id = ? AND builtin = 0').run(id);
  }

  mcpServers(): McpServer[] {
    return (this.db.prepare('SELECT json FROM mcp_servers').all() as { json: string }[]).map((r) => JSON.parse(r.json));
  }

  saveMcpServer(s: McpServer) {
    this.db.prepare('INSERT INTO mcp_servers VALUES (?, ?) ON CONFLICT(id) DO UPDATE SET json = excluded.json').run(s.id, JSON.stringify(s));
  }

  deleteMcpServer(id: string) {
    this.db.prepare('DELETE FROM mcp_servers WHERE id = ?').run(id);
  }

  skillEnabled(name: string): boolean {
    const r = this.db.prepare('SELECT enabled FROM skill_state WHERE name = ?').get(name) as { enabled: number } | undefined;
    return r ? r.enabled === 1 : true;
  }

  setSkillEnabled(name: string, enabled: boolean) {
    this.db.prepare('INSERT INTO skill_state VALUES (?, ?) ON CONFLICT(name) DO UPDATE SET enabled = excluded.enabled').run(name, enabled ? 1 : 0);
  }
}

interface ConvRow { id: number; root: string; title: string; agent_id: string; model: string; updated_at: number }
interface AgentRow { id: string; name: string; description: string; prompt: string; model: string; tools: string; builtin: number }
const toSummary = (r: ConvRow): ConversationSummary => ({ id: r.id, root: r.root, title: r.title, agentId: r.agent_id, model: r.model, updatedAt: r.updated_at });
