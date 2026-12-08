export type Theme = 'system' | 'dark' | 'light';
export const loadModel = () => localStorage.getItem('model') ?? '';
export const saveModel = (id: string) => localStorage.setItem('model', id);
export const loadTheme = () => (localStorage.getItem('theme') as Theme | null) ?? 'system';
export const saveTheme = (t: Theme) => localStorage.setItem('theme', t);
