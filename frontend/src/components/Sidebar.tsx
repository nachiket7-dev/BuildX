import { useState, useRef } from 'react';
import { useNavigate, useLocation } from 'react-router-dom';
import { useQueryClient } from '@tanstack/react-query';
import { useAuth } from '../hooks/useAuth';
import { useBlueprintList, invalidateBlueprintQueries } from '../hooks/useBlueprints';
import { Button } from './ui/Button';
import { Modal } from './ui/Modal';
import { useMediaQuery } from '../hooks/useMediaQuery';
import {
  Lightbulb,
  MoreHorizontal,
  Plus,
  FileCode2,
  Pencil,
  Search,
  Trash2,
} from './ui/icons';

interface SidebarItem {
  id: string;
  idea: string;
  appName: string;
  complexity: string;
  createdAt: string;
}

interface SidebarProps {
  isOpen: boolean;
  onToggle: () => void;
}

function SidebarSkeleton() {
  return (
    <div className="sidebar-skeleton px-3 py-2 space-y-2">
      {[0, 1, 2, 3].map((i) => (
        <div key={i} className="sidebar-skeleton__row" style={{ animationDelay: `${i * 80}ms` }} />
      ))}
    </div>
  );
}

export function Sidebar({ isOpen, onToggle }: SidebarProps) {
  const desktop = useMediaQuery('(min-width: 1024px)');
  const { user, token, authReady } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const queryClient = useQueryClient();

  const { data: items = [], isLoading: loading } = useBlueprintList(
    'mine',
    Boolean(user && token && authReady)
  );
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editTitle, setEditTitle] = useState('');
  const [menuId, setMenuId] = useState<string | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [sidebarError, setSidebarError] = useState('');
  const [filterQuery, setFilterQuery] = useState('');
  const editRef = useRef<HTMLInputElement>(null);
  const renamingRef = useRef(false);
  const cancelEditRef = useRef(false);

  const currentId = location.pathname.match(/\/(?:blueprint|agent)\/([^/]+)/)?.[1] || null;

  async function handleRename(id: string) {
    if (cancelEditRef.current) {
      cancelEditRef.current = false;
      setEditingId(null);
      return;
    }
    const trimmed = editTitle.trim();
    if (!trimmed || !token) {
      setEditingId(null);
      return;
    }
    if (renamingRef.current) return;
    renamingRef.current = true;
    setSidebarError('');
    try {
      const BASE_URL = import.meta.env.VITE_API_URL ?? '';
      const res = await fetch(`${BASE_URL}/api/auth/blueprint/${id}/rename`, {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ title: trimmed }),
      });
      if (!res.ok) throw new Error('Could not rename project');
      await invalidateBlueprintQueries(queryClient);
    } catch (err) {
      setSidebarError(err instanceof Error ? err.message : 'Rename failed');
    } finally {
      renamingRef.current = false;
      setEditingId(null);
    }
  }

  async function handleDelete(id: string) {
    if (!token) return;
    setSidebarError('');
    try {
      const BASE_URL = import.meta.env.VITE_API_URL ?? '';
      const res = await fetch(`${BASE_URL}/api/auth/blueprint/${id}`, {
        method: 'DELETE',
        headers: { Authorization: `Bearer ${token}` },
      });
      if (!res.ok) throw new Error('Could not delete project');
      await invalidateBlueprintQueries(queryClient);
      if (currentId === id) navigate('/create?new=1');
    } catch (err) {
      setSidebarError(err instanceof Error ? err.message : 'Delete failed');
    } finally {
      setConfirmDeleteId(null);
      setMenuId(null);
    }
  }

  function startEditing(item: SidebarItem) {
    cancelEditRef.current = false;
    setEditingId(item.id);
    setEditTitle(item.appName || item.idea);
    setMenuId(null);
    setConfirmDeleteId(null);
    setTimeout(() => editRef.current?.focus(), 50);
  }

  function groupByDate(items: SidebarItem[]): { label: string; items: SidebarItem[] }[] {
    const now = new Date();
    const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
    const yesterday = new Date(today.getTime() - 86400000);
    const lastWeek = new Date(today.getTime() - 7 * 86400000);

    const groups: { label: string; items: SidebarItem[] }[] = [
      { label: 'Today', items: [] },
      { label: 'Yesterday', items: [] },
      { label: 'Last 7 Days', items: [] },
      { label: 'Older', items: [] },
    ];

    items.forEach((item) => {
      const timestamp = /(?:Z|[+-]\d{2}:?\d{2})$/i.test(item.createdAt)
        ? item.createdAt
        : `${item.createdAt}Z`;
      const date = new Date(timestamp);
      if (date >= today) groups[0].items.push(item);
      else if (date >= yesterday) groups[1].items.push(item);
      else if (date >= lastWeek) groups[2].items.push(item);
      else groups[3].items.push(item);
    });

    return groups.filter((g) => g.items.length > 0);
  }

  if (!user) return null;

  const trimmedQuery = filterQuery.trim().toLowerCase();
  const visibleItems = trimmedQuery
    ? items.filter(
        (item) =>
          item.appName?.toLowerCase().includes(trimmedQuery) ||
          item.idea?.toLowerCase().includes(trimmedQuery) ||
          item.complexity?.toLowerCase().includes(trimmedQuery)
      )
    : items;

  const groups = groupByDate(visibleItems);

  const content = <>
        {/* Aurora accent edge */}
        <div className="sidebar-panel__accent" aria-hidden />

        {/* Header */}
        <div className="sidebar-panel__header">
          <div className="flex items-center justify-between mb-3">
            <span className="font-sans text-xs uppercase tracking-widest text-zinc-400">
              Your work
            </span>
            {items.length > 0 && (
              <span className="sidebar-item__meta">{items.length}</span>
            )}
          </div>

          <Button
            variant="secondary"
            className="w-full sidebar-create-action"
            onClick={() => {
              navigate('/create?new=1');
              if (window.innerWidth < 1024) onToggle();
            }}
            icon={<Plus size={15} />}
          >
            New project
          </Button>

          {items.length > 0 && (
            <div className="sidebar-search">
              <Search size={13} className="sidebar-search__icon" aria-hidden />
              <input
                id="sidebar-project-filter"
                name="projectFilter"
                type="search"
                value={filterQuery}
                onChange={(e) => setFilterQuery(e.target.value)}
                placeholder="Filter projects…"
                aria-label="Filter projects"
                className="sidebar-search__input"
              />
            </div>
          )}
        </div>

        {/* Blueprint list */}
        <div className="sidebar-panel__list flex-1 overflow-y-auto">
          {sidebarError && (
            <div role="alert" className="mx-2 mb-2 px-2.5 py-2 rounded-lg border border-red-500/25 bg-red-500/10 text-2xs text-red-300 flex items-center justify-between gap-2">
              <span className="truncate">{sidebarError}</span>
              <button type="button" onClick={() => setSidebarError('')} className="text-red-200 hover:text-white underline shrink-0">
                Dismiss
              </button>
            </div>
          )}
          {loading && items.length === 0 && <SidebarSkeleton />}

          {!loading && items.length === 0 && (
            <div className="sidebar-empty">
              <div className="sidebar-empty__icon">
                <Lightbulb size={20} />
              </div>
              <p className="font-sans text-2xs leading-relaxed tracking-tight" style={{ color: 'var(--color-text-3)' }}>
                Your blueprints will appear here
              </p>
            </div>
          )}

          {!loading && items.length > 0 && visibleItems.length === 0 && (
            <div className="sidebar-empty">
              <p className="font-sans text-2xs leading-relaxed" style={{ color: 'var(--color-text-3)' }}>
                No projects match &ldquo;{filterQuery}&rdquo;
              </p>
            </div>
          )}

          {groups.map(({ label, items: groupItems }) => {
            let flatStartIdx = 0;
            for (const g of groups) {
              if (g.label === label) break;
              flatStartIdx += g.items.length;
            }

            return (
              <div key={label} className="mb-3">
                <div className="sidebar-group-label">{label}</div>

                {groupItems.map((item, groupIdx) => {
                  const flatIdx = flatStartIdx + groupIdx;
                  const isNearBottom = visibleItems.length > 3 && flatIdx >= visibleItems.length - 2;
                  const isActive = currentId === item.id;
                  const title = item.appName || item.idea.slice(0, 40);

                  return (
                    <div key={item.id} className="group relative px-2">
                      {editingId === item.id ? (
                        <form
                          onSubmit={(e) => {
                            e.preventDefault();
                            void handleRename(item.id);
                          }}
                          className="py-0.5"
                        >
                          <input
                            ref={editRef}
                            aria-label="Rename project"
                            value={editTitle}
                            onChange={(e) => setEditTitle(e.target.value)}
                            onBlur={() => void handleRename(item.id)}
                            onKeyDown={(e) => {
                              if (e.key === 'Escape') {
                                cancelEditRef.current = true;
                                setEditingId(null);
                              }
                            }}
                            className="sidebar-rename-input font-sans text-xs"
                          />
                        </form>
                      ) : (
                        <div className={`sidebar-item-row ${isActive ? 'sidebar-item-row--active' : ''}`}>
                          <button
                            type="button"
                            onClick={() => {
                              navigate(`/blueprint/${item.id}`);
                              if (window.innerWidth < 1024) onToggle();
                              setMenuId(null);
                            }}
                            className={`sidebar-item flex-1 min-w-0 pr-8 ${isActive ? 'sidebar-item--active' : ''}`}
                          >
                            {isActive && <span className="sidebar-item__bar" aria-hidden />}
                            <FileCode2 size={14} className="sidebar-item__icon flex-shrink-0" />
                            <span className="truncate flex-1 text-left font-sans text-xs">{title}</span>
                            {item.complexity && (
                              <span className="sidebar-item__meta">{item.complexity.split(/\s+/)[0]}</span>
                            )}
                          </button>
                          <button
                            type="button"
                            className="sidebar-item__menu"
                            aria-label={`Project options for ${title}`}
                            aria-expanded={menuId === item.id}
                            aria-haspopup="menu"
                            onClick={(e) => {
                              e.stopPropagation();
                              setConfirmDeleteId(null);
                              setMenuId(menuId === item.id ? null : item.id);
                            }}
                          >
                            <MoreHorizontal size={14} />
                          </button>
                        </div>
                      )}

                      {menuId === item.id && (
                        <>
                          <div className="fixed inset-0 z-10" onClick={() => { setMenuId(null); setConfirmDeleteId(null); }} />
                          <div
                            role="menu"
                            aria-label={`Actions for ${title}`}
                            onKeyDown={(e) => {
                              if (e.key === 'Escape') {
                                setMenuId(null);
                                setConfirmDeleteId(null);
                              }
                            }}
                            className={`sidebar-context-menu ${isNearBottom ? 'sidebar-context-menu--up' : ''}`}
                          >
                            <button
                              type="button"
                              role="menuitem"
                              onClick={() => startEditing(item)}
                              className="sidebar-context-menu__item font-sans text-xs"
                            >
                              <Pencil size={13} aria-hidden />
                              Rename
                            </button>
                            {confirmDeleteId === item.id ? (
                              <button
                                type="button"
                                role="menuitem"
                                onClick={() => void handleDelete(item.id)}
                                className="sidebar-context-menu__item sidebar-context-menu__item--danger font-sans text-xs font-semibold"
                              >
                                <Trash2 size={13} aria-hidden />
                                Confirm delete?
                              </button>
                            ) : (
                              <button
                                type="button"
                                role="menuitem"
                                onClick={() => setConfirmDeleteId(item.id)}
                                className="sidebar-context-menu__item sidebar-context-menu__item--danger font-sans text-xs"
                              >
                                <Trash2 size={13} aria-hidden />
                                Delete
                              </button>
                            )}
                          </div>
                        </>
                      )}
                    </div>
                  );
                })}
              </div>
            );
          })}
        </div>

        {/* User footer */}
        <div className="sidebar-panel__footer">
          <div className="sidebar-user-avatar font-sans">{user.name.charAt(0).toUpperCase()}</div>
          <div className="flex-1 min-w-0">
            <p className="text-xs font-medium truncate font-sans" style={{ color: 'var(--color-text-1)' }}>
              {user.name}
            </p>
            <p className="font-sans text-2xs truncate tracking-tight" style={{ color: 'var(--color-text-3)' }}>
              {items.length} blueprint{items.length !== 1 ? 's' : ''}
            </p>
          </div>
        </div>
    </>;
  return desktop ? <aside className={`sidebar-panel ${isOpen ? 'sidebar-panel--open' : ''}`} aria-label="Project history" aria-hidden={!isOpen} ref={(element) => { if (element) element.inert = !isOpen; }}>{content}</aside> : <Modal isOpen={isOpen} onClose={onToggle} title="Your projects" size="sm"><div className="mobile-project-history">{content}</div></Modal>;
}
