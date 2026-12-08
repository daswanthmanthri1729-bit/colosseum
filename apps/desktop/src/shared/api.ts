// The contract between the renderer (untrusted UI) and the main process (files, processes, network, secrets).
import type { Message, Model } from '@colosseum/core';

export type Theme = 'system' | 'dark' | 'light';
export type Autonomy = 'supervised' | 'semi' | 'autonomous';

export interface AppSettings {
  theme: Theme;
  autonomy: Autonomy;
  defaultModel: string;
  onboarded: boolean;
  displayName: string;
  hasApiKey: boolean;
  apiKeyHint: string;
  keyProtection: string;
}

export interface EnvInfo {
  platform: string;
  arch: string;
  os: string;
  cpus: number;
  memoryGB: number;
  node: string | null;
  git: string | null;
  shells: string[];
}

export interface Project {
  path: string;
  name: string;
  openedAt: number;
}

export interface AccountUser {
  name: string;
  email: string;
}

export interface ConversationSummary {
  id: number;
  root: string;
  title: string;
  agentId: string;
  model: string;
  updatedAt: number;
}

export interface Agent {
  id: string;
  name: string;
  description: string;
  prompt: string;
  model: string; // empty: use the default model
  tools: string[];
  builtin: boolean;
}

export const AGENT_TOOLS = ['Read', 'Glob', 'Grep', 'Edit', 'Write', 'Bash', 'Skill', 'MCP'] as const;

export interface SearchHit {
  path: string;
  line: number;
  text: string;
}

export interface GitFile {
  path: string;
  status: string; // two-letter porcelain code, e.g. " M", "??"
}

export interface GitStatus {
  isRepo: boolean;
  branch: string;
  files: GitFile[];
}

export interface GitCommit {
  hash: string;
  author: string;
  date: string;
  subject: string;
}

export interface Skill {
  name: string;
  description: string;
  dir: string;
  source: 'user' | 'project';
  enabled: boolean;
  errors: string[];
  files: string[];
}

export interface McpServer {
  id: string;
  name: string;
  command: string;
  args: string[];
  env: Record<string, string>;
  enabled: boolean;
}

export interface McpStatus extends McpServer {
  state: 'stopped' | 'connecting' | 'connected' | 'error';
  error: string;
  tools: { name: string; description: string }[];
}

export interface RepoSummary {
  fullName: string;
  description: string;
  stars: number;
  language: string;
  license: string;
  updatedAt: string;
  url: string;
}

export interface RepoDetails extends RepoSummary {
  defaultBranch: string;
  openIssues: number;
  forks: number;
  readme: string;
  cloneUrl: string;
}

export type ApprovalRequest =
  | { kind: 'edit'; path: string; before: string | null; after: string }
  | { kind: 'command'; command: string; dangerous: boolean }
  | { kind: 'read-sensitive'; path: string }
  | { kind: 'mcp'; server: string; tool: string; args: string };

export type AgentEvent =
  | { type: 'text'; conversationId: number; text: string }
  | { type: 'message'; conversationId: number; message: Message }
  | { type: 'tool-start'; conversationId: number; callId: string; name: string; args: string }
  | { type: 'tool-result'; conversationId: number; callId: string; result: string }
  | { type: 'approval'; conversationId: number; requestId: string; request: ApprovalRequest }
  | { type: 'done'; conversationId: number; error?: string };

