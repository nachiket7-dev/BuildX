import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { keepDraft, readDraft } from "../lib/drafts";
import { FileSaveQueue, type SaveState } from "../lib/fileSaveQueue";

const draftOf = (projectId: string) => `files_${projectId}`;

export function useFileSave(
  projectId: string | undefined,
  write: (id: string, path: string, content: string) => Promise<void>,
) {
  const [states, setStates] = useState<Record<string, SaveState>>({});
  const writer = useRef(write);
  writer.current = write;
  const queue = useMemo(() => {
    const files: FileSaveQueue = new FileSaveQueue(
      async (path, content) => {
        if (!projectId) throw new Error("No project selected");
        await writer.current(projectId, path, content);
      },
      (path, state) => {
        setStates((prev) => ({ ...prev, [path]: state }));
        if (projectId && (state === "error" || state === "saved")) keepDraft(draftOf(projectId), files.unsaved());
      },
    );
    return files;
  }, [projectId]);
  useEffect(() => {
    setStates({});
    const beforeUnload = (event: BeforeUnloadEvent) => {
      if (Object.keys(queue.unsaved()).length) {
        event.preventDefault();
        event.returnValue = "";
      }
    };
    window.addEventListener("beforeunload", beforeUnload);
    return () => {
      window.removeEventListener("beforeunload", beforeUnload);
      void queue.flushAll();
    };
  }, [queue]);
  /** Takes up what an earlier visit could not save, as far as the files are still there. */
  const restore = useCallback(
    (files: Record<string, string>) => {
      const kept = projectId ? readDraft<Record<string, string>>(draftOf(projectId), {}) : {};
      const edits = Object.entries(kept).filter(([path, content]) => path in files && files[path] !== content);
      for (const [path, content] of edits) queue.schedule(path, content);
      return Object.fromEntries(edits);
    },
    [projectId, queue],
  );
  return {
    states,
    restore,
    schedule: (path: string, content: string) => queue.schedule(path, content),
    retry: (path: string) => void queue.flush(path),
  };
}
