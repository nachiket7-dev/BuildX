import type { ReactNode } from 'react';

/** Something to know about the app in the preview, with what can be done about it. */
export function PreviewNotice({ text, children }: { text: string; children: ReactNode }) {
  return (
    <div role="status" className="preview-notice">
      <p>{text}</p>
      <span>{children}</span>
    </div>
  );
}
