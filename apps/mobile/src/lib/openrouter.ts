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

// Free means every listed price is exactly zero, as OpenRouter reports it right now.
export function isFree(m: Model): boolean {
  const p = m.pricing;
  if (!p || p.prompt === undefined || p.completion === undefined) return false;
  return Object.values(p).every((v) => Number(v) === 0);
}

export function canUseTools(m: Model): boolean {
  return m.supported_parameters?.includes('tools') ?? false;
}

let cache: { at: number; models: Model[] } | undefined;

export async function fetchModels(maxAgeMs = 60_000): Promise<Model[]> {
  if (cache && Date.now() - cache.at < maxAgeMs) return cache.models;
  const res = await fetch(`${OPENROUTER_URL}/models`);
  if (!res.ok) throw new Error(`Could not load models from OpenRouter (HTTP ${res.status}).`);
  const body = (await res.json()) as { data: Model[] };
  cache = { at: Date.now(), models: body.data };
  return body.data;
}

export async function freeToolModels(): Promise<Model[]> {
  return (await fetchModels()).filter((m) => isFree(m) && canUseTools(m));
}

/** Throws unless the model is free right now. Called before every request; never falls back to another model. */
export async function assertFree(modelId: string): Promise<void> {
  const m = (await fetchModels()).find((x) => x.id === modelId);
  if (!m) throw new Error(`Model "${modelId}" is not available on OpenRouter right now. Pick another in Settings.`);
  if (!isFree(m)) throw new Error(`Model "${modelId}" is no longer free, so COLOSSEUM will not use it. Pick another in Settings.`);
}

export async function chat(apiKey: string, model: string, messages: Message[], tools: unknown[]): Promise<Message> {
  await assertFree(model);
  const res = await fetch(`${OPENROUTER_URL}/chat/completions`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json', 'X-Title': 'COLOSSEUM' },
    body: JSON.stringify({ model, messages, tools }),
  });
  const body = await res.json().catch(() => ({}));
  if (!res.ok || body.error) {
    const msg = body.error?.message ?? `HTTP ${res.status}`;
    throw new Error(res.status === 401 ? 'OpenRouter rejected the API key.' : `OpenRouter error: ${msg}`);
  }
  const reply = body.choices?.[0]?.message;
  if (!reply) throw new Error('OpenRouter returned no reply.');
  return { role: 'assistant', content: reply.content ?? null, tool_calls: reply.tool_calls?.length ? reply.tool_calls : undefined };
}
