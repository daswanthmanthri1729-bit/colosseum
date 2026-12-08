import { FolderTree, MessageSquare, Settings as SettingsIcon } from 'lucide-react';
import { useEffect, useState } from 'react';
import { loadApiKey, loadModel, loadTheme, saveApiKey, saveModel, saveTheme, type Theme } from './lib/settings';
import Chat from './screens/Chat';
import Files from './screens/Files';
import Settings from './screens/Settings';

const TABS = [
  { id: 'chat', label: 'Chat', Icon: MessageSquare },
  { id: 'files', label: 'Files', Icon: FolderTree },
  { id: 'settings', label: 'Settings', Icon: SettingsIcon },
] as const;
type Tab = (typeof TABS)[number]['id'];

export default function App() {
  const [tab, setTab] = useState<Tab>('chat');
  const [apiKey, setApiKey] = useState<string | null>(null); // null while loading
  const [model, setModel] = useState(loadModel);
  const [theme, setTheme] = useState<Theme>(loadTheme);

  useEffect(() => {
    loadApiKey().then(setApiKey, () => setApiKey(''));
  }, []);

  useEffect(() => {
    const media = matchMedia('(prefers-color-scheme: light)');
    const apply = () => (document.documentElement.dataset.theme = theme === 'system' ? (media.matches ? 'light' : 'dark') : theme);
    apply();
    media.addEventListener('change', apply);
    return () => media.removeEventListener('change', apply);
  }, [theme]);

  return (
    <div className="flex h-full flex-col pt-[env(safe-area-inset-top)]">
      <header className="flex h-12 shrink-0 items-center gap-3 border-b border-line bg-surface px-4">
        <span className="text-sm font-semibold tracking-[0.2em]">COLOSSEUM</span>
        <span className="ml-auto truncate font-mono text-xs text-muted" title="Active model">
          {model || 'no model selected'}
        </span>
      </header>

      {/* Screens stay mounted so chat and form state survive tab switches. */}
      <main className="min-h-0 flex-1">
        <section hidden={tab !== 'chat'} className="h-full">
          <Chat apiKey={apiKey ?? ''} model={model} openSettings={() => setTab('settings')} />
        </section>
        <section hidden={tab !== 'files'} className="h-full">
          <Files active={tab === 'files'} />
        </section>
        <section hidden={tab !== 'settings'} className="h-full">
          <Settings
            apiKey={apiKey}
            onApiKey={async (k) => (await saveApiKey(k), setApiKey(k))}
            model={model}
            onModel={(m) => (saveModel(m), setModel(m))}
            theme={theme}
            onTheme={(t) => (saveTheme(t), setTheme(t))}
          />
        </section>
      </main>

      <nav className="flex shrink-0 border-t border-line bg-surface pb-[env(safe-area-inset-bottom)]" aria-label="Main">
        {TABS.map(({ id, label, Icon }) => (
          <button
            key={id}
            onClick={() => setTab(id)}
            aria-current={tab === id ? 'page' : undefined}
            className={`flex h-14 flex-1 flex-col items-center justify-center gap-1 text-xs ${tab === id ? 'text-accent' : 'text-muted'}`}
          >
            <Icon size={20} aria-hidden />
            {label}
          </button>
        ))}
      </nav>
    </div>
  );
}
