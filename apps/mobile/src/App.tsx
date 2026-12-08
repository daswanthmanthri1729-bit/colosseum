import { FolderTree, MessageSquare, Settings as SettingsIcon } from 'lucide-react';
import { useEffect, useState } from 'react';
import { freeToolModels } from '@colosseum/core';
import { currentUser, loadApiKey, logOut, saveApiKey, type User } from './lib/auth';
import { loadModel, loadTheme, saveModel, saveTheme, type Theme } from './lib/settings';
import Chat from './screens/Chat';
import Files from './screens/Files';
import Settings from './screens/Settings';
import { Auth, KeySetup, Splash } from './screens/Welcome';

const SPLASH_MS = 1200;

const TABS = [
  { id: 'chat', label: 'Chat', Icon: MessageSquare },
  { id: 'files', label: 'Files', Icon: FolderTree },
  { id: 'settings', label: 'Settings', Icon: SettingsIcon },
] as const;
type Tab = (typeof TABS)[number]['id'];

export default function App() {
  const [tab, setTab] = useState<Tab>('chat');
  const [user, setUser] = useState<User | null>(); // undefined while loading
  const [apiKey, setApiKey] = useState<string | null>(null); // null while loading
  const [model, setModel] = useState(loadModel);
  const [theme, setTheme] = useState<Theme>(loadTheme);
  const [splashDone, setSplashDone] = useState(false);

  useEffect(() => {
    const t = setTimeout(() => setSplashDone(true), SPLASH_MS);
    currentUser().then(setUser, () => setUser(null));
    return () => clearTimeout(t);
  }, []);

  useEffect(() => {
    if (user) loadApiKey(user.email).then(setApiKey, () => setApiKey(''));
  }, [user]);

  // First run with a key: pick the free tool-capable model with the largest context. Never picks a paid model.
  useEffect(() => {
    if (!apiKey || model) return;
    freeToolModels()
      .then((ms) => {
        const best = ms.sort((a, b) => (b.context_length ?? 0) - (a.context_length ?? 0))[0];
        if (best) (saveModel(best.id), setModel(best.id));
      })
      .catch(() => {}); // Settings shows the error and lets the user retry.
  }, [apiKey, model]);

  const signOut = async () => {
    await logOut();
    setTab('chat');
    setApiKey(null); // so the next account never sees this one's key, even for one render
    setUser(null);
  };
  const changeKey = async (k: string) => {
    await saveApiKey(user!.email, k);
    setApiKey(k);
  };

  useEffect(() => {
    const media = matchMedia('(prefers-color-scheme: light)');
    const apply = () => (document.documentElement.dataset.theme = theme === 'system' ? (media.matches ? 'light' : 'dark') : theme);
    apply();
    media.addEventListener('change', apply);
    return () => media.removeEventListener('change', apply);
  }, [theme]);

  if (!splashDone || user === undefined) return <Splash />;
  if (user && apiKey === null) return null; // the key loads in a few milliseconds
  if (!user) return <Auth onUser={setUser} />;
  if (!apiKey) return <KeySetup onKey={changeKey} onLogOut={signOut} />;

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
          <Chat account={user.email} apiKey={apiKey} model={model} openSettings={() => setTab('settings')} />
        </section>
        <section hidden={tab !== 'files'} className="h-full">
          <Files account={user.email} active={tab === 'files'} />
        </section>
        <section hidden={tab !== 'settings'} className="h-full">
          <Settings
            user={user}
            onLogOut={signOut}
            apiKey={apiKey}
            onApiKey={changeKey}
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
