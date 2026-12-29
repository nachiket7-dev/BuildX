import { LandingPreloader } from "./components/LandingPreloader";
import { RouteLoading } from "./components/ui/RouteLoading";
import {
  lazy,
  Suspense,
  useCallback,
  useRef,
  useEffect,
  useState,
} from "react";
import {
  Routes,
  Route,
  Navigate,
  Link,
  useLocation,
  useParams,
} from "react-router-dom";
import { useAuthProvider, AuthContext } from "./hooks/useAuth";
import { HomePage } from "./components/HomePage";
import { ProtectedRoute } from "./components/ProtectedRoute";
import { ServerNotice } from "./components/ServerNotice";
import { ErrorBoundary } from "./components/ErrorBoundary";
import { Logo } from "./components/Logo";
import {
  loadAccountPage,
  loadAgentPage,
  loadAppShell,
  loadBlueprintPage,
  loadGalleryPage,
  loadGithubCallbackPage,
  loadLoginPage,
  loadPasswordPages,
  loadPrivacyPage,
} from "./lib/routeChunks";
const StandalonePreview = lazy(() => import('./components/StandalonePreview'));
const AppShell = lazy(() =>
  loadAppShell().then((m) => ({ default: m.AppShell })),
);
const BlueprintPage = lazy(() =>
  loadBlueprintPage().then((m) => ({
    default: m.BlueprintPage,
  })),
);
const GalleryPage = lazy(() =>
  loadGalleryPage().then((m) => ({ default: m.GalleryPage })),
);
const AgentPage = lazy(() =>
  loadAgentPage().then((m) => ({ default: m.AgentPage })),
);
const LoginPage = lazy(() =>
  loadLoginPage().then((m) => ({ default: m.LoginPage })),
);
const GithubCallbackPage = lazy(() =>
  loadGithubCallbackPage().then((m) => ({ default: m.GithubCallbackPage })),
);
const ForgotPasswordPage = lazy(() =>
  loadPasswordPages().then((m) => ({ default: m.ForgotPasswordPage })),
);
const ResetPasswordPage = lazy(() =>
  loadPasswordPages().then((m) => ({ default: m.ResetPasswordPage })),
);
const AccountPage = lazy(() =>
  loadAccountPage().then((m) => ({ default: m.AccountPage })),
);
const PrivacyPage = lazy(() =>
  loadPrivacyPage().then((m) => ({ default: m.PrivacyPage })),
);
const ComponentPreview = import.meta.env.DEV
  ? lazy(() => import("./components/ComponentPreview"))
  : null;
function WorkspaceRedirect() {
  const { id } = useParams();
  return <Navigate to={id ? `/agent/${id}` : "/agent"} replace />;
}
function hasEnteredThisSession(): boolean {
  try {
    return typeof sessionStorage !== "undefined" && sessionStorage.getItem("buildx_entered") === "1";
  } catch {
    return false;
  }
}

export function shouldShowEntrancePreloader(
  pathname: string,
  hasEntered: boolean = hasEnteredThisSession(),
): boolean {
  return pathname === "/" && !hasEntered;
}

