import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import type { CleanupItem, InstalledApp, ScanSection, TrashOutcome } from '../model.ts';
import {
  Button, EmptyState, Icon, PageHeader, itemTypes, quantity, sizeLabel, totalBytes,
} from './kit.tsx';

type FileView = 'junk' | 'large' | 'app';

const DATE_LABEL = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium' });
const FILE_PAGE_SIZE = 120;

export function ScanButton({ running, disabled, onScan }: {
  running: boolean; disabled: boolean; onScan: () => void;
}) {
  return <Button icon={running ? 'spinner' : 'refresh'} disabled={disabled} onClick={onScan}>
    {running ? 'Scanning…' : 'Scan again'}
  </Button>;
}

export function FolderScope({ folder, disabled, onChoose }: {
  folder: string; disabled: boolean; onChoose: () => void;
}) {
  return <section className="folder-scope card" aria-label="Folder to scan">
    <div className="folder-details">
      <span className="icon-tile tone-violet"><Icon name="folder" /></span>
      <div>
        <strong>Scan location</strong>
        <p className="path-label" title={folder}>{folder}</p>
      </div>
    </div>
    <Button icon="folderOpen" disabled={disabled} onClick={onChoose}>Choose folder</Button>
  </section>;
}

function ScanIssues({ section }: { section: ScanSection<unknown> }) {
  if (!section.skipped && !section.limited) return null;
  return <div className="inline-notice" role="status">
    <Icon name="warning" />
    <div>
      {section.skipped > 0 && <p>{quantity(section.skipped, 'location')} could not be read.</p>}
      {section.limited && <p>The scan reached its limit. Some results are missing or have partial size estimates.</p>}
    </div>
  </div>;
}

function SearchField({ value, onChange, disabled }: {
  value: string; onChange: (next: string) => void; disabled: boolean;
}) {
  return <label className="search-field">
    <Icon name="search" />
    <input aria-label="Search results" type="search" value={value} onChange={(event) => onChange(event.target.value)}
      placeholder="Search results" disabled={disabled} />
  </label>;
}

function FindButton({ item, disabled, onReveal }: {
  item: CleanupItem; disabled: boolean; onReveal: (item: CleanupItem) => void;
}) {
  return <button type="button" className="icon-button finder-button" onClick={() => onReveal(item)}
    title="Show in Finder" aria-label={'Show ' + item.name + ' in Finder'} disabled={disabled}>
    <Icon name="folderOpen" />
  </button>;
}

export interface SelectionControls {
  selected: Set<string>;
  onSelect: (ids: string[], checked: boolean) => void;
  onTrash: (items: CleanupItem[]) => void;
  onReveal: (item: CleanupItem) => void;
  disabled: boolean;
  moving: boolean;
}

function SelectAll({ some, all, disabled, onChange }: {
  some: boolean; all: boolean; disabled: boolean; onChange: (checked: boolean) => void;
}) {
  const box = useRef<HTMLInputElement>(null);
  useEffect(() => { if (box.current) box.current.indeterminate = some && !all; }, [some, all]);
  return <input type="checkbox" aria-label="Select all matching items" ref={box} checked={all}
    disabled={disabled} onChange={(event) => onChange(event.target.checked)} />;
}

