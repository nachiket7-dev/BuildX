import { useEffect, useState } from "react";
import { useParams, useSearchParams } from "react-router-dom";
import { BuildXLiveEngine } from "./preview/BuildXLiveEngine";
import { getAuthHeaders } from "../lib/api";
import { Loader2 } from "./ui/icons";

export default function StandalonePreview() {
  const { id } = useParams();
  const [params] = useSearchParams();
  const token = params.get("token") || "";
  const [snapshot, setSnapshot] = useState<{
    appName: string;
    files: Record<string, string>;
    revision: string;
  } | null>(null);
  const [error, setError] = useState("");
  const [reloadNonce, setReloadNonce] = useState(0);
  useEffect(() => {
    setError("");
    const controller = new AbortController();
    void fetch(
      `${import.meta.env.VITE_API_URL ?? ""}/api/blueprint/${id}/preview/source?token=${encodeURIComponent(token)}`,
      { headers: getAuthHeaders(), signal: controller.signal },
    )
      .then(async (response) => {
        if (!response.ok)
          throw new Error("Preview unavailable or link expired");
        return response.json();
      })
      .then(setSnapshot)
      .catch((err) => {
        if (!controller.signal.aborted) setError(err.message);
      });
    return () => controller.abort();
  }, [id, token, reloadNonce]);
  return (
    <main className="h-[100dvh] flex flex-col bg-surface-0 text-white">
      <header className="flex items-center justify-between gap-3 px-5 py-3 border-b border-default bg-bg-surface/95 backdrop-blur-xl shrink-0">
        <div className="flex items-center gap-2.5 min-w-0">
          <span className="w-2 h-2 rounded-full bg-emerald-400 shrink-0" aria-hidden />
          <span className="font-mono text-xs text-zinc-200 truncate">
            {snapshot
              ? `${snapshot.appName} · Saved frontend preview · ${snapshot.revision.slice(0, 8)}`
              : "Loading saved preview…"}
          </span>
        </div>
        <span className="hidden sm:inline-flex items-center px-2 py-0.5 rounded-md border border-default bg-surface-2 text-[10.5px] font-mono text-zinc-400 shrink-0">
          BuildX Preview
        </span>
      </header>
      {error ? (
        <div className="flex-1 flex items-center justify-center p-6">
          <div className="max-w-md w-full rounded-xl border border-red-500/25 bg-red-500/10 p-5 text-center space-y-3" role="alert">
            <p className="text-sm text-red-300 font-sans">{error}</p>
            <button
              type="button"
              onClick={() => setReloadNonce((n) => n + 1)}
              className="ui-button ui-button--secondary ui-button--sm"
            >
              Reload preview
            </button>
          </div>
        </div>
      ) : snapshot ? (
        <div className="flex-1 min-h-0 flex flex-col">
          <BuildXLiveEngine files={snapshot.files} appName={snapshot.appName} />
        </div>
      ) : (
        <div className="flex-1 flex flex-col items-center justify-center gap-3 p-6 text-zinc-400 font-sans text-xs" role="status">
          <Loader2 size={22} className="text-accent-hover animate-spin" aria-hidden />
          <span>Loading saved preview…</span>
        </div>
      )}
    </main>
  );
}