export default function App() {
  const { pathname } = useLocation();
  const [entering, setEntering] = useState(() => shouldShowEntrancePreloader(pathname));
  const content = useRef<HTMLDivElement>(null);
  const finishEntrance = useCallback(() => {
    try {
      if (typeof sessionStorage !== "undefined") sessionStorage.setItem("buildx_entered", "1");
    } catch {
      // Ignore storage access errors in restricted browser contexts.
    }
    setEntering(false);
  }, []);
  useEffect(() => {
    if (entering && pathname !== "/") finishEntrance();
  }, [entering, pathname, finishEntrance]);
  useEffect(() => {
    if (content.current) content.current.inert = entering;
  }, [entering]);
  const auth = useAuthProvider();
  return (
    <AuthContext.Provider value={auth}>
      <ServerNotice />
      {entering && <LandingPreloader onComplete={finishEntrance} />}
      <div
        className={`boot-content ${entering ? "boot-content--entering" : ""}`}
        ref={content}
        aria-hidden={entering || undefined}
      >
        <ErrorBoundary resetKey={pathname}>
          <Suspense fallback={<RouteLoading />}>
            <Routes>
              <Route path="/preview/:id" element={<StandalonePreview />} />
              <Route path="/" element={<HomePage ready={!entering} />} />
              {["/home", "/landing"].map((path) => (
                <Route
                  key={path}
                  path={path}
                  element={<Navigate to="/" replace />}
                />
              ))}
              <Route path="/login" element={<LoginPage />} />
              {["/auth", "/signin"].map((path) => (
                <Route
                  key={path}
                  path={path}
                  element={<Navigate to="/login" replace />}
                />
              ))}
              <Route
                path="/signup"
                element={<Navigate to="/login?mode=signup" replace />}
              />
              <Route path="/login/callback" element={<GithubCallbackPage />} />
              <Route path="/forgot-password" element={<ForgotPasswordPage />} />
              <Route path="/reset-password" element={<ResetPasswordPage />} />
              <Route
                path="/auth/callback"
                element={<Navigate to="/login/callback" replace />}
              />
              {ComponentPreview && (
                <Route path="/__components" element={<ComponentPreview />} />
              )}
              <Route element={<AppShell />}>
                <Route path="/create" element={<BlueprintPage />} />
                {["/blueprints/new", "/new", "/builder"].map((path) => (
                  <Route
                    key={path}
                    path={path}
                    element={<Navigate to="/create" replace />}
                  />
                ))}
                <Route path="/gallery" element={<GalleryPage />} />
                {[
                  "/blueprints",
                  "/dashboard",
                  "/projects",
                  "/community",
                  "/explore",
                ].map((path) => (
                  <Route
                    key={path}
                    path={path}
                    element={<Navigate to="/gallery" replace />}
                  />
                ))}
                <Route path="/blueprint/:id" element={<BlueprintPage />} />
                <Route path="/privacy" element={<PrivacyPage />} />
                <Route
                  path="/account"
                  element={
                    <ProtectedRoute>
                      <AccountPage />
                    </ProtectedRoute>
                  }
                />
                <Route
                  path="/agent"
                  element={
                    <ProtectedRoute>
                      <AgentPage />
                    </ProtectedRoute>
                  }
                />
                <Route
                  path="/agent/:id"
                  element={
                    <ProtectedRoute>
                      <AgentPage />
                    </ProtectedRoute>
                  }
                />
                {["/ide", "/ide/:id", "/workspace", "/workspace/:id"].map(
                  (path) => (
                    <Route
                      key={path}
                      path={path}
                      element={<WorkspaceRedirect />}
                    />
                  ),
                )}
              </Route>
              <Route
                path="*"
                element={
                  <div className="page-grid flex min-h-[100dvh] flex-col">
                    <header className="marketing-header">
                      <div className="landing-container marketing-header-inner w-full">
                        <Link className="brand-lockup" to="/" aria-label="BuildX home">
                          <Logo />
                        </Link>
                      </div>
                    </header>
                    <main className="route-loading flex-1">
                      <h1>Page not found</h1>
                      <p>
                        This address does not exist, or the page has moved.
                      </p>
                      <div className="flex flex-wrap items-center justify-center gap-3">
                        <Link className="ui-button ui-button--primary" to="/create">
                          Open Studio
                        </Link>
                        <Link className="ui-button ui-button--secondary" to="/gallery">
                          Browse gallery
                        </Link>
                        <Link className="ui-button ui-button--ghost" to="/">
                          Home
                        </Link>
                      </div>
                    </main>
                  </div>
                }
              />
            </Routes>
          </Suspense>
        </ErrorBoundary>
      </div>
    </AuthContext.Provider>
  );
}
