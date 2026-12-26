import React, { useState, useEffect, useRef, useMemo, useCallback } from 'react';
import { Modal } from './ui/Modal';
import { Kbd } from './ui/Kbd';
import { FileTypeIcon } from './ui/FileTypeIcon';
import {
  Search,
  FileCode,
  Sparkles,
  Zap,
  Eye,
  Download,
  GitBranch,
  Cpu,
  Palette,
  CornerDownLeft,
  ChevronUp,
  ChevronDown,
} from './ui/icons';

// ─── Types ────────────────────────────────────────────────────────────────────

export type PaletteAction =
  | { type: 'file'; path: string }
  | { type: 'action'; id: string }
  | { type: 'model'; modelKey: string }
  | { type: 'prompt'; prompt: string };

interface CommandItem {
  id: string;
  label: string;
  description?: string;
  category: 'file' | 'action' | 'model' | 'prompt';
  icon: React.ReactNode;
  action: PaletteAction;
  keywords?: string[];
}

interface CommandPaletteProps {
  isOpen: boolean;
  onClose: () => void;
  onAction: (action: PaletteAction) => void;
  /** VFS file paths available in the current workspace */
  filePaths?: string[];
  /** Name of the active workspace */
  appName?: string;
  /** Whether the agent is currently running */
  isAgentBusy?: boolean;
  scope?: 'global' | 'agent';
  canExport?: boolean;
}

// ─── Fuzzy Match Utility ──────────────────────────────────────────────────────

function fuzzyMatch(query: string, text: string): { match: boolean; score: number } {
  const q = query.toLowerCase();
  const t = text.toLowerCase();

  if (!q) return { match: true, score: 0 };
  if (t.includes(q)) return { match: true, score: 100 - t.indexOf(q) };

  let qIdx = 0;
  let score = 0;
  let lastMatchIdx = -1;

  for (let i = 0; i < t.length && qIdx < q.length; i++) {
    if (t[i] === q[qIdx]) {
      score += 10;
      // Bonus for consecutive matches
      if (lastMatchIdx === i - 1) score += 5;
      // Bonus for word boundary match
      if (i === 0 || t[i - 1] === '/' || t[i - 1] === '.' || t[i - 1] === '-' || t[i - 1] === ' ') score += 8;
      lastMatchIdx = i;
      qIdx++;
    }
  }

  return { match: qIdx === q.length, score };
}

// ─── File Icon Helper ─────────────────────────────────────────────────────────

export function getCommandPaletteFileIcon(path: string) {
  return <FileTypeIcon name={path} size={15} />;
}

// ─── Static Action Items ──────────────────────────────────────────────────────

import { AVAILABLE_MODELS, MODEL_PROVIDER_LABELS } from '../hooks/useModel';

const AGENT_ACTIONS: CommandItem[] = [
  {
    id: 'enhance-ui',
    label: 'Enhance UI & Layout Hierarchy',
    description: 'Refine visual hierarchy, spacing, contrast, and responsive polish',
    category: 'action',
    icon: <Sparkles size={14} className="text-purple-400" />,
    action: { type: 'action', id: 'enhance-ui' },
    keywords: ['enhance', 'ui', 'upgrade', 'layout', 'design', 'polish'],
  },
  {
    id: 'toggle-preview',
    label: 'Toggle Live Preview',
    description: 'Switch between Code Editor and Live Preview',
    category: 'action',
    icon: <Eye size={14} className="text-cyan-400" />,
    action: { type: 'action', id: 'toggle-preview' },
    keywords: ['preview', 'toggle', 'view', 'live'],
  },
  {
    id: 'run-autofix',
    label: 'Run Auto-Fix QA Pipeline',
    description: 'Launch autonomous self-healing agent on errors',
    category: 'action',
    icon: <Zap size={14} className="text-amber-400" />,
    action: { type: 'action', id: 'run-autofix' },
    keywords: ['fix', 'auto', 'qa', 'heal', 'error', 'debug'],
  },
  {
    id: 'deploy-github',
    label: 'Deploy to GitHub',
    description: 'Push workspace to a GitHub repository',
    category: 'action',
    icon: <GitBranch size={14} className="text-green-400" />,
    action: { type: 'action', id: 'deploy-github' },
    keywords: ['deploy', 'github', 'push', 'export', 'repo'],
  },
  {
    id: 'export-zip',
    label: 'Export as ZIP Archive',
    description: 'Download the scaffold as a ZIP file',
    category: 'action',
    icon: <Download size={14} className="text-sky-400" />,
    action: { type: 'action', id: 'export-zip' },
    keywords: ['export', 'zip', 'download', 'scaffold'],
  },
];

