import { RouteLoading } from "./ui/RouteLoading";
import { AVAILABLE_MODELS, useModel, type ModelId } from "../hooks/useModel";
import { useToast } from "../hooks/useToast";
import { lazy, Suspense, useCallback, useEffect, useState } from "react";
import { Outlet, useLocation, useNavigate, useSearchParams } from "react-router-dom";
import { Header } from "./Header";
import { Sidebar } from "./Sidebar";
import { SkipLink } from "./SkipLink";
import { BlueprintSessionProvider } from "../hooks/useBlueprintSession";
import { VFSProvider } from "../context/VFSContext";
import { CodeGenerationProvider } from "../context/CodeGenerationContext";
import { useAuth } from "../hooks/useAuth";
import { useBlueprintDetail } from "../hooks/useBlueprints";
import { useLinger } from "../hooks/useLinger";
import { useMediaQuery } from "../hooks/useMediaQuery";
import { ErrorBoundary } from "./ErrorBoundary";
import type { PaletteAction } from "./CommandPalette";
import type { ExportTarget } from "./DeployModal";
const DeployModal = lazy(() =>
  import("./DeployModal").then((m) => ({ default: m.DeployModal })),
);
const CommandPalette = lazy(() =>
  import("./CommandPalette").then((m) => ({ default: m.CommandPalette })),
);
export type AppShellOutletContext = {
  onDeploy?: (target?: ExportTarget) => void;
};
const FULL_BLEED_ROUTES = ["/agent", "/gallery", "/account", "/privacy"];

