import { Blocks, Eye, FolderInput, Plus } from 'lucide-react';
import { useEffect, useState } from 'react';
import type { Skill } from '../../../shared/api';
import { call, errorText } from '../api';
import { useApp } from '../context';
import { Badge, Button, Card, Dialog, Empty, ErrorBox, Field, IconButton, Input, PageHeader, Spinner, Textarea, Toggle } from '../ui';

export default function Skills() {
  const { project, toast } = useApp();
  const [skills, setSkills] = useState<Skill[] | null>(null);
  const [viewing, setViewing] = useState<{ skill: Skill; text: string } | null>(null);
  const [creating, setCreating] = useState(false);
  const [error, setError] = useState('');

  const load = () => call('skills:list', project?.path).then(setSkills, (e) => setError(errorText(e)));
  useEffect(() => void load(), [project?.path]);

  const run = async (fn: () => Promise<unknown>) => {
    setError('');
    try {
      await fn();
    } catch (e) {
      setError(errorText(e));
    }
  };

  const importFolder = () =>
    run(async () => {
      const r = await call('skills:import');
      if (r.errors.length) setError(`Not imported: ${r.errors.join(' ')}`);
      else if (r.imported) toast(`Imported ${r.imported}.`, 'success');
      await load();
    });

  return (
    <div className="flex h-full flex-col">
      <PageHeader
        title="Skills"
        description="A skill is a folder with a SKILL.md file that teaches agents a task. Agents with the Skill tool see the enabled ones."
        actions={
          <>
            <Button onClick={() => void importFolder()}>
              <FolderInput size={14} /> Import folder
            </Button>
            <Button variant="primary" onClick={() => setCreating(true)}>
              <Plus size={14} /> New skill
            </Button>
          </>
        }
      />
      <div className="min-h-0 flex-1 overflow-y-auto">
        <div className="mx-auto flex max-w-4xl flex-col gap-3 px-6 py-5">
          <p className="text-xs text-faint">
            Skills are instructions, not code. An imported skill is checked before it is copied, and its text is treated as untrusted: it cannot change approvals or reach outside the project.
          </p>
          {error && <ErrorBox>{error}</ErrorBox>}
          {!skills && <Spinner />}
          {skills?.length === 0 && (
            <Empty icon={<Blocks size={28} />} title="No skills yet">
              Create one, or import a folder that contains a SKILL.md file. Project skills are read from .colosseum/skills and .claude/skills in the open project.
            </Empty>
          )}
          {skills?.map((s) => (
            <Card key={`${s.source}:${s.dir}`} className="flex items-start gap-3 p-4">
              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-2">
                  <h2 className="text-[13px] font-semibold">{s.name}</h2>
                  <Badge tone={s.source === 'project' ? 'info' : 'neutral'}>{s.source === 'project' ? 'This project' : 'Yours'}</Badge>
                  {s.errors.length > 0 && <Badge tone="danger">Invalid</Badge>}
                </div>
                <p className="mt-0.5 text-xs text-muted">{s.description}</p>
                {s.errors.map((e) => (
                  <p key={e} className="mt-1 text-xs text-danger">{e}</p>
                ))}
                <p className="mt-1 truncate font-mono text-[11px] text-faint" title={s.dir}>{s.files.length} file{s.files.length === 1 ? '' : 's'} · {s.dir}</p>
              </div>
              <IconButton label={`View ${s.name}`} onClick={() => void run(async () => setViewing({ skill: s, text: await call('skills:read', s.dir) }))}>
                <Eye size={15} />
              </IconButton>
              <Toggle
                label={`${s.enabled ? 'Disable' : 'Enable'} ${s.name}`}
                checked={s.enabled}
                disabled={s.errors.length > 0}
                onChange={(v) => void run(async () => (await call('skills:setEnabled', s.name, v), await load()))}
              />
            </Card>
          ))}
        </div>
      </div>

      {viewing && (
        <Dialog title={viewing.skill.name} onClose={() => setViewing(null)} wide>
          <pre className="font-mono text-xs whitespace-pre-wrap">{viewing.text}</pre>
        </Dialog>
      )}
      {creating && (
        <CreateSkill
          onClose={() => setCreating(false)}
          onCreated={async (name) => {
            setCreating(false);
            toast(`Created ${name}.`, 'success');
            await load();
          }}
        />
      )}
    </div>
  );
}

function CreateSkill({ onClose, onCreated }: { onClose: () => void; onCreated: (name: string) => void }) {
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [body, setBody] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const save = async () => {
    setBusy(true);
    setError('');
    try {
      await call('skills:create', { name, description, body });
      onCreated(name);
    } catch (e) {
      setError(errorText(e));
      setBusy(false);
    }
  };
  return (
    <Dialog
      title="New skill"
      onClose={onClose}
      wide
      footer={
        <>
          <Button onClick={onClose}>Cancel</Button>
          <Button variant="primary" loading={busy} disabled={!name || !description || !body.trim()} onClick={() => void save()}>
            Create skill
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-4">
        <Field label="Name" hint="Lowercase letters, digits and hyphens, e.g. write-changelog.">
          <Input value={name} onChange={(e) => setName(e.target.value)} />
        </Field>
        <Field label="Description" hint="When should an agent use this skill? Agents read this to decide.">
          <Input value={description} onChange={(e) => setDescription(e.target.value)} placeholder="Use when the user asks for release notes or a changelog." />
        </Field>
        <Field label="Instructions (Markdown)">
          <Textarea rows={10} value={body} onChange={(e) => setBody(e.target.value)} placeholder={'1. Read the git log since the last tag.\n2. Group changes into Added, Fixed, Changed.\n3. Write CHANGELOG.md.'} />
        </Field>
        <ErrorBox>{error}</ErrorBox>
      </div>
    </Dialog>
  );
}
