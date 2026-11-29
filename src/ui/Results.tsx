import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import type { CleanupItem, GroveApi, InstalledApp, ItemKind, ScanSection, TrashOutcome } from '../model.ts';
import {
  Button, EmptyState, Icon, PageHeader, itemTypes, quantity, sizeLabel, totalBytes,
} from './kit.tsx';

type FileView = 'junk' | 'large' | 'app' | 'leftovers';
const holdsUserData = (kind: ItemKind) => ['support', 'container', 'script', 'web'].includes(kind);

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

export function ScanIssues({ section }: { section: ScanSection<unknown> }) {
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

export function CleanupTable({
  items, view, selected, onSelect, onReveal, onTrash, disabled, moving,
}: SelectionControls & { items: CleanupItem[]; view: FileView }) {
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState<ItemKind | 'all'>('all');
  const [sort, setSort] = useState('size');
  const [count, setCount] = useState(FILE_PAGE_SIZE);
  const match = query.trim().toLowerCase();
  const matching = useMemo(() => items.filter((item) =>
    (filter === 'all' || item.kind === filter)
    && (item.name.toLowerCase().includes(match) || item.location.toLowerCase().includes(match)),
  ).sort((a, b) => sort === 'name' ? a.name.localeCompare(b.name) : sort === 'oldest'
    ? a.modifiedAt - b.modifiedAt : b.bytes - a.bytes), [items, filter, match, sort]);
  const bulk = matching.filter((item) => !holdsUserData(item.kind));
  const checked = items.filter((item) => selected.has(item.id));
  const someInFilter = bulk.some((item) => selected.has(item.id));
  const allInFilter = bulk.length > 0 && bulk.every((item) => selected.has(item.id));
  const kinds = [...new Set(items.map((item) => item.kind))];

  return <section className="results-card card" aria-label="Cleanup results">
    <div className="results-toolbar">
      <div className="table-filters">
        {view !== 'app' && kinds.length > 1 ? <select aria-label="Filter by type" value={filter}
          onChange={(e) => setFilter(e.target.value as ItemKind | 'all')}>
          <option value="all">All types</option>{kinds.map((kind) =>
            <option key={kind} value={kind}>{itemTypes[kind].label}</option>)}
        </select> : <strong>{quantity(items.length, 'item')}</strong>}
        <select aria-label="Sort files" value={sort} onChange={(e) => setSort(e.target.value)}>
          <option value="size">Largest first</option><option value="name">Name A–Z</option><option value="oldest">Oldest first</option>
        </select>
      </div>
      {view !== 'app' && <SearchField value={query} disabled={disabled}
        onChange={(next) => { setQuery(next); setCount(FILE_PAGE_SIZE); }} />}
    </div>
    <div className="table-scroll">
      <table className="results-table">
        <thead>
          <tr>
            <th scope="col" className="check-cell">
              <SelectAll all={allInFilter} some={someInFilter} disabled={disabled || !bulk.length}
                onChange={(next) => onSelect(bulk.map((item) => item.id), next)} />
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
    title={junk ? 'Find cleanup candidates' : 'Find large files and installers'}
    detail={junk
      ? 'Measure user caches, old diagnostics and generated Xcode builds.'
      : 'Find files using at least 100 MB and installers at least 30 days old.'}
    action={<Button variant="primary" icon={scanning ? 'spinner' : 'search'} disabled={controls.disabled}
      onClick={onScan}>{scanning ? 'Scanning…' : 'Scan files'}</Button>} />;
  return <>
    <ScanIssues section={section} />
    {section.items.length
      ? <CleanupTable items={section.items} view={view} {...controls} />
      : <EmptyState icon={icon} title={junk ? 'No junk files found' : 'No large files found'}
        detail={junk ? 'The scan found no eligible cleanup items.'
          : 'Choose another personal folder to look for large files and old installers.'} />}
  </>;
}

function NativeIcon({ id, api }: { id: string; api: GroveApi }) {
  const [src, setSrc] = useState<string | null>(null);
  const ref = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    let live = true;
    const el = ref.current;
    if (!el) return;
    const observer = new IntersectionObserver(([entry]) => {
      if (!entry.isIntersecting) return;
      observer.disconnect();
      void api.appIcon(id).then((url) => { if (live) setSrc(url); }).catch(() => {});
    });
    observer.observe(el);
    return () => { live = false; observer.disconnect(); };
  }, [api, id]);
  return <span ref={ref} className={src ? 'app-icon app-icon--loaded' : 'app-icon'}>
    {src ? <img src={src} alt="" width="36" height="36" onError={() => setSrc(null)} />
      : <Icon name="apps" />}
  </span>;
}

