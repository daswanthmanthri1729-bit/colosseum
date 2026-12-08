import { Code2, FolderOpen, FolderPlus, GitBranch, GitFork, MessageSquare, Search, Trash2 } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import type { ConversationSummary, GitStatus, Project } from '../../../shared/api';
import { call, errorText } from '../api';
import { useApp } from '../context';
import { Badge, Button, Card, Dialog, Empty, ErrorBox, Field, IconButton, Input, Select, StatusDot, timeAgo } from '../ui';

const LANGS: Record<string, string> = {
  ts: 'TypeScript', tsx: 'TypeScript', js: 'JavaScript', jsx: 'JavaScript', mjs: 'JavaScript', py: 'Python', java: 'Java', kt: 'Kotlin', go: 'Go', rs: 'Rust',
  c: 'C', h: 'C', cpp: 'C++', cc: 'C++', hpp: 'C++', cs: 'C#', php: 'PHP', swift: 'Swift', rb: 'Ruby', html: 'HTML', css: 'CSS', scss: 'CSS', sql: 'SQL', dart: 'Dart',
};

export function languagesOf(files: string[]): [string, number][] {
  const counts = new Map<string, number>();
  for (const f of files) {
    const lang = LANGS[f.split('.').pop()?.toLowerCase() ?? ''];
    if (lang) counts.set(lang, (counts.get(lang) ?? 0) + 1);
  }
  return [...counts].sort((a, b) => b[1] - a[1]).slice(0, 5);
}

