import { queuedJobsEnabled } from '../lib/jobClient';
import { stopSpecJob } from '../lib/specJobs';
import { useState, useEffect, useLayoutEffect, useRef, lazy, Suspense } from "react";
import { AnimatePresence, motion, useReducedMotion } from "framer-motion";
import { Link, useNavigate } from "react-router-dom";
import {
  Check,
  ChevronDown,
  Clock,
  Code2,
  Copy,
  Download,
  FileJson,
  GitBranch,
  Globe,
  Github,
  Link2,
  Lock,
  Plus,
  RefreshCw,
  ShieldCheck,
  Terminal,
} from "./ui/icons";
import {
  copyBlueprintJson,
  downloadBlueprintJsonFile,
  verifyBlueprintInBuildCoach,
} from "../lib/blueprintExport";
import type { Blueprint, TabId, PartialBlueprint } from "../lib/types";
import { TabBar } from "./TabBar";
import { Dropdown, type DropdownItem } from "./ui/Dropdown";
import {
  FeaturesPanel,
  PlanPanel,
  SchemaPanel,
  ApiPanel,
  SecurityPanel,
  HealthPanel,
  UiPanel,
  ArchPanel,
  EffortPanel,
} from "./BlueprintPanels";
import { analyzeBlueprintConsistency } from "../lib/blueprintConsistency";
const DiagramsPanel = lazy(() =>
  import("./DiagramsPanel").then((m) => ({ default: m.DiagramsPanel })),
);
const BlueprintHistoryModal = lazy(() =>
  import("./BlueprintHistoryModal").then((m) => ({ default: m.BlueprintHistoryModal })),
);
import { getAuthHeaders, regenerateBlueprintStream, downloadAgentExportZip, forkBlueprint } from "../lib/api";
import { useAuth } from "../hooks/useAuth";
import { useVisibilityMutation } from "../hooks/useBlueprints";
import { useToast } from "../hooks/useToast";
import { AVAILABLE_MODELS, useModel } from "../hooks/useModel";
import { RefinementChat } from "./RefinementChat";
import { StreamingView } from "./StreamingView";
import type { AgentEvent } from "../hooks/useStreamBlueprint";
import type { ChatMessage } from "../hooks/useRefinement";
import { useCodeGeneration } from "../hooks/useCodeGeneration";

interface BlueprintOutputProps {
  blueprint: Blueprint;
  blueprintId: string | null;
  blueprintContentKey?: string;
  isPublic?: boolean;
  isOwner?: boolean;
  onReset: () => void;
  modelUsed?: string;
  onRefineMessage?: (msg: string) => void;
  isRefining?: boolean;
  onBlueprintUpdate?: (bp: Blueprint) => void;
  refinement?: {
    messages: ChatMessage[];
    isRefining: boolean;
    progress?: string | null;
    onSend: (message: string) => void;
    onClear: () => void;
    onStop?: () => void;
    sidebarOpen: boolean;
  };
}

