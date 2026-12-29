import { useEffect, useState } from 'react';
import { keepDraft, readDraft } from '../lib/drafts';
import { useEventCallback } from './useEventCallback';

/** A text field whose text is still there after leaving the page, for each name one of its own. */
export function useDraft(name: string) {
  const [text, setText] = useState(() => readDraft<string>(name, ''));
  const keep = useEventCallback((latest: string) => keepDraft(name, latest));
  useEffect(() => keep(text), [text, keep]);
  useEffect(() => setText(readDraft(name, '')), [name]);
  return [text, setText] as const;
}
