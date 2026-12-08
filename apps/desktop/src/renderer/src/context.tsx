import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import type { Model } from '@colosseum/core';
import type { AgentEvent, AppSettings, Project } from '../../shared/api';
import { call, errorText, on } from './api';

export type Page = 'home' | 'workspace' | 'editor' | 'git' | 'agents' | 'models' | 'skills' | 'mcp' | 'github' | 'history' | 'settings';

export interface Toast {
  id: number;
  text: string;
  tone: 'info' | 'error' | 'success';
}

export interface LogEntry {
  at: number;
  conversationId: number;
  kind: 'tool' | 'result' | 'done' | 'error';
  text: string;
}

interface AppState {
  settings: AppSettings;
  updateSettings: (patch: Parameters<typeof call<'settings:set'>>[1]) => Promise<void>;
  setSettings: (s: AppSettings) => void;
  project: Project | null;
  setProject: (p: Project | null) => void;
  page: Page;
  go: (p: Page) => void;
  openFile: (path: string, line?: number) => void;
  fileRequest: { path: string; line?: number; nonce: number } | null;
  conversationRequest: { id: number | null; nonce: number } | null;
  openConversation: (id: number | null) => void;
  models: Model[];
  modelsCheckedAt: number;
  modelsError: string;
  refreshModels: (force?: boolean) => Promise<void>;
  running: number[];
  log: LogEntry[];
  toast: (text: string, tone?: Toast['tone']) => void;
  toasts: Toast[];
  dismissToast: (id: number) => void;
}

const Ctx = createContext<AppState | null>(null);
export const useApp = () => {
  const v = useContext(Ctx);
  if (!v) throw new Error('useApp outside provider');
  return v;
};

let toastId = 1;
let nonce = 1;

export function AppProvider({ initial, children }: { initial: AppSettings; children: ReactNode }) {
  const [settings, setSettings] = useState(initial);
  const [project, setProject] = useState<Project | null>(null);
  const [page, setPage] = useState<Page>('home');
  const [fileRequest, setFileRequest] = useState<AppState['fileRequest']>(null);
  const [conversationRequest, setConversationRequest] = useState<AppState['conversationRequest']>(null);
  const [models, setModels] = useState<Model[]>([]);
  const [modelsCheckedAt, setCheckedAt] = useState(0);
  const [modelsError, setModelsError] = useState('');
  const [running, setRunning] = useState<number[]>([]);
  const [log, setLog] = useState<LogEntry[]>([]);
  const [toasts, setToasts] = useState<Toast[]>([]);

  const toast = useCallback((text: string, tone: Toast['tone'] = 'info') => {
    const id = toastId++;
    setToasts((t) => [...t.slice(-3), { id, text, tone }]);
    setTimeout(() => setToasts((t) => t.filter((x) => x.id !== id)), tone === 'error' ? 8000 : 4000);
  }, []);

  const refreshModels = useCallback(async (force = false) => {
    try {
      const r = await call('models:free', force);
      setModels(r.models);
      setCheckedAt(r.checkedAt);
      setModelsError('');
    } catch (e) {
      setModelsError(errorText(e));
    }
  }, []);

  useEffect(() => {
    void refreshModels();
    void call('agent:running').then(setRunning);
    return on('agent:event', (e: AgentEvent) => {
      if (e.type === 'tool-start') {
        setRunning((r) => (r.includes(e.conversationId) ? r : [...r, e.conversationId]));
        setLog((l) => [...l.slice(-499), { at: Date.now(), conversationId: e.conversationId, kind: 'tool', text: `${e.name} ${summarizeArgs(e.args)}` }]);
      } else if (e.type === 'tool-result') {
        setLog((l) => [...l.slice(-499), { at: Date.now(), conversationId: e.conversationId, kind: 'result', text: e.result.split('\n').slice(0, 3).join(' · ') }]);
      } else if (e.type === 'text' || e.type === 'approval') {
        setRunning((r) => (r.includes(e.conversationId) ? r : [...r, e.conversationId]));
      } else if (e.type === 'done') {
        setRunning((r) => r.filter((x) => x !== e.conversationId));
        setLog((l) => [...l.slice(-499), { at: Date.now(), conversationId: e.conversationId, kind: e.error ? 'error' : 'done', text: e.error ?? 'Finished.' }]);
      }
    });
  }, [refreshModels]);

  const value = useMemo<AppState>(
    () => ({
      settings,
      setSettings,
      updateSettings: async (patch) => setSettings(await call('settings:set', patch)),
      project,
      setProject,
      page,
      go: setPage,
      openFile: (path, line) => {
        setFileRequest({ path, line, nonce: nonce++ });
        setPage('editor');
      },
      fileRequest,
      conversationRequest,
      openConversation: (id) => {
        setConversationRequest({ id, nonce: nonce++ });
        setPage('workspace');
      },
      models,
      modelsCheckedAt,
      modelsError,
      refreshModels,
      running,
      log,
      toast,
      toasts,
      dismissToast: (id) => setToasts((t) => t.filter((x) => x.id !== id)),
    }),
    [settings, project, page, fileRequest, conversationRequest, models, modelsCheckedAt, modelsError, refreshModels, running, log, toast, toasts],
  );
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function summarizeArgs(json: string): string {
  try {
    const a = JSON.parse(json || '{}');
    const v = a.file_path ?? a.command ?? a.pattern ?? a.name ?? '';
    return String(v).replace(/\s+/g, ' ').slice(0, 120);
  } catch {
    return '';
  }
}
