import { History as HistoryIcon, MessageSquare, Trash2 } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import type { ConversationSummary } from '../../../shared/api';
import { call, errorText } from '../api';
import { useApp } from '../context';
import { Badge, Card, Empty, ErrorBox, IconButton, Input, PageHeader, Spinner, timeAgo } from '../ui';

export default function HistoryPage() {
  const { project, setProject, openConversation, running } = useApp();
  const [convs, setConvs] = useState<ConversationSummary[] | null>(null);
  const [filter, setFilter] = useState('');
  const [error, setError] = useState('');
  const [sync, setSync] = useState<{ account: boolean; error?: string } | 'syncing'>('syncing');

  const load = () => void call('conversations:list').then(setConvs, (e) => setError(errorText(e)));
  useEffect(() => {
    load(); // this computer's list right away, then again after syncing with the account
    void call('chats:sync').then(
      (r) => (setSync(r), r.account && load()),
      (e) => setSync({ account: true, error: errorText(e) }),
    );
  }, []);

  const groups = useMemo(() => {
    const f = (convs ?? []).filter((c) => `${c.title} ${c.root} ${c.model}`.toLowerCase().includes(filter.toLowerCase())).sort((a, b) => Number(!!a.root) - Number(!!b.root));
    const map = new Map<string, ConversationSummary[]>();
    for (const c of f) map.set(c.root, [...(map.get(c.root) ?? []), c]);
    return [...map];
  }, [convs, filter]);

  const open = async (c: ConversationSummary) => {
    setError('');
    if (!c.root) {
      // From another device: it has no folder here, so it continues in the open project.
      if (!project) return setError('Open a project first, then continue this conversation in it.');
      if (!confirm(`Continue “${c.title}” in ${project.name}? The agent will work on the files of this project.`)) return;
      try {
        await call('conversations:adopt', c.id, project.path);
        openConversation(c.id);
      } catch (e) {
        setError(errorText(e));
      }
      return;
    }
    try {
      const p = await call('projects:open', c.root);
      if (!p) return;
      setProject(p);
      openConversation(c.id);
    } catch (e) {
      setError(`Could not open ${c.root}: ${errorText(e)}`);
    }
  };

  const remove = async (c: ConversationSummary) => {
    const where = sync !== 'syncing' && sync.account ? ' from all your devices' : '';
    if (!confirm(`Delete “${c.title}”${where}? This cannot be undone. Files the agent changed are not affected.`)) return;
    try {
      await call('conversations:delete', c.id);
      load();
    } catch (e) {
      setError(errorText(e));
    }
  };

  return (
    <div className="flex h-full flex-col">
      <PageHeader
        title="History"
        description={
          sync === 'syncing' ? 'Syncing with your account…'
          : !sync.account ? 'Every conversation with the agents, grouped by project. Stored on this computer; log in to a COLOSSEUM account in Settings to sync.'
          : sync.error ? `Not synced: ${sync.error}`
          : 'Every conversation with the agents, grouped by project. Synced with your account.'
        }
      />
      <div className="min-h-0 flex-1 overflow-y-auto">
        <div className="mx-auto flex max-w-4xl flex-col gap-4 px-6 py-5">
          <Input placeholder="Search conversations" aria-label="Search conversations" value={filter} onChange={(e) => setFilter(e.target.value)} />
          {error && <ErrorBox>{error}</ErrorBox>}
          {!convs && <Spinner />}
          {convs?.length === 0 && (
            <Empty icon={<HistoryIcon size={28} />} title="No conversations yet">
              Open a project and ask an agent something in the AI Workspace.
            </Empty>
          )}
          {convs && convs.length > 0 && groups.length === 0 && <p className="text-[13px] text-muted">Nothing matches “{filter}”.</p>}
          {groups.map(([root, list]) => (
            <section key={root} aria-label={root}>
              <h2 className="mb-1.5 truncate text-xs font-medium text-muted" title={root || undefined}>
                {root || 'From your other devices: opens in the current project'}
              </h2>
              <Card>
                <ul>
                  {list.map((c) => (
                    <li key={c.id} className="flex items-center gap-3 border-b border-line px-3 py-2 last:border-0">
                      <MessageSquare size={15} className="shrink-0 text-faint" aria-hidden />
                      <button onClick={() => void open(c)} className="min-w-0 flex-1 text-left">
                        <p className="truncate text-[13px] hover:text-accent">{c.title}</p>
                        <p className="truncate text-xs text-faint">
                          {c.agentId} · <span className="font-mono">{c.model}</span> · {timeAgo(c.updatedAt)}
                        </p>
                      </button>
                      {running.includes(c.id) && <Badge tone="accent">Working</Badge>}
                      <IconButton label={`Delete ${c.title}`} onClick={() => void remove(c)} disabled={running.includes(c.id)}>
                        <Trash2 size={14} />
                      </IconButton>
                    </li>
                  ))}
                </ul>
              </Card>
            </section>
          ))}
        </div>
      </div>
    </div>
  );
}