function CleanupTable({
  items, view, selected, onSelect, onReveal, onTrash, disabled, moving,
}: SelectionControls & { items: CleanupItem[]; view: FileView }) {
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState<'all' | 'cache' | 'log'>('all');
  const [count, setCount] = useState(FILE_PAGE_SIZE);
  const match = query.trim().toLowerCase();
  const matching = useMemo(() => items.filter((item) =>
    (filter === 'all' || item.kind === filter)
    && (item.name.toLowerCase().includes(match) || item.location.toLowerCase().includes(match)),
  ), [items, filter, match]);
  const checked = items.filter((item) => selected.has(item.id));
  const someInFilter = matching.some((item) => selected.has(item.id));
  const allInFilter = matching.length > 0 && matching.every((item) => selected.has(item.id));
  const filters = { all: 'All', cache: 'Caches', log: 'Logs' } as const;

  return <section className="results-card card" aria-label="Cleanup results">
    <div className="results-toolbar">
      {view === 'junk' ? <div className="filter-group" role="group" aria-label="Filter junk files">
        {(Object.keys(filters) as (keyof typeof filters)[]).map((key) => <button key={key}
          type="button" aria-pressed={filter === key} disabled={disabled} onClick={() => {
            setFilter(key);
            setCount(FILE_PAGE_SIZE);
          }}>{filters[key]}</button>)}
      </div> : <strong>{quantity(items.length, 'item')}</strong>}
      {view !== 'app' && <SearchField value={query} disabled={disabled}
        onChange={(next) => { setQuery(next); setCount(FILE_PAGE_SIZE); }} />}
    </div>
    <div className="table-scroll">
      <table className="results-table">
        <thead>
          <tr>
            <th scope="col" className="check-cell">
              <SelectAll all={allInFilter} some={someInFilter} disabled={disabled || !matching.length}
                onChange={(next) => onSelect(matching.map((item) => item.id), next)} />
            </th>
            <th scope="col">Name</th>
            <th scope="col" className="extra-column">{view === 'large' ? 'Modified' : 'Type'}</th>
            <th scope="col" className="size-cell">On disk</th>
            <th scope="col" className="finder-cell"><span className="sr-only">Finder</span></th>
          </tr>
        </thead>
        <tbody>
          {matching.slice(0, count).map((item) => {
            const type = itemTypes[item.kind];
            return <tr key={item.id} className={selected.has(item.id) ? 'row--selected' : ''}>
              <td className="check-cell"><input type="checkbox" aria-label={'Select ' + item.name}
                checked={selected.has(item.id)} disabled={disabled}
                onChange={(event) => onSelect([item.id], event.target.checked)} /></td>
              <th scope="row">
                <div className="result-name">
                  <span className={'icon-tile icon-tile--small tone-' + type.tone}><Icon name={type.icon} /></span>
                  <div className="result-text">
                    <strong title={item.name}>{item.name}</strong>
                    <span className="path-label" title={item.location}>{item.location}</span>
                  </div>
                </div>
              </th>
              <td className="extra-column">{view === 'large' ? DATE_LABEL.format(item.modifiedAt) : type.label}</td>
              <td className="size-cell">{sizeLabel(item.bytes)}</td>
              <td className="finder-cell"><FindButton item={item} disabled={disabled} onReveal={onReveal} /></td>
            </tr>;
          })}
          {matching.length === 0 && <tr><td colSpan={5} className="no-matches">No items match this filter.</td></tr>}
        </tbody>
      </table>
    </div>
    {count < matching.length && <div className="load-more">
      <Button onClick={() => setCount(count + FILE_PAGE_SIZE)} disabled={disabled}>Show more items</Button>
    </div>}
    <div className="selection-bar">
      <div aria-live="polite">
        <strong>{quantity(checked.length, 'item')} selected</strong>
        {checked.length > 0 && <span>{sizeLabel(totalBytes(checked))} on disk</span>}
      </div>
      <Button variant="primary" icon={moving ? 'spinner' : 'trash'} disabled={disabled || !checked.length}
        onClick={() => onTrash(checked)}>{moving ? 'Moving to Trash…' : 'Move to Trash…'}</Button>
    </div>
  </section>;
}

export function FileResults({
  view, section, scanning, onScan, controls,
}: {
  view: 'junk' | 'large';
  section: ScanSection<CleanupItem> | null;
  scanning: boolean;
  onScan: () => void;
  controls: SelectionControls;
}) {
  const junk = view === 'junk';
  const icon = junk ? 'broom' : 'files';
  if (!section) return <EmptyState icon={icon}
    title={junk ? 'Scan for junk files' : 'Scan for large files'}
    detail={junk
      ? 'Review app caches and logs at least 30 days old from your user Library.'
      : 'Find files that occupy at least 100 MB in the selected folder.'}
    action={<Button variant="primary" icon={scanning ? 'spinner' : 'search'} disabled={controls.disabled}
      onClick={onScan}>{scanning ? 'Scanning…' : 'Scan files'}</Button>} />;
  return <>
    <ScanIssues section={section} />
    {section.items.length
      ? <CleanupTable items={section.items} view={view} {...controls} />
      : <EmptyState icon={icon} title={junk ? 'No junk files found' : 'No large files found'}
        detail={junk ? 'The scan found no user caches or old logs to review.'
          : 'Try another personal folder to look for files that occupy at least 100 MB.'} />}
  </>;
}