export function AppShell() {
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [isDeployModalOpen, setIsDeployModalOpen] = useState(false);
  const exportMounted = useLinger(isDeployModalOpen);
  const [exportTarget, setExportTarget] = useState<ExportTarget>("zip");
  const [isGlobalPaletteOpen, setIsGlobalPaletteOpen] = useState(false);
  const { pathname } = useLocation();
  const navigate = useNavigate();
  const { setSelectedModel } = useModel();
  const { toast } = useToast();
  const { user, authReady } = useAuth();
  const desktop = useMediaQuery("(min-width: 1024px)");

  // The list of projects is for the studio. These pages need the room, or have nothing to do with it.
  const isFullBleed = FULL_BLEED_ROUTES.some((route) =>
    pathname.startsWith(route),
  );
  const isAgentPage = pathname.startsWith("/agent");
  const canShowSidebar = Boolean(user && authReady && !isFullBleed);
  const sidebarVisible = canShowSidebar && sidebarOpen;
  const routeIdMatch = pathname.match(/\/(?:agent|blueprint)\/([^/]+)/);
  const routeId = routeIdMatch ? routeIdMatch[1] : undefined;
  const { data: activeBlueprint } = useBlueprintDetail(
    routeId,
    Boolean(routeId),
  );
  // Offer export only once the project is known to exist and be readable.
  const canExport = Boolean(user && routeId && activeBlueprint);
  // Only the IDE owns internal scroll panes; the project picker is a normal page.
  const isAgentWorkspace = isAgentPage && Boolean(routeId);
  const openExport = useCallback((target: ExportTarget = "zip") => {
    setExportTarget(target);
    setIsDeployModalOpen(true);
  }, []);

  useEffect(() => {
    setSidebarOpen(desktop && canShowSidebar);
  }, [desktop, canShowSidebar]);
  useEffect(() => {
    if (!desktop) setSidebarOpen(false);
  }, [pathname, desktop]);
  useEffect(() => {
    setIsDeployModalOpen(false);
  }, [routeId]);
  // Whoever allowed an export on GitHub comes back to the dialog.
  const [params, setParams] = useSearchParams();
  const isBackFromGithub = params.get("export") === "github";
  useEffect(() => {
    if (!isBackFromGithub || !canExport) return;
    openExport("github");
    setParams((current) => {
      current.delete("export");
      return current;
    }, { replace: true });
  }, [isBackFromGithub, canExport, openExport, setParams]);

  // Global Cmd+K for non-agent pages (agent pages have their own handler)
  useEffect(() => {
    if (isAgentPage) return; // Agent page manages its own palette
    const handleKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setIsGlobalPaletteOpen((prev) => !prev);
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [isAgentPage]);

  const handleGlobalPaletteAction = useCallback(
    (action: PaletteAction) => {
      switch (action.type) {
        case "action":
          if (action.id === "deploy-github" || action.id === "export-zip") {
            if (canExport) openExport(action.id === "deploy-github" ? "github" : "zip");
          } else if (action.id === "open-studio") {
            navigate("/create");
          } else if (action.id === "open-gallery") {
            navigate("/gallery");
          } else if (action.id === "open-workspace") {
            navigate("/agent");
          }
          break;
        case "model": {
          const label = AVAILABLE_MODELS.find((m) => m.id === action.modelKey)?.label || action.modelKey;
          setSelectedModel(action.modelKey as ModelId);
          toast(`Model switched to ${label}`, "info");
          break;
        }
        default:
          break;
      }
    },
    [navigate, canExport, openExport, setSelectedModel, toast],
  );

  return (
    <VFSProvider key={`${user?.id ?? "guest"}:${routeId ?? "none"}`}>
      <BlueprintSessionProvider>
        <div className="app-shell">
          <SkipLink />

          {/* ── GLOBAL HEADER: Fixed top anchor (h-16 shrink-0 z-30) ── */}
          <Header
            onToggleSidebar={() => setSidebarOpen(!sidebarOpen)}
            showSidebarToggle={canShowSidebar}
            sidebarOpen={sidebarVisible}
            projectTitle={activeBlueprint?.appName}
            onOpenCommandPalette={() => {
              if (isAgentPage) {
                window.dispatchEvent(new CustomEvent("buildx:open-palette"));
              } else {
                setIsGlobalPaletteOpen(true);
              }
            }}
            onDeploy={
              canExport ? () => openExport() : undefined
            }
          />

          {/* ── BELOW-HEADER LAYOUT: Fixed Sidebar + Main Workspace Scroll ── */}
          <div className="flex-1 flex min-h-0 w-full overflow-hidden min-w-0 relative z-10">
            {canShowSidebar && (
              <Sidebar
                isOpen={sidebarVisible}
                onToggle={() => setSidebarOpen(!sidebarOpen)}
              />
            )}

            <div
              id="main-content"
              tabIndex={-1}
              className={`app-shell__main flex-1 h-full min-h-0 min-w-0 ${
                isFullBleed ? "w-full m-0 p-0" : ""
              } ${
                isAgentWorkspace
                  ? "overflow-hidden"
                  : "overflow-y-auto custom-scrollbar"
              } flex flex-col relative z-10`}
              style={{ marginLeft: sidebarVisible && desktop ? 280 : 0 }}
            >
              <CodeGenerationProvider blueprintId={routeId}>
                <ErrorBoundary resetKey={pathname}>
                  <Suspense
                    fallback={<RouteLoading label="Opening your project" />}
                  >
                    <Outlet
                      context={
                        {
                          onDeploy: canExport ? openExport : undefined,
                        } satisfies AppShellOutletContext
                      }
                    />
                  </Suspense>
                </ErrorBoundary>
              </CodeGenerationProvider>
            </div>
          </div>

          <Suspense fallback={null}>
            {exportMounted && (
              <DeployModal
                isOpen={isDeployModalOpen}
                onClose={() => setIsDeployModalOpen(false)}
                blueprintId={routeId}
                initialTarget={exportTarget}
              />
            )}

            {/* Global Command Palette (non-agent pages) */}
            {!isAgentPage && isGlobalPaletteOpen && (
              <CommandPalette
                isOpen={isGlobalPaletteOpen}
                onClose={() => setIsGlobalPaletteOpen(false)}
                onAction={handleGlobalPaletteAction}
                appName="BuildX"
                scope="global"
                canExport={canExport}
                isOwner={activeBlueprint?.isOwner}
              />
            )}
          </Suspense>
        </div>
      </BlueprintSessionProvider>
    </VFSProvider>
  );
}
