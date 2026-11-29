import { useEffect, useRef, useState } from 'react';
import type { CleanupItem, FolderTool, GroveApi, Report, ScanProgress, ScanScope, TrashOutcome } from '../model.ts';
import { MAX_SELECTION } from '../model.ts';
import brandIcon from '../../assets/tidy-grove.png';
import { StorageMap } from './StorageMap.tsx';
import { Duplicates } from './Duplicates.tsx';
import { demoFolders, type DemoApi, type DemoFolder } from './demo.ts';
import { Button, EmptyState, Icon, Modal, PageHeader, quantity, sizeLabel } from './kit.tsx';
import { Overview, tools, type View } from './Overview.tsx';
import { AppList, AppReview, CleanupNotice, FileResults, FolderScope, ScanButton, viewCopy } from './Results.tsx';

type Activity = 'scan' | 'folder' | 'trash' | 'reveal' | 'load' | 'keeper';
type Notice = { text: string; warning?: boolean } | { outcomes: TrashOutcome[] };
type OpenModal = { kind: 'access' } | { kind: 'folder'; tool: FolderTool } | { kind: 'trash'; items: CleanupItem[] };

const SIDEBAR_PREF = 'grove.sidebarCollapsed';

const workspaceLinks = [
  { view: 'overview', title: 'Overview', icon: 'overview' },
  { view: 'disk', title: 'Storage map', icon: 'map' },
] as const;

function niceError(error: unknown): string {
  return error instanceof Error
    ? error.message.replace(/^Error invoking remote method '[^']+': Error: /, '')
    : 'The operation could not be completed. Try again.';
}

