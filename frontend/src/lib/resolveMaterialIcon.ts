import { MATERIAL_ICON_DATA } from './materialIconMap';

export interface ResolvedMaterialIcon {
  defKey: string;
  svgName: string;
  src: string;
}

const VALID_DEF_SET = new Set<string>(MATERIAL_ICON_DATA.validDefs);

function toResult(defKey: string): ResolvedMaterialIcon {
  const svgName = MATERIAL_ICON_DATA.aliases[defKey] ?? defKey;
  return {
    defKey,
    svgName,
    src: `/material-icons/${svgName}.svg`,
  };
}

/**
 * Resolve a file or folder path to its VS Code Material Icon Theme asset.
 */
export function resolveMaterialIcon(
  name: string,
  options: { isFolder?: boolean; isOpen?: boolean } = {},
): ResolvedMaterialIcon {
  const base = (name || '').trim().split('/').filter(Boolean).pop() || '';
  const lower = base.toLowerCase();
  const { isFolder = false, isOpen = false } = options;

  if (isFolder) {
    const baseDef =
      MATERIAL_ICON_DATA.folderNames[base] ||
      MATERIAL_ICON_DATA.folderNames[lower] ||
      MATERIAL_ICON_DATA.defaultFolder;

    if (isOpen) {
      const explicitOpen =
        MATERIAL_ICON_DATA.folderOpenDiff[base] ||
        MATERIAL_ICON_DATA.folderOpenDiff[lower];
      if (explicitOpen && VALID_DEF_SET.has(explicitOpen)) {
        return toResult(explicitOpen);
      }
      const openCandidate = `${baseDef}-open`;
      if (VALID_DEF_SET.has(openCandidate)) {
        return toResult(openCandidate);
      }
      return toResult(MATERIAL_ICON_DATA.defaultFolderExpanded);
    }

    return toResult(baseDef);
  }

  // Exact filename match first (e.g. package.json, tsconfig.json, .env, Dockerfile)
  const exactMatch =
    MATERIAL_ICON_DATA.fileNames[base] || MATERIAL_ICON_DATA.fileNames[lower];
  if (exactMatch) {
    return toResult(exactMatch);
  }

  // Fallback for env variants such as .env.staging or .env.production.local
  if (lower.startsWith('.env.') && MATERIAL_ICON_DATA.fileNames['.env']) {
    return toResult(MATERIAL_ICON_DATA.fileNames['.env']);
  }

  // Compound & simple extensions from longest suffix to shortest (e.g. test.tsx -> tsx)
  const parts = lower.split('.');
  for (let i = 1; i < parts.length; i += 1) {
    const extCandidate = parts.slice(i).join('.');
    const extMatch = MATERIAL_ICON_DATA.fileExtensions[extCandidate];
    if (extMatch) {
      return toResult(extMatch);
    }
  }

  // Handle single-segment case-sensitive or lowercased names without dots (rare)
  if (lower.includes('.')) {
    const dotLast = lower.slice(lower.lastIndexOf('.') + 1);
    const tailMatch = MATERIAL_ICON_DATA.fileExtensions[dotLast];
    if (tailMatch) return toResult(tailMatch);
  }

  return toResult(MATERIAL_ICON_DATA.defaultFile);
}
