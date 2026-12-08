import { describe, expect, it } from 'vitest';
import { runAgent, type Change } from './agent';
import type { Message } from '@colosseum/core';
import { safePath, type Workspace } from './workspace';

describe('safePath', () => {
  it('accepts plain relative paths', () => {
    expect(safePath('src/app.py')).toBe('src/app.py');
    expect(safePath('./README.md')).toBe('README.md');
  });
  it.each(['', '/etc/passwd', '../x', 'a/../../x', 'a//b', 'C:/x', 'a\\b', 'a/./b'])('rejects %j', (p) => {
    expect(() => safePath(p)).toThrow();
  });
});

function memoryWorkspace(files: Record<string, string> = {}): Workspace & { files: Record<string, string> } {
  return {
    files,
    list: async () => Object.keys(files).sort(),
    read: async (p) => {
      if (!(p in files)) throw new Error(`File does not exist: ${p}`);
      return files[p];
    },
    write: async (p, c) => void (files[p] = c),
    exists: async (p) => p in files,
    remove: async (p) => void delete files[safePath(p)],
  };
}

const call = (id: string, name: string, args: object): Message => ({
  role: 'assistant',
  content: null,
  tool_calls: [{ id, type: 'function', function: { name, arguments: JSON.stringify(args) } }],
});

function scripted(replies: Message[]) {
  const seen: Message[][] = [];
  return { seen, chat: async (msgs: Message[]) => (seen.push([...msgs]), replies.shift()!) };
}

describe('runAgent', () => {
  it('edits a file after approval and feeds results back to the model', async () => {
    const ws = memoryWorkspace({ 'app.py': 'print("hi $&")\n' });
    const model = scripted([
      call('1', 'read_file', { path: 'app.py' }),
      call('2', 'edit_file', { path: 'app.py', old_text: 'hi $&', new_text: 'hello $1' }),
      { role: 'assistant', content: 'Done.' },
    ]);
    const approvals: Change[] = [];
    const out = await runAgent([{ role: 'user', content: 'greet properly' }], {
      ws,
      chat: model.chat,
      approve: async (c) => (approvals.push(c), true),
      onMessage: () => {},
    });
    expect(ws.files['app.py']).toBe('print("hello $1")\n');
    expect(approvals).toEqual([{ path: 'app.py', before: 'print("hi $&")\n', after: 'print("hello $1")\n' }]);
    expect(model.seen[1].at(-1)).toMatchObject({ role: 'tool', tool_call_id: '1', content: 'print("hi $&")\n' });
    expect(out.at(-1)).toEqual({ role: 'assistant', content: 'Done.' });
  });

  it('does not write when the user rejects, and blocks path traversal', async () => {
    const ws = memoryWorkspace();
    const model = scripted([
      call('1', 'write_file', { path: 'a.txt', content: 'x' }),
      call('2', 'write_file', { path: '../escape.txt', content: 'x' }),
      { role: 'assistant', content: 'ok' },
    ]);
    await runAgent([{ role: 'user', content: 'go' }], { ws, chat: model.chat, approve: async () => false, onMessage: () => {} });
    expect(ws.files).toEqual({});
    expect(model.seen[1].at(-1)).toMatchObject({ content: 'The user rejected the change to a.txt.' });
    expect(model.seen[2].at(-1)).toMatchObject({ content: expect.stringMatching(/^Error: Invalid path/) });
  });

  it('reports an ambiguous edit instead of guessing', async () => {
    const ws = memoryWorkspace({ 'a.txt': 'x x' });
    const model = scripted([call('1', 'edit_file', { path: 'a.txt', old_text: 'x', new_text: 'y' }), { role: 'assistant', content: 'ok' }]);
    await runAgent([{ role: 'user', content: 'go' }], { ws, chat: model.chat, approve: async () => true, onMessage: () => {} });
    expect(ws.files['a.txt']).toBe('x x');
    expect(model.seen[1].at(-1)).toMatchObject({ content: 'Error: The text to replace occurs 2 times; include more surrounding lines so it matches once.' });
  });
});

