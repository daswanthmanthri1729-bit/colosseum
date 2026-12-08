import type { ButtonHTMLAttributes, InputHTMLAttributes } from 'react';
import logo from './assets/colosseum.svg';

type Variant = 'primary' | 'secondary' | 'ghost' | 'danger';
const styles: Record<Variant, string> = {
  primary: 'bg-accent text-on-accent hover:brightness-110',
  secondary: 'bg-surface-2 text-fg border border-line hover:border-muted',
  ghost: 'text-muted hover:text-fg hover:bg-surface-2',
  danger: 'bg-surface-2 text-danger border border-line hover:border-danger',
};

export function Button({ variant = 'secondary', className = '', ...props }: ButtonHTMLAttributes<HTMLButtonElement> & { variant?: Variant }) {
  return (
    <button
      {...props}
      className={`inline-flex min-h-10 items-center justify-center gap-2 rounded-ui px-3 text-sm font-medium transition-colors disabled:cursor-not-allowed disabled:opacity-40 ${styles[variant]} ${className}`}
    />
  );
}

export function Field({ label, ...props }: InputHTMLAttributes<HTMLInputElement> & { label: string }) {
  return (
    <label className="flex flex-col gap-1.5 text-sm">
      <span className="text-muted">{label}</span>
      <input
        {...props}
        className="min-h-11 rounded-ui border border-line bg-bg px-3 text-base text-fg placeholder:text-muted focus:border-accent focus:outline-none"
      />
    </label>
  );
}

export function Logo({ size }: { size: number }) {
  return <img src={logo} width={size} height={size} alt="" aria-hidden className="select-none" draggable={false} />;
}
