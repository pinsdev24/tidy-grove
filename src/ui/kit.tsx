import { useEffect, useRef, type ComponentProps, type ReactNode } from 'react';
import type { CleanupItem, ItemKind } from '../model.ts';

const glyphs = {
  map: '\ue15a',
  scan: '\uebb6',
  copies: '\ue1cc',
  stack: '\ue466',
  clock: '\ue1a0',
  sidebar: '\uec24',
  down: '\ue136',
  apps: '\ue5da',
  arrow: '\ue092',
  back: '\ue058',
  broom: '\uec54',
  check: '\ue184',
  chevron: '\ue13a',
  close: '\ue4f6',
  drive: '\ue29e',
  file: '\ue230',
  files: '\ue710',
  folder: '\ue24a',
  folderOpen: '\ue256',
  log: '\ue23a',
  overview: '\ue464',
  plant: '\uebae',
  refresh: '\ue036',
  search: '\ue30c',
  settings: '\ue272',
  shield: '\ue40c',
  spinner: '\ueb44',
  trash: '\ue4a6',
  warning: '\ue4e2',
} as const;

export type IconName = keyof typeof glyphs;

export function Icon({ name, className = '' }: { name: IconName; className?: string }) {
  return <span className={'icon ' + className} aria-hidden="true">{glyphs[name]}</span>;
}

export function Button({
  icon, variant = 'secondary', className = '', children, ...props
}: ComponentProps<'button'> & {
  icon?: IconName;
  variant?: 'primary' | 'secondary' | 'hero' | 'quiet' | 'danger';
}) {
  return <button type="button" className={`button button--${variant} ${className}`} {...props}>
    {icon && <Icon name={icon} className={icon === 'spinner' ? 'spin' : ''} />}
    {children}
  </button>;
}

export function PageHeader({
  title, description, action, leading,
}: { title: string; description?: string; action?: ReactNode; leading?: ReactNode }) {
  return <header className="page-header">
    <div className="page-header-title">
      {leading}
      <div>
        <h1>{title}</h1>
        {description && <p>{description}</p>}
      </div>
    </div>
    {action}
  </header>;
}

export function EmptyState({
  icon, title, detail, action,
}: { icon: IconName; title: string; detail: string; action?: ReactNode }) {
  return <div className="empty-state card">
    <span className="icon-tile tone-green"><Icon name={icon} /></span>
    <h2>{title}</h2>
    <p>{detail}</p>
    {action}
  </div>;
}

export function Modal({
  title, children, footer, onClose,
}: { title: string; children: ReactNode; footer?: ReactNode; onClose: () => void }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const dialog = ref.current!;
    const previous = document.activeElement;
    dialog.showModal();
    return () => {
      dialog.close();
      if (previous instanceof HTMLElement && previous.isConnected) previous.focus();
    };
  }, []);
  return <dialog ref={ref} className="modal"
    aria-labelledby="modal-title"
    onCancel={(event) => { event.preventDefault(); onClose(); }}>
    <header className="modal-header">
      <h2 id="modal-title">{title}</h2>
      <button type="button" className="icon-button" aria-label="Close dialog" onClick={onClose}>
        <Icon name="close" />
      </button>
    </header>
    <div className="modal-content">{children}</div>
    {footer && <footer className="modal-footer">{footer}</footer>}
  </dialog>;
}

const DEFAULT_BYTE_LABEL = new Intl.NumberFormat(undefined, { maximumFractionDigits: 1 });

export function sizeLabel(bytes: number): string {
  const units = ['B', 'KB', 'MB', 'GB', 'TB', 'PB'];
  let unit = 0;
  while (bytes >= 1_000 && unit < units.length - 1) {
    bytes /= 1_000;
    unit++;
  }
  return DEFAULT_BYTE_LABEL.format(bytes) + ' ' + units[unit];
}

export function totalBytes(items: CleanupItem[]): number {
  return items.reduce((sum, item) => sum + item.bytes, 0);
}

export function quantity(count: number, singular: string, plural = singular + 's'): string {
  return count.toLocaleString() + ' ' + (count === 1 ? singular : plural);
}

export const itemTypes: Record<ItemKind, { icon: IconName; label: string; tone: string }> = {
  build: { icon: 'stack', label: 'Xcode build', tone: 'green' },
  installer: { icon: 'drive', label: 'Old installer', tone: 'sand' },
  copy: { icon: 'copies', label: 'Exact copy', tone: 'violet' },
  support: { icon: 'folder', label: 'App data', tone: 'sand' },
  container: { icon: 'folder', label: 'Container data', tone: 'sand' },
  script: { icon: 'file', label: 'App scripts', tone: 'sand' },
  web: { icon: 'files', label: 'Web storage', tone: 'neutral' },
  cache: { icon: 'broom', label: 'App cache', tone: 'green' },
  log: { icon: 'log', label: 'Log', tone: 'neutral' },
  large: { icon: 'file', label: 'File', tone: 'violet' },
  app: { icon: 'apps', label: 'Application', tone: 'sand' },
  preference: { icon: 'settings', label: 'Preferences', tone: 'neutral' },
  state: { icon: 'files', label: 'Saved state', tone: 'neutral' },
};
