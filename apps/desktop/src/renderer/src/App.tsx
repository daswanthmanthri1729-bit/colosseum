import {
  Blocks, Bot, ChevronDown, Code2, Cpu, FolderGit2, GitFork, History, Home as HomeIcon, Loader2, MessageSquare, PanelBottom, PanelLeft, Plug, Search, Settings as SettingsIcon, X,
} from 'lucide-react';
import { lazy, Suspense, useEffect, useMemo, useState, type ComponentType } from 'react';
import type { AgentEvent, AppSettings } from '../../shared/api';
import { call, errorText, on } from './api';
import { ApprovalDialog, type PendingApproval } from './components/ApprovalDialog';
import { CommandPalette, type Command } from './components/CommandPalette';
import { TerminalView } from './components/TerminalView';
import { AppProvider, useApp, type Page } from './context';
import Agents from './pages/Agents';
import GitPage from './pages/Git';
import GitHubPage from './pages/GitHub';
import HistoryPage from './pages/History';
import Home from './pages/Home';
import Mcp from './pages/Mcp';
import Models from './pages/Models';
import Onboarding from './pages/Onboarding';
import Settings from './pages/Settings';
import Skills from './pages/Skills';
import Workspace from './pages/Workspace';
import { Empty, IconButton, Spinner, Tabs } from './ui';

const Editor = lazy(() => import('./pages/Editor'));

const NAV: { id: Page; label: string; Icon: ComponentType<{ size?: number }>; needsProject?: boolean }[] = [
  { id: 'home', label: 'Home', Icon: HomeIcon },
  { id: 'workspace', label: 'AI Workspace', Icon: MessageSquare, needsProject: true },
  { id: 'editor', label: 'Editor', Icon: Code2, needsProject: true },
  { id: 'git', label: 'Source Control', Icon: FolderGit2, needsProject: true },
  { id: 'agents', label: 'Agents', Icon: Bot },
  { id: 'models', label: 'Models', Icon: Cpu },
  { id: 'skills', label: 'Skills', Icon: Blocks },
  { id: 'mcp', label: 'MCP Servers', Icon: Plug },
  { id: 'github', label: 'GitHub', Icon: GitFork },
  { id: 'history', label: 'History', Icon: History },
];

/** Applies the theme. `null` means another component owns it (the shell, once onboarding is done). */
function useResolvedTheme(theme: AppSettings['theme'] | null) {
  const [dark, setDark] = useState(true);
  useEffect(() => {
    if (theme === null) return;
    const media = matchMedia('(prefers-color-scheme: dark)');
    const apply = () => {
      const d = theme === 'system' ? media.matches : theme === 'dark';
      document.documentElement.dataset.theme = d ? 'dark' : 'light';
      setDark(d);
      void call('window:setTheme', d);
    };
    apply();
    media.addEventListener('change', apply);
    return () => media.removeEventListener('change', apply);
  }, [theme]);
  return dark;
}

export default function App() {
  const [settings, setSettings] = useState<AppSettings | null>(null);
  const [error, setError] = useState('');
  useEffect(() => {
    call('settings:get').then(setSettings, (e) => setError(errorText(e)));
  }, []);
  useResolvedTheme(settings?.onboarded ? null : (settings?.theme ?? 'system'));
  if (error)
    return (
      <div className="flex h-full items-center justify-center p-10">
        <Empty title="COLOSSEUM could not start">{error}</Empty>
      </div>
    );
  if (!settings) return <div className="flex h-full items-center justify-center"><Spinner label="Starting" /></div>;
  if (!settings.onboarded) return <Onboarding settings={settings} onSettings={setSettings} />;
  return (
    <AppProvider initial={settings}>
      <Shell />
    </AppProvider>
  );
}

