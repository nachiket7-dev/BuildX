/**
 * The parts that are the same in every generated app: interface components, hooks, sign-in state,
 * formatting and theme. Pages are written against them, so they are tested code and not AI output.
 */

/** Looks of one app. Colours are red, green and blue values, so they can be used with any opacity. */
export interface Theme {
  canvas: string;
  surface: string;
  line: string;
  ink: string;
  muted: string;
  accent: string;
  'on-accent': string;
  good: string;
  warning: string;
  bad: string;
  'radius-control': string;
  'radius-card': string;
  'font-body': string;
  'font-display': string;
  'heading-weight': string;
  'heading-spacing': string;
  'card-shadow': string;
}

const SANS = 'ui-sans-serif, system-ui, -apple-system, "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif';

export const NEUTRAL_THEME: Theme = {
  canvas: '250 250 249',
  surface: '255 255 255',
  line: '226 226 222',
  ink: '28 27 25',
  muted: '99 97 92',
  accent: '30 90 74',
  'on-accent': '255 255 255',
  good: '21 104 60',
  warning: '146 64 14',
  bad: '180 28 28',
  'radius-control': '0.5rem',
  'radius-card': '0.75rem',
  'font-body': SANS,
  'font-display': SANS,
  'heading-weight': '650',
  'heading-spacing': '-0.015em',
  'card-shadow': 'none',
};

type Rgb = [number, number, number];

function readColour(value: string): Rgb | null {
  const hex = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(value.trim())?.[1];
  if (hex) {
    const full = hex.length === 3 ? [...hex].map((digit) => digit + digit).join('') : hex;
    return [0, 2, 4].map((at) => parseInt(full.slice(at, at + 2), 16)) as Rgb;
  }
  const parts = value.replace(/rgba?\(|\)/gi, '').split(/[\s,/]+/).filter(Boolean).slice(0, 3).map(Number);
  return parts.length === 3 && parts.every((part) => part >= 0 && part <= 255) ? (parts.map(Math.round) as Rgb) : null;
}

