import { useState } from 'react';
import type { Report, StorageNode } from '../model.ts';
import { Button, EmptyState, Icon, PageHeader, quantity, sizeLabel, totalBytes } from './kit.tsx';

const colors = ['#357759', '#77a97a', '#b4c983', '#e9ba70', '#a995b8', '#7fa1ad', '#bec7bd'];
export const scanDate = (time: number) => new Intl.DateTimeFormat(undefined,
  { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }).format(time);

export function StorageMap({ report, busy, onScan, onAccess, onReview }: {
  report: Report; busy: boolean; onScan(): void; onAccess(): void; onReview(view: 'junk' | 'large' | 'apps'): void;
}) {
  const { disk, junk, large, apps } = report;
  const [trail, setTrail] = useState<StorageNode[]>([]);
  const current = trail.at(-1);
  const nodes = current ? current.children : disk?.roots ?? [];
  const total = current?.bytes ?? nodes.reduce((sum, n) => sum + n.bytes, 0);
  const direct = Math.max(0, total - nodes.reduce((sum, n) => sum + n.bytes, 0));
  const segments = nodes.slice(0, 6).map((n) => n.bytes);
  segments.push(Math.max(0, total - segments.reduce((sum, n) => sum + n, 0)));
  let x = 0;
  return <>
    <PageHeader title="Storage map" description="Explore the folders using space on your startup disk."
      action={disk && <Button icon="refresh" disabled={busy} onClick={onScan}>Scan again</Button>} />
    {!disk ? <EmptyState icon="map" title="Where is your disk space going?"
      detail="A full disk scan measures local storage and builds a read-only map of the folders macOS lets you open."
      action={<Button variant="primary" icon="scan" disabled={busy} onClick={onScan}>Scan my Mac</Button>} /> : <>
      <section className="disk-review card" aria-label="Review scan results">
        <div><h2>Review scan results</h2>
          <p>{junk ? sizeLabel(totalBytes(junk.items)) + ' in cleanup candidates' : 'Cleanup results are available after a full scan.'}
            {large && ' · ' + quantity(large.items.length, 'personal file') + ' to review'}</p></div>
        <div className="review-links">
          {!!junk?.items.length && <Button variant="primary" icon="broom" disabled={busy} onClick={() => onReview('junk')}>Review cleanup</Button>}
          {!!large?.items.length && <Button disabled={busy} onClick={() => onReview('large')}>Review files</Button>}
          {!junk?.items.length && !large?.items.length && !!apps?.items.length &&
            <Button disabled={busy} onClick={() => onReview('apps')}>Review apps</Button>}
        </div>
      </section>
      <section className="map-summary card">
        <nav className="breadcrumbs" aria-label="Storage map location">
          <button disabled={!trail.length} onClick={() => setTrail([])}>Startup disk</button>
          {trail.map((n, i) => <span key={i}><Icon name="chevron" />
            <button disabled={i === trail.length - 1} onClick={() => setTrail(trail.slice(0, i + 1))}>{n.name}</button></span>)}
        </nav>
        <h2>{sizeLabel(total)} <small>measured</small></h2>
        {total > 0 && <svg className="volume-bar" role="img" aria-label="Measured disk space by folder" viewBox="0 0 1000 20"
          preserveAspectRatio="none">{segments.map((value, index) => {
            const start = x;
            x += 1000 * value / total;
            return value > 0 && <rect key={index} x={start} y="0" width={x - start} height="20" fill={colors[index]} />;
          })}</svg>}
        <p>{quantity(disk.entries, 'entry', 'entries')} checked · {scanDate(disk.scannedAt)} · {Math.max(1, Math.round(disk.elapsedMs / 1000))}s</p>
      </section>
      <section className="card map-folders" aria-label="Folder sizes">
        {nodes.map((n, i) => <button key={n.name} type="button" className="folder-row"
          disabled={!n.children.length || busy} onClick={() => setTrail([...trail, n])}>
          <span className={'icon-tile icon-tile--small map-color-' + Math.min(i, 6)}><Icon name="folder" /></span>
          <span><strong>{n.name}</strong><small>{n.location}</small></span>
          <b>{sizeLabel(n.bytes)}</b>{n.children.length > 0 && <Icon name="chevron" />}
        </button>)}
        {direct > 0 && <div className="folder-row direct-size"><span /><span>Files and other contents</span><b>{sizeLabel(direct)}</b></div>}
      </section>
      <section className="access-note card">
        <span className="icon-tile tone-neutral"><Icon name="shield" /></span>
        <div><h3>Scan coverage</h3><p>{disk.skipped ? quantity(disk.skipped, 'read error') + ' during this scan.'
          : 'The scan encountered no read errors.'} External volumes, mount gateways and backup trees are excluded.
          {disk.limited && ' Part of the startup disk could not be measured.'}</p>
          {disk.denied.length > 0 && <details><summary>Show permission-denied locations</summary>
            <ul>{disk.denied.map((p) => <li key={p}>{p}</li>)}</ul></details>}
          <button type="button" className="text-action" onClick={onAccess}>Manage disk access <Icon name="arrow" /></button>
        </div>
      </section>
    </>}
  </>;
}