function Shell() {
  const app = useApp();
  const { settings, project, page, go, running, toasts, dismissToast } = app;
  const dark = useResolvedTheme(settings.theme);
  const [sidebar, setSidebar] = useState(true);
  const [bottom, setBottom] = useState(false);
  const [bottomTab, setBottomTab] = useState<'terminal' | 'activity'>('terminal');
  const [bottomHeight, setBottomHeight] = useState(260);
  const [palette, setPalette] = useState(false);
  const [approvals, setApprovals] = useState<PendingApproval[]>([]);
  const [files, setFiles] = useState<string[]>([]);
  const [recent, setRecent] = useState<{ path: string; name: string }[]>([]);
  const mac = window.colosseum.platform === 'darwin';

  useEffect(
    () =>
      on('agent:event', (e: AgentEvent) => {
        if (e.type === 'approval') setApprovals((a) => [...a, { conversationId: e.conversationId, requestId: e.requestId, request: e.request }]);
        if (e.type === 'done') setApprovals((a) => a.filter((x) => x.conversationId !== e.conversationId));
      }),
    [],
  );

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const mod = e.ctrlKey || e.metaKey;
      if (mod && (e.key === 'k' || (e.shiftKey && e.key.toLowerCase() === 'p'))) (e.preventDefault(), setPalette((p) => !p));
      else if (mod && e.key === 'j') (e.preventDefault(), setBottom((b) => !b));
      else if (mod && e.key === 'b') (e.preventDefault(), setSidebar((s) => !s));
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  useEffect(() => {
    if (!palette) return;
    void call('projects:recent').then(setRecent);
    if (project) void call('files:list', project.path).then(setFiles, () => setFiles([]));
  }, [palette, project]);

  const commands = useMemo<Command[]>(() => {
    const list: Command[] = NAV.filter((n) => !n.needsProject || project).map((n) => ({ id: `go:${n.id}`, group: 'Go to', label: n.label, run: () => go(n.id) }));
    list.push(
      { id: 'go:settings', group: 'Go to', label: 'Settings', run: () => go('settings') },
      { id: 'act:open', group: 'Action', label: 'Open project…', run: () => go('home') },
      { id: 'act:terminal', group: 'Action', label: 'Toggle bottom panel', hint: 'Ctrl+J', run: () => setBottom((b) => !b) },
      { id: 'act:sidebar', group: 'Action', label: 'Toggle sidebar', hint: 'Ctrl+B', run: () => setSidebar((s) => !s) },
      { id: 'act:theme', group: 'Action', label: `Switch to ${dark ? 'light' : 'dark'} theme`, run: () => void app.updateSettings({ theme: dark ? 'light' : 'dark' }) },
    );
    if (project) list.push({ id: 'act:newchat', group: 'Action', label: 'New conversation', run: () => app.openConversation(null) });
    for (const p of recent) list.push({ id: `proj:${p.path}`, group: 'Project', label: p.name, hint: p.path, run: () => void call('projects:open', p.path).then((r) => r && (app.setProject(r), go('workspace'))) });
    for (const f of files) list.push({ id: `file:${f}`, group: 'File', label: f, run: () => app.openFile(f) });
    return list;
  }, [project, recent, files, dark, go, app]);

  const startDrag = (e: React.MouseEvent) => {
    const startY = e.clientY;
    const start = bottomHeight;
    const move = (ev: MouseEvent) => setBottomHeight(Math.min(Math.max(start - (ev.clientY - startY), 120), window.innerHeight - 200));
    const up = () => (window.removeEventListener('mousemove', move), window.removeEventListener('mouseup', up));
    window.addEventListener('mousemove', move);
    window.addEventListener('mouseup', up);
  };

  const needsProject = NAV.find((n) => n.id === page)?.needsProject && !project;

  return (
    <div className="flex h-full flex-col">
      <header className={`drag flex h-10 shrink-0 items-center gap-3 border-b border-line bg-surface ${mac ? 'pl-20' : 'pl-3'} ${mac ? 'pr-3' : 'pr-[150px]'}`}>
        <IconButton className="no-drag" label={sidebar ? 'Hide sidebar (Ctrl+B)' : 'Show sidebar (Ctrl+B)'} onClick={() => setSidebar((s) => !s)}>
          <PanelLeft size={16} />
        </IconButton>
        <span className="text-xs font-semibold tracking-[0.22em]">COLOSSEUM</span>
        <button onClick={() => go('home')} className="no-drag flex min-w-0 items-center gap-1 rounded-ui px-2 py-1 text-xs text-muted hover:bg-surface-2 hover:text-fg">
          <span className="truncate">{project ? project.name : 'No project open'}</span>
          <ChevronDown size={12} aria-hidden />
        </button>
        <button
          onClick={() => setPalette(true)}
          className="no-drag mx-auto flex h-7 w-full max-w-md items-center gap-2 rounded-ui border border-line bg-bg px-2.5 text-xs text-faint hover:border-faint"
        >
          <Search size={13} aria-hidden /> <span className="flex-1 text-left">Search pages, actions and files</span> <kbd className="font-mono">Ctrl K</kbd>
        </button>
        {running.length > 0 && (
          <button onClick={() => go('workspace')} className="no-drag flex items-center gap-1.5 text-xs text-accent">
            <Loader2 size={13} className="animate-spin" aria-hidden /> {running.length} working
          </button>
        )}
        <IconButton className="no-drag" label="Toggle bottom panel (Ctrl+J)" onClick={() => setBottom((b) => !b)}>
          <PanelBottom size={16} />
        </IconButton>
      </header>

      <div className="flex min-h-0 flex-1">
        <nav aria-label="Main" className={`flex shrink-0 flex-col border-r border-line bg-surface py-2 ${sidebar ? 'w-52' : 'w-12'}`}>
          {NAV.map(({ id, label, Icon, needsProject: np }) => (
            <NavItem key={id} active={page === id} label={label} collapsed={!sidebar} onClick={() => go(id)} dim={np && !project} badge={id === 'workspace' && running.length > 0}>
              <Icon size={17} />
            </NavItem>
          ))}
          <div className="flex-1" />
          <NavItem active={page === 'settings'} label="Settings" collapsed={!sidebar} onClick={() => go('settings')}>
            <SettingsIcon size={17} />
          </NavItem>
        </nav>

        <div className="flex min-w-0 flex-1 flex-col">
          <main className="min-h-0 flex-1 overflow-hidden">
            {needsProject ? (
              <Empty icon={<FolderGit2 size={28} />} title="Open a project first" action={<button className="text-accent hover:underline" onClick={() => go('home')}>Go to Home</button>}>
                This page works on a project folder.
              </Empty>
            ) : (
              <PageView page={page} />
            )}
          </main>
          {bottom && (
            <section aria-label="Bottom panel" className="flex shrink-0 flex-col border-t border-line bg-surface" style={{ height: bottomHeight }}>
              <div onMouseDown={startDrag} className="h-1 cursor-row-resize hover:bg-accent/40" role="separator" aria-orientation="horizontal" aria-label="Resize panel" />
              <div className="flex h-8 shrink-0 items-center px-2">
                <Tabs tabs={[{ id: 'terminal', label: 'Terminal' }, { id: 'activity', label: 'Agent activity' }]} value={bottomTab} onChange={setBottomTab} />
                <div className="flex-1" />
                <IconButton label="Close panel" onClick={() => setBottom(false)}>
                  <X size={14} />
                </IconButton>
              </div>
              <div className="min-h-0 flex-1 bg-bg">
                {project ? (
                  <div className={bottomTab === 'terminal' ? 'h-full' : 'hidden'}>
                    <TerminalView key={project.path} root={project.path} visible={bottomTab === 'terminal'} themeKey={dark ? 'd' : 'l'} />
                  </div>
                ) : (
                  bottomTab === 'terminal' && <p className="p-4 text-[13px] text-muted">Open a project to start a terminal in its folder.</p>
                )}
                {bottomTab === 'activity' && <ActivityLog />}
              </div>
            </section>
          )}
        </div>
      </div>

      {approvals[0] && <ApprovalDialog key={approvals[0].requestId} pending={approvals[0]} onDone={() => setApprovals((a) => a.slice(1))} />}
      {palette && <CommandPalette commands={commands} onClose={() => setPalette(false)} />}
      <div className="pointer-events-none fixed right-4 bottom-4 z-[60] flex w-80 flex-col gap-2" aria-live="polite">
        {toasts.map((t) => (
          <div key={t.id} className={`pointer-events-auto flex items-start gap-2 rounded-ui border bg-surface px-3 py-2 text-[13px] shadow-pop ${t.tone === 'error' ? 'border-danger/60 text-danger' : t.tone === 'success' ? 'border-success/60' : 'border-line'}`}>
            <span className="flex-1">{t.text}</span>
            <button aria-label="Dismiss" onClick={() => dismissToast(t.id)} className="text-faint hover:text-fg">
              <X size={14} />
            </button>
          </div>
        ))}
      </div>
    </div>
  );
}

