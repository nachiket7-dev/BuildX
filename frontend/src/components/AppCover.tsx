import type { CSSProperties } from 'react';
import { signColor } from '../lib/signs';
import type { AppCover as Cover } from '../lib/types';
import { cn } from '../lib/utils';

interface AppCoverProps {
  name: string;
  /** Not there yet, or null if there is none. */
  cover?: Cover | null;
}

/**
 * A small drawing of the start page of an app, in the colors of the app. Nobody has to read it: the
 * card says in words what the app is.
 */
export function AppCover({ name, cover }: AppCoverProps) {
  if (!cover) return <div className="app-cover" aria-hidden>{cover === null && name.charAt(0).toUpperCase()}</div>;
  const { colours, corners, heading, menu, side, title, action, entryAction, kind, figures, lists } = cover;
  const style = {
    '--cover-canvas': `rgb(${colours.canvas})`,
    '--cover-surface': `rgb(${colours.surface})`,
    '--cover-line': `rgb(${colours.line})`,
    '--cover-ink': `rgb(${colours.ink})`,
    '--cover-muted': `rgb(${colours.muted})`,
    '--cover-accent': `rgb(${colours.accent})`,
    '--cover-tint': `rgb(${colours.accent} / 0.12)`,
    '--cover-on-accent': `rgb(${colours.onAccent})`,
    '--cover-corners': corners,
  } as CSSProperties;

  return (
    <div className={cn('app-cover is-drawn', side && 'has-side-menu')} style={style} aria-hidden>
      <div className="app-cover__menu">
        <strong>{name}</strong>
        {menu.map((label, index) => <span key={index}>{label}</span>)}
      </div>
      <div className="app-cover__page">
        <div className={cn('app-cover__title', `is-${heading}`)}>
          <strong>{title}</strong>
          {action && kind !== 'fields' && <span className="app-cover__button">{action}</span>}
        </div>
        {figures && (
          <div className="app-cover__figures">
            {figures.map(({ label, count }, index) => <div key={index}>{label}<strong>{count}</strong></div>)}
          </div>
        )}
        <div className={`app-cover__lists is-${kind}`}>
          {lists.map((list, at) => (
            <div key={at}>
              {list.title && <strong>{list.title}</strong>}
              <ul>
                {list.entries.map(({ name: entry, note, sign }, index) => (
                  <li key={index}>
                    {sign && <i style={{ background: signColor(sign) }}>{sign}</i>}
                    <b>{entry}</b>
                    {note && <span>{note}</span>}
                    {entryAction && <em className="app-cover__button">{entryAction}</em>}
                  </li>
                ))}
              </ul>
              {kind === 'fields' && action && <span className="app-cover__button">{action}</span>}
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
