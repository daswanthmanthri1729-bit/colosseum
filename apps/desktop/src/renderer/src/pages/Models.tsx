import { Check, RefreshCw, ShieldCheck } from 'lucide-react';
import { useMemo, useState } from 'react';
import { useApp } from '../context';
import { Badge, Button, Card, ErrorBox, Input, PageHeader, Spinner } from '../ui';

export default function Models() {
  const { models, modelsCheckedAt, modelsError, refreshModels, settings, updateSettings, toast } = useApp();
  const [filter, setFilter] = useState('');
  const [busy, setBusy] = useState(false);
  const shown = useMemo(
    () => models.filter((m) => `${m.id} ${m.name}`.toLowerCase().includes(filter.toLowerCase())).sort((a, b) => (b.context_length ?? 0) - (a.context_length ?? 0)),
    [models, filter],
  );
  const current = models.find((m) => m.id === settings.defaultModel);

  const recheck = async () => {
    setBusy(true);
    await refreshModels(true);
    setBusy(false);
  };

  return (
    <div className="flex h-full flex-col">
      <PageHeader
        title="Models"
        description={modelsCheckedAt ? `${models.length} free models with tool support · prices checked ${new Date(modelsCheckedAt).toLocaleTimeString()}` : 'Checking OpenRouter…'}
        actions={
          <Button onClick={() => void recheck()} loading={busy}>
            <RefreshCw size={14} /> Recheck prices
          </Button>
        }
      />
      <div className="min-h-0 flex-1 overflow-y-auto">
        <div className="mx-auto flex max-w-4xl flex-col gap-4 px-6 py-5">
          <Card className="flex gap-3 p-4 text-[13px]">
            <ShieldCheck size={18} className="mt-0.5 shrink-0 text-success" aria-hidden />
            <p className="text-muted">
              Only models that OpenRouter prices at zero for every token type and that support tool calling are listed. COLOSSEUM checks the price again before every request and stops
              with an explanation if a model is no longer free. It never switches to a paid model.
            </p>
          </Card>
          {modelsError && <ErrorBox>{modelsError}</ErrorBox>}
          {settings.defaultModel && !current && models.length > 0 && (
            <ErrorBox>The default model “{settings.defaultModel}” is not free with tool support any more. Pick another one below.</ErrorBox>
          )}
          <Input placeholder="Filter models" aria-label="Filter models" value={filter} onChange={(e) => setFilter(e.target.value)} />
          {!modelsCheckedAt && !modelsError && <Spinner label="Loading models" />}
          {modelsCheckedAt > 0 && models.length === 0 && <p className="text-[13px] text-muted">OpenRouter lists no free models with tool support right now. Try again later.</p>}
          <ul className="flex flex-col gap-1.5" aria-label="Free models">
            {shown.map((m) => {
              const isDefault = m.id === settings.defaultModel;
              return (
                <li key={m.id}>
                  <Card className={`flex items-center gap-3 px-4 py-3 ${isDefault ? 'border-accent' : ''}`}>
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-[13px] font-medium">{m.name}</p>
                      <p className="truncate font-mono text-xs text-faint">{m.id}</p>
                    </div>
                    {m.context_length && <Badge>{Math.round(m.context_length / 1000)}k context</Badge>}
                    <Badge tone="success">Free</Badge>
                    {isDefault ? (
                      <Badge tone="accent">
                        <Check size={12} className="mr-1" /> Default
                      </Badge>
                    ) : (
                      <Button size="sm" onClick={() => void updateSettings({ defaultModel: m.id }).then(() => toast(`${m.name} is now the default model.`, 'success'))}>
                        Use as default
                      </Button>
                    )}
                  </Card>
                </li>
              );
            })}
          </ul>
        </div>
      </div>
    </div>
  );
}
