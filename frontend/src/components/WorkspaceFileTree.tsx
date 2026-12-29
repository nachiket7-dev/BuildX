import React, { useState, useMemo, useCallback, useEffect } from 'react';
import {
  ChevronRight,
  Search,
  X,
  ChevronsDownUp,
  ChevronsUpDown,
  AlertCircle,
} from './ui/icons';
import { ChangeMark, type ChangeKind } from './ui/ChangeMark';
import { FileTypeIcon } from './ui/FileTypeIcon';
import { motion, AnimatePresence, useReducedMotion } from 'framer-motion';
import { fileLabel } from '../lib/filePaths';
import { timed } from '../lib/motion';
import type { VFSFile } from '../context/VFSContext';

interface WorkspaceFileTreeProps {
  files: Record<string, string> | VFSFile[];
  activeFilePath?: string | null;
  onSelectFile: (path: string) => void;
  isLoading?: boolean;
  dirtyPaths?: Record<string, boolean>;
  stagedPaths?: Record<string, ChangeKind>;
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
    return Object.keys(stagedPaths).filter((p) => p !== 'preview.html');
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

  if (isLoading) {
    return (
      <div className="flex-1 overflow-hidden p-4 space-y-4" role="status" aria-label="Loading your files">
        {[60, 35, 70, 45, 55, 40, 65, 50].map((width, index) => (
          <div key={index} className="skeleton h-3" style={{ width: `${width}%` }} />
        ))}
      </div>
    );
  }

  if (filePaths.length === 0) {
    return <p className="p-6 text-center text-ui text-zinc-400">No files yet</p>;
  }

  const renderTreeNodes = (nodes: TreeNode[]) => {
    return nodes.map((node) => {
      if (node.isFolder) {
        const isCollapsed = Boolean(collapsedFolders[node.path]);
        return (
          <div key={node.path} className="flex flex-col select-none">
            <button
              type="button"
              aria-expanded={!isCollapsed}
              onClick={() => toggleFolder(node.path)}
              className="w-full flex items-center gap-1.5 py-1.5 px-1.5 rounded-lg text-left text-zinc-300 hover:text-white hover:bg-white/[0.04] transition-colors group text-xs"
            >
              <span className={`text-zinc-400 group-hover:text-zinc-200 transition-transform duration-150 shrink-0 ${isCollapsed ? '' : 'rotate-90'}`}>
                <ChevronRight size={14} />
              </span>
              <span className="shrink-0 inline-flex items-center">
                <FileTypeIcon name={node.name} isFolder isOpen={!isCollapsed} size={16} />
              </span>
              <span className="truncate">{node.name}</span>
            </button>

            {!isCollapsed && node.children && (
              <div className="flex flex-col border-l border-white/[0.06] ml-3">
                {renderTreeNodes(node.children)}
              </div>
            )}
          </div>
        );
      }

      const isSelected = activeFilePath === node.path;
      const staged = stagedPaths?.[node.path];
      const isDirty = Boolean(dirtyPaths?.[node.path]);
      const hasError = matchesError(node.path);

      return (
        <button
          key={node.path}
          type="button"
          onClick={() => onSelectFile(node.path)}
          aria-current={isSelected || undefined}
          className={`w-full flex items-center gap-1.5 py-1.5 px-1.5 rounded-lg text-left transition-colors text-xs ${
            isSelected ? 'bg-accent-muted text-white' : 'text-zinc-300 hover:text-white hover:bg-white/[0.04]'
          }`}
          title={node.path}
        >
          {/* Folders have an arrow here. */}
          <span className="w-3.5 shrink-0" aria-hidden />
          <FileTypeIcon name={node.name} size={16} />
          <span className={`truncate flex-1 ${hasError ? 'text-red-300' : staged ? 'text-accent-text' : ''}`}>{node.name}</span>
          <span className="flex items-center gap-1 shrink-0">
            {hasError && (
              <span
                className="inline-flex items-center justify-center w-4 h-4 rounded bg-red-500/20 text-red-300 text-2xs font-bold"
                title="The preview stops with an error in this file"
                aria-label="Runtime error"
              >
                !
              </span>
            )}
            {staged && <ChangeMark kind={staged} />}
            {isDirty && (
              <span
                className="w-1.5 h-1.5 rounded-full bg-amber-400"
                title="Not saved yet"
                aria-label="Unsaved changes"
              />
            )}
          </span>
        </button>
      );
    });
  };

