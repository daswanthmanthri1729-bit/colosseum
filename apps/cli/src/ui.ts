import type { Interface } from 'node:readline/promises';
import { styleText } from 'node:util';
import { diffLines, parseArgs, type ToolCall } from '@colosseum/core';
import type { Decision, PermissionRequest } from './tools';

type Style = Parameters<typeof styleText>[0];
// styleText drops colors when stdout is not a terminal or NO_COLOR is set.
export const paint = (style: Style, text: string) => styleText(style, text);
export const out = (text = '') => process.stdout.write(`${text}\n`);

export function toolLabel(call: ToolCall): string {
  const a = parseArgs(call);
  const arg = typeof a === 'string' ? '' : String(a.file_path ?? a.command ?? a.pattern ?? '');
  const short = arg.length > 90 ? `${arg.slice(0, 87)}…` : arg;
  return `${paint('bold', call.function.name)}(${short.replace(/\n/g, ' ')})`;
}

export function printToolCall(call: ToolCall) {
  out(`\n${paint('cyan', '●')} ${toolLabel(call)}`);
}

export function printToolResult(call: ToolCall, result: string) {
  const first = result.split('\n')[0];
  let summary: string;
  if (/^(Error|The user did not allow)/.test(result)) summary = paint('red', first);
  else if (call.function.name === 'Read') summary = `Read ${result.split('\n').filter((l) => /^\s*\d+\t/.test(l)).length} lines`;
  else if (call.function.name === 'Glob') summary = result === 'No files found.' ? result : `Found ${result.split('\n').length} files`;
  else if (call.function.name === 'Grep') summary = result === 'No matches.' ? result : `Found ${result.split('\n').filter((l) => /:\d+: /.test(l)).length} matches`;
  else if (call.function.name === 'Bash') {
    const lines = result.split('\n');
    const shown = lines.slice(1, 6).map((l) => paint('dim', l)).join('\n     ');
    summary = `${first}${shown ? `\n     ${shown}` : ''}${lines.length > 6 ? paint('dim', `\n     … ${lines.length - 6} more lines`) : ''}`;
  } else summary = first;
  out(`  ${paint('dim', '⎿')}  ${summary}`);
}

export function printDiff(before: string | null, after: string, maxLines = 60) {
  const lines = before === null ? after.split('\n').map((text) => ({ kind: '+' as const, text })) : diffLines(before, after);
  // Show changed lines with 2 lines of context, like a unified diff.
  const keep = lines.map((l, i) => l.kind !== ' ' || lines.slice(Math.max(0, i - 2), i + 3).some((x) => x.kind !== ' '));
  let shown = 0;
  let skipped = false;
  for (let i = 0; i < lines.length; i++) {
    if (!keep[i]) {
      if (!skipped) out(paint('dim', '    ⋮'));
      skipped = true;
      continue;
    }
    skipped = false;
    if (++shown > maxLines) {
      out(paint('dim', `    … ${lines.length - i} more lines`));
      break;
    }
    const { kind, text } = lines[i];
    out(kind === '+' ? paint('green', `  + ${text}`) : kind === '-' ? paint('red', `  - ${text}`) : paint('dim', `    ${text}`));
  }
}

export interface SessionPermissions {
  acceptEdits: boolean;
  allowedCommands: Set<string>;
}

/** Returns a decision without asking when the session already allows it, otherwise undefined. */
export function autoDecision(req: PermissionRequest, s: SessionPermissions): Decision | undefined {
  if (req.kind === 'edit' && s.acceptEdits) return { allow: true };
  if (req.kind === 'command' && s.allowedCommands.has(req.command)) return { allow: true };
  return undefined;
}

export function makeAsker(rl: Interface, s: SessionPermissions) {
  return async (req: PermissionRequest, signal?: AbortSignal): Promise<Decision> => {
    const auto = autoDecision(req, s);
    if (auto) return auto;
    out();
    let always = '';
    if (req.kind === 'edit') {
      out(paint('bold', `${req.before === null ? 'Create' : 'Edit'} ${req.path}`));
      printDiff(req.before, req.after);
      always = "Yes, and don't ask again for file edits this session";
    } else if (req.kind === 'command') {
      out(paint('bold', 'Run command'));
      out(`  ${paint('yellow', req.command)}`);
      always = "Yes, and don't ask again for this exact command this session";
    } else {
      out(paint('bold', `Read ${req.path}`));
      out(paint('yellow', '  This file may contain secrets. Its content will be sent to the model.'));
    }
    out(`\n  1. Yes`);
    if (req.kind !== 'read-sensitive') out(`  2. ${always}`);
    out(`  3. No, and tell COLOSSEUM what to do instead`);
    for (;;) {
      let answer: string;
      try {
        answer = (await rl.question(paint('cyan', '  Choose 1-3: '), { signal })).trim();
      } catch {
        return { allow: false }; // input closed or stopped with Ctrl+C
      }
      if (answer === '1' || /^y(es)?$/i.test(answer)) return { allow: true };
      if (answer === '2' && req.kind !== 'read-sensitive') {
        if (req.kind === 'edit') s.acceptEdits = true;
        else s.allowedCommands.add(req.command);
        return { allow: true };
      }
      if (answer === '3' || /^no?$/i.test(answer)) {
        const feedback = await rl.question(paint('cyan', '  What should it do instead? (Enter to skip) '), { signal }).catch(() => '');
        return { allow: false, feedback: feedback.trim() || undefined };
      }
    }
  };
}
