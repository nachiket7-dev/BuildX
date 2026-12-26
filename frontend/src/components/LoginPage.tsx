import { Logo } from "./Logo";
import { Constellation } from "./constellation/Constellation";
import { useEffect, useState } from "react";
import { motion, useReducedMotion } from "framer-motion";
import { Navigate, useLocation, useNavigate, useSearchParams, Link } from "react-router-dom";
import { ArrowLeft, ArrowRight, Eye, EyeOff, Github } from "./ui/icons";
import { useAuth } from "../hooks/useAuth";
import { rise, timed } from "../lib/motion";
import { startGithubOAuth } from "../lib/utils";
import { PageHead } from "./PageHead";
import { Button } from "./ui/Button";
import { Input } from "./ui/Input";
import { SegmentedControl } from "./ui/SegmentedControl";
type AuthTab = "login" | "signup";
export function LoginPage() {
  const reducedMotion = useReducedMotion();
  const [searchParams, setSearchParams] = useSearchParams();
  const modeParam: AuthTab = searchParams.get("mode") === "signup" ? "signup" : "login";
  const [tab, setTab] = useState<AuthTab>(modeParam);
  useEffect(() => {
    setTab(modeParam);
  }, [modeParam]);
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const { user, authReady, login, signup, isLoading, error, clearError } =
    useAuth();
  const navigate = useNavigate();
  const location = useLocation();

  const from = (location.state as { from?: string } | null)?.from?.startsWith(
    "/login",
  )
    ? "/create"
    : (location.state as { from?: string } | null)?.from || "/create";

  if (authReady && user) {
    return <Navigate to={from} replace />;
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (isLoading) return;
    try {
      if (tab === "login") {
        await login(email, password);
      } else {
        await signup(name, email, password);
      }
      navigate(from, { replace: true });
    } catch {
      // Error surfaced via useAuth
    }
  }

  function switchTab(newTab: AuthTab) {
    setTab(newTab);
    setSearchParams(newTab === "signup" ? { mode: "signup" } : {}, {
      replace: true,
    });
    clearError();
  }

  function handleGithubOAuth() {
    startGithubOAuth("login", from);
  }

  return (
    <motion.main
      className="auth-page"
      initial={reducedMotion ? false : { opacity: 0 }}
      animate={{ opacity: 1 }}
      transition={timed(reducedMotion)}
    >
      <PageHead
        title={tab === "login" ? "Sign in — BuildX" : "Create account — BuildX"}
        description="Sign in to your BuildX workspace."
      />
      <aside className="auth-story page-grid">
        <Constellation seed="buildx-auth" size={480} static className="auth-constellation" />
        <Link className="brand-lockup" to="/" aria-label="BuildX home">
          <Logo />
        </Link>
        <div>
          <p className="eyebrow">YOUR NEXT IDEA HAS A HOME</p>
          <h2>
            A little thought.
            <br />A lot of possibility.
          </h2>
          <p>
            Go from the first idea to a blueprint you understand and code you
            can make your own.
          </p>
          <div className="auth-steps">
            <span>
              01 <strong>Describe your idea</strong>
            </span>
            <span>
              02 <strong>Explore the blueprint</strong>
            </span>
            <span>
              03 <strong>Build in your workspace</strong>
            </span>
          </div>
        </div>
        <span>Made for the way ideas take shape.</span>
      </aside>
      <section className="auth-form-region page-grid">
        <Link className="brand-lockup auth-mobile-brand" to="/" aria-label="BuildX home">
          <Logo size="sm" />
        </Link>
        <Link className="landing-text-link" to="/">
          <ArrowLeft size={14} />
          Back to BuildX
        </Link>
        <motion.div className="auth-form-card" {...rise(reducedMotion)}>
          <div className="auth-mobile-steps" aria-hidden="true">
            <span>01 Brief</span>
            <i />
            <span>02 Blueprint</span>
            <i />
            <span>03 Cortex IDE</span>
          </div>
          <p className="eyebrow">LET’S GET YOU BUILDING</p>
          <h1>
            {tab === "login" ? "Welcome back." : "Make room for your ideas."}
          </h1>
          <p>
            {tab === "login"
              ? "Sign in to return to your projects."
              : "Create an account to start your first project."}
          </p>
          <SegmentedControl
            ariaLabel="Account action"
            value={tab}
            onChange={switchTab}
            options={[
              { value: "login", label: "Sign in" },
              { value: "signup", label: "Create account" },
            ]}
          />
          <form onSubmit={handleSubmit}>
            {tab === "signup" && (
              <Input
                label="Your name"
                autoComplete="name"
                value={name}
                onChange={(e) => setName(e.target.value)}
                required
                disabled={isLoading}
              />
            )}
            <Input
              type="email"
              label="Email address"
              autoComplete="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              required
              disabled={isLoading}
            />
            <div>
              <Input
                type={showPassword ? "text" : "password"}
                label="Password"
                autoComplete={
                  tab === "login" ? "current-password" : "new-password"
                }
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                minLength={tab === "signup" ? 8 : undefined}
                helperText={tab === "signup" ? "Use at least 8 characters." : undefined}
                required
                disabled={isLoading}
                endAdornment={
                  <button
                    type="button"
                    className="auth-pw-toggle"
                    onClick={() => setShowPassword((prev) => !prev)}
                    aria-label={showPassword ? "Hide password" : "Show password"}
                    aria-pressed={showPassword}
                    disabled={isLoading}
                  >
                    {showPassword ? <EyeOff size={15} /> : <Eye size={15} />}
                  </button>
                }
              />
            </div>
            {error && (
              <div
                role="alert"
                className="rounded-lg border border-red-500/25 bg-red-500/10 px-3 py-2 text-sm text-red-300"
              >
                {error}
              </div>
            )}
            <Button
              type="submit"
              variant="primary"
              size="lg"
              loading={isLoading}
            >
              {tab === "login" ? "Sign in" : "Create account"}
              <ArrowRight size={16} />
            </Button>
          </form>
          <div className="auth-divider">or continue with</div>
          <Button onClick={handleGithubOAuth} disabled={isLoading} size="lg">
            <Github size={17} />
            GitHub
          </Button>
        </motion.div>
      </section>
    </motion.main>
  );
}
