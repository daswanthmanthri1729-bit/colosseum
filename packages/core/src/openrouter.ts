export const OPENROUTER_URL = 'https://openrouter.ai/api/v1';

export interface Model {
  id: string;
  name: string;
  context_length?: number;
  pricing?: Record<string, string>;
  supported_parameters?: string[];
}

export interface ToolCall {
  id: string;
  type: 'function';
  function: { name: string; arguments: string };
}

export type Message =
  | { role: 'system' | 'user'; content: string }
  | { role: 'assistant'; content: string | null; tool_calls?: ToolCall[] }
  | { role: 'tool'; tool_call_id: string; content: string };

// Free means every listed price is exactly zero, as the provider reports it right now.
export function isFree(m: Model): boolean {
  const p = m.pricing;
  if (!p || p.prompt === undefined || p.completion === undefined) return false;
  return Object.values(p).every((v) => Number(v) === 0);
}

export function canUseTools(m: Model): boolean {
  return m.supported_parameters?.includes('tools') ?? false;
}

type ApiBody = { error?: { message?: string }; choices?: { message?: { content?: string | null; tool_calls?: ToolCall[] } }[] };

let cache: { base: string; at: number; models: Model[] } | undefined;

export async function fetchModels(base = OPENROUTER_URL, maxAgeMs = 60_000): Promise<Model[]> {
  if (cache && cache.base === base && Date.now() - cache.at < maxAgeMs) return cache.models;
  const res = await fetch(`${base}/models`);
  if (!res.ok) throw new Error(`Could not load models (HTTP ${res.status}).`);
  const body = (await res.json()) as { data: Model[] };
  cache = { base, at: Date.now(), models: body.data };
  return body.data;
}

export async function freeToolModels(base = OPENROUTER_URL): Promise<Model[]> {
  return (await fetchModels(base)).filter((m) => isFree(m) && canUseTools(m));
}

/** Asks OpenRouter whether the key is valid. Throws a readable error when it is not. */
export async function checkKey(apiKey: string, base = OPENROUTER_URL): Promise<void> {
  const res = await fetch(`${base}/key`, { headers: { Authorization: `Bearer ${apiKey}` } });
  if (res.status === 401 || res.status === 403) throw new Error('OpenRouter rejected this key. Check it at openrouter.ai/keys.');
  if (!res.ok) throw new Error(`OpenRouter could not check the key (HTTP ${res.status}). Try again.`);
}

/** Throws unless the model is free right now. Called before every request; never falls back to another model. */
export async function assertFree(modelId: string, base = OPENROUTER_URL): Promise<void> {
  const m = (await fetchModels(base)).find((x) => x.id === modelId);
  if (!m) throw new Error(`Model "${modelId}" is not available right now. Pick another model.`);
  if (!isFree(m)) throw new Error(`Model "${modelId}" is no longer free, so COLOSSEUM will not use it. Pick another model.`);
}

export interface ChatRequest {
  apiKey: string;
  model: string;
  messages: Message[];
  tools: unknown[];
  base?: string;
  signal?: AbortSignal;
  onText?: (chunk: string) => void;
}

export async function chat({ apiKey, model, messages, tools, base = OPENROUTER_URL, signal, onText }: ChatRequest): Promise<Message> {
  await assertFree(model, base);
  const res = await fetch(`${base}/chat/completions`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json', 'X-Title': 'COLOSSEUM' },
    body: JSON.stringify({ model, messages, tools, stream: true }),
    signal,
  });
  if (!res.ok) {
    const body = (await res.json().catch(() => ({}))) as ApiBody;
    if (res.status === 401) throw new Error('The API key was rejected.');
    throw new Error(`Model provider error: ${body.error?.message ?? `HTTP ${res.status}`}`);
  }
  // Providers that ignore stream:true answer with one JSON body.
  if (!res.headers.get('content-type')?.includes('text/event-stream')) {
    const body = (await res.json()) as ApiBody;
    if (body.error) throw new Error(`Model provider error: ${body.error.message}`);
    const m = body.choices?.[0]?.message;
    if (!m) throw new Error('The model returned no reply.');
    if (m.content) onText?.(m.content);
    return { role: 'assistant', content: m.content ?? null, tool_calls: m.tool_calls?.length ? m.tool_calls : undefined };
  }
  return readStream(res.body!, onText);
}

/** Assembles an OpenAI-style server-sent-event stream into one assistant message. */
export async function readStream(body: ReadableStream<Uint8Array>, onText?: (chunk: string) => void): Promise<Message> {
  let content = '';
  const calls: ToolCall[] = [];
  let buffer = '';
  const decoder = new TextDecoder();
  const reader = body.getReader();
  for (;;) {
    const { done, value } = await reader.read();
    buffer += decoder.decode(value, { stream: !done });
    const lines = buffer.split('\n');
    buffer = done ? '' : lines.pop()!;
    for (const raw of lines) {
      const line = raw.trim();
      if (!line.startsWith('data:')) continue; // comments like ": OPENROUTER PROCESSING"
      const data = line.slice(5).trim();
      if (data === '[DONE]') continue;
      const chunk = JSON.parse(data);
      if (chunk.error) throw new Error(`Model provider error: ${chunk.error.message}`);
      const delta = chunk.choices?.[0]?.delta ?? {};
      if (delta.content) {
        content += delta.content;
        onText?.(delta.content);
      }
      for (const d of delta.tool_calls ?? []) {
        const c = (calls[d.index ?? 0] ??= { id: '', type: 'function', function: { name: '', arguments: '' } });
        if (d.id) c.id = d.id;
        if (d.function?.name) c.function.name += d.function.name;
        if (d.function?.arguments) c.function.arguments += d.function.arguments;
      }
    }
    if (done) break;
  }
  const toolCalls = calls.filter(Boolean).map((c, i) => ({ ...c, id: c.id || `call_${i}` }));
  return { role: 'assistant', content: content || null, tool_calls: toolCalls.length ? toolCalls : undefined };
}
