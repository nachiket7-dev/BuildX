import type { SchemaColumn, SchemaTable } from "./types";

export interface DerivedRelation {
  fromTable: string;
  fromColumn: string;
  toTable: string;
}

export function classifyColumnRole(col: SchemaColumn): {
  isPk: boolean;
  isFk: boolean;
  isUnique: boolean;
} {
  const hay = `${col.type || ""} ${col.note || ""}`.toUpperCase();
  const colLower = col.name.toLowerCase();
  const isPk =
    hay.includes("PRIMARY KEY") ||
    /\bPK\b/.test(hay) ||
    colLower === "id" ||
    colLower === "_id";
  const isFk =
    hay.includes("FOREIGN KEY") ||
    hay.includes("REFERENCES") ||
    /\bFK\b/.test(hay) ||
    (colLower.endsWith("_id") && colLower !== "id" && colLower !== "_id");
  const isUnique = hay.includes("UNIQUE");
  return { isPk, isFk, isUnique };
}

// A badge or a link next to the column says these things already.
const SAID_ELSEWHERE =
  /\b(?:PRIMARY\s+KEY|FOREIGN\s+KEY|PK|FK|UNIQUE|NOT\s+NULL|NULL)\b|\bREFERENCES\s+[\w."]+(?:\s*\([^)]*\))?(?:\s+ON\s+(?:DELETE|UPDATE)\s+(?:CASCADE|RESTRICT|SET\s+NULL|SET\s+DEFAULT|NO\s+ACTION))*/gi;
const DEFAULT_VALUE = /\bDEFAULT\s*:?\s*('[^']*'|"[^"]*"|[\w.-]+(?:\([^)]*\))?)/i;

/** A column in words: its plain type, and what else is worth knowing about it. */
export function describeColumn(col: SchemaColumn): { type: string; facts: string[] } {
  const full = (col.type || "").trim();
  const type =
    full.match(/^[a-z_]\w*(?:\s+(?:precision|varying))?(?:\s*\([^)]*\))?(?:\s+with(?:out)?\s+time\s+zone)?(?:\[\])?/i)?.[0] || full;
  const rest = `${full.slice(type.length)}; ${col.note || ""}`;
  const byDefault = rest.match(DEFAULT_VALUE)?.[1];
  const note = rest
    .replace(DEFAULT_VALUE, "")
    .replace(SAID_ELSEWHERE, "")
    .split(";")
    .map((part) => part.replace(/^[\s,:.→>-]+|[\s,:→>-]+$/g, ""))
    .filter((part) => /\w/.test(part));
  return {
    type,
    facts: [
      ...(/\bNOT\s+NULL\b/i.test(rest) && !classifyColumnRole(col).isPk ? ["required"] : []),
      ...(byDefault ? [`default ${byDefault}`] : []),
      ...note,
    ],
  };
}

export function findTargetTableName(
  rawName: string,
  tableNames: string[],
): string | undefined {
  const clean = rawName.toLowerCase().replace(/[^a-z0-9_]/g, "");
  if (!clean) return undefined;
  return (
    tableNames.find((t) => t.toLowerCase() === clean) ||
    tableNames.find((t) => t.toLowerCase() === `${clean}s`) ||
    tableNames.find((t) => t.toLowerCase() === `${clean}es`) ||
    tableNames.find((t) => t.toLowerCase().replace(/s$/, "") === clean)
  );
}

export function deriveForeignKeys(tables: SchemaTable[]): DerivedRelation[] {
  const relations: DerivedRelation[] = [];
  const tableNames = tables.map((t) => t.table);
  const seen = new Set<string>();

  for (const table of tables) {
    for (const col of table.columns || []) {
      const noteAndType = `${col.note || ""} ${col.type || ""}`;
      let target: string | undefined;

      const refMatch = noteAndType.match(/references\s+([a-zA-Z0-9_]+)/i);
      if (refMatch) {
        target = findTargetTableName(refMatch[1], tableNames);
      } else if (
        col.name.toLowerCase().endsWith("_id") &&
        col.name.toLowerCase() !== "id"
      ) {
        const stem = col.name.replace(/_id$/i, "");
        target = findTargetTableName(stem, tableNames);
      }

      if (target && target !== table.table) {
        const key = `${table.table}.${col.name}->${target}`;
        if (!seen.has(key)) {
          seen.add(key);
          relations.push({
            fromTable: table.table,
            fromColumn: col.name,
            toTable: target,
          });
        }
      }
    }
  }

  return relations;
}