const GLOBAL_ACTIONS: CommandItem[] = [
  { id: 'open-studio', label: 'Open Studio', category: 'action', icon: <Sparkles size={14} />, action: { type: 'action', id: 'open-studio' }, keywords: ['new', 'project', 'blueprint'] },
  { id: 'open-gallery', label: 'Open Gallery', category: 'action', icon: <Palette size={14} />, action: { type: 'action', id: 'open-gallery' }, keywords: ['projects', 'browse'] },
  { id: 'open-workspace', label: 'Open Workspace', category: 'action', icon: <FileCode size={14} />, action: { type: 'action', id: 'open-workspace' }, keywords: ['agent', 'code'] },
];

export const MODEL_ITEMS: CommandItem[] = AVAILABLE_MODELS.map((m) => ({
  id: `model-${m.id}`,
  label: `Switch to ${m.label}`,
  description: m.provider === 'auto'
    ? 'Use the configured task-based stage route'
    : `${MODEL_PROVIDER_LABELS[m.provider] || m.provider} (${m.badge})`,
  category: 'model' as const,
  icon: <Cpu size={14} className="text-blue-400" />,
  action: { type: 'model', modelKey: m.id } as const,
  keywords: [m.id, m.label.toLowerCase(), m.provider],
}));

export function getCommandPaletteCatalog({
  scope,
  actions,
  fileItems,
}: {
  scope: 'global' | 'agent';
  actions: CommandItem[];
  fileItems: CommandItem[];
}): CommandItem[] {
  return scope === 'agent'
    ? [...fileItems, ...actions, ...MODEL_ITEMS, ...QUICK_PROMPTS]
    : [...actions, ...MODEL_ITEMS];
}

const QUICK_PROMPTS: CommandItem[] = [
  {
    id: 'prompt-add-auth',
    label: 'Add authentication guard',
    description: 'Wrap routes with auth middleware and login redirect',
    category: 'prompt',
    icon: <Sparkles size={14} className="text-amber-400" />,
    action: { type: 'prompt', prompt: 'Add authentication guard to all protected routes with login redirect' },
    keywords: ['auth', 'guard', 'login', 'protect'],
  },
  {
    id: 'prompt-dark-mode',
    label: 'Add dark mode toggle',
    description: 'Implement system-aware dark/light theme switcher',
    category: 'prompt',
    icon: <Sparkles size={14} className="text-purple-400" />,
    action: { type: 'prompt', prompt: 'Add a dark mode toggle with system preference detection and smooth transition' },
    keywords: ['dark', 'mode', 'theme', 'toggle', 'light'],
  },
  {
    id: 'prompt-responsive',
    label: 'Make responsive for mobile',
    description: 'Add mobile breakpoints and hamburger menu',
    category: 'prompt',
    icon: <Sparkles size={14} className="text-emerald-400" />,
    keywords: ['responsive', 'mobile', 'breakpoint', 'hamburger'],
    action: { type: 'prompt', prompt: 'Make the UI fully responsive with mobile breakpoints, collapsible sidebar, and hamburger menu' },
  },
  {
    id: 'prompt-loading',
    label: 'Add loading skeletons',
    description: 'Replace spinners with shimmer skeleton placeholders',
    category: 'prompt',
    icon: <Sparkles size={14} className="text-cyan-400" />,
    action: { type: 'prompt', prompt: 'Replace loading spinners with animated shimmer skeleton placeholders for all data-fetching components' },
    keywords: ['loading', 'skeleton', 'shimmer', 'placeholder'],
  },
];

// ─── Category Labels ──────────────────────────────────────────────────────────

const CATEGORY_LABELS: Record<string, string> = {
  file: 'FILES',
  action: 'ACTIONS',
  model: 'MODELS',
  prompt: 'QUICK PROMPTS',
};

const CATEGORY_ORDER: string[] = ['file', 'action', 'model', 'prompt'];

// ─── Main Component ───────────────────────────────────────────────────────────

