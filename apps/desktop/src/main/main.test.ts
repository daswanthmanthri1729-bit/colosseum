import { mkdtemp, mkdir, readFile, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { permissionsFor } from './agent';
import { BUILTIN_AGENTS, Db } from './db';
import { McpClient, mcpToolName } from './mcp';
import { createSkill, importSkill, parseSkill, scanSkills } from './skills';

const tmp = () => mkdtemp(path.join(os.tmpdir(), 'colosseum-desk-'));

describe('Db', () => {
  it('stores projects, conversations and agents', async () => {
    const db = new Db(path.join(await tmp(), 'c.db'));
    expect(db.agents().map((a) => a.id).sort()).toEqual(BUILTIN_AGENTS.map((a) => a.id).sort());
    db.touchProject('/p', 'p');
    expect(db.hasProject('/p')).toBe(true);
    expect(db.hasProject('/etc')).toBe(false);
    const id = db.createConversation('/p', 'Fix bug', 'developer', 'm:free');
    db.saveMessages(id, [{ role: 'user', content: 'hi' }, { role: 'assistant', content: 'hello' }], 'm:free');
    expect(db.messages(id)).toEqual([{ role: 'user', content: 'hi' }, { role: 'assistant', content: 'hello' }]);
    expect(db.conversations('/p')[0]).toMatchObject({ id, title: 'Fix bug' });
    db.deleteConversation(id);
    expect(db.messages(id)).toEqual([]);
    db.deleteAgent('developer');
    expect(db.agents().some((a) => a.id === 'developer')).toBe(true); // built-ins cannot be deleted
    db.close();
  });
});

describe('skills', () => {
  it('parses and validates SKILL.md', () => {
    expect(parseSkill('---\nname: pdf-tools\ndescription: Work with PDFs\n---\n# Steps\nDo it.')).toEqual({ name: 'pdf-tools', description: 'Work with PDFs', body: '# Steps\nDo it.', errors: [] });
    expect(parseSkill('no frontmatter').errors[0]).toMatch(/frontmatter/);
    expect(parseSkill('---\nname: Bad Name\ndescription: x\n---\n').errors[0]).toMatch(/lowercase/);
    expect(parseSkill('---\nname: ok\n---\n').errors).toEqual(['Missing "description" in frontmatter.']);
  });

  it('imports a valid skill, refuses an invalid one, and scans with enabled state', async () => {
    const src = await tmp();
    await mkdir(path.join(src, 'good', 'references'), { recursive: true });
    await writeFile(path.join(src, 'good', 'SKILL.md'), '---\nname: good-skill\ndescription: Does good things\n---\nBody');
    await writeFile(path.join(src, 'good', 'references', 'notes.md'), 'notes');
    await mkdir(path.join(src, 'bad'));
    await writeFile(path.join(src, 'bad', 'SKILL.md'), 'oops');
    const user = path.join(await tmp(), 'skills');
    expect(await importSkill(path.join(src, 'good'), user)).toEqual({ imported: 'good-skill', errors: [] });
    expect((await importSkill(path.join(src, 'bad'), user)).errors.length).toBeGreaterThan(0);
    expect(await createSkill(user, { name: 'my-skill', description: 'Mine', body: 'Do X' })).toEqual([]);
    const skills = await scanSkills([{ dir: user, source: 'user' }], (n) => n !== 'my-skill');
    expect(skills.map((s) => [s.name, s.enabled, s.files])).toEqual([
      ['good-skill', true, ['SKILL.md', 'references/notes.md']],
      ['my-skill', false, ['SKILL.md']],
    ]);
    expect(await readFile(path.join(user, 'my-skill', 'SKILL.md'), 'utf8')).toContain('description: "Mine"');
  });
});

describe('McpClient', () => {
  it('connects over stdio, lists tools and calls one', async () => {
    const dir = await tmp();
    const server = path.join(dir, 'server.mjs');
    // A tiny MCP server: initialize, tools/list (two pages), tools/call echo.
    await writeFile(
      server,
      `import { createInterface } from 'node:readline';
const rl = createInterface({ input: process.stdin });
const send = (m) => process.stdout.write(JSON.stringify({ jsonrpc: '2.0', ...m }) + '\\n');
console.log('server log line that is not JSON');
rl.on('line', (l) => {
  const m = JSON.parse(l);
  if (m.method === 'initialize') send({ id: m.id, result: { protocolVersion: m.params.protocolVersion, capabilities: { tools: {} }, serverInfo: { name: 'fake' } } });
  if (m.method === 'tools/list' && !m.params.cursor) send({ id: m.id, result: { tools: [{ name: 'echo', description: 'Echo text', inputSchema: { type: 'object', properties: { text: { type: 'string' } } } }], nextCursor: 'p2' } });
  if (m.method === 'tools/list' && m.params.cursor) send({ id: m.id, result: { tools: [{ name: 'fail', inputSchema: { type: 'object' } }] } });
  if (m.method === 'tools/call' && m.params.name === 'echo') send({ id: m.id, result: { content: [{ type: 'text', text: 'echo: ' + m.params.arguments.text }] } });
  if (m.method === 'tools/call' && m.params.name === 'fail') send({ id: m.id, result: { content: [{ type: 'text', text: 'boom' }], isError: true } });
});`,
    );
    let exited = '';
    const client = new McpClient({ id: 'fake', name: 'Fake', command: process.execPath, args: [server], env: {}, enabled: true }, (e) => (exited = e));
    await client.connect();
    expect(client.tools.map((t) => t.name)).toEqual(['echo', 'fail']);
    expect(await client.callTool('echo', { text: 'hi' })).toBe('echo: hi');
    expect(await client.callTool('fail', {})).toBe('Error from MCP tool: boom');
    client.close();
    expect(exited).toBe('');
    expect(mcpToolName('my server', 'do.thing')).toBe('mcp__my_server__do_thing');
  });

  it('reports a server that cannot start', async () => {
    const client = new McpClient({ id: 'x', name: 'x', command: path.join(os.tmpdir(), 'no-such-binary-xyz'), args: [], env: {}, enabled: true }, () => {});
    await expect(client.connect()).rejects.toThrow();
  });
});

describe('autonomy modes', () => {
  it('maps to session permissions', () => {
    expect(permissionsFor('supervised')).toMatchObject({ acceptEdits: false, autoCommands: false });
    expect(permissionsFor('semi')).toMatchObject({ acceptEdits: true, autoCommands: false });
    expect(permissionsFor('autonomous')).toMatchObject({ acceptEdits: true, autoCommands: true });
  });
});
