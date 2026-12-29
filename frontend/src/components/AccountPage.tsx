import { useState, type ReactNode } from "react";
import { motion, useReducedMotion } from "framer-motion";
import { Link, useSearchParams } from "react-router-dom";
import { useAuth } from "../hooks/useAuth";
import { useSubmit } from "../hooks/useSubmit";
import { useToast } from "../hooks/useToast";
import { changePassword, disconnectGithub, removeRepositoryAccess, type SignedIn } from "../lib/account";
import { visitGithub } from "../lib/github";
import { rise } from "../lib/motion";
import { DeleteAccountDialog } from "./account/DeleteAccountDialog";
import { Proof, useProof } from "./account/Proof";
import { PageHead } from "./PageHead";
import { Button } from "./ui/Button";
import { FormError } from "./ui/FormError";
import { PasswordInput } from "./ui/PasswordInput";

/** One thing about the account, and what can be done about it. */
function Row({ title, children, action }: { title: string; children: ReactNode; action?: ReactNode }) {
  return (
    <div className="account-row">
      <div>
        <h3>{title}</h3>
        <p>{children}</p>
      </div>
      {action}
    </div>
  );
}

function PasswordForm({ onClose }: { onClose: () => void }) {
  const { user } = useAuth();
  const { toast } = useToast();
  const { isBusy, error, submit } = useSubmit();
  const proof = useProof("/account?open=password");
  const [newPassword, setNewPassword] = useState("");
  const { accept } = useAuth();
  return (
    <form
      className="account-form"
      aria-label={user?.hasPassword ? "Change your password" : "Choose a password"}
      onSubmit={(event) => {
        event.preventDefault();
        void submit(async () => {
          accept(await proof.with((password) => changePassword(newPassword, password)));
          toast("Your new password is saved", "success");
          onClose();
        });
      }}
    >
      <Proof proof={proof} disabled={isBusy} />
      {proof.isPossible && (
        <>
          <PasswordInput
            label="New password"
            autoComplete="new-password"
            value={newPassword}
            onChange={(event) => setNewPassword(event.target.value)}
            minLength={8}
            maxLength={128}
            helperText="Use at least 8 characters. Every other device gets signed out."
            disabled={isBusy}
          />
          <FormError>{error}</FormError>
        </>
      )}
      <div className="account-form__actions">
        {proof.isPossible && <Button type="submit" variant="primary" loading={isBusy}>Save the password</Button>}
        <Button variant="ghost" onClick={onClose} disabled={isBusy}>Cancel</Button>
      </div>
    </form>
  );
}

function GithubSection() {
  const { user, accept } = useAuth();
  const { toast } = useToast();
  const { isBusy, error, submit } = useSubmit();
  const [isUnclear, setIsUnclear] = useState(false);
  if (!user) return null;

  const end = (work: () => Promise<SignedIn & { revoked: boolean }>, message: string) =>
    submit(async () => {
      const { revoked, ...answer } = await work();
      accept(answer);
      setIsUnclear(!revoked);
      toast(message, "success");
    });

  return (
    <section aria-labelledby="account-github">
      <h2 id="account-github">GitHub</h2>
      <Row
        title="Signing in"
        action={
          user.githubLinked ? (
            <Button
              onClick={() => void end(disconnectGithub, "GitHub is disconnected")}
              disabled={isBusy || !user.hasPassword}
              aria-describedby={user.hasPassword ? undefined : "account-needs-password"}
            >
              Disconnect
            </Button>
          ) : (
            <Button onClick={() => visitGithub("link", "/account")}>Connect GitHub</Button>
          )
        }
      >
        {user.githubLinked ? (
          <>
            Connected. You can sign in with your GitHub account.
            {!user.hasPassword && (
              <span id="account-needs-password"> It is your only way in, so choose a password before you disconnect it.</span>
            )}
          </>
        ) : (
          "Not connected. BuildX would only get to see your public profile and your email addresses."
        )}
      </Row>
      <Row
        title="Your repositories"
        action={
          user.githubRepositories && (
            <Button onClick={() => void end(removeRepositoryAccess, "BuildX has no access to your repositories any more")} disabled={isBusy}>
              Remove access
            </Button>
          )
        }
      >
        {user.githubRepositories
          ? "BuildX has access, to create repositories for your projects and to update them. GitHub has a single permission for this, and it covers all of your repositories."
          : "BuildX has no access. It asks for it when you export a project to GitHub."}
      </Row>
      <FormError>{error}</FormError>
      {isUnclear && (
        <p className="account-hint" role="status">
          GitHub has not confirmed that the access has ended. To be sure, look for BuildX in{" "}
          <a className="text-link" href="https://github.com/settings/applications" target="_blank" rel="noreferrer">
            your GitHub settings
          </a>{" "}
          and revoke it there.
        </p>
      )}
    </section>
  );
}

export function AccountPage() {
  const { user } = useAuth();
  const reducedMotion = useReducedMotion();
  // In the address, so that it is still open after a visit to GitHub.
  const [params, setParams] = useSearchParams();
  const open = params.get("open");
  const show = (part?: "password" | "delete") => setParams(part ? { open: part } : {}, { replace: true });
  if (!user) return null;
  return (
    <motion.main className="account-page" {...rise(reducedMotion)}>
      <PageHead title="Your account" description="Your password, GitHub, and your data." />
      <header>
        <h1>Your account</h1>
        <p>
          <strong>{user.name}</strong>
          <span>{user.email}</span>
        </p>
      </header>
      <section aria-labelledby="account-password">
        <h2 id="account-password">Password</h2>
        {open === "password" ? (
          <PasswordForm onClose={() => show()} />
        ) : (
          <Row
            title={user.hasPassword ? "You have a password" : "You have no password"}
            action={<Button onClick={() => show("password")}>{user.hasPassword ? "Change it" : "Choose one"}</Button>}
          >
            {user.hasPassword
              ? "You can sign in with it and your email address."
              : "You sign in with GitHub. With a password, you could also sign in without it."}
          </Row>
        )}
      </section>
      <GithubSection />
      <section aria-labelledby="account-data">
        <h2 id="account-data">Your data</h2>
        <Row title="What BuildX stores" action={<Link className="ui-button ui-button--secondary" to="/privacy">Read it</Link>}>
          What there is about you, who else gets to see it, and for how long.
        </Row>
        <Row title="Delete your account" action={<Button variant="danger" onClick={() => show("delete")}>Delete account</Button>}>
          Deletes your account and all of your projects, for good.
        </Row>
      </section>
      <DeleteAccountDialog isOpen={open === "delete"} onClose={() => show()} />
    </motion.main>
  );
}
