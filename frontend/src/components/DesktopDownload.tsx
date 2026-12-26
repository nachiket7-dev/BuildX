import { lazy, useState } from 'react';
import { Download } from './ui/icons';
import { Button } from './ui/Button';
import { MountOnOpen } from './ui/MountOnOpen';
import { isDesktopApp } from '../lib/platform';

const loadModal = () => import('./DesktopDownloadModal');
const DesktopDownloadModal = lazy(() => loadModal().then((m) => ({ default: m.DesktopDownloadModal })));
const preloadModal = () => void loadModal().catch(() => {});

export function DesktopDownload() {
  // Do not mount the button, dialog or release query inside the desktop app.
  return isDesktopApp() ? null : <WebDesktopDownload />;
}

function WebDesktopDownload() {
  const [open, setOpen] = useState(false);

  return <>
    <Button
      onClick={() => setOpen(true)}
      onPointerEnter={preloadModal}
      onFocus={preloadModal}
      icon={<Download size={15} />}
    >
      Download Desktop
    </Button>
    <MountOnOpen open={open}>
      <DesktopDownloadModal open={open} onClose={() => setOpen(false)} />
    </MountOnOpen>
  </>;
}
