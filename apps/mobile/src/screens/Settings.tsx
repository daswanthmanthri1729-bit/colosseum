import { Capacitor } from '@capacitor/core';
import { RefreshCw } from 'lucide-react';
import { useEffect, useState } from 'react';
import { checkKey, fetchModels, freeToolModels, type Model } from '@colosseum/core';
import type { User } from '../lib/auth';
import type { Theme } from '../lib/settings';
import { Button } from '../ui';

interface Props {
  user: User;
  onLogOut: () => void;
  apiKey: string | null;
  onApiKey: (k: string) => Promise<void>;
  model: string;
  onModel: (id: string) => void;
  theme: Theme;
  onTheme: (t: Theme) => void;
}

export default function Settings({ user, onLogOut, apiKey, onApiKey, model, onModel, theme, onTheme }: Props) {
  const [keyInput, setKeyInput] = useState('');
  const [keyStatus, setKeyStatus] = useState('');
  const [models, setModels] = useState<Model[] | null>(null);
  const [checkedAt, setCheckedAt] = useState<Date>();
  const [modelError, setModelError] = useState('');
  const [loading, setLoading] = useState(false);

  async function loadModels(force = false) {
    setLoading(true);
    setModelError('');
    try {
      if (force) await fetchModels(undefined, 0);
      setModels(await freeToolModels());
      setCheckedAt(new Date());
    } catch (e) {
      setModelError((e as Error).message);
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    loadModels();
  }, []);

  async function saveKey(value: string) {
    try {
      if (value.trim()) {
        setKeyStatus('Checking key…');
        await checkKey(value.trim());
      }
      await onApiKey(value.trim());
      setKeyInput('');
      setKeyStatus(value.trim() ? 'Key saved.' : 'Key removed.');
    } catch (e) {
      setKeyStatus(`Key not saved: ${(e as Error).message}`);
    }
  }

  const selectedIsListed = models?.some((m) => m.id === model);

  return (
    <div className="h-full overflow-y-auto">
      <div className="mx-auto flex max-w-2xl flex-col gap-8 p-4">
        <section aria-labelledby="account-h">
          <h2 id="account-h" className="text-sm font-semibold">Account</h2>
          <div className="mt-3 flex items-center gap-3">
            <span className="flex size-10 shrink-0 items-center justify-center rounded-full bg-surface-2 font-semibold text-accent" aria-hidden>
              {user.name.charAt(0).toUpperCase()}
            </span>
            <div className="min-w-0">
              <p className="truncate text-sm">{user.name}</p>
              <p className="truncate text-xs text-muted">{user.email}</p>
            </div>
            <Button variant="secondary" className="ml-auto" onClick={onLogOut}>
              Log out
            </Button>
          </div>
        </section>

        <section aria-labelledby="key-h">
          <h2 id="key-h" className="text-sm font-semibold">OpenRouter API key</h2>
          <p className="mt-1 text-xs text-muted">
            {apiKey === null ? 'Loading…' : apiKey ? `A key ending in …${apiKey.slice(-4)} is saved.` : 'No key saved.'}{' '}
            {Capacitor.isNativePlatform() ? 'Stored with Android Keystore encryption.' : 'Browser preview: stored in local storage.'}
          </p>
          <form className="mt-3 flex gap-2" onSubmit={(e) => (e.preventDefault(), saveKey(keyInput))}>
            <input
              type="password"
              value={keyInput}
              onChange={(e) => setKeyInput(e.target.value)}
              placeholder="sk-or-…"
              aria-label="OpenRouter API key"
              autoComplete="off"
              className="min-h-10 flex-1 rounded-ui border border-line bg-bg px-3 font-mono text-sm placeholder:text-muted focus:border-accent focus:outline-none"
            />
            <Button type="submit" variant="primary" disabled={!keyInput.trim()}>
              Save
            </Button>
            {apiKey && (
              <Button type="button" variant="danger" onClick={() => saveKey('')}>
                Remove
              </Button>
            )}
          </form>
          {keyStatus && (
            <p className="mt-2 text-xs text-muted" role="status">
              {keyStatus}
            </p>
          )}
        </section>

        <section aria-labelledby="model-h">
          <div className="flex items-center">
            <h2 id="model-h" className="text-sm font-semibold">Model</h2>
            <Button variant="ghost" className="ml-auto" onClick={() => loadModels(true)} disabled={loading} aria-label="Recheck free models">
              <RefreshCw size={16} className={loading ? 'animate-spin' : ''} />
            </Button>
          </div>
          <p className="text-xs text-muted">
            Only models OpenRouter currently prices at zero and that support tool use. Prices are rechecked before every request, and COLOSSEUM
            never switches to a paid model.
            {checkedAt && ` Last checked ${checkedAt.toLocaleTimeString()}.`}
          </p>
          {modelError && (
            <p className="mt-3 rounded-ui border border-danger px-3 py-2 text-sm text-danger" role="alert">
              {modelError}
            </p>
          )}
          {model && models && !selectedIsListed && (
            <p className="mt-3 text-xs text-danger">"{model}" is no longer listed as free with tool support. Pick another model.</p>
          )}
          {models?.length === 0 && <p className="mt-3 text-sm text-muted">OpenRouter lists no free models with tool support right now.</p>}
          <ul className="mt-3 flex flex-col gap-1" role="radiogroup" aria-label="Free models">
            {models?.map((m) => (
              <li key={m.id}>
                <button
                  role="radio"
                  aria-checked={m.id === model}
                  onClick={() => onModel(m.id)}
                  className={`flex w-full flex-col rounded-ui border px-3 py-2 text-left ${m.id === model ? 'border-accent bg-surface-2' : 'border-line hover:bg-surface-2'}`}
                >
                  <span className="text-sm">{m.name}</span>
                  <span className="font-mono text-xs text-muted">
                    {m.id}
                    {m.context_length ? ` · ${Math.round(m.context_length / 1000)}k context` : ''}
                  </span>
                </button>
              </li>
            ))}
          </ul>
        </section>

        <section aria-labelledby="theme-h">
          <h2 id="theme-h" className="text-sm font-semibold">Theme</h2>
          <div className="mt-3 inline-flex rounded-ui border border-line p-0.5" role="radiogroup" aria-label="Theme">
            {(['system', 'dark', 'light'] as const).map((t) => (
              <button
                key={t}
                role="radio"
                aria-checked={theme === t}
                onClick={() => onTheme(t)}
                className={`min-h-9 rounded-[4px] px-4 text-sm capitalize ${theme === t ? 'bg-surface-2 text-fg' : 'text-muted'}`}
              >
                {t}
              </button>
            ))}
          </div>
        </section>
      </div>
    </div>
  );
}
