import React, { useState, useMemo, useCallback, useEffect } from 'react';
import {
  ChevronRight,
  Search,
  X,
  ChevronsDownUp,
  ChevronsUpDown,
  Layers,
  GitCompare,
  AlertCircle,
} from './ui/icons';
import { FileTypeIcon } from './ui/FileTypeIcon';
import { motion, AnimatePresence, useReducedMotion } from 'framer-motion';
import { timed } from '../lib/motion';
import type { VFSFile } from '../context/VFSContext';

interface WorkspaceFileTreeProps {
  files: Record<string, string> | VFSFile[];
  activeFilePath?: string | null;
  onSelectFile: (path: string) => void;
  isLoading?: boolean;
  dirtyPaths?: Record<string, boolean>;
  stagedPaths?: Record<string, boolean>;
  errorPath?: string | null;
}

interface TreeNode {
  name: string;
  path: string;
  isFolder: boolean;
  children?: TreeNode[];
}

function buildFileTree(paths: string[]): TreeNode[] {
  const root: TreeNode[] = [];

  for (const path of paths) {
    const parts = path.split('/');
    let currentLevel = root;
    let currentPath = '';

    for (let i = 0; i < parts.length; i++) {
      const part = parts[i];
      if (!part) continue;
      currentPath = currentPath ? `${currentPath}/${part}` : part;
      const isLast = i === parts.length - 1;

      let existingNode = currentLevel.find((node) => node.name === part);
      if (!existingNode) {
        existingNode = {
          name: part,
          path: currentPath,
          isFolder: !isLast,
          children: isLast ? undefined : [],
        };
        currentLevel.push(existingNode);

        // Sort folders first, then alphabetical
        currentLevel.sort((a, b) => {
          if (a.isFolder && !b.isFolder) return -1;
          if (!a.isFolder && b.isFolder) return 1;
          return a.name.localeCompare(b.name);
        });
      }
      if (!isLast && existingNode.children) {
        currentLevel = existingNode.children;
      }
    }
  }

  return root;
}

