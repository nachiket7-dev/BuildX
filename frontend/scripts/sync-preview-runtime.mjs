import { copyFileSync, existsSync, mkdirSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
// Resolve node_modules from the workspace root (monorepo root is two levels up from frontend/)
const workspaceRoot = path.resolve(root, "..");
const outDir = path.join(root, "public", "preview-runtime");

mkdirSync(outDir, { recursive: true });

// Direct filesystem paths — avoids package.json "exports" restrictions on UMD files
const assets = [
  {
    src: path.join(workspaceRoot, "node_modules/react/umd/react.production.min.js"),
    dest: "react.production.min.js",
  },
  {
    src: path.join(workspaceRoot, "node_modules/react-dom/umd/react-dom.production.min.js"),
    dest: "react-dom.production.min.js",
  },
  {
    src: path.join(workspaceRoot, "node_modules/typescript/lib/typescript.js"),
    dest: "typescript.js",
  },
];

let copied = 0;
for (const asset of assets) {
  const destPath = path.join(outDir, asset.dest);
  if (existsSync(asset.src)) {
    copyFileSync(asset.src, destPath);
    console.log(`[sync-preview-runtime] Copied ${path.basename(asset.src)} -> ${destPath}`);
    copied++;
  } else {
    console.warn(`[sync-preview-runtime] Source not found, skipping: ${asset.src}`);
  }
}

console.log(`[sync-preview-runtime] Synced ${copied}/${assets.length} runtime assets into public/preview-runtime/.`);
