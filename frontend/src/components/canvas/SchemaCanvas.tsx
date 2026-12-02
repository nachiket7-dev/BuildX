import { useEffect, useMemo, useRef } from "react";
import {
  ReactFlow,
  Background,
  BackgroundVariant,
  Controls,
  MiniMap,
  Handle,
  Position,
  MarkerType,
  useNodesState,
  useEdgesState,
  type Node,
  type Edge,
  type NodeProps,
} from "@xyflow/react";
import "@xyflow/react/dist/style.css";
import type { SchemaColumn, SchemaTable } from "../../lib/types";
import { classifyColumnRole, deriveForeignKeys } from "../../lib/schemaRelations";
import { Database, Key, Link2 } from "../ui/icons";

type TableNodeData = {
  table: string;
  columns: SchemaColumn[];
  isHighlighted?: boolean;
};

type SchemaFlowNode = Node<TableNodeData, "schemaTable">;

function SchemaTableNode({ data }: NodeProps<SchemaFlowNode>) {
  return (
    <div
      className={`bx-flow-table-node ${data.isHighlighted ? "is-highlighted" : ""}`}
    >
      <Handle
        id="t-left"
        type="target"
        position={Position.Left}
        className="bx-flow-handle bx-flow-handle--target"
      />
      <Handle
        id="t-top"
        type="target"
        position={Position.Top}
        className="bx-flow-handle bx-flow-handle--target"
      />
      <Handle
        id="t-bottom"
        type="target"
        position={Position.Bottom}
        className="bx-flow-handle bx-flow-handle--target"
      />
      <Handle
        id="t-right"
        type="target"
        position={Position.Right}
        className="bx-flow-handle bx-flow-handle--target"
      />
      <div className="bx-flow-table-node__head">
        <Database size={13} aria-hidden />
        <strong>{data.table}</strong>
        <span>{data.columns.length}</span>
      </div>
      <div className="bx-flow-table-node__cols">
        {data.columns.slice(0, 9).map((col) => {
          const { isPk, isFk, isUnique } = classifyColumnRole(col);
          return (
            <div key={col.name} className="bx-flow-table-node__col">
              <div className="bx-flow-table-node__name">
                {isPk && (
                  <span className="bx-schema-badge bx-schema-badge--pk" title="Primary key">
                    <Key size={9} aria-hidden /> PK
                  </span>
                )}
                {!isPk && isFk && (
                  <span className="bx-schema-badge bx-schema-badge--fk" title="Foreign key">
                    <Link2 size={9} aria-hidden /> FK
                  </span>
                )}
                {!isPk && !isFk && isUnique && (
                  <span className="bx-schema-badge bx-schema-badge--uq" title="Unique">
                    UQ
                  </span>
                )}
                <span>{col.name}</span>
              </div>
              <small>{col.type.split(/\s+/)[0]}</small>
            </div>
          );
        })}
        {data.columns.length > 9 && (
          <div className="bx-flow-table-node__more">
            +{data.columns.length - 9} more columns
          </div>
        )}
      </div>
      <Handle
        id="s-right"
        type="source"
        position={Position.Right}
        className="bx-flow-handle bx-flow-handle--source"
      />
      <Handle
        id="s-top"
        type="source"
        position={Position.Top}
        className="bx-flow-handle bx-flow-handle--source"
      />
      <Handle
        id="s-bottom"
        type="source"
        position={Position.Bottom}
        className="bx-flow-handle bx-flow-handle--source"
      />
      <Handle
        id="s-left"
        type="source"
        position={Position.Left}
        className="bx-flow-handle bx-flow-handle--source"
      />
    </div>
  );
}

const nodeTypes = {
  schemaTable: SchemaTableNode,
};