export function CommandPalette({
  isOpen,
  onClose,
  onAction,
  filePaths = [],
  appName,
  isAgentBusy = false,
  scope = 'agent',
  canExport = false,
}: CommandPaletteProps) {
  const [query, setQuery] = useState('');
  const [selectedIndex, setSelectedIndex] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLDivElement>(null);

  // Build file items from VFS paths
  const fileItems = useMemo<CommandItem[]>(
    () =>
      filePaths
        .filter((p) => p !== 'preview.html')
        .map((path) => ({
          id: `file-${path}`,
          label: path.split('/').pop() || path,
          description: path,
          category: 'file' as const,
          icon: getCommandPaletteFileIcon(path),
          action: { type: 'file' as const, path },
          keywords: path.split(/[/.\-_]/).filter(Boolean),
        })),
    [filePaths]
  );

  // Merge all items
  const actions = useMemo(() => scope === 'agent' ? AGENT_ACTIONS : [
    ...GLOBAL_ACTIONS,
    ...(canExport ? AGENT_ACTIONS.filter(item => item.id === 'deploy-github' || item.id === 'export-zip') : []),
  ], [scope, canExport]);
  const allItems = useMemo(
    () => getCommandPaletteCatalog({ scope, actions, fileItems }),
    [scope, fileItems, actions],
  );

  // Filter & sort by fuzzy score
  const filteredItems = useMemo(() => {
    if (!query.trim()) {
      // Default: show actions first, then files, then models, then prompts
      return scope === 'agent'
        ? [...actions.slice(0, 4), ...fileItems.slice(0, 6), ...MODEL_ITEMS.slice(0, 2), ...QUICK_PROMPTS.slice(0, 2)]
        : [...actions, ...MODEL_ITEMS.slice(0, 2)];
    }

    return allItems
      .map((item) => {
        const labelMatch = fuzzyMatch(query, item.label);
        const descMatch = item.description ? fuzzyMatch(query, item.description) : { match: false, score: 0 };
        const kwMatch = (item.keywords || []).reduce(
          (best, kw) => {
            const m = fuzzyMatch(query, kw);
            return m.score > best.score ? m : best;
          },
          { match: false, score: 0 }
        );

        const bestScore = Math.max(labelMatch.score, descMatch.score, kwMatch.score);
        const isMatch = labelMatch.match || descMatch.match || kwMatch.match;

        return { item, score: bestScore, isMatch };
      })
      .filter((r) => r.isMatch)
      .sort((a, b) => b.score - a.score)
      .map((r) => r.item)
      .slice(0, 20);
  }, [query, allItems, fileItems, scope, actions]);

  // Group by category for rendering
  const groupedItems = useMemo(() => {
    const groups: Record<string, CommandItem[]> = {};
    for (const item of filteredItems) {
      if (!groups[item.category]) groups[item.category] = [];
      groups[item.category].push(item);
    }
    return CATEGORY_ORDER.filter((cat) => groups[cat]?.length).map((cat) => ({
      category: cat,
      label: CATEGORY_LABELS[cat],
      items: groups[cat],
    }));
  }, [filteredItems]);

  // Flat list for keyboard navigation
  const flatItems = useMemo(() => groupedItems.flatMap((g) => g.items), [groupedItems]);

  // Reset state on open/close
  useEffect(() => {
    if (isOpen) {
      setQuery('');
      setSelectedIndex(0);
      // Focus input after a single animation frame to let the modal mount
      requestAnimationFrame(() => {
        inputRef.current?.focus();
      });
    }
  }, [isOpen]);

  // Scroll selected item into view
  useEffect(() => {
    if (!listRef.current) return;
    const selected = listRef.current.querySelector('[data-selected="true"]');
    if (selected) {
      selected.scrollIntoView({ block: 'nearest' });
    }
  }, [selectedIndex]);

  // Clamp index when list changes
  useEffect(() => {
    setSelectedIndex((prev) => {
      if (!flatItems.length) return 0;
      const safe = Number.isNaN(prev) ? 0 : prev;
      return Math.min(safe, flatItems.length - 1);
    });
  }, [flatItems.length]);

  const handleSelect = useCallback(
    (item: CommandItem) => {
      onAction(item.action);
      onClose();
    },
    [onAction, onClose]
  );

  const handleKeyDown = useCallback(
    (e: React.KeyboardEvent) => {
      switch (e.key) {
        case 'ArrowDown':
          e.preventDefault();
          if (!flatItems.length) return;
          setSelectedIndex((prev) => ((Number.isNaN(prev) ? -1 : prev) + 1) % flatItems.length);
          break;
        case 'ArrowUp':
          e.preventDefault();
          if (!flatItems.length) return;
          setSelectedIndex((prev) => ((Number.isNaN(prev) ? 0 : prev) - 1 + flatItems.length) % flatItems.length);
          break;
        case 'Enter':
          e.preventDefault();
          if (flatItems[selectedIndex]) {
            handleSelect(flatItems[selectedIndex]);
          }
          break;
        case 'Escape':
          e.preventDefault();
          onClose();
          break;
      }
    },
    [flatItems, selectedIndex, handleSelect, onClose]
  );

  let flatIdx = 0;

  return (
    <Modal instant isOpen={isOpen} onClose={onClose} title="Quick actions" description={scope === 'agent' ? 'Search files, workspace actions, and models.' : 'Navigate BuildX and export your project.'} size="lg">
      <div className="space-y-3" onKeyDown={handleKeyDown}>
        {/* ── Search Input ────────────────────────────────────────── */}
        <div className="flex items-center gap-3 px-3.5 py-2.5 rounded-xl border border-default bg-surface-1 focus-within:border-accent/60 focus-within:ring-1 focus-within:ring-accent/25 transition-colors">
          <Search size={16} className="text-zinc-400 shrink-0" aria-hidden />
          <input
            aria-label="Search quick actions"
            role="combobox"
            aria-expanded={flatItems.length > 0}
            aria-controls="command-results"
            aria-activedescendant={flatItems[selectedIndex] ? `command-${selectedIndex}` : undefined}
            ref={inputRef}
            type="text"
            value={query}
            onChange={(e) => {
              setQuery(e.target.value);
              setSelectedIndex(0);
            }}
            placeholder={appName ? `Search ${appName} workspace…` : 'Search files, actions, models…'}
            className="flex-1 bg-transparent text-sm text-white placeholder:text-zinc-400 outline-none focus-visible:outline-none font-sans"
            autoComplete="off"
            spellCheck={false}
          />
          <Kbd className="hidden sm:inline-flex">ESC</Kbd>
        </div>

        {/* ── Results List ────────────────────────────────────────── */}
        <div
          id="command-results"
          role="listbox"
          aria-label="Search results"
          ref={listRef}
          className="max-h-[360px] overflow-y-auto custom-scrollbar -mx-2 px-1 py-1"
        >
          {flatItems.length === 0 ? (
            <div className="px-4 py-8 text-center">
              <p className="text-sm text-zinc-300 font-sans">No results found for "{query}"</p>
              <p className="text-xs text-zinc-400 mt-1 font-sans">Try a different keyword or file name</p>
            </div>
          ) : (
            groupedItems.map((group) => (
              <div key={group.category} className="mb-1.5">
                {/* Category Header */}
                <div className="px-3 py-1.5 flex items-center gap-2">
                  <span className="text-2xs font-sans font-semibold text-zinc-400 uppercase tracking-wider">
                    {group.label}
                  </span>
                  <div className="flex-1 h-px bg-white/[0.06]" />
                </div>

                {/* Items */}
                {group.items.map((item) => {
                  const idx = flatIdx++;
                  const isSelected = idx === selectedIndex;
                  return (
                    <button
                      type="button"
                      key={item.id}
                      id={`command-${idx}`}
                      role="option"
                      aria-selected={isSelected}
                      tabIndex={-1}
                      data-selected={isSelected}
                      onClick={() => handleSelect(item)}
                      onMouseEnter={() => setSelectedIndex(idx)}
                      className={`w-full flex items-center gap-3 px-3 py-2 rounded-lg text-left transition-colors ${
                        isSelected
                          ? 'bg-accent-muted text-white'
                          : 'text-zinc-300 hover:bg-white/[0.04]'
                      }`}
                    >
                      <span
                        className={`shrink-0 p-1.5 rounded-md ${
                          isSelected ? 'bg-accent/20 text-accent-hover' : 'bg-white/[0.04]'
                        }`}
                      >
                        {item.icon}
                      </span>
                      <div className="flex-1 min-w-0">
                        <div className="text-ui font-medium truncate font-sans">
                          {item.label}
                        </div>
                        {item.description && (
                          <div className="text-2xs text-zinc-400 truncate font-sans">
                            {item.description}
                          </div>
                        )}
                      </div>
                      {isSelected && (
                        <span className="shrink-0 flex items-center gap-1 text-2xs font-mono text-accent-hover">
                          <CornerDownLeft size={10} />
                          select
                        </span>
                      )}
                    </button>
                  );
                })}
              </div>
            ))
          )}
        </div>

        {/* ── Footer Hints ────────────────────────────────────────── */}
        <div className="flex items-center justify-between pt-2.5 border-t border-default text-2xs font-mono text-zinc-400">
          <div className="flex items-center gap-3">
            <span className="flex items-center gap-1">
              <ChevronUp size={10} />
              <ChevronDown size={10} />
              navigate
            </span>
            <span className="flex items-center gap-1">
              <CornerDownLeft size={10} />
              select
            </span>
            <span className="flex items-center gap-1">
              esc close
            </span>
          </div>
          {isAgentBusy && (
            <span className="flex items-center gap-1.5 text-2xs font-mono text-amber-400">
              <span className="w-1.5 h-1.5 rounded-full bg-amber-400 animate-pulse" />
              Agent running
            </span>
          )}
        </div>
      </div>
    </Modal>
  );
}
