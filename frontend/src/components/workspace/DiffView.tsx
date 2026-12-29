import { useEffect, useRef } from 'react';
import { unifiedMergeView } from '@codemirror/merge';
import { EditorState } from '@codemirror/state';
import { EditorView, lineNumbers } from '@codemirror/view';
import { useEditorLanguage } from '../../lib/editorLanguage';
import { buildxExtensions } from '../theme/buildxTheme';

interface DiffViewProps {
  path: string;
  original: string;
  modified: string;
  /** For phones, where every bit of the width counts. */
  isCompact?: boolean;
}

/** What a change does to a file, in one column. Longer stretches that stay the same are folded. */
export function DiffView({ path, original, modified, isCompact = false }: DiffViewProps) {
  const holder = useRef<HTMLDivElement>(null);
  const language = useEditorLanguage(path);

  useEffect(() => {
    const view = new EditorView({
      parent: holder.current!,
      state: EditorState.create({
        doc: modified,
        extensions: [
          isCompact ? [] : lineNumbers(),
          language,
          unifiedMergeView({
            original,
            mergeControls: false,
            gutter: !isCompact,
            // In a file that is new or goes away, every word would be marked.
            highlightChanges: Boolean(original && modified),
            collapseUnchanged: { margin: 3, minSize: 6 },
          }),
          buildxExtensions,
          EditorView.lineWrapping,
          EditorState.readOnly.of(true),
          EditorState.phrases.of({ '$ unchanged lines': 'Show $ unchanged lines' }),
          // Without this, a tap on the code brings up the keyboard of a phone.
          EditorView.editable.of(false),
          EditorView.contentAttributes.of({ tabindex: '0', 'aria-label': `Changes in ${path}` }),
        ],
      }),
    });
    return () => view.destroy();
  }, [path, original, modified, language, isCompact]);

  return <div ref={holder} className="diff-view" />;
}