export function SchemaCanvas({
  tables,
  highlightedTable,
  onSelectTable,
}: {
  tables: SchemaTable[];
  highlightedTable?: string | null;
  onSelectTable?: (table: string) => void;
}) {
  const onSelectRef = useRef(onSelectTable);
  onSelectRef.current = onSelectTable;
  const highlightRef = useRef(highlightedTable);

  const { initialNodes, initialEdges } = useMemo(() => {
    const rels = deriveForeignKeys(tables);
    const inDegree = new Map<string, number>();
    for (const rel of rels) {
      inDegree.set(rel.toTable, (inDegree.get(rel.toTable) || 0) + 1);
    }

    const hubs = tables
      .filter((t) => (inDegree.get(t.table) || 0) > 0)
      .sort((a, b) => (inDegree.get(b.table) || 0) - (inDegree.get(a.table) || 0));
    const leaves = tables.filter((t) => (inDegree.get(t.table) || 0) === 0);

    const rows: SchemaTable[][] = [];
    if (hubs.length > 0 && leaves.length > 0) {
      rows.push(hubs.slice(0, 3));
      const overflowHubs = hubs.slice(3);
      const rest = [...overflowHubs, ...leaves];
      for (let i = 0; i < rest.length; ) {
        const take = i % 5 === 0 && rest.length - i >= 3 ? 3 : Math.min(2, rest.length - i);
        rows.push(rest.slice(i, i + take));
        i += take;
      }
    } else {
      const colCount = Math.max(1, Math.min(3, Math.ceil(Math.sqrt(tables.length))));
      for (let i = 0; i < tables.length; i += colCount) {
        rows.push(tables.slice(i, i + colCount));
      }
    }

    const posMap = new Map<string, { x: number; y: number }>();
    const builtNodes: SchemaFlowNode[] = [];
    rows.forEach((row, rIdx) => {
      const rowWidth = row.length === 1 ? 0 : row.length === 2 ? 740 : 960;
      const startX = 480 - rowWidth / 2;
      const stepX = row.length > 1 ? rowWidth / (row.length - 1) : 0;
      row.forEach((table, cIdx) => {
        const position = {
          x: startX + cIdx * stepX,
          y: 36 + rIdx * 300,
        };
        posMap.set(table.table, position);
        builtNodes.push({
          id: table.table,
          type: "schemaTable",
          draggable: true,
          position,
          data: {
            table: table.table,
            columns: table.columns || [],
            isHighlighted: highlightRef.current === table.table,
          },
        });
      });
    });

    const builtEdges: Edge[] = rels.map((rel) => {
      const fromPos = posMap.get(rel.fromTable) ?? { x: 0, y: 0 };
      const toPos = posMap.get(rel.toTable) ?? { x: 0, y: 0 };
      const dx = toPos.x - fromPos.x;
      const dy = toPos.y - fromPos.y;
      let sourceHandle = "s-right";
      let targetHandle = "t-left";
      if (Math.abs(dy) >= Math.abs(dx) * 0.45) {
        sourceHandle = dy < 0 ? "s-top" : "s-bottom";
        targetHandle = dy < 0 ? "t-bottom" : "t-top";
      } else if (dx < 0) {
        sourceHandle = "s-left";
        targetHandle = "t-right";
      }

      return {
        id: `${rel.fromTable}.${rel.fromColumn}->${rel.toTable}`,
        source: rel.fromTable,
        target: rel.toTable,
        sourceHandle,
        targetHandle,
        label: rel.fromColumn,
        animated: true,
        type: "default",
        markerEnd: {
          type: MarkerType.ArrowClosed,
          color: "#7C7CF4",
        },
        style: {
          stroke: "#7C7CF4",
          strokeWidth: 1.75,
        },
        labelStyle: {
          fill: "#D4D4FF",
          fontSize: 10,
          fontFamily: "var(--font-mono)",
        },
        labelBgStyle: {
          fill: "#14141C",
          fillOpacity: 0.92,
        },
      };
    });

    return { initialNodes: builtNodes, initialEdges: builtEdges };
  }, [tables]);

  const [nodes, setNodes, onNodesChange] = useNodesState<SchemaFlowNode>(initialNodes);
  const [edges, setEdges, onEdgesChange] = useEdgesState<Edge>(initialEdges);

  useEffect(() => {
    setNodes(initialNodes);
  }, [initialNodes, setNodes]);

  useEffect(() => {
    highlightRef.current = highlightedTable;
    setNodes((prev) =>
      prev.map((n) => {
        const shouldHighlight = highlightedTable === n.data.table;
        if (Boolean(n.data.isHighlighted) === shouldHighlight) return n;
        return {
          ...n,
          data: {
            ...n.data,
            isHighlighted: shouldHighlight,
          },
        };
      }),
    );
  }, [highlightedTable, setNodes]);

  useEffect(() => {
    setEdges(initialEdges);
  }, [initialEdges, setEdges]);

  if (!tables.length) {
    return (
      <p className="panel-empty">No tables available for interactive ER map.</p>
    );
  }

  return (
    <div className="bx-flow-shell" aria-label="Interactive Entity Relationship Canvas">
      <ReactFlow
        nodes={nodes}
        edges={edges}
        onNodesChange={onNodesChange}
        onEdgesChange={onEdgesChange}
        onNodeClick={(_evt, node) => onSelectRef.current?.(node.id)}
        nodesDraggable
        nodesConnectable={false}
        nodeDragThreshold={2}
        nodeTypes={nodeTypes}
        colorMode="dark"
        fitView
        fitViewOptions={{
          padding: { top: "28px", right: "152px", bottom: "108px", left: "40px" },
        }}
        proOptions={{ hideAttribution: true }}
      >
        <Background
          variant={BackgroundVariant.Dots}
          gap={20}
          size={1.1}
          color="rgba(124, 124, 244, 0.24)"
        />
        <Controls className="bx-flow-controls" showInteractive={false} />
        <MiniMap
          className="bx-flow-minimap"
          position="bottom-right"
          style={{ width: 120, height: 74 }}
          nodeColor="#7C7CF4"
          maskColor="rgba(10, 10, 12, 0.72)"
        />
      </ReactFlow>
    </div>
  );
}
export default SchemaCanvas;
