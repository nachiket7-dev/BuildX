import { useState } from "react";
import { Link, useLocation, useNavigate } from "react-router-dom";
import { useAuth } from "../hooks/useAuth";
import { useSubmit } from "../hooks/useSubmit";
import { useToast } from "../hooks/useToast";
import { requestPasswordLink, savePasswordFromLink, signIn } from "../lib/account";
import { visitGithub } from "../lib/github";
import { Refusal } from "../lib/request";
import { AuthLayout } from "./AuthLayout";
import { Button } from "./ui/Button";
import { FormError } from "./ui/FormError";
import { Github } from "./ui/icons";
import { Input } from "./ui/Input";
import { PasswordInput } from "./ui/PasswordInput";

const TO_SIGN_IN = { to: "/login", label: "Back to sign-in" };
const TO_ACCOUNT = { to: "/account", label: "Back to your account" };

/** Sends a link to choose a new password. */
export function ForgotPasswordPage() {
  const { user } = useAuth();
  const { state } = useLocation() as { state: { email?: string } | null };
  const [email, setEmail] = useState(user?.email ?? state?.email ?? "");
  const [sentTo, setSentTo] = useState("");
  const { isBusy, error, submit } = useSubmit();
  const back = user ? TO_ACCOUNT : TO_SIGN_IN;
  const send = () =>
    submit(async () => {
      await requestPasswordLink(email.trim());
      setSentTo(email.trim());
    });

  if (sentTo) {
    return (
      <AuthLayout
        title="Look in your mailbox"
        heading="Look in your mailbox."
        about={
          <>
            If <strong>{sentTo}</strong> has an account here, a link is on its way. It works once, and for one hour.
          </>
        }
        back={back}
      >
        <div className="auth-actions" role="status">
          <p>Nothing there after a few minutes? Look in your spam folder, or check the address.</p>
          <FormError>{error}</FormError>
          <Button size="lg" onClick={() => setSentTo("")}>Use another address</Button>
          <Button size="lg" variant="ghost" loading={isBusy} onClick={() => void send()}>Send it again</Button>
        </div>
      </AuthLayout>
    );
  }
  return (
    <AuthLayout
      title="Forgot your password"
      heading="Choose a new password."
      about="Enter the email address of your account, and you get a link for it."
      back={back}
    >
      <form
        onSubmit={(event) => {
          event.preventDefault();
          void send();
        }}
      >
        <Input
          type="email"
          label="Email address"
          autoComplete="email"
          value={email}
          onChange={(e) => setEmail(e.target.value)}
          required
          disabled={isBusy}
        />
        <FormError>{error}</FormError>
        <Button type="submit" variant="primary" size="lg" loading={isBusy}>
          Send the link
        </Button>
      </form>
      {!user && (
        <>
          <div className="auth-divider">or get in without a password</div>
          <Button onClick={() => visitGithub("login", "/account")} disabled={isBusy} size="lg">
            <Github size={17} />
            Continue with GitHub
          </Button>
        </>
      )}
    </AuthLayout>
  );
}

/** Where the link from the email leads. */
export function ResetPasswordPage() {
  // Behind the # so that no server gets to see it in an address.
  const token = new URLSearchParams(useLocation().hash.slice(1)).get("token");
  const [password, setPassword] = useState("");
  const [isOver, setIsOver] = useState(!token);
  const { accept } = useAuth();
  const { isBusy, error, submit } = useSubmit();
  const { toast } = useToast();
  const navigate = useNavigate();

  if (isOver) {
    return (
      <AuthLayout
        title="Get a new link"
        heading="This link does not work any more."
        about="A link to choose a new password works once, and for one hour. You can get another one at any time."
        back={TO_SIGN_IN}
      >
        <div className="auth-actions">
          <Link className="ui-button ui-button--primary ui-button--lg" to="/forgot-password">
            Get a new link
          </Link>
        </div>
      </AuthLayout>
    );
  }
  return (
    <AuthLayout
      title="Choose a new password"
      heading="Choose a new password."
      about="You are signed in with it at once, and signed out everywhere else."
      back={TO_SIGN_IN}
    >
      <form
        onSubmit={(event) => {
          event.preventDefault();
          void submit(async () => {
            try {
              const { email } = await savePasswordFromLink(token!, password);
              toast("Your new password is saved", "success");
              // Should this fail, they can sign in with it themselves.
              const answer = await signIn(email, password).catch(() => null);
              if (answer) accept(answer);
              navigate(answer ? "/create" : "/login", { replace: true });
            } catch (problem) {
              if (!(problem instanceof Refusal && problem.status === 410)) throw problem;
              setIsOver(true);
            }
          });
        }}
      >
        <PasswordInput
          label="New password"
          autoComplete="new-password"
          autoFocus
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          minLength={8}
          maxLength={128}
          helperText="Use at least 8 characters."
          disabled={isBusy}
        />
        <FormError>{error}</FormError>
        <Button type="submit" variant="primary" size="lg" loading={isBusy}>
          Save the password
        </Button>
      </form>
    </AuthLayout>
  );
}
