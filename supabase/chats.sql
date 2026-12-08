-- COLOSSEUM saved-chat sync. Run once in Supabase: SQL Editor -> New query -> paste -> Run.
-- Row Level Security makes every row visible and writable only by the account that owns it.

create table if not exists public.chats (
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  id text not null check (id ~ '^[a-z0-9-]{1,64}$'),
  title text not null default '',
  updated_at bigint not null, -- milliseconds since 1970, as the app keeps it
  messages jsonb not null,
  primary key (user_id, id)
);

alter table public.chats enable row level security;

drop policy if exists "own chats: read" on public.chats;
drop policy if exists "own chats: add" on public.chats;
drop policy if exists "own chats: change" on public.chats;
drop policy if exists "own chats: delete" on public.chats;
create policy "own chats: read" on public.chats for select to authenticated using ((select auth.uid()) = user_id);
create policy "own chats: add" on public.chats for insert to authenticated with check ((select auth.uid()) = user_id);
create policy "own chats: change" on public.chats for update to authenticated using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);
create policy "own chats: delete" on public.chats for delete to authenticated using ((select auth.uid()) = user_id);

-- Logged-out visitors (the anon role) get no access at all.
revoke all on public.chats from anon;
grant select, insert, update, delete on public.chats to authenticated;
