import type { Report, ScanSection } from '../model.ts';
import heroArtwork from './assets/grove-glass.webp';
import { Button, Icon, PageHeader, quantity, sizeLabel, totalBytes, type IconName } from './kit.tsx';

export type DetailView = 'junk' | 'large' | 'apps';
export type View = 'overview' | DetailView;

export const tools: { view: DetailView; title: string; icon: IconName; tone: string }[] = [
  { view: 'junk', title: 'Junk files', icon: 'broom', tone: 'green' },
  { view: 'large', title: 'Large files', icon: 'files', tone: 'violet' },
  { view: 'apps', title: 'App uninstaller', icon: 'apps', tone: 'sand' },
];

function scanTime(report: Report): string | null {
  const sections = [report.junk, report.large, report.apps];
  const latest = Math.max(...sections.map((section) => section?.scannedAt ?? 0));
  if (!latest) return null;
  const date = new Date(latest);
  if (Date.now() - latest < 60_000) return 'Scanned just now';
  const today = new Date().toDateString() === date.toDateString();
  const format: Intl.DateTimeFormatOptions = today
    ? { hour: 'numeric', minute: '2-digit' }
    : { month: 'short', day: 'numeric' };
  return 'Last scan ' + new Intl.DateTimeFormat(undefined, format).format(date);
}

function countItems(section: ScanSection<unknown> | null, unit: string): string | null {
  if (!section) return null;
  return quantity(section.items.length, unit) + ' found';
}

function DiskStorage({ storage }: { storage: Report['storage'] }) {
  const used = storage ? storage.totalBytes - storage.availableBytes : 0;
  return <section className="storage-card card" aria-labelledby="storage-heading">
    <div className="storage-top">
      <div className="storage-title">
        <span className="icon-tile tone-neutral"><Icon name="drive" /></span>
        <div>
          <h2 id="storage-heading">Disk storage</h2>
          <p>Home volume</p>
        </div>
      </div>
      {storage && <div className="storage-available">
        <strong>{sizeLabel(storage.availableBytes)}</strong><span>available</span>
      </div>}
    </div>
    {storage ? <>
      <progress className="storage-track" aria-label="Used disk space" value={used} max={storage.totalBytes} />
      <div className="storage-legend">
        <span><span className="storage-dot used-dot" />{sizeLabel(used)} used</span>
        <span>{sizeLabel(storage.totalBytes)} capacity</span>
      </div>
    </> : <p className="muted">Storage information is unavailable. Scan again to refresh it.</p>}
  </section>;
}

export function Overview({
  report, demo, scanning, busy, onScan, onNavigate,
}: {
  report: Report;
  demo: boolean;
  scanning: boolean;
  busy: boolean;
  onScan: () => void;
  onNavigate: (view: View) => void;
}) {
  const lastScan = scanTime(report);
  const details = {
    junk: {
      value: report.junk ? sizeLabel(totalBytes(report.junk.items)) : null,
      description: countItems(report.junk, 'item') ?? 'User caches and old logs',
    },
    large: {
      value: report.large ? sizeLabel(totalBytes(report.large.items)) : null,
      description: countItems(report.large, 'file') ?? 'Files at least 100 MB on disk',
    },
    apps: {
      value: report.apps ? quantity(report.apps.items.length, 'app') : null,
      description: report.apps
        ? sizeLabel(totalBytes(report.apps.items.map(({ bundle }) => bundle))) + ' in app bundles'
        : 'Installed apps and related files',
    },
  };

  return <>
    <PageHeader title="Overview" action={demo && <span className="preview-label"><span /> Preview data</span>} />
    <section className="hero" aria-labelledby="hero-heading">
      <img src={heroArtwork} className="hero-artwork" alt="" draggable={false} />
      <div className="hero-content">
        <h2 id="hero-heading">Make room on<br />your Mac.</h2>
        <p>See where your storage goes and move unwanted files to the Trash.</p>
        <Button variant="hero" icon={scanning ? 'spinner' : 'search'} disabled={busy} onClick={onScan}>
          {scanning ? 'Scanning…' : 'Scan Mac'}
        </Button>
      </div>
    </section>

    <DiskStorage storage={report.storage} />

    <section className="cleanup" aria-labelledby="cleanup-heading">
      <div className="section-heading">
        <h2 id="cleanup-heading">Essential cleanup</h2>
        {lastScan && <span>{lastScan}</span>}
      </div>
      <div className="tool-grid">
        {tools.map(({ view, title, icon, tone }) => <button type="button" className="tool-card card" key={view}
          onClick={() => onNavigate(view)} disabled={busy}>
          <span className="tool-top">
            <span className={'icon-tile tone-' + tone}><Icon name={icon} /></span>
            <span className="tool-arrow"><Icon name="arrow" /></span>
          </span>
          <span className="tool-title">{title}</span>
          {details[view].value && <strong className="tool-value">{details[view].value}</strong>}
          <span className="tool-caption">{details[view].description}</span>
        </button>)}
      </div>
    </section>
  </>;
}
