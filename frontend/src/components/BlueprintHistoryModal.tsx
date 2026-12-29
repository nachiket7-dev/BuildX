import { useEffect, useMemo, useRef, useState } from 'react';
import { Modal } from './ui/Modal';
import { Button } from './ui/Button';
import { RotateCcw } from './ui/icons';
import { DiffView } from './workspace/DiffView';
import {
  fetchBlueprintVersionDetail,
  fetchBlueprintVersions,
  restoreBlueprintVersion,
  type BlueprintVersionMeta,
} from '../lib/api';
import type { Blueprint } from '../lib/types';

interface BlueprintHistoryModalProps {
  isOpen: boolean;
  onClose: () => void;
  blueprintId: string;
  currentBlueprint: Blueprint;
  onRestored: (bp: Blueprint) => void;
}

/** The plan as text. Its SQL is left out, since it only repeats the tables. */
const formatSpecForDiff = (bp: Blueprint) => JSON.stringify({ ...bp, code: undefined }, null, 2);

const nameOf = (version: BlueprintVersionMeta) =>
  `Version ${version.versionNumber}, ${new Date(version.createdAt).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' })}`;

/** A version is what the plan was before something replaced it. */
function describeVersion({ source, summary }: BlueprintVersionMeta): string {
  if (source === 'restore') return 'The plan before you restored another version';
  if (source === 'regenerate') return 'The plan before you generated it again';
  return summary ? `The plan before you asked: ${summary}` : 'The plan before a refinement';
}

export function BlueprintHistoryModal({
  isOpen,
  onClose,
  blueprintId,
  currentBlueprint,
  onRestored,
}: BlueprintHistoryModalProps) {
  const [versions, setVersions] = useState<BlueprintVersionMeta[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [leftId, setLeftId] = useState<string>('');
  const [rightId, setRightId] = useState<string>('current');
  const [cache, setCache] = useState<Record<string, Blueprint>>({});
  const cacheRef = useRef(cache);
  cacheRef.current = cache;
  const [restoring, setRestoring] = useState(false);
  const [confirmRestore, setConfirmRestore] = useState(false);

  const loadList = async () => {
    setLoading(true);
    setError('');
    setConfirmRestore(false);
    try {
      const list = await fetchBlueprintVersions(blueprintId);
      setVersions(list);
      if (list.length > 0) {
        setLeftId((prev) => (prev && list.some((v) => v.id === prev) ? prev : list[0].id));
      } else {
        setLeftId('');
      }
      setRightId('current');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'The versions could not be loaded. Close this and try again.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    setCache({});
    setConfirmRestore(false);
  }, [blueprintId]);

  useEffect(() => {
    if (!isOpen || !blueprintId) return;
    void loadList();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isOpen, blueprintId]);

  useEffect(() => {
    if (!isOpen) return;
    const needed = [leftId, rightId].filter((id) => id && id !== 'current' && !cacheRef.current[id]);
    if (!needed.length) return;
    let active = true;
    void Promise.all(
      needed.map(async (vid) => {
        const detail = await fetchBlueprintVersionDetail(blueprintId, vid);
        return [vid, detail.blueprint] as const;
      }),
    )
      .then((entries) => {
        if (!active) return;
        setCache((prev) => ({ ...prev, ...Object.fromEntries(entries) }));
      })
      .catch((err) => {
        if (active) setError(err instanceof Error ? err.message : 'This version could not be loaded. Choose it again.');
      });
    return () => { active = false; };
  }, [isOpen, blueprintId, leftId, rightId]);

  const leftBp = leftId && leftId !== 'current' ? cache[leftId] : currentBlueprint;
  const rightBp = rightId === 'current' ? currentBlueprint : cache[rightId];

  const originalText = useMemo(() => (leftBp ? formatSpecForDiff(leftBp) : ''), [leftBp]);
  const modifiedText = useMemo(() => (rightBp ? formatSpecForDiff(rightBp) : ''), [rightBp]);

  const handleRestore = async () => {
    if (!leftId || leftId === 'current' || restoring) return;
    if (!confirmRestore) {
      setConfirmRestore(true);
      return;
    }
    setRestoring(true);
    setError('');
    try {
      const restored = await restoreBlueprintVersion(blueprintId, leftId);
      onRestored(restored);
      setConfirmRestore(false);
      await loadList();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'The version could not be restored. Try again.');
    } finally {
      setRestoring(false);
    }
  };

  const chosen = versions.find((version) => version.id === leftId);
  const choices = versions.map((version) => <option key={version.id} value={version.id}>{nameOf(version)}</option>);
  const selectClass = 'w-full px-3 py-2 rounded-lg bg-surface-2 border border-default text-ui text-zinc-100';

  return (
    <Modal
      isOpen={isOpen}
      onClose={onClose}
      title="Version history"
      description="BuildX keeps the plan as it was before each refinement. Compare two versions, or go back to one."
      size="xl"
    >
      {versions.length === 0 ? (
        !error && (
          <p className="py-4 text-ui text-zinc-400" role="status">
            {loading ? 'Loading the versions…' : 'No earlier versions yet. The first one is kept when you refine or regenerate this blueprint.'}
          </p>
        )
      ) : (
        <div className="space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-ui text-zinc-400">
            <label className="space-y-1.5">
              <span className="block">Version</span>
              <select
                value={leftId}
                onChange={(event) => {
                  setLeftId(event.target.value);
                  setConfirmRestore(false);
                }}
                className={selectClass}
              >
                {choices}
              </select>
            </label>
            <label className="space-y-1.5">
              <span className="block">Compare with</span>
              <select value={rightId} onChange={(event) => setRightId(event.target.value)} className={selectClass}>
                <option value="current">The plan as it is now</option>
                {choices}
              </select>
            </label>
          </div>

          {chosen && <p className="text-ui text-zinc-300 line-clamp-2">{describeVersion(chosen)}</p>}

          {leftBp && rightBp ? (
            originalText === modifiedText ? (
              <p className="py-6 text-center text-ui text-zinc-400">These two are the same.</p>
            ) : (
              <div className="version-diff">
                <DiffView path="blueprint.json" original={originalText} modified={modifiedText} />
              </div>
            )
          ) : (
            !error && <p className="py-6 text-center text-ui text-zinc-400" role="status">Loading the version…</p>
          )}

          <div className="flex flex-wrap items-center justify-end gap-2 pt-3 border-t border-white/10">
            {confirmRestore ? (
              <>
                <p className="mr-auto text-ui text-zinc-300">The plan as it is now stays in this list.</p>
                <Button variant="ghost" onClick={() => setConfirmRestore(false)} disabled={restoring}>Cancel</Button>
                <Button variant="primary" loading={restoring} onClick={handleRestore}>Replace the plan</Button>
              </>
            ) : (
              <>
                <Button variant="ghost" onClick={onClose}>Close</Button>
                <Button disabled={!chosen} onClick={handleRestore} icon={<RotateCcw size={16} aria-hidden />}>
                  Restore version {chosen?.versionNumber}
                </Button>
              </>
            )}
          </div>
        </div>
      )}

      {error && <p className="mt-4 text-ui text-red-300" role="alert">{error}</p>}
    </Modal>
  );
}
