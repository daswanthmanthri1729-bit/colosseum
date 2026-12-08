import type { Message, ToolCall } from './openrouter';

export interface LoopDeps {
  chat: (messages: Message[]) => Promise<Message>;
  runTool: (call: ToolCall) => Promise<string>;
  onMessage?: (m: Message) => void;
  maxSteps?: number;
}

/** Runs the tool loop until the model answers without tool calls. Returns the full conversation. */
export async function runAgent(history: Message[], { chat, runTool, onMessage, maxSteps = 50 }: LoopDeps): Promise<Message[]> {
  const messages = [...history];
  for (let step = 0; step < maxSteps; step++) {
    const reply = await chat(messages);
    messages.push(reply);
    onMessage?.(reply);
    if (reply.role !== 'assistant' || !reply.tool_calls) return messages;
    for (const call of reply.tool_calls) {
      const result: Message = { role: 'tool', tool_call_id: call.id, content: await runTool(call) };
      messages.push(result);
      onMessage?.(result);
    }
  }
  throw new Error(`Stopped after ${maxSteps} steps without a final answer.`);
}

/** Parses tool-call arguments; returns an error string for the model instead of throwing. */
export function parseArgs(call: ToolCall): Record<string, unknown> | string {
  try {
    const v = JSON.parse(call.function.arguments || '{}');
    return v && typeof v === 'object' && !Array.isArray(v) ? v : 'Error: tool arguments must be a JSON object.';
  } catch {
    return 'Error: tool arguments were not valid JSON.';
  }
}

/** Replaces exactly one occurrence (or all, when asked) of oldText. Throws with a message the model can act on. */
export function applyEdit(text: string, oldText: string, newText: string, replaceAll = false): string {
  if (!oldText) throw new Error('The text to replace must not be empty.');
  const count = text.split(oldText).length - 1;
  if (count === 0) throw new Error('The text to replace was not found in the file.');
  if (count > 1 && !replaceAll) throw new Error(`The text to replace occurs ${count} times; include more surrounding lines so it matches once.`);
  return replaceAll ? text.split(oldText).join(newText) : text.replace(oldText, () => newText);
}

/** After an interrupted turn, removes an assistant tool request that has no results, so the next request is valid. */
export function dropUnansweredToolCalls(messages: Message[]): Message[] {
  for (let i = messages.length - 1; i >= 0; i--) {
    const m = messages[i];
    if (m.role === 'assistant' && m.tool_calls) {
      const answered = messages.slice(i + 1).filter((x) => x.role === 'tool').length;
      return answered >= m.tool_calls.length ? messages : messages.slice(0, i);
    }
    if (m.role === 'user') return messages;
  }
  return messages;
}
