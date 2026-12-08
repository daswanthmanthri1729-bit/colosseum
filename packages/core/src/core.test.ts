import { afterEach, describe, expect, it, vi } from 'vitest';
import { applyEdit } from './agent';
import { diffLines } from './diff';
import { assertFree, checkKey, isFree, readStream, type Model } from './openrouter';

describe('free-model checks', () => {
  const m = (pricing?: Record<string, string>): Model => ({ id: 'x', name: 'x', pricing });
  it('is free only when every price is zero', () => {
    expect(isFree(m({ prompt: '0', completion: '0', request: '0' }))).toBe(true);
    expect(isFree(m({ prompt: '0', completion: '0.000001' }))).toBe(false);
    expect(isFree(m({ prompt: '0', completion: '0', image: '0.01' }))).toBe(false);
    expect(isFree(m({ prompt: '-1', completion: '-1' }))).toBe(false);
    expect(isFree(m(undefined))).toBe(false);
    expect(isFree(m({ prompt: '0' }))).toBe(false);
  });

  afterEach(() => vi.unstubAllGlobals());
  it('refuses a model that became paid', async () => {
    const models = [{ id: 'paid/model', name: 'p', pricing: { prompt: '0.001', completion: '0.002' } }];
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ data: models }))));
    await expect(assertFree('paid/model')).rejects.toThrow(/no longer free/);
  });
});


describe('diffLines', () => {
  it('marks only the changed line', () => {
    expect(diffLines('a\nb\nc', 'a\nB\nc')).toEqual([
      { kind: ' ', text: 'a' },
      { kind: '-', text: 'b' },
      { kind: '+', text: 'B' },
      { kind: ' ', text: 'c' },
    ]);
  });
});

describe('applyEdit', () => {
  it('replaces literally, once or all', () => {
    expect(applyEdit('a $& a', '$&', '$1')).toBe('a $1 a');
    expect(applyEdit('x x', 'x', 'y', true)).toBe('y y');
    expect(() => applyEdit('x x', 'x', 'y')).toThrow(/occurs 2 times/);
    expect(() => applyEdit('x', 'z', 'y')).toThrow(/not found/);
  });
});

describe('readStream', () => {
  it('assembles text and split tool-call arguments', async () => {
    const events = [
      ': OPENROUTER PROCESSING',
      'data: {"choices":[{"delta":{"content":"Hel"}}]}',
      'data: {"choices":[{"delta":{"content":"lo"}}]}',
      'data: {"choices":[{"delta":{"tool_calls":[{"index":0,"id":"c1","function":{"name":"Read","arguments":"{\\"file_"}}]}}]}',
      'data: {"choices":[{"delta":{"tool_calls":[{"index":0,"function":{"arguments":"path\\":\\"a\\"}"}}]}}]}',
      'data: [DONE]',
    ].join('\n\n');
    // Split mid-line to prove chunk boundaries do not matter.
    const bytes = new TextEncoder().encode(events);
    const body = new ReadableStream({ start(c) { c.enqueue(bytes.slice(0, 50)); c.enqueue(bytes.slice(50)); c.close(); } });
    const seen: string[] = [];
    const m = await readStream(body, (t) => seen.push(t));
    expect(seen.join('')).toBe('Hello');
    expect(m).toEqual({ role: 'assistant', content: 'Hello', tool_calls: [{ id: 'c1', type: 'function', function: { name: 'Read', arguments: '{"file_path":"a"}' } }] });
  });
});

import { dropUnansweredToolCalls } from './agent';
describe('dropUnansweredToolCalls', () => {
  it('removes a tool request left without results by Ctrl+C', () => {
    const call = { id: 'a', type: 'function' as const, function: { name: 'Read', arguments: '{}' } };
    const base = [{ role: 'user' as const, content: 'hi' }];
    const asked = [...base, { role: 'assistant' as const, content: null, tool_calls: [call] }];
    expect(dropUnansweredToolCalls(asked)).toEqual(base);
    const answered = [...asked, { role: 'tool' as const, tool_call_id: 'a', content: 'ok' }];
    expect(dropUnansweredToolCalls(answered)).toEqual(answered);
  });
});

describe('checkKey', () => {
  afterEach(() => vi.unstubAllGlobals());
  it('accepts a valid key and explains a rejected one', async () => {
    const fetchMock = vi.fn(async (_url: string, init: RequestInit) =>
      new Response('{}', { status: (init.headers as Record<string, string>).Authorization === 'Bearer good' ? 200 : 401 }),
    );
    vi.stubGlobal('fetch', fetchMock);
    await expect(checkKey('good', 'http://x')).resolves.toBeUndefined();
    expect(fetchMock.mock.calls[0][0]).toBe('http://x/key');
    await expect(checkKey('bad', 'http://x')).rejects.toThrow('OpenRouter rejected this key');
  });
});