export const WorkspaceFileTree: React.FC<WorkspaceFileTreeProps> = ({
  files,
  activeFilePath,
  onSelectFile,
  isLoading = false,
  dirtyPaths,
  stagedPaths,
  errorPath,
}) => {
  const reducedMotion = useReducedMotion();
  // Normalize input into an array of file paths
  const filePaths = useMemo(() => {
    const raw = Array.isArray(files)
      ? files.map((f) => f.path)
      : Object.keys(files || {});
    return raw.filter((p) => p !== 'preview.html');
  }, [files]);

  const stagedList = useMemo(() => {
    if (!stagedPaths) return [];
    return Object.keys(stagedPaths).filter((p) => stagedPaths[p] && p !== 'preview.html');
  }, [stagedPaths]);

  const matchesError = useCallback(
    (filePath: string) => {
      if (!errorPath) return false;
      const cleanErr = errorPath.replace(/^\/+/, '');
      return filePath === cleanErr || filePath.endsWith(`/${cleanErr}`);
    },
    [errorPath],
  );

  const [searchQuery, setSearchQuery] = useState('');
  const [isSearchOpen, setIsSearchOpen] = useState(false);
  const [collapsedFolders, setCollapsedFolders] = useState<Record<string, boolean>>({});

  // Filter paths by search query if present
  const filteredPaths = useMemo(() => {
    if (!searchQuery.trim()) return filePaths;
    const q = searchQuery.toLowerCase();
    return filePaths.filter((p) => p.toLowerCase().includes(q));
  }, [filePaths, searchQuery]);

  const tree = useMemo(() => {
    return buildFileTree(filteredPaths);
  }, [filteredPaths]);

  // Auto-expand folder ancestors when activeFilePath changes
  useEffect(() => {
    if (!activeFilePath) return;
    const parts = activeFilePath.split('/');
    if (parts.length <= 1) return;

    let acc = '';
    const toExpand: Record<string, boolean> = {};
    for (let i = 0; i < parts.length - 1; i++) {
      acc = acc ? `${acc}/${parts[i]}` : parts[i];
      toExpand[acc] = false; // false = expanded
    }

    setCollapsedFolders((prev) => ({
      ...prev,
      ...toExpand,
    }));
  }, [activeFilePath]);

  const toggleFolder = useCallback((folderPath: string) => {
    setCollapsedFolders((prev) => ({
      ...prev,
      [folderPath]: !prev[folderPath],
    }));
  }, []);

  const expandAll = useCallback(() => {
    setCollapsedFolders({});
  }, []);

  const collapseAll = useCallback(() => {
    const allCollapsed: Record<string, boolean> = {};
    const traverse = (nodes: TreeNode[]) => {
      for (const node of nodes) {
        if (node.isFolder) {
          allCollapsed[node.path] = true;
          if (node.children) traverse(node.children);
        }
      }
    };
    traverse(tree);
    setCollapsedFolders(allCollapsed);
  }, [tree]);

  // STATE 1: Loading Skeleton
  if (isLoading) {
    return (
      <div className="flex-1 overflow-y-auto p-3 space-y-2.5 font-mono text-xs">
        <div className="flex items-center justify-between pb-2.5 border-b border-white/[0.06]">
          <div className="flex items-center gap-2">
            <span className="w-2 h-2 rounded-full bg-indigo-400 animate-ping" />
            <span className="text-xs font-mono text-indigo-300 font-semibold tracking-wide">
              INITIALIZING VFS...
            </span>
          </div>
        </div>
        <div className="space-y-1.5 pt-1">
          {Array.from({ length: 9 }).map((_, i) => (
            <div
              key={i}
              className="flex items-center gap-2.5 px-2.5 py-1.5 rounded-lg bg-white/[0.02] border border-white/[0.03] animate-pulse"
            >
              <div className="w-3.5 h-3.5 rounded bg-white/10 shrink-0" />
              <div
                className="h-2.5 rounded bg-white/10"
                style={{ width: `${Math.floor(35 + ((i * 19) % 50))}%` }}
              />
            </div>
          ))}
        </div>
      </div>
    );
  }

  // STATE 2: Empty State
  if (filePaths.length === 0) {
    return (
      <div className="flex-1 flex flex-col items-center justify-center p-6 text-center text-zinc-500 text-xs font-mono">
        <Layers size={20} className="text-zinc-600 mb-2 stroke-[1.5]" />
        <span>No workspace files</span>
      </div>
    );
  }

  // Render tree node recursively with high-precision indentation lines
  const renderTreeNodes = (nodes: TreeNode[], depth = 0) => {
    return nodes.map((node) => {
      const indent = depth * 12;

      if (node.isFolder) {
        const isCollapsed = Boolean(collapsedFolders[node.path]);
        return (
          <div key={node.path} className="flex flex-col select-none">
            <button
              type="button"
              aria-expanded={!isCollapsed}
              onClick={() => toggleFolder(node.path)}
              style={{ paddingLeft: `${indent + 6}px` }}
              className="w-full flex items-center gap-1.5 py-1.5 pr-2 rounded-lg text-left text-zinc-300 hover:text-white hover:bg-white/[0.04] transition-colors group text-xs font-sans font-medium"
            >
              <span className={`text-zinc-400 group-hover:text-zinc-200 transition-transform duration-150 shrink-0 ${isCollapsed ? '' : 'rotate-90'}`}>
                <ChevronRight size={11} />
              </span>
              <span className="shrink-0 inline-flex items-center">
                <FileTypeIcon name={node.name} isFolder isOpen={!isCollapsed} size={15} />
              </span>
              <span className="truncate tracking-tight text-zinc-200 group-hover:text-white text-xs font-medium">
                {node.name}
              </span>
            </button>

            {!isCollapsed && node.children && (
              <div className="relative flex flex-col border-l border-white/[0.06] ml-3 my-0.5">
                {renderTreeNodes(node.children, depth + 1)}
              </div>
            )}
          </div>
        );
      }

      const isSelected = activeFilePath === node.path;
      const isStaged = Boolean(stagedPaths?.[node.path]);
      const isDirty = Boolean(dirtyPaths?.[node.path]);
      const hasError = matchesError(node.path);

      return (
        <button
          key={node.path}
          type="button"
          onClick={() => onSelectFile(node.path)}
          style={{ paddingLeft: `${indent + 6}px` }}
          className={`w-full flex items-center gap-2 py-1.5 pr-2.5 rounded-lg text-left transition-colors text-xs font-mono group relative border-l-2 ${
            isSelected
              ? 'bg-accent-muted text-white font-semibold border-accent'
              : 'border-transparent text-zinc-400 hover:text-zinc-100 hover:bg-white/[0.03]'
          }`}
          title={node.path}
        >
          <FileTypeIcon name={node.name} size={15} />
          <span
            className={`truncate flex-1 text-2xs tracking-tight ${
              hasError
                ? 'text-red-300 font-medium'
                : isStaged
                  ? 'text-indigo-200 font-medium'
                  : isSelected
                    ? 'text-white font-semibold'
                    : 'text-zinc-300 group-hover:text-white'
            }`}
          >
            {node.name}
          </span>
          <span className="flex items-center gap-1 shrink-0">
            {hasError && (
              <span
                className="inline-flex items-center justify-center w-4 h-4 rounded bg-red-500/20 text-red-400 text-2xs font-bold"
                title="Runtime error in file"
                aria-label="Runtime error"
              >
                !
              </span>
            )}
            {isStaged && (
              <span
                className="inline-flex items-center justify-center px-1 rounded bg-indigo-500/20 border border-indigo-400/35 text-indigo-300 text-2xs font-semibold"
                title="Staged AI diff ready for review"
                aria-label="Staged diff"
              >
                D
              </span>
            )}
            {isDirty && (
              <span
                className="w-1.5 h-1.5 rounded-full bg-amber-400"
                title="Unsaved local edits"
                aria-label="Unsaved changes"
              />
            )}
            {isSelected && !hasError && !isDirty && !isStaged && (
              <span className="w-1.5 h-1.5 rounded-full bg-accent shadow-[0_0_8px_rgba(124,124,244,0.8)]" aria-hidden />
            )}
          </span>
        </button>
      );
    });
  };

  return (
    <div className="flex-1 flex flex-col min-h-0 bg-surface-0 select-none">
      {/* ── Sleek Glassmorphic Explorer Header ── */}
      <div className="workspace-explorer-heading px-3 py-2.5 border-b border-white/[0.08] bg-white/[0.01] shrink-0 flex flex-col gap-2">
        <div className="flex items-center justify-between">
          <span className="workspace-explorer-label">Files</span>

          {/* Action Icons: File count, Search, Collapse/Expand */}
          <div className="flex items-center gap-1">
            <span className="text-2xs font-mono text-zinc-400 bg-white/[0.04] border border-white/[0.06] px-1.5 py-0.5 rounded-md">
              {filePaths.length}
            </span>

            <button
              type="button"
              onClick={() => setIsSearchOpen((prev) => !prev)}
              aria-label="Search files in workspace"
              aria-expanded={isSearchOpen || Boolean(searchQuery)}
              className={`p-1 rounded-md transition-colors ${
                isSearchOpen || searchQuery
                  ? 'bg-accent-muted text-accent-hover'
                  : 'text-zinc-400 hover:text-zinc-200 hover:bg-white/[0.04]'
              }`}
              title="Search files in workspace"
            >
              <Search size={12} />
            </button>

            <button
              type="button"
              onClick={expandAll}
              aria-label="Expand all folders"
              className="p-1 text-zinc-400 hover:text-zinc-200 hover:bg-white/[0.04] rounded-md transition-colors"
              title="Expand all folders"
            >
              <ChevronsUpDown size={12} />
            </button>

            <button
              type="button"
              onClick={collapseAll}
              aria-label="Collapse all folders"
              className="p-1 text-zinc-400 hover:text-zinc-200 hover:bg-white/[0.04] rounded-md transition-colors"
              title="Collapse all folders"
            >
              <ChevronsDownUp size={12} />
            </button>
          </div>
        </div>

        {/* Expandable Search Input */}
        <AnimatePresence>
          {(isSearchOpen || searchQuery) && (
            <motion.div
              initial={{ opacity: 0, height: 0 }}
              animate={{ opacity: 1, height: 'auto' }}
              exit={{ opacity: 0, height: 0 }}
              transition={timed(reducedMotion, 'fast')}
              className="relative overflow-hidden pt-0.5"
            >
              <Search size={11} className="absolute left-2.5 top-1/2 -translate-y-1/2 text-zinc-400 pointer-events-none" aria-hidden />
              <input
                type="text"
                autoFocus
                aria-label="Filter files"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Filter files..."
                className="w-full pl-7 pr-7 py-1.5 bg-surface-1 border border-default hover:border-strong focus:border-accent/60 focus:ring-1 focus:ring-accent/25 rounded-lg text-2xs font-mono text-zinc-200 placeholder-zinc-400 focus:outline-none transition"
              />
              {searchQuery && (
                <button
                  type="button"
                  aria-label="Clear file filter"
                  onClick={() => setSearchQuery('')}
                  className="absolute right-2 top-1/2 -translate-y-1/2 text-zinc-400 hover:text-zinc-200 p-0.5 rounded"
                >
                  <X size={11} />
                </button>
              )}
            </motion.div>
          )}
        </AnimatePresence>
      </div>

      {/* Pinned Staged Changes Drawer when AI diffs await review */}
      {stagedList.length > 0 && (
        <div className="workspace-tree-staged">
          <div className="workspace-tree-staged__head">
            <GitCompare size={11} aria-hidden />
            <span>Staged Changes</span>
            <b>{stagedList.length}</b>
          </div>
          {stagedList.map((p) => (
            <button
              key={p}
              type="button"
              onClick={() => onSelectFile(p)}
              className={`workspace-tree-staged__item ${activeFilePath === p ? 'is-active' : ''}`}
              title={`Review staged changes in ${p}`}
            >
              <FileTypeIcon name={p} size={13} />
              <span className="truncate flex-1 text-left">{p.split('/').pop()}</span>
              <span className="bx-diff-dot">D</span>
            </button>
          ))}
        </div>
      )}

      {errorPath && (
        <div className="workspace-tree-error" role="status">
          <AlertCircle size={12} aria-hidden />
          <span className="truncate">Error: {errorPath.split('/').pop()}</span>
        </div>
      )}

      {/* ── Hierarchical Tree View Content ── */}
      <div className="flex-1 overflow-y-auto custom-scrollbar p-1.5 space-y-0.5">
        {filteredPaths.length === 0 ? (
          <div className="text-center py-8 text-zinc-600 text-xs font-mono">
            No matching files
          </div>
        ) : (
          renderTreeNodes(tree)
        )}
      </div>
    </div>
  );
};
