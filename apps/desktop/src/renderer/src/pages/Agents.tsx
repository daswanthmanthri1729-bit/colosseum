import { Bot, Copy, Pencil, Plus, Trash2 } from 'lucide-react';
import { useEffect, useState } from 'react';
import { AGENT_TOOLS, type Agent } from '../../../shared/api';
import { call, errorText } from '../api';
import { useApp } from '../context';
import { Badge, Button, Card, Dialog, ErrorBox, Field, IconButton, Input, PageHeader, Select, Textarea } from '../ui';

const blank: Agent = { id: '', name: '', description: '', prompt: '', model: '', tools: ['Read', 'Glob', 'Grep'], builtin: false };

export default function Agents() {
  const { models, toast } = useApp();
  const [agents, setAgents] = useState<Agent[]>([]);
  const [editing, setEditing] = useState<{ agent: Agent; isNew: boolean } | null>(null);
  const [error, setError] = useState('');

  useEffect(() => void call('agents:list').then(setAgents, (e) => setError(errorText(e))), []);

  const remove = async (a: Agent) => {
    if (!confirm(`Delete the agent “${a.name}”? Conversations that used it stay in History.`)) return;
    try {
      setAgents(await call('agents:delete', a.id));
      toast(`Deleted ${a.name}.`);
    } catch (e) {
      setError(errorText(e));
    }
  };

  return (
    <div className="flex h-full flex-col">
      <PageHeader
        title="Agents"
        description="An agent is a set of instructions, a model and the tools it may use. Pick one in the AI Workspace."
        actions={
          <Button variant="primary" onClick={() => setEditing({ agent: blank, isNew: true })}>
            <Plus size={14} /> New agent
          </Button>
        }
      />
      <div className="min-h-0 flex-1 overflow-y-auto">
        <div className="mx-auto grid max-w-5xl gap-3 px-6 py-5 md:grid-cols-2">
          {error && <div className="md:col-span-2"><ErrorBox>{error}</ErrorBox></div>}
          {agents.map((a) => (
            <Card key={a.id} className="flex flex-col gap-2 p-4">
              <div className="flex items-start gap-2">
                <Bot size={18} className="mt-0.5 shrink-0 text-accent" aria-hidden />
                <div className="min-w-0 flex-1">
                  <h2 className="text-[13px] font-semibold">{a.name}</h2>
                  <p className="text-xs text-muted">{a.description || 'No description.'}</p>
                </div>
                {a.builtin ? <Badge>Built-in</Badge> : <Badge tone="accent">Custom</Badge>}
              </div>
              <div className="flex flex-wrap gap-1">
                {a.tools.map((t) => (
                  <Badge key={t} tone={t === 'Bash' || t === 'Write' || t === 'Edit' ? 'warning' : 'neutral'}>{t}</Badge>
                ))}
              </div>
              <p className="truncate font-mono text-xs text-faint">{a.model || 'Default model'}</p>
              <div className="mt-auto flex justify-end gap-1">
                <IconButton label={`Duplicate ${a.name}`} onClick={() => setEditing({ agent: { ...a, id: `${a.id}-copy`, name: `${a.name} (copy)`, builtin: false }, isNew: true })}>
                  <Copy size={14} />
                </IconButton>
                {!a.builtin && (
                  <>
                    <IconButton label={`Edit ${a.name}`} onClick={() => setEditing({ agent: a, isNew: false })}>
                      <Pencil size={14} />
                    </IconButton>
                    <IconButton label={`Delete ${a.name}`} onClick={() => void remove(a)}>
                      <Trash2 size={14} />
                    </IconButton>
                  </>
                )}
              </div>
            </Card>
          ))}
        </div>
      </div>
      {editing && (
        <AgentDialog
          initial={editing.agent}
          isNew={editing.isNew}
          models={models.map((m) => m.id)}
          taken={agents.map((a) => a.id)}
          onClose={() => setEditing(null)}
          onSaved={(list, name) => {
            setAgents(list);
            setEditing(null);
            toast(`Saved ${name}.`, 'success');
          }}
        />
      )}
    </div>
  );
}

function AgentDialog({ initial, isNew, models, taken, onClose, onSaved }: { initial: Agent; isNew: boolean; models: string[]; taken: string[]; onClose: () => void; onSaved: (a: Agent[], name: string) => void }) {
  const [a, setA] = useState(initial);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const set = (patch: Partial<Agent>) => setA((x) => ({ ...x, ...patch }));
  const idClash = isNew && taken.includes(a.id);

  const save = async () => {
    setBusy(true);
    setError('');
    try {
      onSaved(await call('agents:save', a), a.name || a.id);
    } catch (e) {
      setError(errorText(e));
      setBusy(false);
    }
  };

  return (
    <Dialog
      title={isNew ? 'New agent' : `Edit ${initial.name}`}
      onClose={onClose}
      wide
      footer={
        <>
          <Button onClick={onClose}>Cancel</Button>
          <Button variant="primary" loading={busy} disabled={!a.id || idClash || !a.prompt.trim()} onClick={() => void save()}>
            Save agent
          </Button>
        </>
      }
    >
      <div className="grid gap-4 md:grid-cols-2">
        <Field label="Name">
          <Input value={a.name} onChange={(e) => set({ name: e.target.value, ...(isNew ? { id: e.target.value.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') } : {}) })} placeholder="Test writer" />
        </Field>
        <Field label="Id" hint={idClash ? <span className="text-danger">An agent with this id exists.</span> : 'Lowercase letters, digits and hyphens.'}>
          <Input value={a.id} disabled={!isNew} onChange={(e) => set({ id: e.target.value })} />
        </Field>
        <Field label="Description">
          <Input value={a.description} onChange={(e) => set({ description: e.target.value })} placeholder="Writes and runs unit tests" />
        </Field>
        <Field label="Model">
          <Select value={a.model} onChange={(e) => set({ model: e.target.value })}>
            <option value="">Default model</option>
            {a.model && !models.includes(a.model) && <option value={a.model}>{a.model} (not free now)</option>}
            {models.map((m) => (
              <option key={m}>{m}</option>
            ))}
          </Select>
        </Field>
        <div className="md:col-span-2">
          <Field label="Instructions" hint="Approvals and the project-folder limit are enforced by the app, so instructions cannot switch them off.">
            <Textarea rows={8} value={a.prompt} onChange={(e) => set({ prompt: e.target.value })} placeholder="You write focused unit tests for the code the user names, run them, and report the results." />
          </Field>
        </div>
        <fieldset className="md:col-span-2">
          <legend className="mb-1.5 text-xs font-medium text-muted">Tools</legend>
          <div className="flex flex-wrap gap-3">
            {AGENT_TOOLS.map((t) => (
              <label key={t} className="flex items-center gap-1.5 text-[13px]">
                <input type="checkbox" checked={a.tools.includes(t)} onChange={(e) => set({ tools: e.target.checked ? [...a.tools, t] : a.tools.filter((x) => x !== t) })} />
                {t}
              </label>
            ))}
          </div>
          <p className="mt-1.5 text-xs text-faint">Edits and commands still ask for approval according to your autonomy setting.</p>
        </fieldset>
        {error && <div className="md:col-span-2"><ErrorBox>{error}</ErrorBox></div>}
      </div>
    </Dialog>
  );
}
