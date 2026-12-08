import { Pencil, Plug, Plus, Power, PowerOff, Trash2, TriangleAlert } from 'lucide-react';
import { useEffect, useState } from 'react';
import type { McpServer, McpStatus } from '../../../shared/api';
import { call, errorText, on } from '../api';
import { useApp } from '../context';
import { Badge, Button, Card, Dialog, Empty, ErrorBox, Field, IconButton, Input, PageHeader, Spinner, StatusDot, Textarea } from '../ui';

const TONE = { stopped: 'neutral', connecting: 'warning', connected: 'success', error: 'danger' } as const;
const blank: McpServer = { id: '', name: '', command: '', args: [], env: {}, enabled: true };

export default function Mcp() {
  const { toast } = useApp();
  const [servers, setServers] = useState<McpStatus[] | null>(null);
  const [editing, setEditing] = useState<{ server: McpServer; isNew: boolean } | null>(null);
  const [confirmConnect, setConfirmConnect] = useState<McpStatus | null>(null);
  const [error, setError] = useState('');

  useEffect(() => {
    void call('mcp:list').then(setServers, (e) => setError(errorText(e)));
    return on('mcp:changed', setServers);
  }, []);

  const run = async (fn: () => Promise<McpStatus[]>) => {
    setError('');
    try {
      setServers(await fn());
    } catch (e) {
      setError(errorText(e));
    }
  };

  return (
    <div className="flex h-full flex-col">
      <PageHeader
        title="MCP Servers"
        description="Model Context Protocol servers give agents extra tools, such as a database or an issue tracker. Agents with the MCP tool can use connected servers."
        actions={
          <Button variant="primary" onClick={() => setEditing({ server: blank, isNew: true })}>
            <Plus size={14} /> Add server
          </Button>
        }
      />
      <div className="min-h-0 flex-1 overflow-y-auto">
        <div className="mx-auto flex max-w-4xl flex-col gap-3 px-6 py-5">
          <Card className="flex gap-3 p-4 text-[13px]">
            <TriangleAlert size={18} className="mt-0.5 shrink-0 text-warning" aria-hidden />
            <p className="text-muted">
              Connecting a server runs its command on this computer with your permissions. Only add servers you trust. Every tool call an agent makes to a server asks for your approval first (unless you choose “always” for that tool during the current task),
              whatever your autonomy setting.
            </p>
          </Card>
          {error && <ErrorBox>{error}</ErrorBox>}
          {!servers && <Spinner />}
          {servers?.length === 0 && (
            <Empty icon={<Plug size={28} />} title="No servers">
              Add one with the command that starts it, for example <code className="font-mono">npx -y @modelcontextprotocol/server-filesystem /path</code>.
            </Empty>
          )}
          {servers?.map((s) => (
            <Card key={s.id} className="flex flex-col gap-2 p-4">
              <div className="flex items-center gap-2">
                <StatusDot tone={TONE[s.state]} />
                <h2 className="min-w-0 flex-1 truncate text-[13px] font-semibold">{s.name}</h2>
                <Badge tone={TONE[s.state]}>{s.state}</Badge>
                {s.state === 'connected' || s.state === 'connecting' ? (
                  <Button size="sm" onClick={() => void run(() => call('mcp:disconnect', s.id))}>
                    <PowerOff size={13} /> Disconnect
                  </Button>
                ) : (
                  <Button size="sm" onClick={() => setConfirmConnect(s)}>
                    <Power size={13} /> Connect
                  </Button>
                )}
                <IconButton label={`Edit ${s.name}`} onClick={() => setEditing({ server: s, isNew: false })}>
                  <Pencil size={14} />
                </IconButton>
                <IconButton
                  label={`Delete ${s.name}`}
                  onClick={() => confirm(`Delete the server “${s.name}”?`) && void run(async () => (toast(`Deleted ${s.name}.`), await call('mcp:delete', s.id)))}
                >
                  <Trash2 size={14} />
                </IconButton>
              </div>
              <p className="truncate font-mono text-xs text-faint">{[s.command, ...s.args].join(' ')}</p>
              {s.error && <p className="text-xs text-danger">{s.error}</p>}
              {s.tools.length > 0 && (
                <details className="text-xs">
                  <summary className="cursor-pointer text-muted">{s.tools.length} tools</summary>
                  <ul className="mt-1 flex flex-col gap-1">
                    {s.tools.map((t) => (
                      <li key={t.name}>
                        <span className="font-mono text-fg">{t.name}</span> <span className="text-muted">{t.description}</span>
                      </li>
                    ))}
                  </ul>
                </details>
              )}
            </Card>
          ))}
        </div>
      </div>

      {confirmConnect && (
        <Dialog
          title={`Connect ${confirmConnect.name}?`}
          onClose={() => setConfirmConnect(null)}
          footer={
            <>
              <Button onClick={() => setConfirmConnect(null)}>Cancel</Button>
              <Button
                variant="primary"
                onClick={() => {
                  const id = confirmConnect.id;
                  setConfirmConnect(null);
                  void run(() => call('mcp:connect', id));
                }}
              >
                Run and connect
              </Button>
            </>
          }
        >
          <p className="text-[13px] text-muted">This starts the following command on your computer:</p>
          <pre className="mt-2 overflow-x-auto rounded-ui border border-line bg-bg p-2 font-mono text-xs">{[confirmConnect.command, ...confirmConnect.args].join(' ')}</pre>
          {Object.keys(confirmConnect.env).length > 0 && <p className="mt-2 text-xs text-faint">With environment variables: {Object.keys(confirmConnect.env).join(', ')}</p>}
        </Dialog>
      )}
      {editing && (
        <ServerDialog
          initial={editing.server}
          isNew={editing.isNew}
          onClose={() => setEditing(null)}
          onSave={(s) =>
            void run(async () => {
              const list = await call('mcp:save', s);
              setEditing(null);
              toast(`Saved ${s.name || s.id}.`, 'success');
              return list;
            })
          }
        />
      )}
    </div>
  );
}

