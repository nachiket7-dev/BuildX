import { useEffect, useMemo, useRef, useState } from 'react';
import { EditorState } from '@codemirror/state';
import { EditorView } from '@codemirror/view';
import { json } from '@codemirror/lang-json';
import { unifiedMergeView } from '@codemirror/merge';
import { Modal } from './ui/Modal';
import { Button } from './ui/Button';
import { RotateCcw, Clock } from './ui/icons';
import { buildxEditorTheme } from './theme/buildxTheme';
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

function formatSpecForDiff(bp: Blueprint): string {
  const { code, ...rest } = bp;
  const compact = {
    ...rest,
    code: {
      frontendLength: code?.frontend?.length ?? 0,
      backendLength: code?.backend?.length ?? 0,
      sqlLength: code?.sql?.length ?? 0,
      fileCount: code?.files ? Object.keys(code.files).length : 0,
    },
  };
  return JSON.stringify(compact, null, 2);
}

const mergeDiffTheme = EditorView.theme({
  '&': { fontSize: '12px', maxHeight: '380px' },
  '.cm-scroller': { overflow: 'auto', maxHeight: '380px' },
  '.cm-insertedLine, .cm-change-b': { backgroundColor: 'rgba(16, 185, 129, 0.16)' },
  '.cm-deletedLine, .cm-change-a': { backgroundColor: 'rgba(239, 68, 68, 0.16)', textDecoration: 'line-through' },
});

function VersionDiffViewer({ originalText, modifiedText }: { originalText: string; modifiedText: string }) {
  const containerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const parent = containerRef.current;
    if (!parent) return;

    const view = new EditorView({
      state: EditorState.create({
        doc: modifiedText,
        extensions: [
          EditorView.editable.of(false),
          EditorState.readOnly.of(true),
          json(),
          buildxEditorTheme,
          mergeDiffTheme,
          unifiedMergeView({
            original: originalText,
            highlightChanges: true,
            gutter: true,
            mergeControls: false,
          }),
        ],
      }),
      parent,
    });

    return () => view.destroy();
  }, [originalText, modifiedText]);

  return <div ref={containerRef} className="rounded-xl border border-default overflow-hidden bg-zinc-950" />;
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
      setError(err instanceof Error ? err.message : 'Failed to load version history.');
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
        if (active) setError(err instanceof Error ? err.message : 'Could not load snapshot.');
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
      setError(err instanceof Error ? err.message : 'Restore failed.');
    } finally {
      setRestoring(false);
    }
  };

  return (
    <Modal
      isOpen={isOpen}
      onClose={onClose}
      title="Blueprint Version History"
      description="Compare saved snapshots from refinements or regenerations and restore any prior version."
      size="lg"
    >
      <div className="space-y-4">
        {loading && versions.length === 0 ? (
          <p className="text-xs text-zinc-400 font-mono py-4" role="status">Loading snapshots…</p>
        ) : versions.length === 0 ? (
          <p className="text-xs text-zinc-400 py-4">
            No historical snapshots recorded yet. Snapshots are created automatically whenever you refine or regenerate this blueprint.
          </p>
        ) : (
          <>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
              <label className="flex flex-col gap-1">
                <span className="text-zinc-400 font-mono">Base version (restore target)</span>
                <select
                  value={leftId}
                  onChange={(e) => {
                    setLeftId(e.target.value);
                    setConfirmRestore(false);
                  }}
                  className="px-3 py-2 rounded-lg bg-surface-2 border border-default text-zinc-100 font-mono text-xs"
                >
                  {versions.map((v) => (
                    <option key={v.id} value={v.id}>
                      v{v.versionNumber} · {v.source} · {new Date(v.createdAt).toLocaleString()}
                    </option>
                  ))}
                </select>
              </label>

              <label className="flex flex-col gap-1">
                <span className="text-zinc-400 font-mono">Compare against</span>
                <select
                  value={rightId}
                  onChange={(e) => setRightId(e.target.value)}
                  className="px-3 py-2 rounded-lg bg-surface-2 border border-default text-zinc-100 font-mono text-xs"
                >
                  <option value="current">Current live blueprint</option>
                  {versions.map((v) => (
                    <option key={v.id} value={v.id}>
                      v{v.versionNumber} · {v.source} · {new Date(v.createdAt).toLocaleString()}
                    </option>
                  ))}
                </select>
              </label>
            </div>

            {leftId && versions.find((v) => v.id === leftId)?.summary && (
              <div className="flex items-center gap-2 text-xs text-zinc-300 px-3 py-2 rounded-lg bg-surface-1 border border-default">
                <Clock size={13} className="text-indigo-300 shrink-0" aria-hidden />
                <span className="truncate">
                  {versions.find((v) => v.id === leftId)?.summary}
                </span>
              </div>
            )}

            {leftBp && rightBp ? (
              <VersionDiffViewer
                key={`diff-${leftId}-${rightId}-${originalText.length}-${modifiedText.length}`}
                originalText={originalText}
                modifiedText={modifiedText}
              />
            ) : !error ? (
              <p className="text-xs text-zinc-400 font-mono py-6 text-center">Loading snapshot diff…</p>
            ) : null}

            <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-white/10">
              <Button variant="ghost" onClick={onClose}>
                Close
              </Button>
              <div className="flex flex-wrap items-center gap-2">
                {confirmRestore && (
                  <Button variant="ghost" size="sm" onClick={() => setConfirmRestore(false)} disabled={restoring}>
                    Cancel
                  </Button>
                )}
                <Button
                  variant={confirmRestore ? 'danger' : 'primary'}
                  loading={restoring}
                  disabled={!leftId || leftId === 'current'}
                  onClick={handleRestore}
                >
                  <RotateCcw size={14} aria-hidden />
                  {confirmRestore ? (
                    `Confirm overwrite with v${versions.find((v) => v.id === leftId)?.versionNumber ?? ''}?`
                  ) : (
                    <>Restore v{versions.find((v) => v.id === leftId)?.versionNumber ?? ''}</>
                  )}
                </Button>
              </div>
            </div>
          </>
        )}

        {error && (
          <p className="text-xs text-red-300" role="alert">
            {error}
          </p>
        )}
      </div>
    </Modal>
  );
}
