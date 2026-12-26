import { useEffect, useRef, useState } from "react";
import type { Blueprint } from "../lib/types";
import { countLabel } from "../lib/utils";
import {
  cleanMermaidChart,
  generateERDiagram,
  generateArchDiagram,
  generateAPIFlow,
} from "../lib/diagrams";
import { SpotlightCard } from "./SpotlightCard";

let renderSequence = 0;

const loadMermaid = (() => {
  let pending: Promise<typeof import("mermaid")["default"]> | undefined;
  return () =>
    (pending ||= import("mermaid").then(({ default: mermaid }) => {
      mermaid.initialize({
        startOnLoad: false,
        theme: "dark",
        darkMode: true,
        themeVariables: {
          darkMode: true,
          background: "#0A0A0B",
          mainBkg: "#111113",
          primaryColor: "#1F1F23",
          primaryTextColor: "#FAFAFA",
          primaryBorderColor: "#7C7CF4",
          secondaryColor: "#111113",
          secondaryTextColor: "#D4D4DB",
          secondaryBorderColor: "#2E2E35",
          tertiaryColor: "#111113",
          tertiaryTextColor: "#D4D4DB",
          lineColor: "#8F8FF7",
          textColor: "#D4D4DB",
          nodeBorder: "#7C7CF4",
          clusterBkg: "#111113",
          clusterBorder: "#2E2E35",
          titleColor: "#FAFAFA",
          edgeLabelBackground: "#111113",
          actorBkg: "#18181B",
          actorBorder: "#7C7CF4",
          actorTextColor: "#FAFAFA",
          actorLineColor: "#2E2E35",
          signalColor: "#9999F7",
          signalTextColor: "#D4D4DB",
          labelBoxBkgColor: "#18181B",
          labelBoxBorderColor: "#7C7CF4",
          labelTextColor: "#FAFAFA",
          loopTextColor: "#D4D4F7",
          noteBkgColor: "#1E1E2E",
          noteBorderColor: "#7C7CF4",
          noteTextColor: "#D4D4DB",
          activationBkgColor: "#26263A",
          activationBorderColor: "#8F8FF7",
          sequenceNumberColor: "#0A0A0B",
        },
        sequence: {
          mirrorActors: false,
          useMaxWidth: true,
          wrap: true,
          diagramMarginX: 20,
          diagramMarginY: 16,
          actorMargin: 44,
          width: 145,
          height: 44,
          boxMargin: 10,
          messageMargin: 34,
          noteMargin: 10,
        },
        flowchart: {
          useMaxWidth: true,
          htmlLabels: true,
          curve: "basis",
        },
        er: {
          useMaxWidth: true,
        },
        fontFamily: '"Plus Jakarta Sans", "Inter", sans-serif',
        fontSize: 13,
      });

      return mermaid;
    }));
})();

import {
  Database,
  Network,
  GitMerge,
  Copy,
  Check,
  Download,
  Maximize2,
  RotateCcw,
  ZoomIn,
  ZoomOut,
} from "./ui/icons";
import { Modal } from "./ui/Modal";

type DiagramTab = "er" | "arch" | "api";

const DIAGRAM_TABS = [
  { id: "er", label: "ER Diagram", icon: Database },
  { id: "arch", label: "Architecture", icon: Network },
  { id: "api", label: "API Flow", icon: GitMerge },
] as const;

