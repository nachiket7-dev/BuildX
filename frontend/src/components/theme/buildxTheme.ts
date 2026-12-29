import { EditorView } from '@codemirror/view';
import { HighlightStyle, syntaxHighlighting } from '@codemirror/language';
import { tags } from '@lezer/highlight';

export const buildxEditorTheme = EditorView.theme(
  {
    '&': {
      backgroundColor: '#0F0F12',
      color: '#E2E8F0',
      fontSize: '13px',
      height: '100%',
    },
    '.cm-content': {
      padding: '12px 0',
      caretColor: '#8F8FF7',
    },
    '.cm-cursor': {
      borderLeftColor: '#8F8FF7',
      borderLeftWidth: '2px',
    },
    '.cm-activeLine': {
      backgroundColor: 'rgba(255, 255, 255, 0.03)',
    },
    '.cm-activeLineGutter': {
      backgroundColor: 'transparent',
      color: '#C084FC',
    },
    '.cm-selectionBackground, &.cm-focused .cm-selectionBackground': {
      backgroundColor: 'rgba(139, 92, 246, 0.25) !important',
    },
    '.cm-gutters': {
      backgroundColor: '#0F0F12',
      color: '#78859A',
      borderRight: '1px solid rgba(255, 255, 255, 0.06)',
      paddingRight: '4px',
    },
    '.cm-lineNumbers .cm-gutterElement': {
      padding: '0 8px 0 12px',
    },
    // CodeMirror sets its own font here, so one set on the editor itself never shows.
    '.cm-scroller': {
      overflow: 'auto',
      fontFamily: 'var(--font-mono)',
    },
  },
  { dark: true }
);

export const buildxHighlightStyle = HighlightStyle.define([
  { tag: tags.keyword, color: '#EC4899', fontWeight: 'bold' },
  { tag: [tags.typeName, tags.className], color: '#38BDF8' },
  { tag: [tags.string, tags.special(tags.string)], color: '#34D399' },
  {
    tag: [tags.function(tags.propertyName), tags.function(tags.variableName)],
    color: '#8F8FF7',
  },
  { tag: [tags.propertyName, tags.variableName], color: '#E2E8F0' },
  { tag: tags.number, color: '#F59E0B' },
  { tag: tags.operator, color: '#F472B6' },
  { tag: tags.comment, color: '#78859A', fontStyle: 'italic' },
  { tag: tags.punctuation, color: '#94A3B8' },
]);

export const buildxSyntaxHighlighting = syntaxHighlighting(buildxHighlightStyle);
export const buildxExtensions = [buildxEditorTheme, buildxSyntaxHighlighting];
