import { useEffect, useRef, useState } from 'react';
import type { CleanupItem, GroveApi, Report, ScanScope, TrashOutcome } from '../model.ts';
import { demoFolders, type DemoApi, type DemoFolder } from './demo.ts';
import { Button, EmptyState, Icon, Modal, PageHeader, quantity, sizeLabel } from './kit.tsx';
import { Overview, tools, type View } from './Overview.tsx';
import { AppList, AppReview, CleanupNotice, FileResults, FolderScope, ScanButton, viewCopy } from './Results.tsx';

type Activity = 'scan' | 'folder' | 'trash' | 'reveal' | 'load';
type Notice = { text: string; warning?: boolean } | { outcomes: TrashOutcome[] };
type OpenModal = { kind: 'folder' } | { kind: 'trash'; items: CleanupItem[] };

const navigation = [{ view: 'overview', title: 'Overview', icon: 'overview' } as const, ...tools];

function niceError(error: unknown): string {
  return error instanceof Error
    ? error.message.replace(/^Error invoking remote method '[^']+': Error: /, '')
    : 'The operation could not be completed. Try again.';
}

export function App({ api, demo }: { api: GroveApi; demo: DemoApi | null }) {
  const content = useRef<HTMLElement>(null);
  const pending = useRef(false);
  const [report, setReport] = useState<Report | null>(null);
  const [view, setView] = useState<View>('overview');
  const [appId, setAppId] = useState<string | null>(null);
  const [selected, setSelected] = useState(new Set<string>());
  const [activity, setActivity] = useState<Activity | null>('load');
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
      setNotice({ text: niceError(error), warning: true });
    } finally {
      setActivity(null);
      pending.current = false;
    }
  }

  function scan(scope: ScanScope): void {
    void perform('scan', async () => {
      setReport(await api.scan(scope));
      setSelected(new Set());
      setAppId(null);
    });
  }

  function chooseFolder(): void {
    if (demo) {
      setModal({ kind: 'folder' });
    } else {
      void perform('folder', async () => {
        const next = await api.chooseFolder();
        if (next.large?.scannedAt !== report?.large?.scannedAt) setSelected(new Set());
        setReport(next);
      });
    }
  }

  function pickDemoFolder(folder: DemoFolder): void {
    if (!demo) return;
    setModal(null);
    void perform('folder', async () => {
      setReport(await demo.selectDemoFolder(folder));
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
    if (view === 'overview') {
      return <>
        {message}
        <Overview report={report} demo={demo !== null} scanning={scanning} busy={busy}
          onScan={() => scan('all')} onNavigate={navigate} />
      </>;
    }
    if (view === 'apps' && reviewed) {
      return <AppReview entry={reviewed} controls={controls} onBack={() => navigate('apps')} notice={message} />;
    }
    return <>
      <PageHeader title={viewCopy[view].title} description={viewCopy[view].description}
        action={report[view] && <ScanButton running={scanning} disabled={busy} onScan={() => scan(view)} />} />
      {message}
      {view === 'large' && <FolderScope folder={report.largeFolder} disabled={busy} onChoose={chooseFolder} />}
      {view === 'apps'
        ? <AppList section={report.apps} scanning={scanning} disabled={busy} onScan={() => scan('apps')}
            onReview={(entry) => review(entry.bundle.id)} />
        : <FileResults key={view} view={view} section={report[view]} scanning={scanning} onScan={() => scan(view)}
            controls={controls} />}
    </>;
  }

  return <div className={`shell ${demo ? 'shell--preview' : 'shell--desktop'}`}>
    <aside className="sidebar" aria-label="Tidy Grove">
      <div className="window-drag" aria-hidden="true" />
      <div className="brand">
        <span className="brand-mark"><Icon name="plant" /></span>
        <strong>Tidy Grove</strong>
      </div>
      <nav className="navigation" aria-label="Cleanup tools">
        {navigation.map(({ view: slug, title, icon }) => <button type="button" className="nav-button"
          aria-current={slug === view ? 'page' : undefined} aria-label={title}
          title={title} disabled={busy} key={slug} onClick={() => navigate(slug)}>
          <Icon name={icon} /><span>{title}</span>
        </button>)}
      </nav>
      <footer className="sidebar-footer">
        <span className="privacy-icon"><Icon name="shield" /></span>
        <div>
          <strong>On-device only</strong>
          {demo && <span>Sample data in preview</span>}
        </div>
      </footer>
    </aside>
    <main className="main-pane" ref={content} aria-busy={busy}>
      <div className="page">{currentPage()}</div>
    </main>
    <div className="sr-only" aria-live="polite">
      {scanning ? 'Scanning files.' : activity === 'trash' ? 'Preparing to move selected items to the Trash.' : ''}
    </div>
    {modal?.kind === 'folder' && <Modal title="Choose a preview folder" onClose={() => setModal(null)}>
      <div className="modal-folders">
        {demoFolders.map((folder) => <button type="button" key={folder} onClick={() => pickDemoFolder(folder)}>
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