export function App({ api, demo }: { api: GroveApi; demo: DemoApi | null }) {
  const content = useRef<HTMLElement>(null);
  const pending = useRef(false);
  const [collapsed, setCollapsed] = useState(() => {
    try { return localStorage.getItem(SIDEBAR_PREF) === 'true'; }
    catch { return false; }
  });
  const [report, setReport] = useState<Report | null>(null);
  const [view, setView] = useState<View>('overview');
  const [appId, setAppId] = useState<string | null>(null);
  const [selected, setSelected] = useState(new Set<string>());
  const [activity, setActivity] = useState<Activity | null>('load');
  const [progress, setProgress] = useState<ScanProgress | null>(null);
  const [stopping, setStopping] = useState(false);
  const [notice, setNotice] = useState<Notice | null>(null);
  const [modal, setModal] = useState<OpenModal | null>(null);

  useEffect(() => {
    let mounted = true;
    void api.report().then((initial) => {
      if (mounted) setReport(initial);
    }, (error) => {
      if (mounted) setNotice({ text: niceError(error), warning: true });
    }).finally(() => {
      if (mounted) setActivity(null);
    });
    return () => { mounted = false; };
  }, [api]);

  const busy = activity !== null;
  const scanning = activity === 'scan' || activity === 'folder';
  const reviewed = report?.apps?.items.find(({ bundle }) => bundle.id === appId);

  useEffect(() => {
    if (!scanning) return;
    let alive = true;
    let timeout: ReturnType<typeof setTimeout>;
    async function poll() {
      try {
        const next = await api.progress();
        if (alive) setProgress(next);
      } catch { /* The scan request reports operation failures. */ }
      if (alive) timeout = setTimeout(poll, 200);
    }
    void poll();
    return () => { alive = false; clearTimeout(timeout); };
  }, [api, scanning]);

  function toggleSidebar(): void {
    const next = !collapsed;
    setCollapsed(next);
    try { localStorage.setItem(SIDEBAR_PREF, String(next)); } catch { /* Storage is optional in embedded previews. */ }
  }

  function navigate(next: View): void {
    setView(next);
    setAppId(null);
    setSelected(new Set());
    setNotice(null);
    content.current?.scrollTo(0, 0);
  }

  function review(id: string): void {
    setAppId(id);
    setSelected(new Set());
    setNotice(null);
    content.current?.scrollTo(0, 0);
  }

  async function perform(state: Activity, work: () => Promise<void>): Promise<void> {
    if (pending.current) return;
    pending.current = true;
    setActivity(state);
    setNotice(null);
    try {
      await work();
    } catch (error) {
      const text = niceError(error);
      setNotice({ text, warning: !text.startsWith('Scan stopped') });
    } finally {
      setActivity(null);
      setProgress(null);
      setStopping(false);
      pending.current = false;
    }
  }

  function scan(scope: ScanScope): void {
    void perform('scan', async () => {
      setReport(await api.scan(scope));
      if (scope === 'full') { setView('disk'); content.current?.scrollTo(0, 0); }
      setSelected(new Set());
      setAppId(null);
    });
  }

  function chooseFolder(tool: FolderTool): void {
    if (demo) {
      setModal({ kind: 'folder', tool });
    } else {
      void perform('folder', async () => {
        const next = await api.chooseFolder(tool);
        if (next[tool]?.scannedAt !== report?.[tool]?.scannedAt) setSelected(new Set());
        setReport(next);
      });
    }
  }

  function pickDemoFolder(folder: DemoFolder, tool: FolderTool): void {
    if (!demo) return;
    setModal(null);
    void perform('folder', async () => {
      setReport(await demo.selectDemoFolder(folder, tool));
      setSelected(new Set());
    });
  }

  function moveToTrash(items: CleanupItem[]): void {
    setModal(null);
    void perform('trash', async () => {
      const result = await api.trash(items.map((item) => item.id));
      setReport(result.report);
      if (result.cancelled) return;
      setSelected(new Set(result.outcomes.filter(({ status }) => status === 'running' || status === 'failed')
        .map(({ item }) => item.id)));
      setNotice({ outcomes: result.outcomes });
      content.current?.scrollTo({ top: 0, behavior: 'instant' });
    });
  }

  const controls = {
    selected,
    disabled: busy,
    moving: activity === 'trash',
    onSelect(ids: string[], checked: boolean) {
      if (checked && new Set([...selected, ...ids]).size > MAX_SELECTION) {
        setNotice({ text: 'Choose up to 1,000 items at a time.', warning: true });
        content.current?.scrollTo(0, 0);
        return;
      }
      setSelected((prior) => {
        const next = new Set(prior);
        for (const id of ids) {
          if (checked) next.add(id);
          else next.delete(id);
        }
        return next;
      });
    },
    onTrash(items: CleanupItem[]) {
      if (demo) setModal({ kind: 'trash', items });
      else moveToTrash(items);
    },
    onReveal(item: CleanupItem) {
      if (demo) {
        setNotice({ text: 'Show in Finder is available in the Mac app.' });
        content.current?.scrollTo(0, 0);
        return;
      }
      void perform('reveal', async () => {
        try {
          await api.reveal(item.id);
        } catch (error) {
          content.current?.scrollTo(0, 0);
          throw error;
        }
      });
    },
  };

  const message = notice && ('outcomes' in notice
    ? <CleanupNotice outcomes={notice.outcomes} isDemo={demo !== null} onDismiss={() => setNotice(null)} />
    : <div className={'inline-notice ' + (notice.warning ? 'notice--warning' : '')} role="status">
        <Icon name={notice.warning ? 'warning' : 'folderOpen'} />
        <p>{notice.text}</p>
        <button type="button" className="icon-button dismiss" aria-label="Dismiss message" onClick={() => setNotice(null)}>
          <Icon name="close" />
        </button>
      </div>);

  function currentPage() {
    if (!report) {
      return <>
        <PageHeader title="Overview" />
        {message}
        <EmptyState icon="drive" title={busy ? 'Reading disk storage…' : 'Storage report unavailable'}
          detail={busy ? 'Tidy Grove is opening.' : 'Try loading the report again.'}
          action={!busy && <Button icon="refresh" onClick={() => void perform('load', async () => {
            setReport(await api.report());
          })}>Try again</Button>} />
      </>;
    }
    if (view === 'overview') return <>{message}
      <Overview report={report} demo={demo !== null} busy={busy}
        onScan={(full) => scan(full ? 'full' : 'all')} onNavigate={navigate} />
    </>;
    if (view === 'disk') return <>{message}
      <StorageMap key={report.disk?.scannedAt} report={report} busy={busy} onReview={navigate} onScan={() => scan('full')}
        onAccess={() => setModal({ kind: 'access' })} /></>;
    if (view === 'duplicates') return <>
      <PageHeader title="Duplicates" description="Keep the copy you want and review its exact matches."
        action={report.duplicates && <ScanButton running={scanning} disabled={busy} onScan={() => scan('duplicates')} />} />
      {message}
      <FolderScope folder={report.duplicateFolder} disabled={busy} onChoose={() => chooseFolder('duplicates')} />
      <Duplicates section={report.duplicates} controls={controls} onScan={() => scan('duplicates')}
        onKeep={(id) => void perform('keeper', async () => {
          setReport(await api.chooseKeeper(id));
          setSelected((prior) => { const next = new Set(prior); next.delete(id); return next; });
        })} />
    </>;
    if (view === 'apps' && reviewed) {
      return <AppReview entry={reviewed} api={api} controls={controls} onBack={() => navigate('apps')} notice={message} />;
    }
    return <>
      <PageHeader title={viewCopy[view].title} description={viewCopy[view].description}
        action={report[view] && <ScanButton running={scanning} disabled={busy} onScan={() => scan(view)} />} />
      {message}
      {view === 'large' && <FolderScope folder={report.largeFolder} disabled={busy} onChoose={() => chooseFolder('large')} />}
      {view === 'apps'
        ? <AppList section={report.apps} leftovers={report.leftovers} controls={controls} api={api} scanning={scanning} onScan={() => scan('apps')}
            onReview={(entry) => review(entry.bundle.id)} />
        : <FileResults key={view} view={view} section={report[view]} scanning={scanning} onScan={() => scan(view)}
            controls={controls} />}
    </>;
  }

  const sidebarAction = collapsed ? 'Expand sidebar' : 'Collapse sidebar';
  return <div className={`shell ${demo ? 'shell--preview' : 'shell--desktop'}${collapsed ? ' shell--collapsed' : ''}`}>
    <div className="window-bar">
      <button type="button" className="sidebar-toggle icon-button" aria-controls="grove-sidebar"
        aria-expanded={!collapsed} aria-label={sidebarAction} title={sidebarAction} onClick={toggleSidebar}>
        <svg width="20" height="20" viewBox="0 0 20 20" fill="none" aria-hidden="true">
          {!collapsed && <path d="M5 5.5h2.5v9H5A1.5 1.5 0 0 1 3.5 13V7A1.5 1.5 0 0 1 5 5.5Z"
            fill="currentColor" opacity=".24" />}
          <rect x="2.75" y="4.75" width="14.5" height="10.5" rx="2.25" stroke="currentColor" strokeWidth="1.5" />
          <path d="M7.5 5.5v9" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
        </svg>
      </button>
    </div>
    <aside className="sidebar" id="grove-sidebar" aria-label="Tidy Grove">
      <div className="brand">
        <img src={brandIcon} alt="" width="42" height="42" draggable={false} /><strong>Tidy Grove</strong>
      </div>
      <nav className="navigation" aria-label="Workspace">
        {[{ title: 'Workspace', links: workspaceLinks }, { title: 'Cleanup', links: tools }].map((group) =>
          <div className="nav-group" key={group.title}><h2>{group.title}</h2>
            {group.links.map(({ view: slug, title, icon }) => <button type="button" className="nav-button"
              aria-current={slug === view ? 'page' : undefined} aria-label={title}
              title={title} disabled={busy} key={slug} onClick={() => navigate(slug)}>
              <Icon name={icon} /><span>{title}</span>
            </button>)}
          </div>)}
      </nav>
      <button type="button" className="sidebar-footer" aria-label="Manage disk access" title="Manage disk access"
        disabled={busy} onClick={() => setModal({ kind: 'access' })}>
        <span className="privacy-icon"><Icon name="shield" /></span><span><strong>Disk access</strong>
          <small>{demo ? 'Sample workspace' : 'macOS permissions'}</small></span><Icon name="chevron" />
      </button>
    </aside>
    <main className="main-pane" ref={content} aria-busy={busy}>
      <div className="page">
        {scanning && <section className="scan-progress card" aria-label="Scan progress">
          <span className="icon-tile tone-green"><Icon name="spinner" className="spin" /></span>
          <div><h2>{stopping ? 'Stopping scan…' : progress?.phase ?? 'Preparing scan…'}</h2>
            <p>{quantity(progress?.entries ?? 0, 'entry', 'entries')} checked
              {progress?.location && <span title={progress.location}> · {progress.location}</span>}</p></div>
          <Button disabled={stopping || (!progress && activity === 'folder')} onClick={async () => {
            setStopping(true);
            try { await api.cancelScan(); } catch (error) { setStopping(false); setNotice({ text: niceError(error), warning: true }); }
          }}>Stop scan</Button>
        </section>}
        {currentPage()}
      </div>
    </main>
    <div className="sr-only" aria-live="polite">
      {scanning ? 'Scanning files.' : activity === 'trash' ? 'Preparing to move selected items to the Trash.' : ''}
    </div>
    {modal?.kind === 'access' && <Modal title="Disk access" onClose={() => setModal(null)} footer={<>
      <Button onClick={() => setModal(null)}>Close</Button>
      {!demo && <Button variant="primary" icon="settings" onClick={() => {
        setModal(null); void perform('load', () => api.openDiskSettings());
      }}>Open Full Disk Access</Button>}
    </>}>
      <p>Tidy Grove scans with the access macOS gives it. The storage map lists permission errors and works with partial access.</p>
      <p>To include protected folders, open System Settings → Privacy &amp; Security → Full Disk Access. Add your local Tidy Grove.app, then quit, reopen it and scan again.</p>
      {demo && <p>The browser demo uses sample files. Disk permissions are available in the desktop app.</p>}
    </Modal>}
    {modal?.kind === 'folder' && <Modal title="Choose a preview folder" onClose={() => setModal(null)}>
      <div className="modal-folders">
        {demoFolders.map((folder) => <button type="button" key={folder} onClick={() => pickDemoFolder(folder, modal.tool)}>
          <span className="icon-tile icon-tile--small tone-violet"><Icon name="folder" /></span>
          {folder}<Icon name="chevron" />
        </button>)}
      </div>
    </Modal>}
    {modal?.kind === 'trash' && <Modal title={'Move ' + quantity(modal.items.length, 'item') + ' to the Trash?'}
      onClose={() => setModal(null)} footer={<>
        <Button onClick={() => setModal(null)} autoFocus>Cancel</Button>
        <Button variant="danger" icon="trash" onClick={() => moveToTrash(modal.items)}>Move to Trash</Button>
      </>}>
      <p>This action uses sample data in the preview.</p>
      <ul className="modal-items">
        {modal.items.map((item) => <li key={item.id}>
          <span>
            <strong>{item.name}</strong>
            <span className="path-label" title={item.location}>{item.location}</span>
          </span>
          <span>{sizeLabel(item.bytes)}</span>
        </li>)}
      </ul>
    </Modal>}
  </div>;
}
