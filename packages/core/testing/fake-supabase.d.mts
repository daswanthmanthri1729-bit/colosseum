export interface FakeChatRow { owner: string; id: string; title: string; updated_at: number; messages: { role: string; content: string }[] }
export function startFakeSupabase(): Promise<{
  url: string;
  users: Map<string, { password: string; name: string }>;
  chats: Map<string, FakeChatRow>;
  close: () => void;
}>;