export default function Home() {
  const { settings, project, setProject, go, models, modelsError, openConversation, toast } = useApp();
  const [recent, setRecent] = useState<Project[]>([]);
  const [convs, setConvs] = useState<ConversationSummary[]>([]);
  const [filter, setFilter] = useState('');
  const [sort, setSort] = useState<'recent' | 'name'>('recent');
  const [creating, setCreating] = useState(false);
  const [error, setError] = useState('');

  const load = () => {
    void call('projects:recent').then(setRecent);
    void call('conversations:list').then((c) => setConvs(c.slice(0, 6)));
  };
  useEffect(load, []);

  const open = async (p?: string) => {
    setError('');
    try {
      const r = await call('projects:open', p);
      if (r) {
        setProject(r);
        load();
      }
    } catch (e) {
      setError(errorText(e));
    }
  };

  const shown = useMemo(() => {
    const f = recent.filter((p) => `${p.name} ${p.path}`.toLowerCase().includes(filter.toLowerCase()));
    return sort === 'name' ? f.sort((a, b) => a.name.localeCompare(b.name)) : f;
  }, [recent, filter, sort]);

  const model = models.find((m) => m.id === settings.defaultModel);
  const hour = new Date().getHours();

  return (
    <div className="h-full overflow-y-auto">
      <div className="mx-auto flex max-w-6xl flex-col gap-6 px-8 py-8">
        <div className="flex items-end gap-4">
          <div className="flex-1">
            <h1 className="text-xl font-semibold">{hour < 12 ? 'Good morning' : hour < 18 ? 'Good afternoon' : 'Good evening'}{settings.displayName ? `, ${settings.displayName}` : ''}</h1>
            <p className="mt-1 text-[13px] text-muted">Open a project and tell COLOSSEUM what to build.</p>
          </div>
          <Button onClick={() => go('github')}><GitFork size={15} /> Clone from GitHub</Button>
          <Button onClick={() => open()}><FolderOpen size={15} /> Open folder</Button>
          <Button variant="primary" onClick={() => setCreating(true)}><FolderPlus size={15} /> New project</Button>
        </div>
        <ErrorBox>{error}</ErrorBox>

        <div className="grid grid-cols-3 gap-4">
          <StatusCard title="Model" tone={model ? 'success' : 'warning'} action={<Button size="sm" variant="ghost" onClick={() => go('models')}>Models</Button>}>
            {modelsError ? <span className="text-danger">{modelsError}</span> : model ? <><span className="font-mono">{model.id}</span><span className="block text-xs text-muted">Free right now · {Math.round((model.context_length ?? 0) / 1000)}k context</span></> : settings.defaultModel ? `${settings.defaultModel} is not free right now. Pick another.` : 'No default model chosen.'}
          </StatusCard>
          <StatusCard title="OpenRouter key" tone={settings.hasApiKey ? 'success' : 'warning'} action={<Button size="sm" variant="ghost" onClick={() => go('settings')}>Settings</Button>}>
            {settings.hasApiKey ? `Saved (${settings.apiKeyHint})` : 'Not set. Agents cannot run until you add one.'}
          </StatusCard>
          <StatusCard title="Permissions" tone="info" action={<Button size="sm" variant="ghost" onClick={() => go('settings')}>Change</Button>}>
            {{ supervised: 'Supervised: asks before every change and command', semi: 'Semi-autonomous: edits applied, commands ask', autonomous: 'Autonomous: risky commands still ask' }[settings.autonomy]}
          </StatusCard>
        </div>

        {project && <ProjectDetails project={project} />}

        <div className="grid grid-cols-[1fr_340px] gap-6">
          <section aria-labelledby="recent-h">
            <div className="mb-3 flex items-center gap-2">
              <h2 id="recent-h" className="flex-1 text-sm font-semibold">Recent projects</h2>
              <div className="relative w-56">
                <Search size={14} className="absolute top-2 left-2 text-faint" aria-hidden />
                <Input value={filter} onChange={(e) => setFilter(e.target.value)} placeholder="Filter" className="pl-7" aria-label="Filter projects" />
              </div>
              <Select value={sort} onChange={(e) => setSort(e.target.value as 'recent' | 'name')} className="w-32" aria-label="Sort projects">
                <option value="recent">Last opened</option>
                <option value="name">Name</option>
              </Select>
            </div>
            <Card>
              {shown.length === 0 ? (
                <Empty icon={<FolderOpen size={26} />} title={recent.length ? 'No projects match' : 'No projects yet'}>
                  {recent.length ? 'Try another filter.' : 'Open a folder or create a new project to get started.'}
                </Empty>
              ) : (
                <ul>
                  {shown.map((p) => (
                    <li key={p.path} className="group flex items-center gap-3 border-b border-line px-4 py-2.5 last:border-0 hover:bg-surface-2">
                      <button className="flex min-w-0 flex-1 items-center gap-3 text-left" onClick={() => open(p.path).then(() => go('workspace'))}>
                        <FolderOpen size={16} className="shrink-0 text-faint" aria-hidden />
                        <span className="min-w-0">
                          <span className="block truncate text-[13px] font-medium">{p.name}{project?.path === p.path && <span className="ml-2"><Badge tone="accent">Open</Badge></span>}</span>
                          <span className="block truncate font-mono text-xs text-faint">{p.path}</span>
                        </span>
                      </button>
                      <span className="text-xs text-faint">{timeAgo(p.openedAt)}</span>
                      <IconButton label={`Remove ${p.name} from the list`} className="opacity-0 group-hover:opacity-100 focus:opacity-100" onClick={async () => (await call('projects:remove', p.path), project?.path === p.path && setProject(null), load(), toast('Removed from the list. The folder was not deleted.'))}>
                        <Trash2 size={14} />
                      </IconButton>
                    </li>
                  ))}
                </ul>
              )}
            </Card>
          </section>

          <section aria-labelledby="conv-h">
            <h2 id="conv-h" className="mb-3 flex h-8 items-center text-sm font-semibold">Recent conversations</h2>
            <Card>
              {convs.length === 0 ? (
                <p className="px-4 py-6 text-center text-[13px] text-muted">Conversations with agents appear here.</p>
              ) : (
                <ul>
                  {convs.map((c) => (
                    <li key={c.id}>
                      <button
                        className="flex w-full flex-col gap-0.5 border-b border-line px-4 py-2.5 text-left last:border-0 hover:bg-surface-2"
                        onClick={async () => {
                          const p = recent.find((r) => r.path === c.root);
                          if (!p) return setError('That conversation belongs to a project that is no longer in your list.');
                          await open(p.path);
                          openConversation(c.id);
                        }}
                      >
                        <span className="flex items-center gap-2 text-[13px]"><MessageSquare size={13} className="shrink-0 text-faint" aria-hidden /><span className="truncate">{c.title}</span></span>
                        <span className="truncate text-xs text-faint">{c.root.split(/[\\/]/).pop()} · {timeAgo(c.updatedAt)}</span>
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </Card>
          </section>
        </div>
      </div>
      {creating && <NewProjectDialog onClose={() => setCreating(false)} onCreated={(p) => (setProject(p), setCreating(false), load(), go('workspace'))} />}
    </div>
  );
}

function StatusCard({ title, tone, children, action }: { title: string; tone: 'success' | 'warning' | 'info'; children: React.ReactNode; action: React.ReactNode }) {
  return (
    <Card className="flex flex-col gap-1.5 p-4">
      <div className="flex items-center gap-2">
        <StatusDot tone={tone} />
        <h3 className="flex-1 text-xs font-medium text-muted">{title}</h3>
        {action}
      </div>
      <div className="text-[13px]">{children}</div>
    </Card>
  );
}

function ProjectDetails({ project }: { project: Project }) {
  const { go } = useApp();
  const [git, setGit] = useState<GitStatus | null>(null);
  const [files, setFiles] = useState<string[] | null>(null);
  const [convCount, setConvCount] = useState(0);
  useEffect(() => {
    void call('git:status', project.path).then(setGit, () => setGit(null));
    void call('files:list', project.path).then(setFiles, () => setFiles([]));
    void call('conversations:list', project.path).then((c) => setConvCount(c.length));
  }, [project.path]);
  const langs = files ? languagesOf(files) : [];
  return (
    <Card className="flex items-center gap-6 p-4">
      <div className="min-w-0 flex-1">
        <h2 className="text-sm font-semibold">{project.name}</h2>
        <p className="truncate font-mono text-xs text-faint">{project.path}</p>
        <div className="mt-2 flex flex-wrap items-center gap-2 text-xs text-muted">
          {git?.isRepo ? <Badge><GitBranch size={11} className="mr-1" />{git.branch || 'no branch'} · {git.files.length} changed</Badge> : <Badge>Not a Git repository</Badge>}
          <Badge>{files ? `${files.length} files` : '…'}</Badge>
          <Badge>{convCount} conversations</Badge>
          {langs.map(([l, n]) => <Badge key={l} tone="info">{l} · {n}</Badge>)}
        </div>
      </div>
      <Button onClick={() => go('editor')}><Code2 size={15} /> Editor</Button>
      <Button variant="primary" onClick={() => go('workspace')}><MessageSquare size={15} /> AI Workspace</Button>
    </Card>
  );
}

function NewProjectDialog({ onClose, onCreated }: { onClose: () => void; onCreated: (p: Project) => void }) {
  const [name, setName] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const create = async () => {
    setBusy(true);
    setError('');
    try {
      const p = await call('projects:create', name.trim());
      if (p) onCreated(p);
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <Dialog title="New project" onClose={onClose} footer={<><Button variant="ghost" onClick={onClose}>Cancel</Button><Button variant="primary" loading={busy} disabled={!name.trim()} onClick={create}>Choose location and create</Button></>}>
      <div className="flex flex-col gap-3">
        <Field label="Project name" hint="Creates a folder with this name, a COLOSSEUM.md notes file and an empty Git repository. Describe the stack you want in the AI Workspace afterwards.">
          <Input value={name} onChange={(e) => setName(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && name.trim() && create()} placeholder="my-app" data-autofocus />
        </Field>
        <ErrorBox>{error}</ErrorBox>
      </div>
    </Dialog>
  );
}
