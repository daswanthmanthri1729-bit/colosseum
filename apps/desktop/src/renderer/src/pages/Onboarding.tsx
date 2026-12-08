import { Check, CheckCircle2, Cpu, KeyRound, Monitor, Moon, Shield, Sun, User, XCircle } from 'lucide-react';
import { useEffect, useState, type ReactNode } from 'react';
import type { Model } from '@colosseum/core';
import type { AppSettings, Autonomy, EnvInfo, Theme } from '../../../shared/api';
import { call, errorText } from '../api';
import { Button, ErrorBox, Field, Input, Spinner } from '../ui';

const STEPS = ['Welcome', 'Profile', 'Environment', 'AI provider', 'Model', 'Permissions', 'Theme', 'Ready'];

export const AUTONOMY: { id: Autonomy; title: string; text: string }[] = [
  { id: 'supervised', title: 'Supervised', text: 'Ask before every file change and every command. Best when you are starting out.' },
  { id: 'semi', title: 'Semi-autonomous', text: 'Apply file edits automatically; ask before every command.' },
  { id: 'autonomous', title: 'Autonomous', text: 'Edit files and run routine commands without asking. Destructive or outward-facing commands (deleting, force-push, publishing, deploying) still ask.' },
];

export default function Onboarding({ settings, onSettings }: { settings: AppSettings; onSettings: (s: AppSettings) => void }) {
  const [step, setStep] = useState(0);
  const [s, setS] = useState(settings);
  const [name, setName] = useState(settings.displayName);
  const [env, setEnv] = useState<EnvInfo | null>(null);
  const [key, setKey] = useState('');
  const [keyError, setKeyError] = useState('');
  const [checking, setChecking] = useState(false);
  const [models, setModels] = useState<Model[] | null>(null);
  const [modelError, setModelError] = useState('');

  useEffect(() => {
    if (step === 2 && !env) void call('env:detect').then(setEnv);
    if (step === 4 && !models)
      call('models:free', false).then(
        (r) => setModels(r.models.sort((a, b) => (b.context_length ?? 0) - (a.context_length ?? 0))),
        (e) => setModelError(errorText(e)),
      );
  }, [step, env, models]);

  const update = (r: AppSettings) => (setS(r), onSettings(r));
  const save = async (patch: Parameters<typeof call<'settings:set'>>[1]) => update(await call('settings:set', patch));
  const next = () => setStep((n) => n + 1);

  async function saveKey() {
    setChecking(true);
    setKeyError('');
    try {
      update(await call('settings:setApiKey', key));
      setKey('');
      next();
    } catch (e) {
      setKeyError(errorText(e));
    } finally {
      setChecking(false);
    }
  }

  return (
    <div className="flex h-full flex-col">
      <div className="drag h-10 shrink-0" />
      <div className="flex min-h-0 flex-1">
        <ol className="hidden w-56 shrink-0 flex-col gap-1 border-r border-line px-5 py-8 md:flex" aria-label="Setup steps">
          {STEPS.map((label, i) => (
            <li key={label} aria-current={i === step ? 'step' : undefined} className={`flex h-8 items-center gap-2.5 text-[13px] ${i === step ? 'text-fg' : i < step ? 'text-muted' : 'text-faint'}`}>
              <span className={`flex size-5 items-center justify-center rounded-full border text-[11px] ${i < step ? 'border-success text-success' : i === step ? 'border-accent text-accent' : 'border-line'}`}>
                {i < step ? <Check size={12} /> : i + 1}
              </span>
              {label}
            </li>
          ))}
        </ol>
        <div className="flex min-w-0 flex-1 justify-center overflow-y-auto px-8 py-10">
          <div className="w-full max-w-xl">
            {step === 0 && (
              <Step
                title="COLOSSEUM"
                text="An AI software engineer for your projects. It reads your code, plans, edits files, runs commands and tests, using free models from OpenRouter. You stay in control: you decide what it may do without asking."
                actions={<Button variant="primary" onClick={next}>Get started</Button>}
              >
                <ul className="mt-2 grid grid-cols-2 gap-3 text-[13px] text-muted">
                  {['Chat with agents that edit and run code', 'Monaco editor, terminal and Git built in', 'Claude-style Skills and MCP servers', 'Free models only, prices checked live'].map((t) => (
                    <li key={t} className="flex gap-2 rounded-ui border border-line bg-surface p-3"><Check size={14} className="mt-0.5 shrink-0 text-accent" /> {t}</li>
                  ))}
                </ul>
              </Step>
            )}
            {step === 1 && (
              <Step icon={<User />} title="What should we call you?" text="Used only to greet you on the Home page. It stays on this computer." actions={<Button variant="primary" onClick={() => save({ displayName: name.trim() }).then(next)}>Continue</Button>}>
                <Field label="Display name"><Input value={name} onChange={(e) => setName(e.target.value)} placeholder="Optional" autoFocus /></Field>
              </Step>
            )}
            {step === 2 && (
              <Step icon={<Monitor />} title="Your development environment" text="COLOSSEUM runs your project's own tools. Here is what it found on this computer." actions={<Button variant="primary" onClick={next} disabled={!env}>Continue</Button>}>
                {!env ? <Spinner label="Checking tools" /> : (
                  <dl className="divide-y divide-line rounded-ui border border-line bg-surface text-[13px]">
                    <Row k="System" v={`${env.os} (${env.arch}) · ${env.cpus} CPU cores · ${env.memoryGB} GB memory`} ok />
                    <Row k="Node.js" v={env.node ?? 'Not found: JavaScript projects will not run until you install it from nodejs.org'} ok={!!env.node} />
                    <Row k="Git" v={env.git ?? 'Not found: install Git from git-scm.com to use Source Control and cloning'} ok={!!env.git} />
                    <Row k="Shells" v={env.shells.join(', ') || 'None found'} ok={env.shells.length > 0} />
                  </dl>
                )}
              </Step>
            )}
            {step === 3 && (
              <Step
                icon={<KeyRound />}
                title="Connect OpenRouter"
                text="OpenRouter gives access to many open models through one API, including free ones. Create a free key at openrouter.ai/keys and paste it here. COLOSSEUM tests it before saving."
                actions={
                  <>
                    <Button variant="ghost" onClick={next}>{s.hasApiKey ? 'Keep current key' : 'Skip for now'}</Button>
                    <Button variant="primary" onClick={saveKey} loading={checking} disabled={!key.trim()}>Test and save</Button>
                  </>
                }
              >
                <div className="flex flex-col gap-3">
                  {s.hasApiKey && <p className="text-[13px] text-success">A key ending in {s.apiKeyHint} is saved.</p>}
                  <Field label="API key" hint={`Stored on this computer only. ${s.keyProtection}.`}>
                    <Input type="password" value={key} onChange={(e) => setKey(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && key.trim() && saveKey()} placeholder="sk-or-v1-…" autoComplete="off" autoFocus />
                  </Field>
                  <Button variant="ghost" size="sm" className="self-start" onClick={() => call('shell:openExternal', 'https://openrouter.ai/keys')}>Open openrouter.ai/keys</Button>
                  <ErrorBox>{keyError}</ErrorBox>
                </div>
              </Step>
            )}
            {step === 4 && (
              <Step icon={<Cpu />} title="Choose a default model" text="Only models OpenRouter prices at zero right now, and that can use tools, are listed. Prices are checked again before every request, and COLOSSEUM never switches to a paid model." actions={<Button variant="primary" onClick={next} disabled={!s.defaultModel}>Continue</Button>}>
                <ErrorBox>{modelError}</ErrorBox>
                {!models && !modelError && <Spinner label="Loading free models" />}
                {models?.length === 0 && <p className="text-[13px] text-muted">No free models with tool support are available right now. You can pick one later in Models.</p>}
                {models && models.length > 0 && (
                  <div className="flex flex-col gap-2" role="radiogroup" aria-label="Default model">
                    <button role="radio" aria-checked={false} onClick={() => save({ defaultModel: models[0].id })} className="rounded-ui border border-dashed border-line px-3 py-2 text-left text-[13px] text-muted hover:border-accent">
                      Pick automatically: the largest context window ({models[0].id})
                    </button>
                    <div className="max-h-72 overflow-y-auto rounded-ui border border-line">
                      {models.map((m) => (
                        <button key={m.id} role="radio" aria-checked={s.defaultModel === m.id} onClick={() => save({ defaultModel: m.id })} className={`flex w-full items-center gap-3 border-b border-line px-3 py-2 text-left last:border-0 ${s.defaultModel === m.id ? 'bg-accent-soft' : 'hover:bg-surface-2'}`}>
                          <span className="min-w-0 flex-1">
                            <span className="block truncate text-[13px]">{m.name}</span>
                            <span className="block truncate font-mono text-xs text-muted">{m.id}</span>
                          </span>
                          {m.context_length && <span className="text-xs text-faint">{Math.round(m.context_length / 1000)}k</span>}
                          {s.defaultModel === m.id && <Check size={14} className="text-accent" />}
                        </button>
                      ))}
                    </div>
                  </div>
                )}
              </Step>
            )}
            {step === 5 && (
              <Step icon={<Shield />} title="How much may agents do without asking?" text="You can change this any time in Settings. File tools never leave the project folder in any mode." actions={<Button variant="primary" onClick={next}>Continue</Button>}>
                <AutonomyPicker value={s.autonomy} onChange={(a) => save({ autonomy: a })} />
              </Step>
            )}
            {step === 6 && (
              <Step icon={<Sun />} title="Choose a theme" actions={<Button variant="primary" onClick={next}>Continue</Button>}>
                <ThemePicker value={s.theme} onChange={(t) => save({ theme: t })} />
              </Step>
            )}
            {step === 7 && (
              <Step title={`You're set${name.trim() ? `, ${name.trim()}` : ''}`} text="Open or create a project on the Home page, then describe what to build in the AI Workspace." actions={<Button variant="primary" onClick={() => save({ onboarded: true })}>Launch COLOSSEUM</Button>}>
                <dl className="divide-y divide-line rounded-ui border border-line bg-surface text-[13px]">
                  <Row k="API key" v={s.hasApiKey ? `Saved (${s.apiKeyHint})` : 'Not set: add it in Settings before chatting'} ok={s.hasApiKey} />
                  <Row k="Model" v={s.defaultModel || 'Not chosen: pick one in Models'} ok={!!s.defaultModel} />
                  <Row k="Permissions" v={AUTONOMY.find((a) => a.id === s.autonomy)!.title} ok />
                  <Row k="Theme" v={s.theme} ok />
                </dl>
              </Step>
            )}
            {step > 0 && step < 7 && (
              <button className="mt-6 text-xs text-muted hover:text-fg" onClick={() => setStep((n) => n - 1)}>← Back</button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}

function Step({ icon, title, text, actions, children }: { icon?: ReactNode; title: string; text?: string; actions: ReactNode; children?: ReactNode }) {
  return (
    <section className="flex flex-col gap-5">
      <div>
        {icon && <div className="mb-3 text-accent">{icon}</div>}
        <h1 className={icon ? 'text-xl font-semibold' : 'text-3xl font-semibold tracking-[0.18em]'}>{title}</h1>
        {text && <p className="mt-2 text-[13px] leading-relaxed text-muted">{text}</p>}
      </div>
      {children}
      <div className="flex justify-end gap-2">{actions}</div>
    </section>
  );
}

function Row({ k, v, ok }: { k: string; v: string; ok: boolean }) {
  return (
    <div className="flex items-start gap-3 px-3 py-2.5">
      {ok ? <CheckCircle2 size={15} className="mt-0.5 shrink-0 text-success" aria-label="OK" /> : <XCircle size={15} className="mt-0.5 shrink-0 text-warning" aria-label="Needs attention" />}
      <dt className="w-28 shrink-0 text-muted">{k}</dt>
      <dd className="min-w-0 flex-1">{v}</dd>
    </div>
  );
}

export function AutonomyPicker({ value, onChange }: { value: Autonomy; onChange: (a: Autonomy) => void }) {
  return (
    <div className="flex flex-col gap-2" role="radiogroup" aria-label="Autonomy">
      {AUTONOMY.map((a) => (
        <button key={a.id} role="radio" aria-checked={value === a.id} onClick={() => onChange(a.id)} className={`rounded-ui border px-3 py-2.5 text-left ${value === a.id ? 'border-accent bg-accent-soft' : 'border-line hover:bg-surface-2'}`}>
          <span className="block text-[13px] font-medium">{a.title}</span>
          <span className="mt-0.5 block text-xs text-muted">{a.text}</span>
        </button>
      ))}
    </div>
  );
}

export function ThemePicker({ value, onChange }: { value: Theme; onChange: (t: Theme) => void }) {
  const opts: { id: Theme; label: string; Icon: typeof Sun }[] = [
    { id: 'system', label: 'System', Icon: Monitor },
    { id: 'dark', label: 'Dark', Icon: Moon },
    { id: 'light', label: 'Light', Icon: Sun },
  ];
  return (
    <div className="grid grid-cols-3 gap-2" role="radiogroup" aria-label="Theme">
      {opts.map(({ id, label, Icon }) => (
        <button key={id} role="radio" aria-checked={value === id} onClick={() => onChange(id)} className={`flex flex-col items-center gap-2 rounded-ui border py-4 text-[13px] ${value === id ? 'border-accent bg-accent-soft text-accent' : 'border-line text-muted hover:bg-surface-2'}`}>
          <Icon size={18} /> {label}
        </button>
      ))}
    </div>
  );
}
