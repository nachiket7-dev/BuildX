import { useEffect, useMemo } from "react";
import {
  ReactFlow,
  Background,
  BackgroundVariant,
  Controls,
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
import type { Blueprint } from "../../lib/types";
import { Database, Globe, Layers, Shield, Terminal } from "../ui/icons";

type LayerNodeData = {
  role: string;
  title: string;
  tier: "app" | "infra" | "edge";
};

type ArchFlowNode = Node<LayerNodeData, "archLayer">;

function ArchLayerNode({ data }: NodeProps<ArchFlowNode>) {
  const Icon =
    data.tier === "edge"
      ? Globe
      : data.role === "Database"
        ? Database
        : data.role === "Auth"
          ? Shield
          : data.role === "Backend"
            ? Terminal
            : Layers;

  return (
    <div className={`bx-flow-arch-node bx-flow-arch-node--${data.tier}`}>
      <Handle
        type="target"
        position={Position.Left}
        className="bx-flow-handle bx-flow-handle--target"
      />
      <div className="bx-flow-arch-node__role">
        <Icon size={13} aria-hidden />
        <span>{data.role}</span>
      </div>
      <strong>{data.title}</strong>
      <Handle
        type="source"
        position={Position.Right}
        className="bx-flow-handle bx-flow-handle--source"
      />
    </div>
  );
}

const nodeTypes = {
  archLayer: ArchLayerNode,
};

export function ArchTopologyCanvas({
  architecture,
}: {
  architecture: Blueprint["architecture"];
}) {
  const { initialNodes, initialEdges } = useMemo(() => {
    const builtNodes: ArchFlowNode[] = [
      {
        id: "client",
        type: "archLayer",
        position: { x: 20, y: 120 },
        data: {
          role: "Frontend",
          title: architecture.frontend || "Web Client",
          tier: "app",
        },
      },
      {
        id: "auth",
        type: "archLayer",
        position: { x: 270, y: 30 },
        data: {
          role: "Auth",
          title: architecture.auth || "Session & RBAC",
          tier: "edge",
        },
      },
      {
        id: "backend",
        type: "archLayer",
        position: { x: 270, y: 200 },
        data: {
          role: "Backend",
          title: architecture.backend || "API Service",
          tier: "app",
        },
      },
      {
        id: "database",
        type: "archLayer",
        position: { x: 540, y: 120 },
        data: {
          role: "Database",
          title: architecture.database || "Primary Store",
          tier: "infra",
        },
      },
      {
        id: "hosting",
        type: "archLayer",
        position: { x: 540, y: 275 },
        data: {
          role: "Hosting",
          title: architecture.hosting || "Cloud Runtime",
          tier: "infra",
        },
      },
    ];

    const edgeStyle = { stroke: "#7C7CF4", strokeWidth: 1.8 };
    const markerEnd = { type: MarkerType.ArrowClosed, color: "#7C7CF4" };
    const builtEdges: Edge[] = [
      {
        id: "client-auth",
        source: "client",
        target: "auth",
        label: "verify session",
        animated: true,
        markerEnd,
        style: { stroke: "#38BDF8", strokeWidth: 1.6 },
        labelStyle: { fill: "#BAE6FD", fontSize: 10, fontFamily: "var(--font-mono)" },
        labelBgStyle: { fill: "#13131A", fillOpacity: 0.9 },
      },
      {
        id: "client-backend",
        source: "client",
        target: "backend",
        label: "HTTPS / JSON",
        animated: true,
        markerEnd,
        style: edgeStyle,
        labelStyle: { fill: "#D4D4FF", fontSize: 10, fontFamily: "var(--font-mono)" },
        labelBgStyle: { fill: "#13131A", fillOpacity: 0.9 },
      },
      {
        id: "auth-backend",
        source: "auth",
        target: "backend",
        label: "claims",
        animated: true,
        markerEnd,
        style: { stroke: "#38BDF8", strokeWidth: 1.4 },
        labelStyle: { fill: "#BAE6FD", fontSize: 10, fontFamily: "var(--font-mono)" },
        labelBgStyle: { fill: "#13131A", fillOpacity: 0.9 },
      },
      {
        id: "backend-db",
        source: "backend",
        target: "database",
        label: "queries",
        animated: true,
        markerEnd: { type: MarkerType.ArrowClosed, color: "#34D399" },
        style: { stroke: "#34D399", strokeWidth: 1.8 },
        labelStyle: { fill: "#A7F3D0", fontSize: 10, fontFamily: "var(--font-mono)" },
        labelBgStyle: { fill: "#13131A", fillOpacity: 0.9 },
      },
      {
        id: "backend-hosting",
        source: "backend",
        target: "hosting",
        label: "deploy target",
        markerEnd,
        style: { stroke: "rgba(161, 161, 170, 0.5)", strokeDasharray: "5 4", strokeWidth: 1.4 },
        labelStyle: { fill: "#A1A1AA", fontSize: 10, fontFamily: "var(--font-mono)" },
        labelBgStyle: { fill: "#13131A", fillOpacity: 0.9 },
      },
    ];

    return { initialNodes: builtNodes, initialEdges: builtEdges };
  }, [architecture]);

  const [nodes, setNodes, onNodesChange] = useNodesState<ArchFlowNode>(initialNodes);
  const [edges, setEdges, onEdgesChange] = useEdgesState<Edge>(initialEdges);

  useEffect(() => {
    setNodes(initialNodes);
  }, [initialNodes, setNodes]);

  useEffect(() => {
    setEdges(initialEdges);
  }, [initialEdges, setEdges]);

  return (
    <div className="bx-flow-shell bx-flow-shell--arch" aria-label="Interactive System Topology">
      <ReactFlow
        nodes={nodes}
        edges={edges}
        onNodesChange={onNodesChange}
        onEdgesChange={onEdgesChange}
        nodeTypes={nodeTypes}
        colorMode="dark"
        fitView
        fitViewOptions={{ padding: 0.22 }}
        proOptions={{ hideAttribution: true }}
      >
        <Background
          variant={BackgroundVariant.Dots}
          gap={20}
          size={1.1}
          color="rgba(56, 189, 248, 0.18)"
        />
        <Controls className="bx-flow-controls" showInteractive={false} />
      </ReactFlow>
    </div>
  );
}
export default ArchTopologyCanvas;
