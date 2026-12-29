import { useQuery } from "@tanstack/react-query";
import { useParams, useSearchParams } from "react-router-dom";
import { fetchPreviewSource } from "../lib/api";
import { BuildXLiveEngine } from "./preview/BuildXLiveEngine";
import { Button } from "./ui/Button";
import { Loader2 } from "./ui/icons";

/** The saved app on a page of its own, also for people who were sent a link to it. */
export default function StandalonePreview() {
  const { id = "" } = useParams();
  const token = useSearchParams()[0].get("token") ?? "";
  const { data: app, error, isFetching, refetch } = useQuery({
    queryKey: ["preview-source", id, token],
    queryFn: () => fetchPreviewSource(id, token),
    staleTime: Infinity,
  });
  const failed = !app && Boolean(error) && !isFetching;
  return (
    <main className="h-[100dvh] flex flex-col bg-surface-0 text-white">
      <header className="flex items-center justify-between gap-3 px-5 py-3 border-b border-default bg-bg-surface/95 backdrop-blur-xl shrink-0">
        <div className="flex items-center gap-2.5 min-w-0">
          <span className="w-2 h-2 rounded-full bg-emerald-400 shrink-0" aria-hidden />
          <span className="text-ui font-medium text-white truncate">
            {app ? app.appName : failed ? "Preview" : "Loading the preview…"}
          </span>
          {app && <span className="text-xs text-zinc-400 shrink-0">Preview with example data</span>}
        </div>
        <span className="hidden sm:inline-flex items-center px-2 py-0.5 rounded-md border border-default bg-surface-2 text-2xs text-zinc-400 shrink-0">
          Made with BuildX
        </span>
      </header>
      {app ? (
        <div className="flex-1 min-h-0 flex flex-col">
          <BuildXLiveEngine files={app.files} server={app.server} appName={app.appName} />
        </div>
      ) : failed ? (
        <div className="flex-1 flex items-center justify-center p-6">
          <div className="max-w-md w-full rounded-xl border border-red-500/25 bg-red-500/10 p-5 text-center space-y-3" role="alert">
            <p className="text-sm text-red-300">
              This preview could not be opened. The link may have expired. Ask the person who sent it for a new one, or try again.
            </p>
            <Button size="sm" onClick={() => void refetch()}>Reload preview</Button>
          </div>
        </div>
      ) : (
        <div className="flex-1 flex flex-col items-center justify-center gap-3 p-6 text-zinc-400 text-xs" role="status">
          <Loader2 size={22} className="text-accent-hover animate-spin" aria-hidden />
          <span>Loading the preview…</span>
        </div>
      )}
    </main>
  );
}