function MermaidRenderer({
  chart,
  fallbackChart,
  id,
  title,
}: {
  chart: string;
  fallbackChart?: string;
  id: DiagramTab;
  title: string;
}) {
  const containerRef = useRef<HTMLDivElement>(null);
  const [svg, setSvg] = useState<string>("");
  const [activeChart, setActiveChart] = useState<string>(chart);
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [zoom, setZoom] = useState(1);
  const [fullscreen, setFullscreen] = useState(false);
  const copyTimerRef = useRef<ReturnType<typeof setTimeout>>();

  useEffect(() => {
    return () => clearTimeout(copyTimerRef.current);
  }, []);

  useEffect(() => {
    let cancelled = false;

    async function render() {
      setSvg("");
      setError(null);
      setActiveChart(chart);
      try {
        const mermaid = await loadMermaid();
        if (cancelled) return;
        try {
          const uniqueId = `mermaid-${id}-${++renderSequence}`;
          const { svg: renderedSvg } = await mermaid.render(uniqueId, chart);
          if (!cancelled) {
            setSvg(renderedSvg);
            setActiveChart(chart);
            setError(null);
          }
          return;
        } catch (primaryErr) {
          if (fallbackChart && fallbackChart !== chart) {
            const fallbackId = `mermaid-${id}-fb-${++renderSequence}`;
            const { svg: fallbackSvg } = await mermaid.render(
              fallbackId,
              fallbackChart,
            );
            if (!cancelled) {
              setSvg(fallbackSvg);
              setActiveChart(fallbackChart);
              setError(null);
            }
            return;
          }
          throw primaryErr;
        }
      } catch (err) {
        if (!cancelled) {
          console.error("[Mermaid] Render error:", err);
          setError("Failed to render diagram");
        }
      }
    }

    render();
    return () => {
      cancelled = true;
    };
  }, [chart, fallbackChart, id]);

  const handleCopySource = () => {
    navigator.clipboard?.writeText(activeChart).catch(() => {});
    setCopied(true);
    clearTimeout(copyTimerRef.current);
    copyTimerRef.current = setTimeout(() => setCopied(false), 1500);
  };

  const handleDownloadSvg = () => {
    if (!svg) return;
    const blob = new Blob([svg], { type: "image/svg+xml;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = `buildx-${id}-diagram.svg`;
    link.click();
    URL.revokeObjectURL(url);
  };

  if (error) {
    return (
      <div
        className="rounded-xl p-6 text-center"
        style={{
          background: "var(--color-surface-2)",
          border: "1px solid var(--color-border)",
        }}
      >
        <p className="text-sm" style={{ color: "var(--color-danger)" }}>
          {error}
        </p>
        <details className="mt-3 text-left">
          <summary
            className="font-sans text-xs cursor-pointer tracking-tight"
            style={{ color: "var(--color-text-3)" }}
          >
            View source
          </summary>
          <pre
            className="mt-2 p-3 rounded-lg text-xs font-mono overflow-x-auto"
            style={{ background: "var(--color-surface-3)", color: "var(--color-text-2)" }}
          >
            {activeChart}
          </pre>
        </details>
      </div>
    );
  }

  if (!svg)
    return (
      <div className="panel-empty" role="status">
        Rendering diagram…
      </div>
    );

  return (
    <>
      <SpotlightCard
        className="mermaid-container diagram-surface"
        spotlightColor="rgba(124, 124, 244, 0.08)"
      >
        <div className="diagram-toolbar">
          <div className="diagram-toolbar__group" role="group" aria-label="Diagram zoom controls">
            <button
              type="button"
              onClick={() => setZoom((z) => Math.max(0.6, Number((z - 0.15).toFixed(2))))}
              aria-label="Zoom out diagram"
              className="diagram-tool-btn"
            >
              <ZoomOut size={13} aria-hidden />
            </button>
            <span className="diagram-zoom-readout">{Math.round(zoom * 100)}%</span>
            <button
              type="button"
              onClick={() => setZoom((z) => Math.min(2, Number((z + 0.15).toFixed(2))))}
              aria-label="Zoom in diagram"
              className="diagram-tool-btn"
            >
              <ZoomIn size={13} aria-hidden />
            </button>
            <button
              type="button"
              onClick={() => setZoom(1)}
              aria-label="Reset diagram zoom"
              className="diagram-tool-btn"
            >
              <RotateCcw size={12} aria-hidden />
              <span>Fit</span>
            </button>
          </div>
          <div className="diagram-toolbar__group">
            <button
              type="button"
              onClick={handleDownloadSvg}
              aria-label="Download diagram SVG"
              className="diagram-tool-btn"
            >
              <Download size={12} aria-hidden />
              <span>SVG</span>
            </button>
            <button
              type="button"
              onClick={handleCopySource}
              className="diagram-tool-btn"
              aria-label="Copy Mermaid diagram source"
            >
              {copied ? (
                <>
                  <Check size={12} className="text-emerald-400" aria-hidden="true" />
                  <span>Copied</span>
                </>
              ) : (
                <>
                  <Copy size={12} aria-hidden="true" />
                  <span>Mermaid</span>
                </>
              )}
            </button>
            <button
              type="button"
              onClick={() => setFullscreen(true)}
              aria-label="Expand diagram to fullscreen"
              className="diagram-tool-btn"
            >
              <Maximize2 size={12} aria-hidden />
              <span>Fullscreen</span>
            </button>
          </div>
        </div>
        <div className="mermaid-scroll overflow-x-auto custom-scrollbar">
          <div
            ref={containerRef}
            className={`mermaid-canvas ${id === "api" ? "mermaid-canvas--sequence" : ""}`}
            style={{
              width: zoom === 1 ? undefined : `${Math.round(zoom * 100)}%`,
              minWidth: zoom > 1 ? `${Math.round(zoom * 100)}%` : undefined,
            }}
            dangerouslySetInnerHTML={{ __html: svg }}
          />
        </div>
      </SpotlightCard>
      <Modal
        isOpen={fullscreen}
        onClose={() => setFullscreen(false)}
        title={title}
        description="Full-scale visual blueprint diagram."
        size="full"
      >
        <div className="flex items-center justify-end gap-1.5 mb-2.5" role="group" aria-label="Fullscreen diagram zoom">
          <button
            type="button"
            onClick={() => setZoom((z) => Math.max(0.6, Number((z - 0.15).toFixed(2))))}
            aria-label="Zoom out fullscreen diagram"
            className="diagram-tool-btn"
          >
            <ZoomOut size={13} aria-hidden />
          </button>
          <span className="diagram-zoom-readout">{Math.round(zoom * 100)}%</span>
          <button
            type="button"
            onClick={() => setZoom((z) => Math.min(2, Number((z + 0.15).toFixed(2))))}
            aria-label="Zoom in fullscreen diagram"
            className="diagram-tool-btn"
          >
            <ZoomIn size={13} aria-hidden />
          </button>
          <button
            type="button"
            onClick={() => setZoom(1)}
            aria-label="Reset fullscreen diagram zoom"
            className="diagram-tool-btn"
          >
            <RotateCcw size={12} aria-hidden />
            <span>Fit</span>
          </button>
        </div>
        <div className="mermaid-fullscreen-wrap custom-scrollbar">
          <div
            className="mermaid-canvas"
            style={{
              width: zoom === 1 ? undefined : `${Math.round(zoom * 100)}%`,
              minWidth: zoom > 1 ? `${Math.round(zoom * 100)}%` : undefined,
            }}
            dangerouslySetInnerHTML={{
              __html: svg.replace(/\b(id|href|xlink:href|aria-labelledby)="#?mermaid-([^"]+)"/g, '$1="mermaid-fs-$2"')
                .replace(/url\(#mermaid-([^)]+)\)/g, 'url(#mermaid-fs-$1)'),
            }}
          />
        </div>
      </Modal>
    </>
  );
}

export function DiagramsPanel({ blueprint }: { blueprint: Blueprint }) {
  const [activeTab, setActiveTab] = useState<DiagramTab>("er");

  const fallbackEr = cleanMermaidChart(
    generateERDiagram(blueprint.schema || []),
  );
  const fallbackArch = cleanMermaidChart(
    generateArchDiagram(blueprint.architecture || ({} as Blueprint["architecture"])),
  );
  const fallbackApi = cleanMermaidChart(
    generateAPIFlow(blueprint.endpoints || []),
  );

  const erDiagram = cleanMermaidChart(blueprint.diagrams?.er || "") || fallbackEr;
  const archDiagram =
    cleanMermaidChart(blueprint.diagrams?.arch || "") || fallbackArch;
  const apiDiagram =
    cleanMermaidChart(blueprint.diagrams?.apiFlow || "") || fallbackApi;

  const hasData =
    activeTab === "er"
      ? Boolean(blueprint.diagrams?.er || blueprint.schema?.length)
      : activeTab === "api"
        ? Boolean(blueprint.diagrams?.apiFlow || blueprint.endpoints?.length)
        : Boolean(
            blueprint.diagrams?.arch ||
            Object.values(blueprint.architecture || {}).some(Boolean),
          );
  return (
    <div>
      <div className="diagram-panel-heading">
        <div className="panel-section-label">
          <span aria-hidden="true">09</span>
          <h2>visual diagrams</h2>
        </div>
        <div className="diagram-controls" role="group" aria-label="Diagram views">
          {DIAGRAM_TABS.map(({ id, label, icon: Icon }) => (
            <button
              type="button"
              key={id}
              onClick={() => setActiveTab(id)}
              aria-pressed={activeTab === id}
              className="diagram-view-button"
            >
              <Icon size={13} aria-hidden />
              <span>{label}</span>
            </button>
          ))}
        </div>
      </div>

      {/* Diagram content */}
      {!hasData && (
        <p className="panel-empty">No data available for this diagram yet.</p>
      )}
      {hasData && activeTab === "er" && (
        <div>
          <p className="text-xs mb-4" style={{ color: "var(--color-text-3)" }}>
            Entity-Relationship diagram showing{" "}
            {countLabel((blueprint.schema || []).length, "table")} and{" "}
            {(blueprint.schema || []).length === 1 ? "its" : "their"} relationships
          </p>
          <MermaidRenderer
            key="er"
            chart={erDiagram}
            fallbackChart={fallbackEr}
            id="er"
            title="Entity-Relationship Diagram"
          />
        </div>
      )}

      {hasData && activeTab === "arch" && (
        <div>
          <p className="text-xs mb-4" style={{ color: "var(--color-text-3)" }}>
            System architecture and technology stack
          </p>
          <MermaidRenderer
            key="arch"
            chart={archDiagram}
            fallbackChart={fallbackArch}
            id="arch"
            title="System Architecture Diagram"
          />
        </div>
      )}

      {hasData && activeTab === "api" && (
        <div>
          <p className="text-xs mb-4" style={{ color: "var(--color-text-3)" }}>
            API request flow sequence diagram
          </p>
          <MermaidRenderer
            key="api"
            chart={apiDiagram}
            fallbackChart={fallbackApi}
            id="api"
            title="API Sequence Flow Diagram"
          />
        </div>
      )}
    </div>
  );
}
