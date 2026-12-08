import { readFile } from 'node:fs/promises';
import { chat, dropUnansweredToolCalls, parseArgs, runAgent, type Message, type ToolCall } from '@colosseum/core';
import { buildSystemPrompt, isDangerousCommand, resolveInRoot, runTool, shellFor, TOOLS, autoDecision, type Decision, type PermissionRequest, type SessionPermissions } from '@colosseum/tools';
import type { Agent, AgentEvent, ApprovalRequest, Autonomy, Skill } from '../shared/api';
import type { Db } from './db';
import type { McpClient } from './mcp';
import { mcpToolName } from './mcp';
import { parseSkill, skillsPrompt } from './skills';

export interface AgentHost {
  db: Db;
  apiKey: () => string;
  base: string;
  defaultModel: () => string;
  autonomy: () => Autonomy;
  skills: (root: string) => Promise<Skill[]>;
  mcp: () => { server: string; client: McpClient }[];
  emit: (e: AgentEvent) => void;
}

interface Run {
  controller: AbortController;
  perms: SessionPermissions;
  allowedMcp: Set<string>;
}

const SKILL_TOOL = {
  type: 'function',
  function: {
    name: 'Skill',
    description: 'Load the instructions of an installed skill by name. Optionally read one of its supporting files.',
    parameters: { type: 'object', properties: { name: { type: 'string' }, file: { type: 'string', description: 'A file inside the skill folder' } }, required: ['name'] },
  },
};

export function permissionsFor(autonomy: Autonomy): SessionPermissions {
  return { acceptEdits: autonomy !== 'supervised', allowedCommands: new Set(), autoCommands: autonomy === 'autonomous' };
}

export class AgentRunner {
  private runs = new Map<number, Run>();
  private approvals = new Map<string, { conversationId: number; resolve: (d: Decision & { always?: boolean }) => void }>();
  private nextRequest = 1;

  constructor(private host: AgentHost) {}

  running(): number[] {
    return [...this.runs.keys()];
  }

  stop(conversationId: number) {
    this.runs.get(conversationId)?.controller.abort();
    for (const [id, a] of this.approvals) if (a.conversationId === conversationId) this.answer(id, { allow: false });
  }

  answer(requestId: string, d: { allow: boolean; always?: boolean; feedback?: string }) {
    const a = this.approvals.get(requestId);
    if (!a) return;
    this.approvals.delete(requestId);
    a.resolve(d.allow ? { allow: true, always: d.always } : { allow: false, feedback: d.feedback?.trim() || undefined });
  }

  /** Starts a turn in the background and returns the conversation id at once. */
  start(root: string, text: string, agent: Agent, conversationId?: number): number {
    const { db } = this.host;
    const model = agent.model || this.host.defaultModel();
    if (!model) throw new Error('Choose a model in Models first.');
    if (!this.host.apiKey()) throw new Error('Add your OpenRouter API key in Settings first.');
    if (conversationId !== undefined && this.runs.has(conversationId)) throw new Error('This conversation is already working.');
    const id = conversationId ?? db.createConversation(root, text.replace(/\s+/g, ' ').slice(0, 80), agent.id, model);
    const run: Run = { controller: new AbortController(), perms: permissionsFor(this.host.autonomy()), allowedMcp: new Set() };
    this.runs.set(id, run);
    void this.turn(id, root, text, agent, model, run).finally(() => this.runs.delete(id));
    return id;
  }

