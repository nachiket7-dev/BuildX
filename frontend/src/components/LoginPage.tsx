import { useState } from "react";
import { Link, Navigate, useLocation, useNavigate, useSearchParams } from "react-router-dom";
import { useAuth } from "../hooks/useAuth";
import { useSubmit } from "../hooks/useSubmit";
import { signIn, signUp } from "../lib/account";
import { visitGithub } from "../lib/github";
import { AuthLayout } from "./AuthLayout";
import { Button } from "./ui/Button";
import { FormError } from "./ui/FormError";
import { Github } from "./ui/icons";
import { Input } from "./ui/Input";
import { PasswordInput } from "./ui/PasswordInput";
import { SegmentedControl } from "./ui/SegmentedControl";

type AuthTab = "login" | "signup";

export function LoginPage() {
  const [searchParams, setSearchParams] = useSearchParams();
  const tab: AuthTab = searchParams.get("mode") === "signup" ? "signup" : "login";
  const isNew = tab === "signup";
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const { user, authReady, ended, accept } = useAuth();
  const { isBusy, error, setError, submit } = useSubmit();
  const navigate = useNavigate();
  const { state } = useLocation() as { state: { from?: string } | null };
  const from = state?.from && !state.from.startsWith("/login") ? state.from : "/create";

  if (authReady && user && !ended) return <Navigate to={from} replace />;

  return (
    <AuthLayout
      title={isNew ? "Create account" : "Sign in"}
      heading={isNew ? "Make room for your ideas." : "Welcome back."}
      about={
        isNew
          ? "Create an account to start your first project."
          : ended
            ? "Your session has ended. Sign in again to go on where you were."
            : "Sign in to return to your projects."
      }
    >
      <SegmentedControl
        ariaLabel="Account action"
        value={tab}
        onChange={(next: AuthTab) => {
          setSearchParams(next === "signup" ? { mode: "signup" } : {}, { replace: true, state });
          setError("");
        }}
        options={[
          { value: "login", label: "Sign in" },
          { value: "signup", label: "Create account" },
        ]}
      />
      <form
        onSubmit={(event) => {
          event.preventDefault();
          void submit(async () => {
            accept(await (isNew ? signUp(name, email, password) : signIn(email, password)));
            navigate(from, { replace: true });
          });
        }}
      >
        {isNew && (
          <Input
            label="Your name"
            autoComplete="name"
            value={name}
            onChange={(e) => setName(e.target.value)}
            required
            disabled={isBusy}
          />
        )}
        <Input
          type="email"
          label="Email address"
          autoComplete="email"
          value={email}
          onChange={(e) => setEmail(e.target.value)}
          required
          disabled={isBusy}
        />
        <div>
          <PasswordInput
            label="Password"
            autoComplete={isNew ? "new-password" : "current-password"}
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            minLength={isNew ? 8 : undefined}
            helperText={isNew ? "Use at least 8 characters." : undefined}
            disabled={isBusy}
          />
          {!isNew && (
            <Link className="auth-forgot text-link" to="/forgot-password" state={{ email }}>
              Forgot your password?
            </Link>
          )}
        </div>
        <FormError>{error}</FormError>
        <Button type="submit" variant="primary" size="lg" loading={isBusy}>
          {isNew ? "Create account" : "Sign in"}
        </Button>
      </form>
      <div className="auth-divider">or continue with</div>
      <Button onClick={() => visitGithub("login", from)} disabled={isBusy} size="lg">
        <Github size={17} />
        GitHub
      </Button>
      {isNew && (
        <p className="auth-small">
          What BuildX stores about you, and who else gets to see it: <Link className="text-link" to="/privacy">Privacy</Link>
        </p>
      )}
    </AuthLayout>
  );
}
