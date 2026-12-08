import type { Api, Channel, Events } from '../../shared/api';

declare global {
  interface Window {
    colosseum: {
      platform: string;
      invoke: (channel: string, ...args: unknown[]) => Promise<unknown>;
      on: (event: string, listener: (payload: unknown) => void) => () => void;
    };
  }
}

/** Calls the main process. Errors arrive as "Error invoking remote method 'x': Error: msg"; keep only msg. */
export async function call<K extends Channel>(channel: K, ...args: Parameters<Api[K]>): Promise<Awaited<ReturnType<Api[K]>>> {
  try {
    return (await window.colosseum.invoke(channel, ...args)) as Awaited<ReturnType<Api[K]>>;
  } catch (e) {
    throw new Error(String((e as Error).message).replace(/^Error invoking remote method '[^']+': (Error: )?/, ''));
  }
}

export function on<K extends keyof Events>(event: K, listener: (payload: Events[K]) => void): () => void {
  return window.colosseum.on(event, listener as (p: unknown) => void);
}

export const errorText = (e: unknown) => (e instanceof Error ? e.message : String(e));
