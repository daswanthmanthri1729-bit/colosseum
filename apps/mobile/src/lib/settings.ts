import { SecureStorage } from '@aparajita/capacitor-secure-storage';

// The API key lives in Android Keystore-backed storage. On the web dev server the plugin falls back to localStorage.
const KEY = 'openrouter-api-key';
export const loadApiKey = async () => ((await SecureStorage.get(KEY)) as string | null) ?? '';
export const saveApiKey = (v: string) => (v ? SecureStorage.set(KEY, v) : SecureStorage.remove(KEY).then(() => undefined));

export type Theme = 'system' | 'dark' | 'light';
export const loadModel = () => localStorage.getItem('model') ?? '';
export const saveModel = (id: string) => localStorage.setItem('model', id);
export const loadTheme = () => (localStorage.getItem('theme') as Theme | null) ?? 'system';
export const saveTheme = (t: Theme) => localStorage.setItem('theme', t);