export function AppList({
  section, scanning, disabled, onScan, onReview,
}: {
  section: ScanSection<InstalledApp> | null;
  scanning: boolean;
  disabled: boolean;
  onScan: () => void;
  onReview: (app: InstalledApp) => void;
}) {
  const [query, setQuery] = useState('');
  if (!section) return <EmptyState icon="apps" title="Find installed apps"
    detail="Scan the Applications folders to review app bundles and related files."
    action={<Button variant="primary" icon={scanning ? 'spinner' : 'search'} disabled={disabled}
      onClick={onScan}>{scanning ? 'Scanning…' : 'Scan applications'}</Button>} />;

  const match = query.trim().toLowerCase();
  const matching = section.items.filter(({ bundle }) => bundle.name.toLowerCase().includes(match)
    || bundle.location.toLowerCase().includes(match));
  return <>
    <ScanIssues section={section} />
    {section.items.length === 0 ? <EmptyState icon="apps" title="No apps to review"
      detail="The scan found no removable bundles in the Applications folders." /> :
      <section className="results-card card" aria-label="Installed applications">
        <div className="results-toolbar">
          <strong>{quantity(section.items.length, 'app')}</strong>
          <SearchField value={query} onChange={setQuery} disabled={disabled} />
        </div>
        {matching.length ? <ul className="app-list">
          {matching.map((entry) => <li key={entry.bundle.id}>
            <button type="button" className="app-row" aria-label={'Review ' + entry.bundle.name}
              onClick={() => onReview(entry)} disabled={disabled}>
              <span className="icon-tile tone-sand"><Icon name="apps" /></span>
              <span className="app-row-name">
                <strong>{entry.bundle.name}</strong>
                <span className="path-label" title={entry.bundle.location}>{entry.bundle.location}</span>
              </span>
              {entry.version && <span className="app-version">{entry.version}</span>}
              <span className="app-size">{sizeLabel(entry.bundle.bytes)}</span>
              <Icon name="chevron" className="app-chevron" />
            </button>
          </li>)}
        </ul> : <div className="no-matches">No apps match this search.</div>}
      </section>}
  </>;
}

export function AppReview({
  entry, controls, onBack, notice,
}: { entry: InstalledApp; controls: SelectionControls; onBack: () => void; notice?: ReactNode }) {
  return <>
    <Button icon="back" variant="quiet" className="back-button" disabled={controls.disabled}
      onClick={onBack}>All apps</Button>
    <PageHeader title={entry.bundle.name}
      description={entry.related.length
        ? 'Select the app bundle or any related files you want to move to the Trash.'
        : 'Select the app bundle to remove it. The scan found no eligible related files.'} />
    {notice}
    <CleanupTable items={[entry.bundle, ...entry.related]} view="app" {...controls} />
  </>;
}

export function CleanupNotice({
  outcomes, isDemo, onDismiss,
}: { outcomes: TrashOutcome[]; isDemo: boolean; onDismiss: () => void }) {
  const moved = outcomes.filter(({ status }) => status === 'moved').length;
  const errors = outcomes.filter(({ status }) => status !== 'moved');
  const details = {
    changed: 'Item changed. Scan again to review it.',
    running: 'Quit the app and try again.',
    failed: 'macOS could not move this item.',
  };
  const title = moved === 0 ? 'No items were moved'
    : quantity(moved, 'item') + (isDemo ? ' moved in preview' : ' moved to the Trash');
  return <div className={`inline-notice cleanup-notice ${errors.length ? 'notice--warning' : 'notice--success'}`}
    role="status">
    <Icon name={errors.length ? 'warning' : 'check'} />
    <div>
      <strong>{title}</strong>
      {moved > 0 && <p>{isDemo ? 'Cleanup applied to sample data.'
        : 'Empty the Trash in Finder when you’re ready to reclaim space.'}</p>}
      {errors.length > 0 && <ul className="outcome-list">
        {errors.map(({ item, status }) => status !== 'moved' && <li key={item.id}>
          <strong title={item.location}>{item.name}</strong> {details[status]}
        </li>)}
      </ul>}
    </div>
    <button type="button" className="icon-button dismiss" aria-label="Dismiss cleanup message" onClick={onDismiss}>
      <Icon name="close" />
    </button>
  </div>;
}

export const viewCopy = {
  junk: {
    title: 'Junk files',
    description: 'Review user caches and logs that are at least 30 days old.',
  },
  large: {
    title: 'Large files',
    description: 'Find files that use at least 100 MB of disk space in a personal folder.',
  },
  apps: {
    title: 'App uninstaller',
    description: 'Review installed apps and related files before moving them to the Trash.',
  },
};
