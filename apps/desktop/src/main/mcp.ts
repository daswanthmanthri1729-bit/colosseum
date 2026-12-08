// Minimal Model Context Protocol client over stdio: newline-delimited JSON-RPC 2.0.
import { spawn, type ChildProcess } from 'node:child_process';
import type { McpServer } from '../shared/api';

export interface McpTool {
  name: string;
  description: string;
  inputSchema: Record<string, unknown>;
}

const PROTOCOL_VERSION = '2025-06-18';
const TIMEOUT_MS = 60_000;

export class McpClient {
  tools: McpTool[] = [];
  private child?: ChildProcess;
  private nextId = 1;
  private pending = new Map<number, { resolve: (v: unknown) => void; reject: (e: Error) => void; timer: NodeJS.Timeout }>();
  private stderr = '';

  constructor(private server: McpServer, private onExit: (error: string) => void) {}

  async connect(): Promise<void> {
    const { command, args, env } = this.server;
    // Windows needs a shell to find npx.cmd and similar launchers.
    this.child = spawn(command, args, { env: { ...process.env, ...env }, stdio: ['pipe', 'pipe', 'pipe'], shell: process.platform === 'win32', windowsHide: true });
    let buffer = '';
    this.child.stdout!.on('data', (d: Buffer) => {
      buffer += d.toString('utf8');
      let i: number;
      while ((i = buffer.indexOf('\n')) >= 0) {
        const line = buffer.slice(0, i).trim();
        buffer = buffer.slice(i + 1);
        if (line) this.handle(line);
      }
    });
    this.child.stderr!.on('data', (d: Buffer) => (this.stderr = (this.stderr + d.toString()).slice(-4000)));
    this.child.on('error', (e) => this.fail(`Could not start "${command}": ${e.message}`));
    this.child.on('exit', (code) => this.fail(`The server exited (code ${code}). ${this.stderr.trim().split('\n').slice(-3).join(' ')}`.trim()));
    await this.request('initialize', { protocolVersion: PROTOCOL_VERSION, capabilities: {}, clientInfo: { name: 'COLOSSEUM', version: '0.1.0' } });
    this.notify('notifications/initialized');
    this.tools = [];
    let cursor: string | undefined;
    do {
      const page = (await this.request('tools/list', cursor ? { cursor } : {})) as { tools?: McpTool[]; nextCursor?: string };
      this.tools.push(...(page.tools ?? []).map((t) => ({ name: t.name, description: t.description ?? '', inputSchema: t.inputSchema ?? { type: 'object' } })));
      cursor = page.nextCursor;
    } while (cursor);
  }

  async callTool(name: string, args: Record<string, unknown>): Promise<string> {
    const r = (await this.request('tools/call', { name, arguments: args })) as { content?: { type: string; text?: string }[]; isError?: boolean };
    const text = (r.content ?? []).map((c) => (c.type === 'text' ? c.text : `[${c.type} content]`)).join('\n');
    return r.isError ? `Error from MCP tool: ${text}` : text || '(no output)';
  }

  close() {
    this.onExit = () => {};
    this.child?.kill();
    this.fail('Disconnected.');
  }

  private handle(line: string) {
    let msg: { id?: number; method?: string; result?: unknown; error?: { message: string } };
    try {
      msg = JSON.parse(line);
    } catch {
      return; // servers sometimes log to stdout; ignore non-JSON lines
    }
    if (msg.method !== undefined && msg.id !== undefined) {
      // A request from the server. We support ping only; refuse the rest (sampling, roots).
      const reply = msg.method === 'ping' ? { result: {} } : { error: { code: -32601, message: 'Not supported by COLOSSEUM' } };
      this.child?.stdin?.write(`${JSON.stringify({ jsonrpc: '2.0', id: msg.id, ...reply })}\n`);
      return;
    }
    const p = msg.id !== undefined ? this.pending.get(msg.id) : undefined;
    if (!p) return;
    this.pending.delete(msg.id!);
    clearTimeout(p.timer);
    if (msg.error) p.reject(new Error(msg.error.message));
    else p.resolve(msg.result);
  }

  private request(method: string, params: unknown): Promise<unknown> {
    const id = this.nextId++;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error(`MCP request "${method}" timed out.`));
      }, TIMEOUT_MS);
      this.pending.set(id, { resolve, reject, timer });
      this.child?.stdin?.write(`${JSON.stringify({ jsonrpc: '2.0', id, method, params })}\n`);
    });
  }

  private notify(method: string) {
    this.child?.stdin?.write(`${JSON.stringify({ jsonrpc: '2.0', method })}\n`);
  }

  private fail(error: string) {
    for (const p of this.pending.values()) {
      clearTimeout(p.timer);
      p.reject(new Error(error));
    }
    this.pending.clear();
    const cb = this.onExit;
    this.onExit = () => {};
    cb(error);
  }
}

/** Tool names the model sees: mcp__<server>__<tool>, limited to the characters providers accept. */
export const mcpToolName = (server: string, tool: string) => `mcp__${server}__${tool}`.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 64);
