import { KeyRound } from 'lucide-react';
import { useEffect, useState, type ReactNode } from 'react';
import type { EnvInfo } from '../../../shared/api';
import { call, errorText } from '../api';
import { useApp } from '../context';
import { Badge, Button, Card, ErrorBox, Input, PageHeader, Spinner } from '../ui';
import { AccountPanel } from './Account';
import { AutonomyPicker, ThemePicker } from './Onboarding';

function Section({ title, description, children }: { title: string; description?: string; children: ReactNode }) {
  return (
    <section className="grid gap-4 border-b border-line py-6 md:grid-cols-[220px_1fr]" aria-label={title}>
      <div>
        <h2 className="text-[13px] font-semibold">{title}</h2>
        {description && <p className="mt-1 text-xs text-muted">{description}</p>}
      </div>
      <div className="min-w-0">{children}</div>
    </section>
  );
}

export default function Settings() {
  const { settings, setSettings, updateSettings, toast, go } = useApp();
  const [name, setName] = useState(settings.displayName);
  const [key, setKey] = useState('');
  const [keyBusy, setKeyBusy] = useState(false);
  const [keyError, setKeyError] = useState('');
  const [env, setEnv] = useState<EnvInfo | null>(null);

  useEffect(() => void call('env:detect').then(setEnv), []);

  const saveKey = async (e: React.FormEvent) => {
    e.preventDefault();
    setKeyBusy(true);
    setKeyError('');
    try {
      setSettings(await call('settings:setApiKey', key));
      setKey('');
      toast('Key checked with OpenRouter and saved.', 'success');
    } catch (err) {
      setKeyError(errorText(err));
    } finally {
      setKeyBusy(false);
    }
  };

  const removeKey = async () => {
    if (!confirm('Remove the OpenRouter key from this computer? Agents cannot run until you add one again.')) return;
    setSettings(await call('settings:clearApiKey'));
    toast('Key removed.');
  };

  return (
    <div className="flex h-full flex-col">
      <PageHeader title="Settings" />
      <div className="min-h-0 flex-1 overflow-y-auto">
        <div className="mx-auto max-w-4xl px-6">
          <Section title="COLOSSEUM account" description="Optional. Syncs your conversations with the Android and terminal apps. Your OpenRouter key never goes to the account.">
            <AccountPanel />
          </Section>
          <Section title="Profile" description="Shown in greetings. Stays on this computer.">
            <form
              className="flex max-w-md gap-2"
              onSubmit={(e) => {
                e.preventDefault();
                void updateSettings({ displayName: name.trim() }).then(() => toast('Name saved.', 'success'));
              }}
            >
              <Input aria-label="Display name" value={name} onChange={(e) => setName(e.target.value)} placeholder="Your name" />
              <Button type="submit" disabled={name.trim() === settings.displayName}>
                Save
              </Button>
            </form>
          </Section>

          <Section title="OpenRouter" description="Your key pays for nothing here: COLOSSEUM only calls free models. It is checked with OpenRouter before it is saved.">
            <div className="flex flex-col gap-3">
              <Card className="flex items-center gap-3 px-4 py-3 text-[13px]">
                <KeyRound size={16} className="text-muted" aria-hidden />
                {settings.hasApiKey ? (
                  <>
                    <span className="flex-1">
                      Key ending in <span className="font-mono">{settings.apiKeyHint}</span>
                    </span>
                    <Badge tone={settings.keyProtection.startsWith('Obfuscated') ? 'warning' : 'success'}>{settings.keyProtection}</Badge>
                    <Button size="sm" variant="danger" onClick={() => void removeKey()}>
                      Remove
                    </Button>
                  </>
                ) : (
                  <span className="flex-1 text-muted">No key saved. Agents cannot run.</span>
                )}
              </Card>
              <form onSubmit={saveKey} className="flex max-w-lg gap-2">
                <Input type="password" aria-label="OpenRouter API key" placeholder={settings.hasApiKey ? 'Replace with a new key' : 'sk-or-…'} value={key} onChange={(e) => setKey(e.target.value)} autoComplete="off" />
                <Button type="submit" variant="primary" loading={keyBusy} disabled={!key.trim()}>
                  {settings.hasApiKey ? 'Replace' : 'Save'}
                </Button>
              </form>
              <ErrorBox>{keyError}</ErrorBox>
              <p className="text-xs text-faint">
                Get a key at{' '}
                <button className="text-accent hover:underline" onClick={() => void call('shell:openExternal', 'https://openrouter.ai/keys')}>
                  openrouter.ai/keys
                </button>
                . Default model:{' '}
                <button className="font-mono text-accent hover:underline" onClick={() => go('models')}>
                  {settings.defaultModel || 'none chosen'}
                </button>
              </p>
            </div>
          </Section>

          <Section title="Permissions" description="How much agents may do without asking you. Applies to tasks started after the change.">
            <AutonomyPicker value={settings.autonomy} onChange={(a) => void updateSettings({ autonomy: a })} />
          </Section>

          <Section title="Appearance">
            <ThemePicker value={settings.theme} onChange={(t) => void updateSettings({ theme: t })} />
          </Section>

          <Section title="This computer" description="Detected when this page opened.">
            {!env ? (
              <Spinner />
            ) : (
              <dl className="grid max-w-lg grid-cols-[140px_1fr] gap-y-1.5 text-[13px]">
                <dt className="text-muted">System</dt>
                <dd>{env.os} ({env.arch})</dd>
                <dt className="text-muted">CPU and memory</dt>
                <dd>{env.cpus} cores · {env.memoryGB} GB</dd>
                <dt className="text-muted">Node.js</dt>
                <dd>{env.node ?? <span className="text-warning">not found</span>}</dd>
                <dt className="text-muted">Git</dt>
                <dd>{env.git ?? <span className="text-warning">not found: Source Control and cloning need it</span>}</dd>
                <dt className="text-muted">Shells</dt>
                <dd>{env.shells.join(', ') || 'none found'}</dd>
              </dl>
            )}
          </Section>

          <Section title="About">
            <p className="text-[13px] text-muted">COLOSSEUM 0.1.0 · Conversations, settings and agents are stored on this computer only.</p>
          </Section>
        </div>
      </div>
    </div>
  );
}