export interface Api {
  'settings:get': () => AppSettings;
  'settings:set': (patch: Partial<Pick<AppSettings, 'theme' | 'autonomy' | 'defaultModel' | 'onboarded' | 'displayName'>>) => AppSettings;
  'settings:setApiKey': (key: string) => AppSettings;
  'settings:clearApiKey': () => AppSettings;
  'env:detect': () => EnvInfo;
  'models:free': (force: boolean) => { models: Model[]; checkedAt: number };
  'projects:recent': () => Project[];
  'projects:open': (path?: string) => Project | null;
  'projects:create': (name: string) => Project | null;
  'projects:remove': (path: string) => void;
  'files:list': (root: string) => string[];
  'files:read': (root: string, path: string) => string;
  'files:write': (root: string, path: string, content: string) => void;
  'files:search': (root: string, pattern: string, caseInsensitive: boolean) => SearchHit[];
  'agent:start': (args: { root: string; conversationId?: number; text: string; agentId: string }) => number;
  'agent:approve': (requestId: string, answer: { allow: boolean; always?: boolean; feedback?: string }) => void;
  'agent:stop': (conversationId: number) => void;
  'agent:running': () => number[];
  'conversations:list': (root?: string) => ConversationSummary[];
  'conversations:get': (id: number) => { summary: ConversationSummary; messages: Message[] };
  'conversations:delete': (id: number) => void;
  'conversations:adopt': (id: number, root: string) => void;
  'account:get': () => AccountUser | null;
  'account:signUp': (name: string, email: string, password: string) => AccountUser | null;
  'account:logIn': (email: string, password: string) => AccountUser;
  'account:logOut': () => void;
  'account:requestReset': (email: string) => void;
  'account:reset': (email: string, code: string, password: string) => AccountUser;
  'chats:sync': () => { account: boolean; error?: string };
  'agents:list': () => Agent[];
  'agents:save': (agent: Agent) => Agent[];
  'agents:delete': (id: string) => Agent[];
  'terminal:create': (root: string) => number;
  'terminal:write': (id: number, data: string) => void;
  'terminal:resize': (id: number, cols: number, rows: number) => void;
  'terminal:kill': (id: number) => void;
  'git:status': (root: string) => GitStatus;
  'git:fileDiff': (root: string, path: string) => { before: string | null; after: string | null };
  'git:commit': (root: string, message: string) => string;
  'git:log': (root: string) => GitCommit[];
  'git:branches': (root: string) => { current: string; all: string[] };
  'git:checkout': (root: string, branch: string, create: boolean) => string;
  'git:init': (root: string) => string;
  'skills:list': (root?: string) => Skill[];
  'skills:read': (dir: string) => string;
  'skills:setEnabled': (name: string, enabled: boolean) => Skill[];
  'skills:import': () => { imported?: string; errors: string[] };
  'skills:create': (skill: { name: string; description: string; body: string }) => Skill[];
  'mcp:list': () => McpStatus[];
  'mcp:save': (server: McpServer) => McpStatus[];
  'mcp:delete': (id: string) => McpStatus[];
  'mcp:connect': (id: string) => McpStatus[];
  'mcp:disconnect': (id: string) => McpStatus[];
  'github:search': (query: string) => RepoSummary[];
  'github:repo': (fullName: string) => RepoDetails;
  'github:clone': (fullName: string) => Project | null;
  'shell:openExternal': (url: string) => void;
  'shell:reveal': (root: string, path: string) => void;
  'window:setTheme': (dark: boolean) => void;
}

export type Channel = keyof Api;

export const CHANNELS = [
  'settings:get', 'settings:set', 'settings:setApiKey', 'settings:clearApiKey', 'env:detect', 'models:free',
  'projects:recent', 'projects:open', 'projects:create', 'projects:remove',
  'files:list', 'files:read', 'files:write', 'files:search',
  'agent:start', 'agent:approve', 'agent:stop', 'agent:running',
  'conversations:list', 'conversations:get', 'conversations:delete', 'conversations:adopt',
  'account:get', 'account:signUp', 'account:logIn', 'account:logOut', 'account:requestReset', 'account:reset', 'chats:sync',
  'agents:list', 'agents:save', 'agents:delete',
  'terminal:create', 'terminal:write', 'terminal:resize', 'terminal:kill',
  'git:status', 'git:fileDiff', 'git:commit', 'git:log', 'git:branches', 'git:checkout', 'git:init',
  'skills:list', 'skills:read', 'skills:setEnabled', 'skills:import', 'skills:create',
  'mcp:list', 'mcp:save', 'mcp:delete', 'mcp:connect', 'mcp:disconnect',
  'github:search', 'github:repo', 'github:clone',
  'shell:openExternal', 'shell:reveal', 'window:setTheme',
] as const satisfies readonly Channel[];

export interface Events {
  'agent:event': AgentEvent;
  'terminal:data': { id: number; data: string };
  'terminal:exit': { id: number; code: number };
  'mcp:changed': McpStatus[];
}

export const EVENTS = ['agent:event', 'terminal:data', 'terminal:exit', 'mcp:changed'] as const satisfies readonly (keyof Events)[];
