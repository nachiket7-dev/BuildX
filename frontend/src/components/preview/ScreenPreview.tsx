import { useQuery } from '@tanstack/react-query';
import { fetchPreviewScreens } from '../../lib/api';
import { messageOf } from '../../lib/request';
import { Button } from '../ui/Button';
import { BuildXLiveEngine } from './BuildXLiveEngine';

/** A screen of the blueprint, in the app that belongs to it. */
export default function ScreenPreview({ blueprintId, screen }: { blueprintId: string; screen: string }) {
  const { data: app, error, refetch } = useQuery({
    queryKey: ['preview-screens', blueprintId],
    queryFn: () => fetchPreviewScreens(blueprintId),
    // The code can have changed since the last look. Nothing starts again if it has not.
    staleTime: 0,
    refetchOnWindowFocus: false,
  });

  if (!app) {
    return error ? (
      <div className="panel-empty space-y-3" role="alert">
        <p>{messageOf(error)}</p>
        <Button size="sm" onClick={() => void refetch()}>Try again</Button>
      </div>
    ) : <p className="panel-empty" role="status">Starting the app…</p>;
  }
  const address = app.screens[screen];
  if (!address) {
    return <p className="panel-empty">The app does not have this screen yet. Ask the agent in the workspace to build it.</p>;
  }
  return (
    <div className="h-[70dvh] flex flex-col gap-2">
      <p className="text-xs text-zinc-400">
        {app.isSaved ? 'This is the app itself, with example data.' : 'This is the app as BuildX builds it from this blueprint, with example data.'}
      </p>
      <div className="flex-1 min-h-0 rounded-xl overflow-hidden border border-default">
        <BuildXLiveEngine files={app.files} server={app.server} appName={app.appName} address={address} />
      </div>
    </div>
  );
}
