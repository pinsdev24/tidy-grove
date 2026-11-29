import { useState } from 'react';
import type { DuplicateGroup, ScanSection } from '../model.ts';
import { Button, EmptyState, Icon, quantity, sizeLabel, totalBytes } from './kit.tsx';
import { ScanIssues, type SelectionControls } from './Results.tsx';

export function Duplicates({ section, controls, onScan, onKeep }: {
  section: ScanSection<DuplicateGroup> | null; controls: SelectionControls; onScan(): void; onKeep(id: string): void;
}) {
  const [limit, setLimit] = useState(20);
  const [rowLimits, setRowLimits] = useState<Record<string, number>>({});
  if (!section) return <EmptyState icon="copies" title="Find exact duplicates"
    detail="Compare files of 1 MB or more. Tidy Grove verifies their full contents and keeps one copy in each group."
    action={<Button icon="search" variant="primary" disabled={controls.disabled} onClick={onScan}>Find duplicates</Button>} />;
  const copies = section.items.flatMap((g) => g.copies);
  const selected = copies.filter((item) => controls.selected.has(item.id));
  return <><ScanIssues section={section} />
    {copies.length === 0 ? <EmptyState icon="check" title="No exact duplicates found"
      detail="Choose another folder to compare more files. Hard links and files under 1 MB are skipped." /> : <>
      <div className="copy-heading"><h2>{sizeLabel(totalBytes(copies))} <small>in extra copies</small></h2>
        <span>{quantity(section.items.length, 'group')}</span></div>
      {section.items.slice(0, limit).map((group) => <section className="copy-group card" key={group.keeper.id}>
        <div className="copy-title"><span className="icon-tile icon-tile--small tone-blue"><Icon name="copies" /></span>
          <div><h3>{group.keeper.name}</h3><small>{quantity(group.copies.length + 1, 'identical file')}</small></div></div>
        <div className="copy-row keeper-row"><Icon name="shield" /><span title={group.keeper.location}>{group.keeper.location}</span>
          <b>Keeping</b></div>
        {group.copies.slice(0, rowLimits[group.keeper.id] ?? 30).map((copy) => <div className="copy-row" key={copy.id}>
          <input type="checkbox" checked={controls.selected.has(copy.id)} disabled={controls.disabled} aria-label={'Select ' + copy.location}
            onChange={(e) => controls.onSelect([copy.id], e.target.checked)} />
          <span title={copy.location}>{copy.location}<small>{sizeLabel(copy.bytes)}</small></span>
          <button type="button" className="text-action" disabled={controls.disabled} onClick={() => onKeep(copy.id)}>Keep this</button>
        </div>)}
        {group.copies.length > (rowLimits[group.keeper.id] ?? 30) && <div className="load-more">
          <Button onClick={() => setRowLimits((all) => ({ ...all, [group.keeper.id]: (all[group.keeper.id] ?? 30) + 30 }))}>
            Show more copies
          </Button></div>}
      </section>)}
      {section.items.length > limit && <Button onClick={() => setLimit(limit + 20)}>Show more groups</Button>}
      <div className="selection-bar copy-selection card"><div aria-live="polite"><strong>{quantity(selected.length, 'copy', 'copies')} selected</strong>
        <span>{sizeLabel(totalBytes(selected))} on disk</span></div>
        <Button variant="primary" icon="trash" disabled={!selected.length || controls.disabled} onClick={() => controls.onTrash(selected)}>Move to Trash…</Button></div>
    </>}
  </>;
}