function NavItem({ active, label, collapsed, onClick, children, dim, badge }: { active: boolean; label: string; collapsed: boolean; onClick: () => void; children: React.ReactNode; dim?: boolean; badge?: boolean }) {
  return (
    <button
      onClick={onClick}
      aria-current={active ? 'page' : undefined}
      title={collapsed ? label : undefined}
      aria-label={label}
      className={`relative mx-2 flex h-8 items-center gap-2.5 rounded-ui px-2 text-[13px] ${active ? 'bg-accent-soft text-accent' : dim ? 'text-faint hover:bg-surface-2' : 'text-muted hover:bg-surface-2 hover:text-fg'}`}
    >
      <span className="shrink-0">{children}</span>
      {!collapsed && <span className="truncate">{label}</span>}
      {badge && <span className="absolute top-1.5 left-6 size-1.5 rounded-full bg-accent" aria-hidden />}
    </button>
  );
}

function PageView({ page }: { page: Page }) {
  switch (page) {
    case 'home': return <Home />;
    case 'workspace': return <Workspace />;
    case 'editor': return <Suspense fallback={<div className="p-6"><Spinner label="Loading editor" /></div>}><Editor /></Suspense>;
    case 'git': return <GitPage />;
    case 'agents': return <Agents />;
    case 'models': return <Models />;
    case 'skills': return <Skills />;
    case 'mcp': return <Mcp />;
    case 'github': return <GitHubPage />;
    case 'history': return <HistoryPage />;
    case 'settings': return <Settings />;
  }
}

function ActivityLog() {
  const { log } = useApp();
  if (!log.length) return <p className="p-4 text-[13px] text-muted">Tool calls and results from the agents appear here.</p>;
  return (
    <ol className="h-full overflow-y-auto p-2 font-mono text-xs">
      {[...log].reverse().map((l, i) => (
        <li key={i} className="flex gap-3 px-2 py-0.5">
          <span className="shrink-0 text-faint">{new Date(l.at).toLocaleTimeString()}</span>
          <span className="shrink-0 text-faint">#{l.conversationId}</span>
          <span className={`min-w-0 truncate ${l.kind === 'error' ? 'text-danger' : l.kind === 'tool' ? 'text-accent' : l.kind === 'done' ? 'text-success' : 'text-muted'}`}>{l.text}</span>
        </li>
      ))}
    </ol>
  );
}
