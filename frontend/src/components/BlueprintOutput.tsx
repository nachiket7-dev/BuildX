import { queuedJobsEnabled } from '../lib/jobClient';
import { stopSpecJob } from '../lib/specJobs';
import { useState, useEffect, useLayoutEffect, useRef, lazy, Suspense } from "react";
import { Link, useNavigate, useOutletContext } from "react-router-dom";
import {
  Check,
  ChevronDown,
  Clock,
  Code2,
  Copy,
  Download,
  Eye,
  FileJson,
  GitBranch,
  Globe,
  Github,
  Lightbulb,
  Link2,
  Lock,
  MoreHorizontal,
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
import { AppCover } from "./AppCover";
import { TabBar } from "./TabBar";
import { useLinger } from "../hooks/useLinger";
import { useMediaQuery } from "../hooks/useMediaQuery";
import { Button } from "./ui/Button";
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
import { TABS } from "../lib/utils";
import { analyzeBlueprintConsistency } from "../lib/blueprintConsistency";
import { buildPlanFor } from "../lib/buildPlan";
import { ErrorBanner } from "./ErrorBanner";
const DiagramsPanel = lazy(() =>
  import("./DiagramsPanel").then((m) => ({ default: m.DiagramsPanel })),
);
const BlueprintHistoryModal = lazy(() =>
  import("./BlueprintHistoryModal").then((m) => ({ default: m.BlueprintHistoryModal })),
);
import { regenerateBlueprintStream, downloadBlueprintZip, forkBlueprint } from "../lib/api";
import { messageOf } from "../lib/request";
import type { AppShellOutletContext } from "./AppShell";
import { useAuth } from "../hooks/useAuth";
import { useBlueprintDetail, usePictures, useVisibilityMutation } from "../hooks/useBlueprints";
import { useToast } from "../hooks/useToast";
import { AVAILABLE_MODELS, useModel } from "../hooks/useModel";
import { RefinementChat } from "./RefinementChat";
import { StreamingView } from "./StreamingView";
import type { AgentEvent } from "../hooks/useStreamBlueprint";
import type { ChatMessage } from "../hooks/useRefinement";
import { useCodeGeneration } from "../context/CodeGenerationContext";
import { CodegenStatus } from "./CodegenStatus";

/** The page may reopen part-way down, with the message out of sight above. */
const showRegenError = (element: HTMLElement | null) => element?.scrollIntoView({ block: "center" });
const REGENERATION_INTERRUPTED =
  "The connection closed before the new version was saved. Try regenerating again.";

interface BlueprintOutputProps {
  blueprint: Blueprint;
  blueprintId: string | null;
  /** What the person wrote who planned it. */
  idea?: string;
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
  };
}

/** The first two lines of what the project is, and the rest on request. */
function Summary({ text }: { text: string }) {
  const ref = useRef<HTMLParagraphElement>(null);
  const [open, setOpen] = useState(false);
  const [isCut, setIsCut] = useState(false);
  useLayoutEffect(() => {
    const paragraph = ref.current;
    if (!paragraph || open) return;
    const check = () => setIsCut(paragraph.scrollHeight > paragraph.clientHeight + 1);
    check();
    const observer = new ResizeObserver(check);
    observer.observe(paragraph);
    return () => observer.disconnect();
  }, [text, open]);
  return (
    <div className="project-summary">
      <p ref={ref} className={open ? undefined : "is-short"}>{text}</p>
      {(isCut || open) && (
        <button type="button" aria-expanded={open} onClick={() => setOpen(!open)}>
          {open ? "Show less" : "Show more"}
        </button>
      )}
    </div>
  );
}

