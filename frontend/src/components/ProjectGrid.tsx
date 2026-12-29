import { useEffect, useRef, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { useAuth } from '../hooks/useAuth';
import { useCovers, type BlueprintList } from '../hooks/useBlueprints';
import type { ListScope } from '../lib/api';
import { messageOf } from '../lib/request';
import type { AppCover as Cover, BlueprintListItem } from '../lib/types';
import { countLabel, timeAgo } from '../lib/utils';
import { AppCover } from './AppCover';
import { Button } from './ui/Button';
import { Globe, Lock } from './ui/icons';

/** What a project consists of: "6 screens, 8 tables, medium complexity". */
function sizeOf({ screensCount, schemaCount, complexity }: BlueprintListItem): string {
  return [
    screensCount ? countLabel(screensCount, 'screen') : '',
    schemaCount ? countLabel(schemaCount, 'table') : '',
    complexity ? `${complexity.toLowerCase()} complexity` : '',
  ].filter(Boolean).join(', ');
}

interface ProjectCardProps {
  item: BlueprintListItem;
  cover?: Cover | null;
  to: string;
  isOwn: boolean;
  canTry: boolean;
}

/** The whole card opens the project. */
function ProjectCard({ item, cover, to, isOwn, canTry }: ProjectCardProps) {
  const name = item.appName || 'Untitled project';
  const created = timeAgo(item.createdAt);
  return (
    <article className="project-card">
      <AppCover name={name} cover={cover} />
      <div className="project-card__head">
        <h2><Link to={to}>{name}</Link></h2>
        {canTry && (
          <a className="ui-button ui-button--secondary ui-button--sm" href={`/preview/${item.id}`} target="_blank" rel="noopener" aria-label={`Try the app ${name}`}>
            Try the app
          </a>
        )}
      </div>
      <p className="project-card__about">{item.description || item.idea}</p>
      <p className="project-card__facts">{sizeOf(item)}</p>
      <p className="project-card__facts">
        {created && <time dateTime={item.createdAt}>Created {created}</time>}
        {/* Only for one's own: all others in a list are public. */}
        {isOwn && <span>{item.isPublic ? <Globe size={14} aria-hidden /> : <Lock size={14} aria-hidden />}{item.isPublic ? 'Public' : 'Private'}</span>}
      </p>
    </article>
  );
}

/** The end of a list that goes on. Loads more as it comes near. */
export function MoreProjects({ list: { isFetching, isError, loadMore } }: { list: BlueprintList }) {
  const reach = useRef<HTMLElement>(null);
  useEffect(() => {
    if (isFetching || isError || !reach.current) return;
    // Every page moves the end away, so where it is now has to be seen anew after each of them.
    const watch = new IntersectionObserver(([end]) => { if (end.isIntersecting) loadMore(); });
    watch.observe(reach.current);
    return () => watch.disconnect();
  }, [isFetching, isError, loadMore]);
  return (
    <div className="more-projects">
      <i ref={reach} aria-hidden />
      {isError ? <Button onClick={loadMore}>Show more projects</Button> : <p role="status">Loading more projects…</p>}
    </div>
  );
}

interface ProjectGridProps {
  scope: ListScope;
  list: BlueprintList;
  /** Those of the list that match a search. */
  items?: BlueprintListItem[];
  /** Where a card leads. */
  linkTo: (id: string) => string;
  /** Offers a way straight into the app. */
  canTry?: boolean;
  /** What there is to say without any project. */
  children: ReactNode;
}

/** The cards of a list, or their shapes until the projects are here. */
export function ProjectGrid({ scope, list, items = list.items, linkTo, canTry = false, children }: ProjectGridProps) {
  const { sessionError, retrySession } = useAuth();
  const { covers, isFetching } = useCovers(scope, list.pages);
  // Nobody's own projects can be asked for as long as the server does not say who is signed in.
  const isWaiting = scope === 'mine' && Boolean(sessionError);
  if ((list.isError && !list.pages) || isWaiting) {
    return (
      <div className="gallery-empty" role="alert">
        <h2>Couldn’t load projects</h2>
        <p>{isWaiting ? sessionError : messageOf(list.error)}</p>
        <Button onClick={isWaiting ? retrySession : () => void list.refetch()}>Try again</Button>
      </div>
    );
  }
  if (list.isPending) {
    return (
      <div className="project-grid" role="status" aria-label="Loading projects">
        {Array.from({ length: 6 }, (_, index) => (
          <div className="project-card" key={index} aria-hidden>
            <div className="app-cover" />
            <div className="project-card__head"><div className="skeleton h-5 w-1/2 rounded" /></div>
            <div className="skeleton h-4 w-full rounded" />
            <div className="skeleton mt-2 h-4 w-2/3 rounded" />
          </div>
        ))}
      </div>
    );
  }
  if (!items.length && !list.hasMore) return <div className="gallery-empty">{children}</div>;
  // The picture of a new project comes with the next answer.
  const missing = isFetching ? undefined : null;
  return (
    <>
      <div className="project-grid">
        {items.map((item) => (
          <ProjectCard key={item.id} item={item} cover={covers[item.id] ?? missing} to={linkTo(item.id)} isOwn={scope === 'mine'} canTry={canTry} />
        ))}
      </div>
      {list.hasMore && <MoreProjects list={list} />}
    </>
  );
}