function ServerDialog({ initial, isNew, onClose, onSave }: { initial: McpServer; isNew: boolean; onClose: () => void; onSave: (s: McpServer) => void }) {
  const [s, setS] = useState(initial);
  const [args, setArgs] = useState(initial.args.join('\n'));
  const [env, setEnv] = useState(Object.entries(initial.env).map(([k, v]) => `${k}=${v}`).join('\n'));
  const envLines = env.split('\n').map((l) => l.trim()).filter(Boolean);
  const badEnv = envLines.find((l) => !/^[A-Za-z_][A-Za-z0-9_]*=/.test(l));

  return (
    <Dialog
      title={isNew ? 'Add MCP server' : `Edit ${initial.name}`}
      onClose={onClose}
      wide
      footer={
        <>
          <Button onClick={onClose}>Cancel</Button>
          <Button
            variant="primary"
            disabled={!s.id || !s.command.trim() || !!badEnv}
            onClick={() =>
              onSave({
                ...s,
                args: args.split('\n').map((a) => a.trim()).filter(Boolean),
                env: Object.fromEntries(envLines.map((l) => [l.slice(0, l.indexOf('=')), l.slice(l.indexOf('=') + 1)])),
              })
            }
          >
            Save
          </Button>
        </>
      }
    >
      <div className="grid gap-4 md:grid-cols-2">
        <Field label="Name">
          <Input value={s.name} onChange={(e) => setS({ ...s, name: e.target.value, ...(isNew ? { id: e.target.value.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') } : {}) })} placeholder="Filesystem" />
        </Field>
        <Field label="Id" hint="Lowercase letters, digits and hyphens.">
          <Input value={s.id} disabled={!isNew} onChange={(e) => setS({ ...s, id: e.target.value })} />
        </Field>
        <div className="md:col-span-2">
          <Field label="Command" hint="The program that starts the server. It talks to COLOSSEUM over standard input and output.">
            <Input className="font-mono" value={s.command} onChange={(e) => setS({ ...s, command: e.target.value })} placeholder="npx" />
          </Field>
        </div>
        <Field label="Arguments" hint="One per line.">
          <Textarea className="font-mono" rows={5} value={args} onChange={(e) => setArgs(e.target.value)} placeholder={'-y\n@modelcontextprotocol/server-filesystem\n/home/me/notes'} />
        </Field>
        <Field label="Environment variables" hint={badEnv ? <span className="text-danger">Use NAME=value on each line: “{badEnv}”</span> : 'NAME=value, one per line. Stored on this computer.'}>
          <Textarea className="font-mono" rows={5} value={env} onChange={(e) => setEnv(e.target.value)} placeholder="API_TOKEN=…" />
        </Field>
      </div>
    </Dialog>
  );
}