export function BlueprintOutput({
  blueprint,
  blueprintId,
  isPublic = false,
  isOwner = false,
  onReset,
  modelUsed,
  onBlueprintUpdate,
  refinement,
}: BlueprintOutputProps) {
  const [activeTab, setActiveTab] = useState<TabId>("features");
  const scrollRef = useRef<HTMLDivElement>(null);
  const tabsAnchorRef = useRef<HTMLDivElement>(null);
  const previousTab = useRef(activeTab);
  useLayoutEffect(() => {
    if (previousTab.current === activeTab) return;
    previousTab.current = activeTab;
    const scroll = scrollRef.current;
    const anchor = tabsAnchorRef.current;
    if (!scroll || !anchor) return;
    // Keep the new section heading below its sticky navigation after a deep scroll.
    const offset = anchor.getBoundingClientRect().top - scroll.getBoundingClientRect().top;
    if (offset < 0) {
      scroll.scrollTop = Math.max(0, scroll.scrollTop + offset);
    }
  }, [activeTab]);
  const [copied, setCopied] = useState(false);
  const copyTimerRef = useRef<ReturnType<typeof setTimeout>>();
  const [downloading, setDownloading] = useState(false);
  const [downloadError, setDownloadError] = useState<string | null>(null);
  const [exportingGithub, setExportingGithub] = useState(false);
  const [regenerating, setRegenerating] = useState(false);
  const [regenStreaming, setRegenStreaming] = useState(false);
  const [regenProgress, setRegenProgress] = useState(0);
  const [regenPartial, setRegenPartial] = useState<PartialBlueprint>({});
  const [regenAgentEvents, setRegenAgentEvents] = useState<AgentEvent[]>([]);
  const regenAbortRef = useRef<AbortController | null>(null);
  const { selectedModel } = useModel();
  const effectiveModel = modelUsed ?? selectedModel;
  const { user } = useAuth();
  const navigate = useNavigate();
  const { toast } = useToast();
  const [forking, setForking] = useState(false);
  const reducedMotion = useReducedMotion();
  const codegen = useCodeGeneration();
  const visibility = useVisibilityMutation(blueprintId);
  const [publicState, setPublicState] = useState(isPublic);
  const sectionRef = useRef<HTMLElement>(null);
  const [repoExists, setRepoExists] = useState<boolean | null>(null);
  const [checkingRepo, setCheckingRepo] = useState(false);
  const [historyOpen, setHistoryOpen] = useState(false);
  const consistencyReport = analyzeBlueprintConsistency(blueprint);

  useEffect(() => {
    setPublicState(isPublic);
  }, [isPublic, blueprintId]);

  const latestBlueprintRef = useRef(blueprint);
  latestBlueprintRef.current = blueprint;
  const latestOnUpdateRef = useRef(onBlueprintUpdate);
  latestOnUpdateRef.current = onBlueprintUpdate;

  const hasUser = Boolean(user);
  useEffect(() => {
    if (!hasUser) {
      setRepoExists(null);
      return;
    }

    let isMounted = true;
    async function checkRepo() {
      setCheckingRepo(true);
      try {
        const currentBlueprint = latestBlueprintRef.current;
        const BASE_URL = import.meta.env.VITE_API_URL ?? "";
        const response = await fetch(
          `${BASE_URL}/api/blueprint/check-github-repo`,
          {
            method: "POST",
            headers: {
              "Content-Type": "application/json",
              ...getAuthHeaders(),
            },
            body: JSON.stringify({
              githubUrl: currentBlueprint.githubUrl,
              appName: currentBlueprint.appName,
              id: blueprintId,
            }),
          },
        );
        if (!response.ok) throw new Error("Check failed");
        const data = await response.json();
        if (isMounted) {
          setRepoExists(data.exists);
          if (
            data.exists &&
            data.repoUrl &&
            currentBlueprint.githubUrl !== data.repoUrl
          ) {
            if (latestOnUpdateRef.current) {
              latestOnUpdateRef.current({ ...currentBlueprint, githubUrl: data.repoUrl });
            }
          }
        }
      } catch (err) {
        console.error("Error checking github repo existence:", err);
        if (isMounted) {
          setRepoExists(null);
        }
      } finally {
        if (isMounted) {
          setCheckingRepo(false);
        }
      }
    }

    checkRepo();
    return () => {
      isMounted = false;
    };
  }, [blueprintId, blueprint.githubUrl, blueprint.appName, hasUser]);

  const hasRepo = blueprint.githubUrl && repoExists !== false;

  async function handleDownload() {
    setDownloading(true);
    setDownloadError(null);
    try {
      const BASE_URL = import.meta.env.VITE_API_URL ?? "";
      const url = blueprintId
        ? `${BASE_URL}/api/blueprint/export?id=${blueprintId}`
        : `${BASE_URL}/api/blueprint/export`;

      const response = await fetch(url, {
        method: "POST",
        headers: {
          ...(blueprintId ? {} : { "Content-Type": "application/json" }),
          ...getAuthHeaders(),
        },
        body: blueprintId ? undefined : JSON.stringify(blueprint),
      });

      if (!response.ok) throw new Error("Export failed");

      const blob = await response.blob();
      const downloadUrl = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = downloadUrl;
      a.download = `${blueprint.appName.toLowerCase().replace(/\s+/g, "-")}-scaffold.zip`;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(downloadUrl);
      toast("Scaffold ZIP downloaded", "success");
    } catch {
      setDownloadError("Download failed. Try again.");
      toast("Export failed — try again", "error");
    } finally {
      setDownloading(false);
    }
  }

  async function handleGithubExport() {
    if (!user) {
      toast(
        "Please log in and connect your GitHub account to export repositories.",
        "error",
      );
      return;
    }
    if (!user.githubLinked) {
      toast(
        "Please connect your GitHub account before exporting repositories.",
        "error",
      );
      return;
    }
    setExportingGithub(true);
    try {
      const BASE_URL = import.meta.env.VITE_API_URL ?? "";
      const response = await fetch(`${BASE_URL}/api/blueprint/export-github`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          ...getAuthHeaders(),
        },
        body: JSON.stringify({ blueprint, id: blueprintId }),
      });

      let data: any = {};
      try {
        data = await response.json();
      } catch (e) {
        // Fallback for non-JSON error pages (like 502 Bad Gateway)
      }

      if (!response.ok) {
        throw new Error(
          data.error || `GitHub export failed (Status: ${response.status})`,
        );
      }

      if (data.success && data.repoUrl) {
        toast(
          data.message || "Successfully exported blueprint to GitHub!",
          "success",
        );
        window.open(data.repoUrl, "_blank", "noopener,noreferrer");
        if (onBlueprintUpdate) {
          onBlueprintUpdate({ ...blueprint, githubUrl: data.repoUrl });
        }
        setRepoExists(true);
      } else {
        throw new Error("Invalid response");
      }
    } catch (err) {
      toast(
        err instanceof Error ? err.message : "GitHub export failed — try again",
        "error",
      );
    } finally {
      setExportingGithub(false);
    }
  }

  async function handleRegenerate() {
    if (!blueprintId) return;

    regenAbortRef.current?.abort();
    const controller = new AbortController();
    regenAbortRef.current = controller;

    setRegenerating(true);
    setRegenStreaming(true);
    setRegenProgress(0);
    setRegenPartial({});
    setRegenAgentEvents([]);

    let gotComplete = false;
    let resultBlueprint: Blueprint | null = null;

    try {
      const stream = regenerateBlueprintStream(
        blueprintId,
        selectedModel,
        controller.signal,
      );

      for await (const event of stream) {
        if (controller.signal.aborted) break;

        switch (event.event) {
          case "progress": {
            const data = event.data as { percent?: number };
            if (data.percent !== undefined) setRegenProgress(data.percent);
            break;
          }
          case "agent_event": {
            const data = event.data as AgentEvent;
            setRegenAgentEvents((prev) => [
              ...prev,
              { ...data, timestamp: new Date().toLocaleTimeString() },
            ]);
            break;
          }
          case "section": {
            const data = event.data as { key: string; value: unknown };
            setRegenPartial((prev) => ({ ...prev, [data.key]: data.value }));
            break;
          }
          case "complete": {
            resultBlueprint = event.data as Blueprint;
            gotComplete = true;
            setRegenProgress(95);
            break;
          }
          case "saved": {
            setRegenProgress(100);
            break;
          }
          case "error": {
            const data = event.data as { message: string };
            throw new Error(data.message);
          }
          default:
            break;
        }
      }

      if (!controller.signal.aborted && gotComplete && resultBlueprint) {
        const withModel: Blueprint = {
          ...resultBlueprint,
          ...(resultBlueprint.modelUsed ? {} : { modelUsed: selectedModel }),
          ...(blueprint.githubUrl ? { githubUrl: blueprint.githubUrl } : {}),
        };
        toast("Blueprint regenerated successfully!", "success");
        codegen.clearFiles();
        if (onBlueprintUpdate) {
          onBlueprintUpdate(withModel);
        }
      }
    } catch (err) {
      if (err instanceof Error && err.name === "AbortError") return;
      toast(
        (err as Error).message || "Regeneration failed — try again",
        "error",
      );
    } finally {
      setRegenerating(false);
      setRegenStreaming(false);
      regenAbortRef.current = null;
    }
  }

  useEffect(() => {
    return () => {
      clearTimeout(copyTimerRef.current);
      regenAbortRef.current?.abort();
    };
  }, []);

  function handleShare() {
    if (!blueprintId) return;
    const url = `${window.location.origin}/blueprint/${blueprintId}`;
    navigator.clipboard
      .writeText(url)
      .then(() => {
        setCopied(true);
        toast("Share link copied to clipboard", "success");
        clearTimeout(copyTimerRef.current);
        copyTimerRef.current = setTimeout(() => setCopied(false), 2000);
      })
      .catch(() => {
        window.prompt("Copy this link:", url);
      });
  }

  async function handleFork() {
    if (!blueprintId || forking) return;
    if (!user) {
      toast("Sign in to fork blueprints into your workspace.", "info");
      navigate("/auth");
      return;
    }
    setForking(true);
    try {
      const res = await forkBlueprint(blueprintId);
      toast("Forked into your workspace", "success");
      navigate(`/blueprint/${res.id}`);
    } catch (err) {
      toast(err instanceof Error ? err.message : "Failed to fork blueprint", "error");
    } finally {
      setForking(false);
    }
  }

  function handleToggleVisibility() {
    if (!blueprintId || !user) return;
    const next = !publicState;
    visibility.mutate(next, {
      onSuccess: () => {
        setPublicState(next);
        toast(
          next
            ? "Blueprint is now public in Gallery"
            : "Blueprint is now private",
          "success",
        );
      },
      onError: () => toast("Could not update visibility", "error"),
    });
  }

  const modelLabel = effectiveModel
    ? AVAILABLE_MODELS.find((m) => m.id === effectiveModel)?.label ||
      effectiveModel
    : null;

  if (regenStreaming) {
    return (
      <div className="blueprint-scroll flex-1 min-h-0 overflow-y-auto custom-scrollbar relative">
        <StreamingView
          progress={regenProgress}
          partialBlueprint={regenPartial}
          agentEvents={regenAgentEvents}
          onCancel={() => {
            if(queuedJobsEnabled && blueprintId)void stopSpecJob(blueprintId).catch(err=>toast(err.message,'error'));
            else regenAbortRef.current?.abort();
          }}
        />
      </div>
    );
  }

  return (
    <div ref={scrollRef} className="blueprint-scroll flex-1 min-h-0 overflow-y-auto custom-scrollbar relative">
      {/* Studio stage — blueprint grid + top accent glow, quiet */}
      <div className="absolute inset-0 pointer-events-none" aria-hidden>
        <div
          className="absolute inset-0"
          style={{
            backgroundImage:
              "linear-gradient(rgba(124,124,244,0.04) 1px, transparent 1px), linear-gradient(90deg, rgba(124,124,244,0.04) 1px, transparent 1px)",
            backgroundSize: "44px 44px",
            maskImage:
              "radial-gradient(ellipse 85% 55% at 50% 0%, black 15%, transparent 80%)",
            WebkitMaskImage:
              "radial-gradient(ellipse 85% 55% at 50% 0%, black 15%, transparent 80%)",
          }}
        />
        <div
          className="absolute top-[-220px] left-1/2 -translate-x-1/2 w-[720px] h-[420px]"
          style={{
            background:
              "radial-gradient(closest-side, rgba(124,124,244,0.10), transparent 72%)",
            filter: "blur(18px)",
          }}
        />
      </div>
      <section
        ref={sectionRef}
        className="blueprint-stage px-4 sm:px-6 mx-auto relative"
        aria-labelledby="blueprint-title"
      >
        <div className="flex flex-col gap-4 sm:gap-6 py-5 sm:py-8">
          <header className="blueprint-heading">
            <p className="eyebrow">PROJECT BLUEPRINT</p>
            <h1 id="blueprint-title">{blueprint.appName}</h1>
            <p>{blueprint.description}</p>
            <div className="blueprint-facts">
              <span>
                {blueprint.schema?.length ?? 0} {(blueprint.schema?.length ?? 0) === 1 ? "table" : "tables"}
              </span>
              <span>
                {blueprint.endpoints?.length ?? 0} {(blueprint.endpoints?.length ?? 0) === 1 ? "endpoint" : "endpoints"}
              </span>
              <span>
                {blueprint.screens?.length ?? 0} {(blueprint.screens?.length ?? 0) === 1 ? "screen" : "screens"}
              </span>
              <span
                className={`bp-meta--complexity-${
                  (blueprint.complexity || "medium").toLowerCase().includes("low")
                    ? "low"
                    : (blueprint.complexity || "").toLowerCase().includes("high")
                      ? "high"
                      : "medium"
                }`}
              >
                {blueprint.complexity} complexity
              </span>
              <button
                type="button"
                onClick={() => setActiveTab("health")}
                className="blueprint-fact-pill hover:border-accent/45 hover:text-white transition-colors"
                title="View blueprint consistency & traceability"
              >
                {consistencyReport.healthScore}% health
              </button>
            </div>
            <p className="blueprint-audience">
              For {blueprint.targetUsers}
              {modelLabel && <span> · Generated with {modelLabel}</span>}
            </p>
          </header>

          <div
            className="bp-actions"
            role="toolbar"
            aria-label="Blueprint actions"
          >
            {blueprintId && isOwner && (
              <Link
                className="ui-button ui-button--primary"
                to={`/agent/${blueprintId}`}
              >
                Open workspace
              </Link>
            )}
            {blueprintId && isOwner && (
              <button
                type="button"
                className="bp-action bp-action--accent"
                disabled={codegen.isGenerating}
                onClick={() => {
                  void codegen.generateCode(blueprintId, effectiveModel).then((ok) => {
                    if (ok) {
                      toast("Application code generated — open workspace to review", "success");
                    } else if (codegen.progress.error) {
                      toast(codegen.progress.error, "error");
                    }
                  }).catch((err: unknown) => {
                    toast(err instanceof Error ? err.message : "Code generation failed", "error");
                  });
                }}
                aria-label="Generate application code"
              >
                <Code2 size={15} />{" "}
                <span className="truncate max-w-[200px]">
                  {codegen.isGenerating
                    ? (codegen.progress.currentFilePath || "Generating code…")
                    : "Generate app code"}
                </span>
              </button>
            )}
            {blueprintId && !isOwner && (
              <button
                type="button"
                className="bp-action bp-action--accent"
                disabled={forking}
                onClick={handleFork}
                aria-label="Fork this blueprint"
              >
                <GitBranch size={15} /> {forking ? "Forking…" : "Fork this blueprint"}
              </button>
            )}
            {blueprintId && (
              <button
                type="button"
                onClick={handleShare}
                className={`bp-action ${copied ? "bp-action--success" : "bp-action--accent"}`}
                aria-label={copied ? "Link copied" : "Copy share link"}
              >
                {copied ? <Check size={15} /> : <Link2 size={15} />}{" "}
                {copied ? "Copied" : "Share link"}
              </button>
            )}
            {blueprintId && isOwner && (
              <button
                type="button"
                className={`bp-action ${publicState ? "bp-action--visibility-public" : "bp-action--visibility-private"}`}
                onClick={handleToggleVisibility}
                disabled={visibility.isPending}
                aria-pressed={publicState}
                aria-label={
                  publicState
                    ? "Make blueprint private"
                    : "Make blueprint public"
                }
              >
                {publicState ? <Globe size={15} /> : <Lock size={15} />}{" "}
                {publicState ? "Public" : "Private"}
              </button>
            )}
            <button
              type="button"
              className="bp-action bp-action--mint"
              onClick={() =>
                verifyBlueprintInBuildCoach({
                  blueprint,
                  blueprintId,
                  isPublic: publicState,
                  onToast: toast,
                })
              }
              aria-label="Verify in Build Coach"
            >
              <ShieldCheck size={15} /> Verify in Build Coach
            </button>
            <Dropdown
              trigger={
                <button type="button" className="bp-action bp-action--ghost">
                  Project actions
                  <ChevronDown size={16} aria-hidden="true" />
                </button>
              }
              items={
                [
                  {
                    label: downloading
                      ? "Preparing download…"
                      : "Download project",
                    icon: <Download size={15} />,
                    onClick: handleDownload,
                    disabled: downloading,
                  },
                  {
                    label: "Copy Blueprint JSON",
                    icon: <Copy size={15} />,
                    onClick: () => {
                      void copyBlueprintJson(blueprint, blueprintId, toast);
                    },
                  },
                  {
                    label: "Download blueprint.json",
                    icon: <FileJson size={15} />,
                    onClick: () =>
                      downloadBlueprintJsonFile(blueprint, blueprintId, toast),
                  },
                  {
                    label: "Export for AI agent",
                    icon: <Terminal size={15} />,
                    onClick: () => {
                      void downloadAgentExportZip(blueprintId ?? undefined, blueprint)
                        .then(() => toast("Agent kit ZIP downloaded", "success"))
                        .catch((err: unknown) =>
                          toast(err instanceof Error ? err.message : "Agent export failed", "error"),
                        );
                    },
                    disabled: downloading,
                  },
                  ...(isOwner
                    ? [
                        {
                          label: exportingGithub
                            ? "Exporting…"
                            : checkingRepo
                              ? "Checking repository…"
                              : hasRepo
                                ? "Update on GitHub"
                                : "Export to GitHub",
                          icon: <Github size={15} />,
                          onClick: handleGithubExport,
                          disabled: exportingGithub || checkingRepo,
                        },
                        ...(hasRepo
                          ? [
                              {
                                label: "View on GitHub",
                                icon: <Github size={15} />,
                                onClick: () =>
                                  window.open(
                                    blueprint.githubUrl,
                                    "_blank",
                                    "noopener,noreferrer",
                                  ),
                              },
                            ]
                          : []),
                        ...(blueprintId
                          ? [
                              {
                                label: regenerating
                                  ? "Regenerating…"
                                  : "Regenerate blueprint",
                                icon: <RefreshCw size={15} />,
                                onClick: handleRegenerate,
                                disabled: regenerating,
                              },
                              {
                                label: "Version history",
                                icon: <Clock size={15} />,
                                onClick: () => setHistoryOpen(true),
                              },
                            ]
                          : []),
                      ]
                    : []),
                  {
                    label: "New project",
                    icon: <Plus size={15} />,
                    onClick: onReset,
                  },
                ] satisfies DropdownItem[]
              }
            />
          </div>
        </div>

        {downloadError && (
          <p
            className="text-xs mb-4 font-sans"
            style={{ color: "var(--coral)" }}
            role="alert"
          >
            {downloadError}
          </p>
        )}

        {visibility.isError && (
          <p
            className="text-xs mb-4 font-sans"
            style={{ color: "var(--coral)" }}
            role="alert"
          >
            Could not update visibility. Try again.
          </p>
        )}

        <div ref={tabsAnchorRef} aria-hidden="true" />
        <div className="tab-bar-sticky">
          <TabBar
            activeTab={activeTab}
            onChange={setActiveTab}
            counts={{
              features: blueprint.features?.core?.length || 0,
              plan: (blueprint.tasks?.length || 0) + (blueprint.userStories?.length || 0),
              schema: blueprint.schema?.length || 0,
              api: blueprint.endpoints?.length || 0,
              health: consistencyReport.issues.length || 0,
              ui: blueprint.screens?.length || 0,
            }}
          />
        </div>

        <div
          id="blueprint-content"
          role="tabpanel"
          aria-labelledby={`blueprint-tab-${activeTab}`}
          className="blueprint-content"
        >
          <AnimatePresence mode="wait" initial={false}>
            <motion.div
              key={activeTab}
              initial={reducedMotion ? false : { opacity: 0, y: 6 }}
              animate={{ opacity: 1, y: 0 }}
              exit={reducedMotion ? { opacity: 0 } : { opacity: 0, y: -4 }}
              transition={{ duration: reducedMotion ? 0 : 0.16, ease: [0.22, 1, 0.36, 1] }}
            >
              {activeTab === "features" && <FeaturesPanel blueprint={blueprint} />}
              {activeTab === "plan" && <PlanPanel blueprint={blueprint} />}
              {activeTab === "schema" && <SchemaPanel blueprint={blueprint} />}
              {activeTab === "api" && <ApiPanel blueprint={blueprint} />}
              {activeTab === "security" && <SecurityPanel blueprint={blueprint} />}
              {activeTab === "health" && <HealthPanel blueprint={blueprint} onSelectTab={setActiveTab} />}
              {activeTab === "ui" && <UiPanel blueprint={blueprint} />}
              {activeTab === "architecture" && <ArchPanel blueprint={blueprint} />}
              {activeTab === "diagrams" && (
                <Suspense
                  fallback={<p className="p-8 text-zinc-400">Loading diagrams…</p>}
                >
                  <DiagramsPanel blueprint={blueprint} />
                </Suspense>
              )}

              {activeTab === "effort" && <EffortPanel blueprint={blueprint} />}
            </motion.div>
          </AnimatePresence>
        </div>
        {refinement && isOwner && (
          <RefinementChat
            anchorRef={sectionRef}
            blueprint={blueprint}
            layoutSyncKey={refinement.sidebarOpen}
            messages={refinement.messages}
            isRefining={refinement.isRefining}
            progress={refinement.progress}
            onSend={refinement.onSend}
            onClear={refinement.onClear}
            onStop={refinement.onStop}
          />
        )}
        {blueprintId && isOwner && historyOpen && (
          <Suspense fallback={null}>
            <BlueprintHistoryModal
              isOpen={historyOpen}
              onClose={() => setHistoryOpen(false)}
              blueprintId={blueprintId}
              currentBlueprint={blueprint}
              onRestored={(restored) => {
                onBlueprintUpdate?.(restored);
                toast("Blueprint restored to selected version", "success");
              }}
            />
          </Suspense>
        )}
      </section>
    </div>
  );
}