export function BlueprintOutput({
  blueprint,
  blueprintId,
  idea,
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
  const [regenerating, setRegenerating] = useState(false);
  const [regenStreaming, setRegenStreaming] = useState(false);
  const [regenError, setRegenError] = useState<string | null>(null);
  const [regenProgress, setRegenProgress] = useState(0);
  const [regenPartial, setRegenPartial] = useState<PartialBlueprint>({});
  const [regenAgentEvents, setRegenAgentEvents] = useState<AgentEvent[]>([]);
  const regenAbortRef = useRef<AbortController | null>(null);
  const { selectedModel } = useModel();
  const effectiveModel = modelUsed ?? selectedModel;
  const { user } = useAuth();
  const navigate = useNavigate();
  const { toast, dismiss } = useToast();
  const { onDeploy } = useOutletContext<AppShellOutletContext | null>() ?? {};
  // An export since the page was opened has changed it.
  const repository = useBlueprintDetail(blueprintId ?? undefined, false).data?.githubUrl ?? blueprint.githubUrl;
  const [forking, setForking] = useState(false);
  const codegen = useCodeGeneration();
  const visibility = useVisibilityMutation(blueprintId);
  const pictures = usePictures(blueprintId);
  const [publicState, setPublicState] = useState(isPublic);
  const isPhone = useMediaQuery("(max-width: 639px)");
  const [historyOpen, setHistoryOpen] = useState(false);
  const historyMounted = useLinger(historyOpen);
  const consistencyReport = analyzeBlueprintConsistency(blueprint);
  const plan = buildPlanFor(blueprint);

  useEffect(() => {
    setPublicState(isPublic);
  }, [isPublic, blueprintId]);

  /** Fetches the project as a ZIP file. Putting it together takes the server a moment. */
  async function download(mode: "full" | "agent") {
    const notice = toast("Preparing your download…", "progress");
    try {
      await downloadBlueprintZip(blueprintId ?? undefined, blueprint, mode);
      toast("Your download has started", "success");
    } catch (error) {
      toast(messageOf(error), "error");
    } finally {
      dismiss(notice);
    }
  }

  async function handleRegenerate() {
    if (!blueprintId) return;

    regenAbortRef.current?.abort();
    const controller = new AbortController();
    regenAbortRef.current = controller;

    setRegenerating(true);
    setRegenStreaming(true);
    setRegenError(null);
    setRegenProgress(0);
    setRegenPartial({});
    setRegenAgentEvents([]);

    let gotSaved = false;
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
          case "status": {
            const { message } = event.data as { message?: string };
            if (message) {
              setRegenAgentEvents((prev) => [
                ...prev,
                { agent: "pm", status: "thinking", log: message, timestamp: new Date().toLocaleTimeString() },
              ]);
            }
            break;
          }
          case "section": {
            const data = event.data as { key: string; value: unknown };
            setRegenPartial((prev) => ({ ...prev, [data.key]: data.value }));
            break;
          }
          case "complete": {
            resultBlueprint = event.data as Blueprint;
            setRegenProgress(95);
            break;
          }
          case "saved": {
            gotSaved = true;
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

      if (!controller.signal.aborted) {
        // A dropped connection can end the stream without an error event.
        if (!resultBlueprint || !gotSaved) throw new Error(REGENERATION_INTERRUPTED);
        const withModel: Blueprint = {
          ...resultBlueprint,
          ...(resultBlueprint.modelUsed ? {} : { modelUsed: selectedModel }),
          ...(repository && { githubUrl: repository }),
        };
        toast("Blueprint regenerated successfully!", "success");
        if (onBlueprintUpdate) {
          onBlueprintUpdate(withModel);
        }
      }
    } catch (err) {
      if (controller.signal.aborted || (err instanceof Error && err.name === "AbortError")) return;
      // Stays on the page: this can take minutes, so a toast is easily missed.
      const message = err instanceof TypeError ? REGENERATION_INTERRUPTED : (err as Error).message;
      setRegenError(message || "Regeneration failed. Try again.");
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
        toast(
          isOwner && !publicState
            ? "Link copied. Only you can open it while the project is private."
            : "Link copied",
          "success",
        );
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
      navigate("/login", { state: { from: `/blueprint/${blueprintId}` } });
      return;
    }
    setForking(true);
    try {
      const res = await forkBlueprint(blueprintId);
      toast("Forked into your workspace", "success");
      navigate(`/blueprint/${res.id}`);
    } catch (err) {
      toast(messageOf(err), "error");
    } finally {
      setForking(false);
    }
  }

  function chooseVisibility(next: boolean) {
    if (!blueprintId || !user || next === publicState) return;
    visibility.mutate(next, {
      onSuccess: () => {
        setPublicState(next);
        toast(
          next
            ? "The project is now public and listed in the gallery"
            : "The project is now private",
          "success",
        );
      },
      onError: () => toast("Could not update visibility", "error"),
    });
  }

  const model = AVAILABLE_MODELS.find((m) => m.id === effectiveModel);
  const modelLabel = model?.provider === "auto" ? null : model?.label || effectiveModel;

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

  const summary = [
    blueprint.description?.trim().replace(/([\p{L}\p{N})])$/u, "$1."),
    blueprint.targetUsers && `For ${blueprint.targetUsers.replace(/\.$/, "")}.`,
  ].filter(Boolean).join(" ");
  const projectActions: DropdownItem[] = [
    ...(isPhone && blueprintId
      ? [{ label: "Copy share link", icon: <Link2 size={16} />, onClick: handleShare }]
      : []),
    ...(idea && !isOwner
      ? [
          {
            label: "Start from this idea",
            icon: <Lightbulb size={16} />,
            onClick: () => navigate(`/create?idea=${encodeURIComponent(idea)}`),
          },
        ]
      : []),
    {
      label: "Download project",
      icon: <Download size={16} />,
      onClick: () => void download("full"),
    },
    ...(isOwner
      ? [
          {
            label: repository ? "Update on GitHub" : "Export to GitHub",
            icon: <Github size={16} />,
            onClick: () => onDeploy?.("github"),
            disabled: !onDeploy,
          },
          ...(repository
            ? [
                {
                  label: "View on GitHub",
                  icon: <Github size={16} />,
                  onClick: () => window.open(repository, "_blank", "noopener,noreferrer"),
                },
              ]
            : []),
        ]
      : []),
    {
      label: "Verify in Build Coach",
      icon: <ShieldCheck size={16} />,
      onClick: () =>
        verifyBlueprintInBuildCoach({ blueprint, blueprintId, isPublic: publicState, onToast: toast }),
      separated: true,
    },
    {
      label: "Export for AI agent",
      icon: <Terminal size={16} />,
      onClick: () => void download("agent"),
    },
    {
      label: "Copy Blueprint JSON",
      icon: <Copy size={16} />,
      onClick: () => void copyBlueprintJson(blueprint, blueprintId, toast),
    },
    {
      label: "Download blueprint.json",
      icon: <FileJson size={16} />,
      onClick: () => downloadBlueprintJsonFile(blueprint, blueprintId, toast),
    },
    ...(isOwner && blueprintId
      ? [
          {
            label: regenerating ? "Regenerating…" : "Regenerate blueprint",
            icon: <RefreshCw size={16} />,
            onClick: handleRegenerate,
            disabled: regenerating,
            separated: true,
          },
          { label: "Version history", icon: <Clock size={16} />, onClick: () => setHistoryOpen(true) },
        ]
      : []),
    { label: "New project", icon: <Plus size={16} />, onClick: onReset, separated: true },
  ];

  return (
    <>
      <div ref={scrollRef} className="blueprint-scroll flex-1 min-h-0 overflow-y-auto custom-scrollbar relative">
        <section className="blueprint-stage" aria-labelledby="blueprint-title">
          <header className="blueprint-heading">
            <div className="blueprint-heading__picture">
              <AppCover name={blueprint.appName} cover={pictures && pictures.start} />
            </div>
            <div className="blueprint-heading__title">
              <h1 id="blueprint-title">{blueprint.appName}</h1>
              {blueprintId && isOwner && (
                <Dropdown
                  align="left"
                  header="Who can open this project"
                  trigger={
                    <button
                      type="button"
                      className="blueprint-visibility"
                      disabled={visibility.isPending}
                      aria-label={`Visibility: ${publicState ? "public" : "private"}`}
                    >
                      {publicState ? <Globe size={14} aria-hidden /> : <Lock size={14} aria-hidden />}
                      {publicState ? "Public" : "Private"}
                      <ChevronDown size={14} aria-hidden />
                    </button>
                  }
                  items={[
                    {
                      label: "Only you",
                      icon: publicState ? <Lock size={16} /> : <Check size={16} />,
                      onClick: () => chooseVisibility(false),
                    },
                    {
                      label: "Everyone, and it is listed in the gallery",
                      icon: publicState ? <Check size={16} /> : <Globe size={16} />,
                      onClick: () => chooseVisibility(true),
                    },
                  ]}
                />
              )}
            </div>
            <Summary text={summary} />
            <div className="blueprint-actions" role="group" aria-label="Project">
              {blueprintId && isOwner && (
                <>
                  <Link className="ui-button ui-button--primary" to={`/agent/${blueprintId}`}>
                    Open workspace
                  </Link>
                  <Button
                    icon={isPhone ? undefined : <Code2 size={16} aria-hidden />}
                    disabled={codegen.status === "running" || codegen.status === "checking"}
                    onClick={() => codegen.generate(effectiveModel)}
                  >
                    {codegen.status === "running" ? "Generating…" : "Generate app code"}
                  </Button>
                </>
              )}
              {blueprintId && !isOwner && (
                <>
                  <Button
                    variant="primary"
                    icon={<GitBranch size={16} aria-hidden />}
                    disabled={forking}
                    onClick={handleFork}
                  >
                    {forking ? "Forking…" : "Fork this blueprint"}
                  </Button>
                  <a
                    className="ui-button ui-button--secondary"
                    href={`/preview/${blueprintId}`}
                    target="_blank"
                    rel="noopener"
                  >
                    <Eye size={16} aria-hidden /> Try the app
                  </a>
                </>
              )}
              {blueprintId && !isPhone && (
                <Button icon={copied ? <Check size={16} aria-hidden /> : <Link2 size={16} aria-hidden />} onClick={handleShare}>
                  {copied ? "Copied" : "Copy link"}
                </Button>
              )}
              <Dropdown
                header={modelLabel ? `Planned with ${modelLabel}` : undefined}
                trigger={
                  <Button className="blueprint-actions__more" aria-label="Project actions" title="Project actions">
                    <MoreHorizontal size={18} aria-hidden />
                  </Button>
                }
                items={projectActions}
              />
            </div>
          </header>

          {isOwner && <CodegenStatus />}

          {regenError && (
            <div ref={showRegenError}>
              <ErrorBanner
                message={regenError}
                onRetry={handleRegenerate}
                onDismiss={() => setRegenError(null)}
              />
            </div>
          )}

          {visibility.isError && (
            <p
              className="text-xs mb-4 font-sans"
              style={{ color: "var(--color-danger)" }}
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
                features: Object.values(blueprint.features || {}).reduce((sum, items) => sum + items.length, 0),
                plan: plan.tasks.length + plan.stories.length,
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
            {/* On screen the tab says it already; this is for people who move by headings. */}
            <h2 className="sr-only">{TABS.find(({ id }) => id === activeTab)?.label}</h2>
            <div key={activeTab} className="blueprint-panel">
                {activeTab === "features" && <FeaturesPanel blueprint={blueprint} />}
                {activeTab === "plan" && (
                  <PlanPanel
                    blueprint={blueprint}
                    onRegenerate={isOwner && blueprintId ? handleRegenerate : undefined}
                  />
                )}
                {activeTab === "schema" && <SchemaPanel blueprint={blueprint} />}
                {activeTab === "api" && <ApiPanel blueprint={blueprint} />}
                {activeTab === "security" && <SecurityPanel blueprint={blueprint} />}
                {activeTab === "health" && <HealthPanel blueprint={blueprint} onSelectTab={setActiveTab} />}
                {activeTab === "ui" && <UiPanel blueprint={blueprint} blueprintId={blueprintId} pictures={pictures} />}
                {activeTab === "architecture" && <ArchPanel blueprint={blueprint} />}
                {activeTab === "diagrams" && (
                  <Suspense
                    fallback={<p className="p-8 text-zinc-400">Loading diagrams…</p>}
                  >
                    <DiagramsPanel blueprint={blueprint} />
                  </Suspense>
                )}

                {activeTab === "effort" && <EffortPanel blueprint={blueprint} />}
              </div>
          </div>
          {blueprintId && isOwner && historyMounted && (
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
      {refinement && isOwner && <RefinementChat blueprint={blueprint} {...refinement} />}
    </>
  );
}