export function AppList({ section, leftovers, controls, api, scanning, onScan, onReview }: {
  section: ScanSection<InstalledApp> | null; leftovers: CleanupItem[]; controls: SelectionControls;
  api: GroveApi; scanning: boolean; onScan: () => void; onReview: (app: InstalledApp) => void;
}) {
  const [query, setQuery] = useState('');
  const [tab, setTab] = useState('installed');
  const [sort, setSort] = useState('size');
  const [unused, setUnused] = useState(false);
  const [limit, setLimit] = useState(60);
  const disabled = controls.disabled;
  if (!section) return <EmptyState icon="apps" title="Find installed apps"
    detail="Measure app bundles and their Library files. See when Spotlight last recorded each app opening."
    action={<Button variant="primary" icon={scanning ? 'spinner' : 'search'} disabled={disabled}
      onClick={onScan}>{scanning ? 'Scanning…' : 'Scan applications'}</Button>} />;

  const match = query.trim().toLowerCase();
  const footprint = (a: InstalledApp) => a.bundle.bytes + totalBytes(a.related);
  const matching = section.items.filter(({ bundle, identifier, lastUsed }) =>
    (!unused || (lastUsed !== null && lastUsed < Date.now() - 90 * 86_400_000))
    && [bundle.name, bundle.location, identifier].some((s) => s?.toLowerCase().includes(match)))
    .sort((a, b) => sort === 'name' ? a.bundle.name.localeCompare(b.bundle.name) : footprint(b) - footprint(a));
  return <>
    <ScanIssues section={section} />
    <div className="switcher" role="group" aria-label="Application views">
      <button aria-pressed={tab === 'installed'} onClick={() => setTab('installed')}>Installed apps <b>{section.items.length}</b></button>
      <button aria-pressed={tab === 'leftovers'} onClick={() => setTab('leftovers')}>Unmatched caches <b>{leftovers.length}</b></button>
    </div>
    {tab === 'leftovers' ? <>
      <p className="review-note">These cache names have no matching bundle ID in the scanned Applications folders.
        They may belong to a helper or an app installed elsewhere.</p>
      {leftovers.length ? <CleanupTable view="leftovers" items={leftovers} {...controls} />
        : <EmptyState icon="check" title="No unmatched caches to review" detail="Only identifiable third-party cache names are considered." />}
    </> : <section className="results-card card" aria-label="Installed applications">
      <div className="results-toolbar">
        <div className="table-filters">
          <select aria-label="Filter applications" value={unused ? 'unused' : 'all'} onChange={(e) => setUnused(e.target.value === 'unused')}>
            <option value="all">All apps</option><option value="unused">Unused for 90+ days</option>
          </select>
          <select aria-label="Sort apps" value={sort} onChange={(e) => setSort(e.target.value)}>
            <option value="size">Largest footprint</option><option value="name">Name A–Z</option>
          </select>
        </div>
        <SearchField value={query} onChange={setQuery} disabled={disabled} />
      </div>
      {matching.length ? <ul className="app-list">{matching.slice(0, limit).map((entry) => <li key={entry.bundle.id}>
        <button type="button" className="app-row" aria-label={'Review ' + entry.bundle.name}
          onClick={() => onReview(entry)} disabled={disabled}>
          <NativeIcon id={entry.bundle.id} api={api} />
          <span className="app-row-name"><strong>{entry.bundle.name}</strong>
            <span className="path-label">{entry.identifier ?? entry.bundle.location}</span></span>
          <span className="app-version">{entry.version}</span><span className="app-size">{sizeLabel(footprint(entry))}</span>
          <Icon name="chevron" className="app-chevron" />
        </button></li>)}</ul> : <p className="no-matches">{unused
          ? 'No matches with a recorded last-opened date at least 90 days ago.' : 'No apps match this view.'}</p>}
      {matching.length > limit && <div className="load-more"><Button onClick={() => setLimit(limit + 60)}>Show more apps</Button></div>}
    </section>}
  </>;
}

export function AppReview({ entry, api, controls, onBack, notice }: {
  entry: InstalledApp; api: GroveApi; controls: SelectionControls; onBack: () => void; notice?: ReactNode;
}) {
  const data = entry.related.some((r) => holdsUserData(r.kind));
  return <>
    <Button icon="back" variant="quiet" className="back-button" disabled={controls.disabled} onClick={onBack}>All apps</Button>
    <PageHeader title={entry.bundle.name} leading={<NativeIcon key={entry.bundle.id} id={entry.bundle.id} api={api} />}
      description={[entry.identifier, entry.version && 'Version ' + entry.version].filter(Boolean).join(' · ')} />
    {notice}
    <div className="app-facts card">
      <div><small>App bundle</small><strong>{sizeLabel(entry.bundle.bytes)}</strong></div>
      <div><small>Related files</small><strong>{sizeLabel(totalBytes(entry.related))}</strong></div>
      <div><small>Last opened</small><strong>{entry.lastUsed ? DATE_LABEL.format(entry.lastUsed) : 'Unknown'}</strong></div>
    </div>
    {data && <p className="review-note"><Icon name="shield" /> App data can include documents and accounts.
      Select those rows individually to include them.</p>}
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
    title: 'Junk cleanup',
    description: 'Review app caches, old logs and generated Xcode builds.',
  },
  large: {
    title: 'Large files',
    description: 'Review files using at least 100 MB and installers older than 30 days.',
  },
  apps: {
    title: 'App uninstaller',
    description: 'Review installed apps and related files before moving them to the Trash.',
  },
};