function brightness(colour: Rgb): number {
  const [red, green, blue] = colour.map((part) => {
    const share = part / 255;
    return share <= 0.03928 ? share / 12.92 : ((share + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * red + 0.7152 * green + 0.0722 * blue;
}

export function contrast(a: string, b: string): number {
  const [light, dark] = [brightness(readColour(a)!), brightness(readColour(b)!)].sort((x, y) => y - x);
  return (light + 0.05) / (dark + 0.05);
}

/** Moves a colour towards black or white until it can be read on all of these grounds. */
function readable(colour: string, grounds: string[], least: number): string {
  const end = brightness(readColour(grounds[0])!) > 0.4 ? 0 : 255;
  let current = readColour(colour)!;
  for (let step = 0; step < 40 && grounds.some((ground) => contrast(current.join(' '), ground) < least); step++) {
    current = current.map((part) => Math.round(part + (end - part) * 0.1)) as Rgb;
  }
  return current.join(' ');
}

/** The AI's choice of looks, made safe: only known settings, and every text can be read. */
export function readTheme(css: string): Theme {
  const theme = { ...NEUTRAL_THEME };
  for (const [, name, raw] of css.matchAll(/--([a-z-]+)\s*:\s*([^;}\n]+)/g)) {
    if (!(name in theme)) continue;
    const value = raw.trim();
    const colour = !/^(radius|font|heading|card)/.test(name) ? readColour(value)?.join(' ') : undefined;
    const valid = name.startsWith('radius') ? /^\d+(\.\d+)?(rem|px)$/.test(value)
      : name.startsWith('font') ? /^[\w\s,"'-]+$/.test(value) && value.length < 200
        : name === 'heading-weight' ? /^[3-9]\d0$/.test(value)
          : name === 'heading-spacing' ? /^-?0?(\.\d+)?em$/.test(value)
            : name === 'card-shadow' ? /^(none|[\w\s.,()/%-]+)$/.test(value) && value.length < 160
              : colour !== undefined;
    if (valid) theme[name as keyof Theme] = colour ?? value;
  }
  const grounds = [theme.canvas, theme.surface];
  theme.ink = readable(theme.ink, grounds, 10);
  theme.muted = readable(theme.muted, grounds, 4.6);
  for (const name of ['good', 'warning', 'bad'] as const) theme[name] = readable(theme[name], grounds, 4.6);
  if (contrast(theme['on-accent'], theme.accent) < 4.6) {
    theme['on-accent'] = contrast('255 255 255', theme.accent) >= contrast('17 17 17', theme.accent) ? '255 255 255' : '17 17 17';
    theme.accent = readable(theme.accent, [theme['on-accent']], 4.6);
  }
  return theme;
}

export function themeFile(theme: Theme): string {
  const dark = brightness(readColour(theme.canvas)!) < 0.2;
  return `@tailwind base;
@tailwind components;
@tailwind utilities;

/* The looks of the app. Colours are red, green and blue values, so they work with any opacity. */
:root {
  color-scheme: ${dark ? 'dark' : 'light'};
${Object.entries(theme).map(([name, value]) => `  --${name}: ${value};`).join('\n')}
}

body {
  background-color: rgb(var(--canvas));
  color: rgb(var(--ink));
  font-family: var(--font-body);
}
`;
}

export function tailwindFile(next: boolean): string {
  const colours = ['canvas', 'surface', 'line', 'ink', 'muted', 'accent', 'on-accent', 'good', 'warning', 'bad'];
  const config = `{
  content: ['./index.html', './src/**/*.{js,ts,jsx,tsx}'],
  theme: {
    extend: {
      // Their values are in ${next ? 'src/app/globals.css' : 'src/index.css'}.
      colors: {
${colours.map((name) => `        ${name.includes('-') ? `'${name}'` : name}: 'rgb(var(--${name}) / <alpha-value>)',`).join('\n')}
      },
      borderRadius: { control: 'var(--radius-control)', card: 'var(--radius-card)' },
      fontFamily: { body: 'var(--font-body)', display: 'var(--font-display)' },
      fontWeight: { heading: 'var(--heading-weight)' },
      letterSpacing: { heading: 'var(--heading-spacing)' },
      boxShadow: { card: 'var(--card-shadow)' },
    },
  },
  plugins: [],
}`;
  return next
    ? `/** @type {import('tailwindcss').Config} */\nmodule.exports = ${config};\n`
    : `/** @type {import('tailwindcss').Config} */\nexport default ${config};\n`;
}

const client = (next: boolean) => (next ? "'use client';\n\n" : '');

/** What pages may use, as the AI sees it. */
export const LOOK_CLASSES = 'Tailwind classes for layout and type. Colours only by meaning: bg-canvas, bg-surface, border-line, text-ink, text-muted, bg-accent with text-on-accent, text-accent, and good, warning and bad, with opacity such as bg-accent/10. Also font-display, font-heading, tracking-heading, rounded-control, rounded-card, shadow-card.';

export const KIT_SIGNATURES = `Page({ title, description?, back?, actions?, children })     the frame of every page, with its only <h1>; back is a link above it to the page that it belongs to
Card({ title?, actions?, children })
Button({ variant?: 'primary' | 'secondary' | 'quiet' | 'danger', size?: 'md' | 'sm', loading?: boolean, ...button attributes })
buttonClass({ variant?, size?, className? }): string         makes a link look like a button
Input({ label, hint?, error?, ...input attributes })         labelled; the same for Select (with <option> children) and Textarea
Checkbox({ label, ...input attributes })
Chip({ selected, onClick, children })                        a filter that is on or off
Badge({ tone?: 'neutral' | 'accent' | 'good' | 'warning' | 'bad', children })
Stat({ label, value, hint? })                                one figure with its name
Facts({ children }), Fact({ label, children })               what is known about one thing, as pairs of a label and a value; a Fact without a value is left out
Rows({ children }), Row({ title, facts?, badge?, value?, picture?, actions?, children? })     things below each other, such as orders; facts are short texts for one line, value is a price or an amount, children is longer text
Tiles({ children }), Tile({ the same as Row })               the same as cards next to each other; a link in the title opens the card from anywhere on it
Picture({ src, name })                                       an image, or an emoji as src, or the first letter of the name while there is neither; give it a size with className
Stars({ value })                                             one to five stars
Table({ children })                                          give it <thead> and <tbody>
Dialog({ open, title, onClose, children })                   a window over the page; its content starts afresh each time it opens, so a form in it is a component of its own that keeps its fields itself
ConfirmDialog({ title, action?, onConfirm, onClose, children? })   asks before something is deleted: show it while the question is open. onConfirm does it and returns its promise; onClose is called after it worked, too
Loading({ label? })                                          while data is on its way
EmptyState({ title, description?, action? })                 when there is nothing to show yet
ErrorNotice({ message, onRetry? })                           when something went wrong
Notice({ tone?: 'good' | 'warning', children })              good news or a hint
All of them also take className, for their place on the page.`;

export const kitFile = (next: boolean): string => `${client(next)}import {
  useEffect, useId, useRef, useState,
  type ButtonHTMLAttributes, type InputHTMLAttributes, type ReactNode, type SelectHTMLAttributes, type TextareaHTMLAttributes,
} from 'react';
import { AlertCircleIcon, ArrowLeftIcon, Loader2Icon, XIcon } from 'lucide-react';
import { useAction } from '../lib/hooks';

const join = (...classes: (string | false | undefined)[]) => classes.filter(Boolean).join(' ');
const FOCUS = 'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent focus-visible:ring-offset-2 focus-visible:ring-offset-canvas';

/** For links inside a component. */
const LINKS = '[&_a]:rounded-control [&_a]:underline-offset-4 [&_a:hover]:underline [&_a:focus-visible]:outline-none [&_a:focus-visible]:ring-2 [&_a:focus-visible]:ring-accent';

/** Classes for the place of a component on its page. */
interface Place {
  className?: string;
}

/** The frame of a page: its title, the way back, what can be done on it, and its content. */
export function Page({ title, description, back, actions, children, className }: Place & { title: ReactNode; description?: ReactNode; back?: ReactNode; actions?: ReactNode; children?: ReactNode }) {
  return (
    <div className={join('mx-auto w-full max-w-5xl px-4 py-8 sm:px-6 lg:py-10', className)}>
      {back && <div className={join('mb-3 flex items-center gap-1.5 text-sm font-medium text-accent', LINKS)}><ArrowLeftIcon className="h-4 w-4" aria-hidden="true" />{back}</div>}
      <header className="mb-6 flex flex-wrap items-center justify-between gap-4">
        <div className="min-w-0">
          <h1 className="break-words font-display text-2xl font-heading tracking-heading text-ink sm:text-3xl">{title}</h1>
          {description && <p className="mt-2 max-w-prose text-muted">{description}</p>}
        </div>
        {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
      </header>
      {children}
    </div>
  );
}

export function Card({ title, actions, children, className }: Place & { title?: ReactNode; actions?: ReactNode; children?: ReactNode }) {
  return (
    <section className={join('min-w-0 rounded-card border border-line bg-surface p-4 shadow-card sm:p-5', className)}>
      {(title || actions) && (
        <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
          {title && <h2 className="min-w-0 break-words font-display text-lg font-heading tracking-heading text-ink">{title}</h2>}
          {actions}
        </div>
      )}
      {children}
    </section>
  );
}

interface ButtonLook { variant?: 'primary' | 'secondary' | 'quiet' | 'danger'; size?: 'md' | 'sm' }

const BUTTONS = {
  primary: 'bg-accent text-on-accent hover:bg-accent/90',
  secondary: 'border border-line bg-surface text-ink hover:bg-ink/5',
  quiet: 'text-ink hover:bg-ink/5',
  danger: 'border border-bad/40 bg-surface text-bad hover:bg-bad/10',
};

/** The classes of a button, for links that should look like one. */
export function buttonClass({ variant = 'primary', size = 'md', className }: ButtonLook & Place = {}): string {
  return join(
    'inline-flex items-center justify-center gap-2 whitespace-nowrap rounded-control font-medium transition-colors',
    'disabled:cursor-not-allowed disabled:opacity-60',
    size === 'sm' ? 'min-h-9 px-3 text-sm' : 'min-h-11 px-4 text-base sm:min-h-10 sm:text-sm',
    BUTTONS[variant],
    FOCUS,
    className,
  );
}

export function Button({ variant, size, loading = false, type = 'button', disabled, className, children, ...rest }: ButtonLook & { loading?: boolean } & ButtonHTMLAttributes<HTMLButtonElement>) {
  return (
    <button type={type} disabled={disabled || loading} aria-busy={loading || undefined} className={buttonClass({ variant, size, className })} {...rest}>
      {loading && <Loader2Icon className="h-4 w-4 animate-spin motion-reduce:animate-none" aria-hidden="true" />}
      {children}
    </button>
  );
}

const CONTROL = join(
  'w-full min-h-11 rounded-control border bg-surface px-3 py-2 text-base text-ink placeholder:text-muted sm:min-h-10 sm:text-sm',
  'disabled:cursor-not-allowed disabled:opacity-60',
  FOCUS,
);

interface Texts { label?: ReactNode; hint?: ReactNode; error?: ReactNode }
/** A field has a label above it, or at least words in it that screen readers can use as its name. */
type FieldProps = Texts & ({ label: ReactNode } | { placeholder: string } | { 'aria-label': string });

function Field({ id, label, hint, error, required, children }: Texts & { id: string; required?: boolean; children: ReactNode }) {
  return (
    <div className="min-w-0">
      {label && (
        <label htmlFor={id} className="mb-1.5 block text-sm font-medium text-ink">
          {label}
          {required && <span className="text-muted"> (required)</span>}
        </label>
      )}
      {children}
      {(error || hint) && <p id={id + '-note'} className={join('mt-1.5 text-sm', error ? 'text-bad' : 'text-muted')}>{error || hint}</p>}
    </div>
  );
}

const describe = (id: string, { label, hint, error }: Texts, { placeholder, 'aria-label': name }: { placeholder?: string; 'aria-label'?: string }) => ({
  id,
  'aria-label': name ?? (label ? undefined : placeholder),
  'aria-invalid': error ? true : undefined,
  'aria-describedby': hint || error ? id + '-note' : undefined,
  className: join(CONTROL, error ? 'border-bad' : 'border-line'),
});

export function Input({ label, hint, error, id, className, ...rest }: FieldProps & InputHTMLAttributes<HTMLInputElement>) {
  const generated = useId();
  const name = id ?? generated;
  return (
    <div className={className}>
      <Field id={name} label={label} hint={hint} error={error} required={rest.required}>
        <input {...rest} {...describe(name, { label, hint, error }, rest)} />
      </Field>
    </div>
  );
}

export function Select({ label, hint, error, id, className, children, ...rest }: FieldProps & SelectHTMLAttributes<HTMLSelectElement>) {
  const generated = useId();
  const name = id ?? generated;
  return (
    <div className={className}>
      <Field id={name} label={label} hint={hint} error={error} required={rest.required}>
        <select {...rest} {...describe(name, { label, hint, error }, rest)}>{children}</select>
      </Field>
    </div>
  );
}

export function Textarea({ label, hint, error, id, className, rows = 4, ...rest }: FieldProps & TextareaHTMLAttributes<HTMLTextAreaElement>) {
  const generated = useId();
  const name = id ?? generated;
  return (
    <div className={className}>
      <Field id={name} label={label} hint={hint} error={error} required={rest.required}>
        <textarea rows={rows} {...rest} {...describe(name, { label, hint, error }, rest)} />
      </Field>
    </div>
  );
}

export function Checkbox({ label, className, ...rest }: { label?: ReactNode } & ({ label: ReactNode } | { 'aria-label': string }) & InputHTMLAttributes<HTMLInputElement>) {
  return (
    <label className={join('flex min-h-11 items-center gap-3 text-ink sm:min-h-9 sm:text-sm', className)}>
      <input type="checkbox" className={join('h-4 w-4 shrink-0 accent-accent', FOCUS)} {...rest} />
      {label && <span className="min-w-0">{label}</span>}
    </label>
  );
}

/** A filter that is on or off. */
export function Chip({ selected, onClick, children, className }: Place & { selected: boolean; onClick: () => void; children: ReactNode }) {
  return (
    <button
      type="button"
      aria-pressed={selected}
      onClick={onClick}
      className={join(
        'min-h-9 whitespace-nowrap rounded-full border px-3 text-sm font-medium transition-colors',
        selected ? 'border-accent bg-accent text-on-accent' : 'border-line bg-surface text-ink hover:bg-ink/5',
        FOCUS,
        className,
      )}
    >
      {children}
    </button>
  );
}

const TONES = {
  neutral: 'bg-ink/5 text-ink',
  accent: 'bg-accent text-on-accent',
  good: 'bg-good/10 text-good',
  warning: 'bg-warning/10 text-warning',
  bad: 'bg-bad/10 text-bad',
};

export function Badge({ tone = 'neutral', children, className }: Place & { tone?: keyof typeof TONES; children: ReactNode }) {
  return <span className={join('inline-flex items-center gap-1 whitespace-nowrap rounded-full px-2.5 py-0.5 text-xs font-medium', TONES[tone], className)}>{children}</span>;
}

/** One figure with its name. */
export function Stat({ label, value, hint, className }: Place & { label: ReactNode; value: ReactNode; hint?: ReactNode }) {
  return (
    <div className={join('min-w-0', className)}>
      <p className="text-sm text-muted">{label}</p>
      <p className="mt-1 break-words font-display text-2xl font-heading tracking-heading tabular-nums text-ink">{value}</p>
      {hint && <p className="mt-1 text-sm text-muted">{hint}</p>}
    </div>
  );
}

/** What is known about one thing. */
export function Facts({ children, className }: Place & { children: ReactNode }) {
  return <dl className={join('grid gap-x-6 gap-y-4 sm:grid-cols-2', className)}>{children}</dl>;
}

/** One of them with its name. Without a value, nothing is shown. */
export function Fact({ label, children, className }: Place & { label: ReactNode; children: ReactNode }) {
  if (children === undefined || children === null || children === '' || children === false) return null;
  return (
    <div className={join('min-w-0', className)}>
      <dt className="text-sm text-muted">{label}</dt>
      <dd className="mt-0.5 break-words">{children}</dd>
    </div>
  );
}

/** An image, a symbol such as an emoji, or the first letter of the name while there is neither. */
export function Picture({ src, name, className }: Place & { src?: string | null; name: string }) {
  const [broken, setBroken] = useState<string>();
  if (src && src !== broken && /[/.:]/.test(src)) return <img src={src} alt="" loading="lazy" onError={() => setBroken(src)} className={join('bg-ink/5 object-cover', className)} />;
  const symbol = src && /^[^\\w\\s/.:]+$/.test(src) ? src : name.trim().charAt(0).toUpperCase();
  return <span aria-hidden="true" className={join('flex items-center justify-center bg-accent/10 font-display text-3xl text-accent', className)}>{symbol}</span>;
}

/** One to five stars. */
export function Stars({ value, className }: Place & { value: number }) {
  const full = Math.min(5, Math.max(0, Math.round(value)));
  return (
    <span role="img" aria-label={full + ' out of 5 stars'} className={join('whitespace-nowrap text-accent', className)}>
      {'★'.repeat(full)}<span className="text-line">{'★'.repeat(5 - full)}</span>
    </span>
  );
}

interface RowContent extends Place {
  title: ReactNode;
  /** Short texts for one line below the title. Empty ones are left out. */
  facts?: (string | false | null | undefined)[];
  badge?: ReactNode;
  /** A price or an amount. */
  value?: ReactNode;
  picture?: ReactNode;
  actions?: ReactNode;
  /** Longer text. */
  children?: ReactNode;
}

/** Things below each other, such as orders or reviews. */
export function Rows({ children, className }: Place & { children: ReactNode }) {
  return <ul className={join('divide-y divide-line', className)}>{children}</ul>;
}

export function Row({ title, facts, badge, value, picture, actions, children, className }: RowContent) {
  const line = facts?.filter(Boolean).join(' · ');
  return (
    <li className={join('flex flex-wrap items-start gap-x-4 gap-y-2 py-3 first:pt-0 last:pb-0', className)}>
      {picture}
      <div className="min-w-0 flex-1 basis-40">
        <div className={join('flex flex-wrap items-center gap-x-2 gap-y-1 break-words font-medium text-ink', LINKS)}>{title}{badge}</div>
        {line && <p className="mt-0.5 break-words text-sm text-muted">{line}</p>}
        {children && <div className="mt-1 break-words">{children}</div>}
      </div>
      {value !== undefined && <span className="font-medium tabular-nums">{value}</span>}
      {actions && <div className="flex items-center gap-1">{actions}</div>}
    </li>
  );
}

/** The same as cards next to each other. A link in the title opens the card from anywhere on it. */
export function Tiles({ children, className }: Place & { children: ReactNode }) {
  return <ul className={join('grid gap-4 sm:grid-cols-2 lg:grid-cols-3', className)}>{children}</ul>;
}

export function Tile({ title, facts, badge, value, picture, actions, children, className }: RowContent) {
  const line = facts?.filter(Boolean).join(' · ');
  return (
    <li className={join('relative flex min-w-0 flex-col overflow-hidden rounded-card border border-line bg-surface shadow-card transition-colors [&:has(h2_a:hover)]:border-accent/60', className)}>
      {picture}
      <div className="flex flex-1 flex-col gap-2 p-4">
        <div className="flex items-start justify-between gap-2">
          <h2 className="min-w-0 break-words font-display text-lg font-heading leading-snug tracking-heading text-ink [&_a:focus-visible]:after:ring-2 [&_a]:outline-none [&_a]:after:absolute [&_a]:after:inset-0 [&_a]:after:rounded-card [&_a]:after:ring-inset [&_a]:after:ring-accent">{title}</h2>
          {badge}
        </div>
        {line && <p className="break-words text-sm text-muted">{line}</p>}
        {children && <div className="line-clamp-3 break-words text-sm">{children}</div>}
        {(value !== undefined || actions) && (
          <div className="mt-auto flex flex-wrap items-center justify-between gap-2 pt-2">
            <span className="font-medium tabular-nums">{value}</span>
            {actions && <div className="relative flex items-center gap-1">{actions}</div>}
          </div>
        )}
      </div>
    </li>
  );
}

/** Give it <thead> and <tbody>. It scrolls sideways when it does not fit. */
export function Table({ children, className }: Place & { children: ReactNode }) {
  return (
    <div className={join('overflow-x-auto rounded-card border border-line bg-surface shadow-card', className)}>
      <table className="w-full border-collapse text-left text-sm [&_tbody_tr]:border-t [&_tbody_tr]:border-line [&_td]:px-4 [&_td]:py-3 [&_td]:align-top [&_th]:whitespace-nowrap [&_th]:px-4 [&_th]:py-3 [&_th]:font-medium [&_th]:text-muted">
        {children}
      </table>
    </div>
  );
}

/** A window over the page. The browser keeps the keyboard inside it, and Escape closes it. */
export function Dialog({ open, title, onClose, children, className }: Place & { open: boolean; title: ReactNode; onClose: () => void; children: ReactNode }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const heading = useId();
  useEffect(() => {
    if (open && !dialog.current?.open) dialog.current?.showModal();
    if (!open && dialog.current?.open) dialog.current.close();
  }, [open]);
  return (
    <dialog
      ref={dialog}
      aria-labelledby={heading}
      onClose={onClose}
      onClick={(event) => { if (event.target === dialog.current) onClose(); }}
      className={join('m-auto w-full max-w-lg rounded-card border border-line bg-surface p-0 text-ink shadow-card backdrop:bg-ink/40', className)}
    >
      {open && (
        <div className="p-5">
          <div className="mb-4 flex items-start justify-between gap-4">
            <h2 id={heading} className="min-w-0 break-words font-display text-xl font-heading tracking-heading">{title}</h2>
            <Button variant="quiet" size="sm" aria-label="Close" onClick={onClose}><XIcon className="h-4 w-4" aria-hidden="true" /></Button>
          </div>
          {children}
        </div>
      )}
    </dialog>
  );
}

/** Asks before something that cannot be undone. It stays open and says why if that did not work. */
export function ConfirmDialog({ title, action = 'Delete', onConfirm, onClose, children }: { title: ReactNode; action?: ReactNode; onConfirm: () => Promise<unknown>; onClose: () => void; children?: ReactNode }) {
  const confirm = useAction(onConfirm);
  return (
    <Dialog open title={title} onClose={onClose}>
      {confirm.error && <ErrorNotice message={confirm.error} className="mb-4" />}
      <div className="text-muted">{children ?? 'This cannot be undone.'}</div>
      <div className="mt-5 flex flex-wrap gap-2">
        <Button variant="danger" loading={confirm.pending} onClick={async () => { if (await confirm.run()) onClose(); }}>{action}</Button>
        <Button variant="quiet" onClick={onClose}>Cancel</Button>
      </div>
    </Dialog>
  );
}

export function Loading({ label = 'Loading', className }: Place & { label?: string }) {
  return (
    <div role="status" className={join('flex items-center gap-3 py-10 text-muted', className)}>
      <Loader2Icon className="h-5 w-5 animate-spin motion-reduce:animate-none" aria-hidden="true" />
      <span>{label.replace(/[.…]+$/, '')}…</span>
    </div>
  );
}

export function EmptyState({ title, description, action, children, className }: Place & { title: ReactNode; description?: ReactNode; action?: ReactNode; children?: ReactNode }) {
  return (
    <div className={join('rounded-card border border-dashed border-line px-6 py-12 text-center', className)}>
      <p className="font-display text-lg font-heading tracking-heading text-ink">{title}</p>
      {(description || children) && <div className="mx-auto mt-2 max-w-prose text-muted">{description}{children}</div>}
      {action && <div className="mt-5 flex justify-center">{action}</div>}
    </div>
  );
}

export function ErrorNotice({ message, onRetry, className }: Place & { message: ReactNode; onRetry?: () => void }) {
  return (
    <div role="alert" className={join('flex flex-wrap items-center gap-3 rounded-card border border-bad/40 bg-bad/10 px-4 py-3 text-sm text-ink', className)}>
      <AlertCircleIcon className="h-5 w-5 shrink-0 text-bad" aria-hidden="true" />
      <p className="min-w-0 flex-1">{message}</p>
      {onRetry && <Button variant="secondary" size="sm" onClick={onRetry}>Try again</Button>}
    </div>
  );
}

export function Notice({ tone = 'good', children, className }: Place & { tone?: 'good' | 'warning'; children: ReactNode }) {
  return (
    <div role="status" className={join('rounded-card border px-4 py-3 text-sm text-ink', tone === 'good' ? 'border-good/40 bg-good/10' : 'border-warning/40 bg-warning/10', className)}>
      {children}
    </div>
  );
}
`;

export const hookSignatures = (shared: boolean) => `useLoad(load: () => Promise<T>, deps?: unknown[]): { data?: T; error?: string; loading: boolean; reload(): Promise<void>; setData(data: T): void }
useAction(action: (...args) => Promise<void>): { run(...args): Promise<boolean>; pending: boolean; error?: string }   run() never throws; it resolves to true when the action worked${shared ? `
useShared(key: keyof SharedState, initial): readonly [value, setValue]                                              like useState, but the same on every page and after a reload` : ''}`;

/** `accounts` says that people can sign in to the app. */
export const hooksFile = (next: boolean, shared: boolean, accounts: boolean): string => `${client(next)}import { useCallback, useEffect, useRef, useState } from 'react';
${accounts ? "import { useSignedIn } from './session';\n" : ''}${shared ? "import type { SharedState } from './types';\n" : ''}
const messageOf = (error: unknown) => (error instanceof Error && error.message ? error.message : 'Something went wrong. Please try again.');

let note: HTMLElement | undefined;
let waiting: ReturnType<typeof setTimeout> | undefined;

/** Takes the last message away, because something new is tried. */
function forget() {
  clearTimeout(waiting);
  note?.remove();
}

/** Says what went wrong if the page does not, or if an open window covers the place where it does. */
function tell(message: string) {
  forget();
  // By then the page has had the time to show it.
  waiting = setTimeout(() => {
    const place = document.querySelector('dialog[open]') ?? document.body;
    if (place.textContent?.includes(message)) return;
    note = document.createElement('p');
    note.setAttribute('role', 'alert');
    note.className = 'fixed inset-x-4 bottom-4 z-50 mx-auto max-w-md rounded-card border border-bad/40 bg-surface px-4 py-3 text-sm text-ink shadow-card';
    note.textContent = message;
    place.append(note);
    setTimeout((shown: HTMLElement) => shown.remove(), 8000, note);
  }, 100);
}

/** Loads data when a page opens, and again when \`deps\` change${accounts ? ' or someone signs in or out' : ''}. */
export function useLoad<T>(load: () => Promise<T>, deps: unknown[] = []) {
${accounts ? '  const isSignedIn = useSignedIn() === true;\n' : ''}  const [state, setState] = useState<{ data?: T; error?: string; loading: boolean }>({ loading: true });
  const latest = useRef(load);
  latest.current = load;
  const run = useRef(0);
  const reload = useCallback(async () => {
    const current = ++run.current;
    setState((previous) => ({ data: previous.data, loading: true }));
    try {
      const data = await latest.current();
      if (current === run.current) setState({ data, loading: false });
    } catch (error) {
      if (current !== run.current) return;
      setState((previous) => ({ data: previous.data, error: messageOf(error), loading: false }));
      tell(messageOf(error));
    }
  }, []);
  // An answer that arrives after the page moved on is ignored.
  useEffect(() => {
    void reload();
    return () => { run.current++; };
  }, [reload, ${accounts ? 'isSignedIn, ' : ''}...deps]);
  const setData = useCallback((data: T) => setState({ data, loading: false }), []);
  return { ...state, reload, setData };
}

/** Runs something that can fail, such as saving a form. Only one at a time. */
export function useAction<Args extends unknown[]>(action: (...args: Args) => Promise<unknown>) {
  const [state, setState] = useState<{ pending: boolean; error?: string }>({ pending: false });
  const busy = useRef(false);
  const run = async (...args: Args): Promise<boolean> => {
    if (busy.current) return false;
    busy.current = true;
    forget();
    setState({ pending: true });
    try {
      await action(...args);
      setState({ pending: false });
      return true;
    } catch (error) {
      setState({ pending: false, error: messageOf(error) });
      tell(messageOf(error));
      return false;
    } finally {
      busy.current = false;
    }
  };
  return { run, ...state };
}
${shared ? SHARED_STATE : ''}`;

const SHARED_STATE = `
type Shared<Key extends keyof SharedState> = NonNullable<SharedState[Key]>;

const CHANGED = 'shared-state';
const stored = new Map<string, unknown>();

function readShared(key: string): unknown {
  if (!stored.has(key)) {
    try {
      const saved = window.localStorage.getItem('shared.' + key);
      if (saved !== null) stored.set(key, JSON.parse(saved));
    } catch {
      // Storage can be switched off. The value then lasts until the page is reloaded.
    }
  }
  return stored.get(key);
}

type Setter<Value> = (next: Value | ((current: Value) => Value)) => void;

/** Like useState, but every page sees the same value, also after a reload. */
export function useShared<Key extends keyof SharedState>(key: Key, initial: Shared<Key>): readonly [Shared<Key>, Setter<Shared<Key>>];
export function useShared<Key extends keyof SharedState>(key: Key, initial: Shared<Key> | null): readonly [Shared<Key> | null, Setter<Shared<Key> | null>];
export function useShared<Value extends Shared<keyof SharedState> | null>(key: keyof SharedState, initial: Value): readonly [Value, Setter<Value>];
export function useShared<Key extends keyof SharedState>(key: Key, initial: Shared<Key> | null) {
  type Value = Shared<Key> | null;
  const first = useRef(initial);
  const read = useCallback(() => (readShared(String(key)) as Value | undefined) ?? first.current, [key]);
  const [value, setValue] = useState<Value>(first.current);
  useEffect(() => {
    const update = () => setValue(read());
    update();
    window.addEventListener(CHANGED, update);
    return () => window.removeEventListener(CHANGED, update);
  }, [read]);
  const change = useCallback((next: Value | ((current: Value) => Value)) => {
    const changed = typeof next === 'function' ? (next as (current: Value) => Value)(read()) : next;
    stored.set(String(key), changed);
    try {
      window.localStorage.setItem('shared.' + String(key), JSON.stringify(changed));
    } catch {
      // See above.
    }
    window.dispatchEvent(new Event(CHANGED));
  }, [key, read]);
  return [value, change] as const;
}
`;

export const FORMAT_SIGNATURES = `formatDate(value: string | null | undefined): string       "3 May 2026", or "" when there is none
formatDateTime(value): string                              "3 May 2026, 14:30"
formatMonth(value): string                                 "May 2026", for a day that stands for its whole month
formatPeriod(start, end): string                           "3 May 2026, 14:30 – 15:15"
formatNumber(value: number | null | undefined, digits?: number): string   "1,240.5"; with digits exactly that many decimals, such as 2 for prices
formatChoice(value): string                                "In progress" for the stored value "in_progress"
today(): string                                            "2026-05-03": today as a day column holds it, and an input of type date
toSlug(text): string                                       "my-first-post": a name as a part of an address
toDateTimeInput(value): string                             an ISO date and time for an input of type datetime-local; new Date(text).toISOString() turns it back`;

export const FORMAT_FILE = `const dates = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium' });
const times = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' });
const months = new Intl.DateTimeFormat(undefined, { month: 'long', year: 'numeric' });
const hours = new Intl.DateTimeFormat(undefined, { timeStyle: 'short' });

function read(value: string | null | undefined): Date | null {
  // A day without a time is the same day everywhere. Read as a date alone, it would be midnight in London.
  const date = value ? new Date(/^\\d{4}-\\d{2}-\\d{2}$/.test(value) ? \`\${value}T00:00\` : value) : null;
  return date && !Number.isNaN(date.getTime()) ? date : null;
}

function format(formatter: Intl.DateTimeFormat, value: string | null | undefined): string {
  const date = read(value);
  return date ? formatter.format(date) : '';
}

export const formatDate = (value: string | null | undefined) => format(dates, value);
export const formatDateTime = (value: string | null | undefined) => format(times, value);
export const formatMonth = (value: string | null | undefined) => format(months, value);

const two = (value: number) => String(value).padStart(2, '0');
const dayOf = (date: Date) => \`\${date.getFullYear()}-\${two(date.getMonth() + 1)}-\${two(date.getDate())}\`;

/** Today where the person is, such as 2026-05-03. */
export const today = () => dayOf(new Date());

/** From when to when. The day stands there once if both are on the same one. */
export function formatPeriod(start: string | null | undefined, end: string | null | undefined): string {
  const [from, to] = [read(start), read(end)];
  const isShort = from && to && dayOf(from) === dayOf(to);
  return [formatDateTime(start), isShort ? hours.format(to) : formatDateTime(end)].filter(Boolean).join(' – ');
}

/** A date and time as a field of the type "datetime-local" needs it. */
export function toDateTimeInput(value: string | null | undefined): string {
  const date = read(value);
  return date ? \`\${dayOf(date)}T\${two(date.getHours())}:\${two(date.getMinutes())}\` : '';
}

/** Up to two decimals, or exactly as many as \`digits\` says. */
export function formatNumber(value: number | null | undefined, digits?: number): string {
  const number = typeof value === 'number' && Number.isFinite(value) ? value : 0;
  return number.toLocaleString(undefined, { minimumFractionDigits: digits, maximumFractionDigits: digits ?? 2 });
}

/** A text as a part of an address: "My first post" is "my-first-post". */
export const toSlug = (text: string) =>
  text.normalize('NFKD').replace(/[\\u0300-\\u036f]/g, '').toLowerCase().replace(/[^\\p{L}\\p{M}\\p{N}]+/gu, '-').replace(/^-|-$/g, '');

/** A stored choice as people read it: "in_progress" is "In progress". Codes such as USD stay as they are. */
export function formatChoice(value: string | null | undefined): string {
  const text = (value ?? '').replace(/_/g, ' ');
  return (/^[A-Z ]{4,}$/.test(text) ? text.toLowerCase() : text).replace(/^[a-z](?=[a-z]*\\b)/, (letter) => letter.toUpperCase());
}
`;
