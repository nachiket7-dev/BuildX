import {
  copyFileSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { generateManifest } from "material-icon-theme";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const req = createRequire(import.meta.url);
const pkgDir = path.dirname(req.resolve("material-icon-theme/package.json"));
const srcIconsDir = path.join(pkgDir, "icons");
const outIconsDir = path.join(root, "public", "material-icons");
const outMapPath = path.join(root, "src", "lib", "materialIconMap.ts");

const manifest = generateManifest();
const defs = manifest.iconDefinitions || {};

const normalizeMap = (source = {}) => {
  const out = {};
  for (const key of Object.keys(source).sort()) {
    const val = source[key];
    if (!val || !defs[val]) continue;
    const lower = key.toLowerCase();
    if (!(lower in out)) out[lower] = val;
    if (key !== lower) out[key] = val;
  }
  return out;
};

const aliases = {};
const expandedFolders = {};
const neededSvgFiles = new Set();

for (const [defKey, defVal] of Object.entries(defs)) {
  if (!defVal?.iconPath) continue;
  const svgFile = path.basename(defVal.iconPath);
  neededSvgFiles.add(svgFile);
  const stem = svgFile.replace(/\.svg$/i, "");
  if (stem !== defKey) {
    aliases[defKey] = stem;
  }
}

const folderNames = normalizeMap(manifest.folderNames);
for (const [key, openIcon] of Object.entries(manifest.folderNamesExpanded || {})) {
  if (!openIcon || !defs[openIcon]) continue;
  const closedIcon = folderNames[key.toLowerCase()] || folderNames[key];
  if (openIcon !== `${closedIcon}-open`) {
    expandedFolders[key.toLowerCase()] = openIcon;
  }
}

mkdirSync(outIconsDir, { recursive: true });

// Remove stale files no longer referenced by manifest
for (const entry of readdirSync(outIconsDir)) {
  if (!neededSvgFiles.has(entry)) {
    rmSync(path.join(outIconsDir, entry), { force: true });
  }
}

let copiedCount = 0;
for (const svgFile of neededSvgFiles) {
  const srcPath = path.join(srcIconsDir, svgFile);
  if (!existsSync(srcPath)) continue;
  const dstPath = path.join(outIconsDir, svgFile);
  let needsCopy = !existsSync(dstPath);
  if (!needsCopy) {
    const srcStat = statSync(srcPath);
    const dstStat = statSync(dstPath);
    if (srcStat.size !== dstStat.size) {
      needsCopy = true;
    }
  }
  if (needsCopy) {
    copyFileSync(srcPath, dstPath);
    copiedCount++;
  }
}

const payload = {
  defaultFile: manifest.file || "file",
  defaultFolder: manifest.folder || "folder",
  defaultFolderExpanded: manifest.folderExpanded || "folder-open",
  validDefs: Object.keys(defs).sort(),
  fileNames: normalizeMap(manifest.fileNames),
  fileExtensions: normalizeMap(manifest.fileExtensions),
  folderNames,
  folderOpenDiff: expandedFolders,
  aliases,
};

const nextSource = `// Auto-generated from material-icon-theme by scripts/sync-material-icons.mjs. Do not edit manually.
export interface MaterialIconData {
  defaultFile: string;
  defaultFolder: string;
  defaultFolderExpanded: string;
  validDefs: readonly string[];
  fileNames: Record<string, string>;
  fileExtensions: Record<string, string>;
  folderNames: Record<string, string>;
  folderOpenDiff: Record<string, string>;
  aliases: Record<string, string>;
}

export const MATERIAL_ICON_DATA: MaterialIconData = ${JSON.stringify(payload, null, 2)};
`;

const prevSource = existsSync(outMapPath) ? readFileSync(outMapPath, "utf8") : "";
if (prevSource !== nextSource) {
  writeFileSync(outMapPath, nextSource, "utf8");
}

console.log(
  `[sync-material-icons] Synced ${neededSvgFiles.size} SVGs (${copiedCount} copied) and wrote ${path.relative(root, outMapPath)}.`,
);
