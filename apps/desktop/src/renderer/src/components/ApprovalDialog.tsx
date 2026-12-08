import { AlertTriangle } from 'lucide-react';
import { useState } from 'react';
import type { ApprovalRequest } from '../../../shared/api';
import { call } from '../api';
import { Button, Dialog, Textarea } from '../ui';
import { DiffView } from './DiffView';

export interface PendingApproval {
  conversationId: number;
  requestId: string;
  request: ApprovalRequest;
}

const titles: Record<ApprovalRequest['kind'], string> = {
  edit: 'Approve file change',
  command: 'Approve command',
  'read-sensitive': 'Allow reading a sensitive file',
  mcp: 'Approve MCP tool call',
};

export function ApprovalDialog({ pending, onDone }: { pending: PendingApproval; onDone: () => void }) {
  const [feedback, setFeedback] = useState('');
  const [declining, setDeclining] = useState(false);
  const r = pending.request;
  const answer = async (allow: boolean, always = false) => {
    await call('agent:approve', pending.requestId, { allow, always, feedback: allow ? undefined : feedback });
    onDone();
  };
  const alwaysLabel = r.kind === 'edit' ? 'Allow all edits in this chat' : r.kind === 'command' ? 'Always allow this command in this chat' : r.kind === 'mcp' ? 'Always allow this tool in this chat' : null;
  return (
    <Dialog
      title={titles[r.kind]}
      onClose={() => answer(false)}
      wide={r.kind === 'edit'}
      footer={
        declining ? (
          <>
            <Button variant="ghost" onClick={() => setDeclining(false)}>Back</Button>
            <Button variant="danger" onClick={() => answer(false)}>Decline{feedback.trim() ? ' with note' : ''}</Button>
          </>
        ) : (
          <>
            <Button variant="ghost" onClick={() => setDeclining(true)}>Decline…</Button>
            {alwaysLabel && !(r.kind === 'command' && r.dangerous) && <Button onClick={() => answer(true, true)}>{alwaysLabel}</Button>}
            <Button variant="primary" data-autofocus onClick={() => answer(true)}>Allow</Button>
          </>
        )
      }
    >
      <div className="flex flex-col gap-3">
        <p className="text-xs text-muted">Conversation #{pending.conversationId}</p>
        {r.kind === 'edit' && (
          <>
            <p className="font-mono text-[13px]">{r.before === null ? 'Create' : 'Edit'} {r.path}</p>
            <DiffView before={r.before} after={r.after} maxHeight="55vh" />
          </>
        )}
        {r.kind === 'command' && (
          <>
            {r.dangerous && (
              <p className="flex items-center gap-2 rounded-ui border border-warning/50 px-3 py-2 text-[13px] text-warning">
                <AlertTriangle size={16} aria-hidden /> This command looks destructive or outward-facing. Check it carefully.
              </p>
            )}
            <pre className="overflow-auto rounded-ui border border-line bg-bg p-3 font-mono text-[13px] whitespace-pre-wrap">{r.command}</pre>
          </>
        )}
        {r.kind === 'read-sensitive' && (
          <p className="text-[13px]">
            The agent wants to read <span className="font-mono">{r.path}</span>. It may contain secrets, and its content will be sent to the model provider.
          </p>
        )}
        {r.kind === 'mcp' && (
          <>
            <p className="text-[13px]">
              Server <span className="font-mono">{r.server}</span> · tool <span className="font-mono">{r.tool}</span>
            </p>
            <pre className="max-h-72 overflow-auto rounded-ui border border-line bg-bg p-3 font-mono text-xs">{r.args}</pre>
          </>
        )}
        {declining && (
          <Textarea autoFocus rows={3} value={feedback} onChange={(e) => setFeedback(e.target.value)} placeholder="Optional: tell the agent what to do instead" aria-label="Feedback for the agent" />
        )}
      </div>
    </Dialog>
  );
}