  private async turn(id: number, root: string, text: string, agent: Agent, model: string, run: Run) {
    const { db, emit } = this.host;
    let messages = db.messages(id).filter((m) => m.role !== 'system');
    messages.push({ role: 'user', content: text });
    db.saveMessages(id, messages, model);
    const signal = run.controller.signal;
    try {
      const skills = agent.tools.includes('Skill') ? await this.host.skills(root) : [];
      const mcp = agent.tools.includes('MCP') ? this.host.mcp() : [];
      const { prompt } = await buildSystemPrompt(root, shellFor().name);
      const system: Message = { role: 'system', content: `${prompt}\n\n${agent.prompt}${skillsPrompt(skills)}` };
      const tools = [
        ...TOOLS.filter((t) => agent.tools.includes(t.function.name)),
        ...(skills.some((s) => s.enabled) ? [SKILL_TOOL] : []),
        ...mcp.flatMap(({ server, client }) =>
          client.tools.map((t) => ({ type: 'function', function: { name: mcpToolName(server, t.name), description: t.description.slice(0, 1024), parameters: t.inputSchema } })),
        ),
      ];
      const allowed = new Set(tools.map((t) => t.function.name));
      await runAgent([system, ...messages], {
        chat: (m) => chat({ apiKey: this.host.apiKey(), model, messages: m, tools, base: this.host.base, signal, onText: (t) => emit({ type: 'text', conversationId: id, text: t }) }),
        runTool: async (call) => {
          emit({ type: 'tool-start', conversationId: id, callId: call.id, name: call.function.name, args: call.function.arguments });
          const result = allowed.has(call.function.name)
            ? await this.runOne(id, root, call, run, skills, mcp)
            : `Error: the ${agent.name} agent cannot use the ${call.function.name} tool.`;
          emit({ type: 'tool-result', conversationId: id, callId: call.id, result });
          return result;
        },
        onMessage: (m) => {
          messages.push(m);
          db.saveMessages(id, messages, model);
          emit({ type: 'message', conversationId: id, message: m });
        },
        maxSteps: 60,
      });
      emit({ type: 'done', conversationId: id });
    } catch (e) {
      messages = dropUnansweredToolCalls(messages);
      db.saveMessages(id, messages, model);
      emit({ type: 'done', conversationId: id, error: signal.aborted ? 'Stopped.' : (e as Error).message });
    }
  }

  private ask(conversationId: number, request: ApprovalRequest): Promise<Decision & { always?: boolean }> {
    const requestId = String(this.nextRequest++);
    return new Promise((resolve) => {
      this.approvals.set(requestId, { conversationId, resolve });
      this.host.emit({ type: 'approval', conversationId, requestId, request });
    });
  }

  private async runOne(id: number, root: string, call: ToolCall, run: Run, skills: Skill[], mcp: { server: string; client: McpClient }[]): Promise<string> {
    const name = call.function.name;
    if (name === 'Skill') return loadSkill(call, skills);
    const m = mcp.find(({ server, client }) => client.tools.some((t) => mcpToolName(server, t.name) === name));
    if (m) {
      const tool = m.client.tools.find((t) => mcpToolName(m.server, t.name) === name)!;
      const args = parseArgs(call);
      if (typeof args === 'string') return args;
      if (!run.allowedMcp.has(name)) {
        const d = await this.ask(id, { kind: 'mcp', server: m.server, tool: tool.name, args: JSON.stringify(args, null, 2) });
        if (!d.allow) return `The user did not allow the ${tool.name} tool.${d.feedback ? ` They said: ${d.feedback}` : ''}`;
        if (d.always) run.allowedMcp.add(name);
      }
      try {
        return await m.client.callTool(tool.name, args);
      } catch (e) {
        return `Error: ${(e as Error).message}`;
      }
    }
    return runTool(call, {
      root,
      signal: run.controller.signal,
      ask: async (req: PermissionRequest) => {
        const auto = autoDecision(req, run.perms);
        if (auto) return auto;
        const d = await this.ask(id, req.kind === 'command' ? { ...req, dangerous: isDangerousCommand(req.command) } : req);
        if (d.allow && d.always) {
          if (req.kind === 'edit') run.perms.acceptEdits = true;
          if (req.kind === 'command') run.perms.allowedCommands.add(req.command);
        }
        return d;
      },
    });
  }
}

async function loadSkill(call: ToolCall, skills: Skill[]): Promise<string> {
  const args = parseArgs(call);
  if (typeof args === 'string') return args;
  const skill = skills.find((s) => s.name === args.name && s.enabled);
  if (!skill) return `Error: no enabled skill named "${String(args.name)}". Available: ${skills.filter((s) => s.enabled).map((s) => s.name).join(', ') || 'none'}.`;
  try {
    if (typeof args.file === 'string' && args.file) return await readFile(await resolveInRoot(skill.dir, args.file), 'utf8');
    const { body } = parseSkill(await readFile(`${skill.dir}/SKILL.md`, 'utf8'));
    const others = skill.files.filter((f) => f !== 'SKILL.md');
    return `${body}${others.length ? `\n\nSupporting files (read with Skill and "file"): ${others.join(', ')}` : ''}`;
  } catch (e) {
    return `Error: ${(e as Error).message}`;
  }
}