  return (
    <div className="flex-1 flex flex-col min-h-0 select-none">
      <div className="workspace-explorer-heading border-b border-default shrink-0 flex flex-col">
        <div className="flex items-center justify-between">
          <span className="workspace-explorer-label">Files <small>{filePaths.length}</small></span>
          <div className="flex items-center gap-1">
            <button
              type="button"
              onClick={() => setIsSearchOpen((prev) => !prev)}
              aria-label="Search files in workspace"
              aria-expanded={isSearchOpen || Boolean(searchQuery)}
              className={`workspace-explorer-tool ${isSearchOpen || searchQuery ? 'is-on' : ''}`}
              title="Search the files"
            >
              <Search size={16} />
            </button>
            <button type="button" onClick={expandAll} aria-label="Expand all folders" className="workspace-explorer-tool" title="Open all folders">
              <ChevronsUpDown size={16} />
            </button>
            <button type="button" onClick={collapseAll} aria-label="Collapse all folders" className="workspace-explorer-tool" title="Close all folders">
              <ChevronsDownUp size={16} />
            </button>
          </div>
        </div>

        <AnimatePresence>
          {(isSearchOpen || searchQuery) && (
            <motion.div
              initial={{ opacity: 0, height: 0 }}
              animate={{ opacity: 1, height: 'auto' }}
              exit={{ opacity: 0, height: 0 }}
              transition={timed(reducedMotion, 'fast')}
              className="relative overflow-hidden"
            >
              <input
                type="text"
                autoFocus
                aria-label="Filter files"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Name of a file or folder"
                className="w-full pl-3 pr-8 py-2 bg-surface-1 border border-default hover:border-strong focus:border-accent/60 focus:ring-1 focus:ring-accent/25 rounded-lg text-xs text-zinc-200 placeholder-zinc-400 focus:outline-none transition"
              />
              {searchQuery && (
                <button
                  type="button"
                  aria-label="Clear file filter"
                  onClick={() => setSearchQuery('')}
                  className="absolute right-2 top-1/2 -translate-y-1/2 text-zinc-400 hover:text-zinc-200 p-0.5 rounded"
                >
                  <X size={16} />
                </button>
              )}
            </motion.div>
          )}
        </AnimatePresence>
      </div>

      {stagedList.length > 0 && (
        <div className="workspace-tree-staged">
          <div className="workspace-tree-staged__head">Changes to review <b>{stagedList.length}</b></div>
          {stagedList.map((p) => (
            <button
              key={p}
              type="button"
              onClick={() => onSelectFile(p)}
              className={`workspace-tree-staged__item ${activeFilePath === p ? 'is-active' : ''}`}
              title={p}
            >
              <FileTypeIcon name={p} size={16} />
              <span className="truncate flex-1 text-left">{fileLabel(p)}</span>
              <ChangeMark kind={stagedPaths![p]} />
            </button>
          ))}
        </div>
      )}

      {errorPath && (
        <div className="workspace-tree-error" role="status">
          <AlertCircle size={16} aria-hidden />
          <span className="truncate">Error in {fileLabel(errorPath)}</span>
        </div>
      )}

      <div className="flex-1 overflow-y-auto custom-scrollbar p-1.5 space-y-0.5">
        {filteredPaths.length === 0 ? (
          <p className="p-6 text-center text-ui text-zinc-400">No file has this name</p>
        ) : (
          renderTreeNodes(tree)
        )}
      </div>
    </div>
  );
};
