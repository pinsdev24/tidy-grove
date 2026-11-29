import type { Report } from '../model.ts';
import canopy from '../../site/assets/grove-canopy.webp';
import { Button, Icon, PageHeader, quantity, sizeLabel, totalBytes, type IconName } from './kit.tsx';

export type DetailView = 'junk' | 'large' | 'duplicates' | 'apps';
export type View = 'overview' | 'disk' | DetailView;

export const tools: { view: DetailView; title: string; icon: IconName; tone: string }[] = [
  { view: 'junk', title: 'Junk cleanup', icon: 'broom', tone: 'green' },
  { view: 'large', title: 'Large files', icon: 'files', tone: 'violet' },
  { view: 'duplicates', title: 'Duplicates', icon: 'copies', tone: 'blue' },
  { view: 'apps', title: 'App uninstaller', icon: 'apps', tone: 'sand' },
];

export function Capacity({ storage }: { storage: Report['storage'] }) {
  const used = storage ? storage.totalBytes - storage.availableBytes : 0;
  const percent = storage ? Math.round(100 * used / storage.totalBytes) : 0;
  return <section className="capacity card" aria-label="Startup disk capacity">
    <h2><Icon name="drive" /> Startup disk</h2>
    {storage ? <>
      <div className="gauge" role="img" aria-label={percent + '% of disk space used'}>
        <svg viewBox="0 0 108 108" aria-hidden="true">
          <circle className="gauge-track" cx="54" cy="54" r="44" />
          <circle className="gauge-value" cx="54" cy="54" r="44" pathLength="100"
            strokeDasharray={`${percent} 100`} transform="rotate(-90 54 54)" />
        </svg>
        <div><strong>{percent}<small>%</small></strong><span>used</span></div>
      </div>
      <div className="capacity-rows">
        <div><span><i className="used-dot" />Used</span><strong>{sizeLabel(used)}</strong></div>
        <div><span><i className="free-dot" />Available</span><strong>{sizeLabel(storage.availableBytes)}</strong></div>
      </div>
    </> : <p className="muted">Volume capacity is unavailable.</p>}
  </section>;
}

export function Overview({ report, demo, busy, onScan, onNavigate }: {
  report: Report; demo: boolean; busy: boolean; onScan: (full: boolean) => void; onNavigate: (view: View) => void;
}) {
  const { junk, large, apps, duplicates, disk } = report;
  const values = {
    junk: junk && sizeLabel(totalBytes(junk.items)),
    large: large && sizeLabel(totalBytes(large.items)),
    duplicates: duplicates && sizeLabel(duplicates.items.reduce((sum, g) => sum + totalBytes(g.copies), 0)),
    apps: apps && quantity(apps.items.length, 'app'),
  };
  const detail = {
    junk: junk ? quantity(junk.items.length, 'item') + ' to review' : 'Caches, old logs and Xcode builds',
    large: large ? quantity(large.items.length, 'file') + ' to review' : 'Large files and old installers',
    duplicates: duplicates ? quantity(duplicates.items.length, 'matching group') : 'Find byte-for-byte matches',
    apps: apps ? sizeLabel(totalBytes(apps.items.map((a) => a.bundle))) + ' in bundles' : 'Apps, support files and leftovers',
  };
  return <>
    <PageHeader title="Storage overview" description="Your startup disk and the files worth a closer look."
      action={<span className="device-status"><i />{demo ? 'Demo Mac' : 'This Mac'}</span>} />
    <div className="overview-top">
      <section className="scan-card" aria-label="Full disk scan">
        <img src={canopy} alt="" draggable={false} />
        <div className="scan-card-content">
          <span className="hero-scan-icon"><Icon name="scan" /></span>
          <h2>Full disk scan</h2>
          <p>Map your startup disk and find cleanup opportunities across your Mac.</p>
          <div className="scan-actions">
            <Button variant="hero" icon="scan" disabled={busy} onClick={() => onScan(true)}>Scan my Mac</Button>
            <button className="quick-scan" disabled={busy} onClick={() => onScan(false)}>Quick scan <Icon name="arrow" /></button>
          </div>
        </div>
      </section>
      <Capacity storage={report.storage} />
    </div>
    <section className="tool-section" aria-labelledby="tool-heading">
      <div className="section-heading"><h2 id="tool-heading">Cleanup tools</h2></div>
      <div className="tool-grid">
        {tools.map(({ view, title, icon, tone }) => <button type="button" className="tool-card card" key={view}
          onClick={() => onNavigate(view)} disabled={busy}>
          <span className="tool-top"><span className={'icon-tile tone-' + tone}><Icon name={icon} /></span>
            <Icon name="chevron" className="tool-caret" /></span>
          <strong className="tool-title">{title}</strong>
          {values[view] && <span className="tool-value">{values[view]}</span>}
          <span className="tool-caption">{detail[view]}</span>
        </button>)}
      </div>
    </section>
    <button className="map-shortcut card" disabled={busy} onClick={() => onNavigate('disk')}>
      <span className="icon-tile tone-green"><Icon name="map" /></span>
      <span><strong>Storage map</strong><small>{disk ? quantity(disk.entries, 'entry', 'entries') + ' checked in the latest disk scan'
        : 'Explore measured folders across your startup volumes'}</small></span>
      <Icon name="arrow" />
    </button>
  </>;
}
