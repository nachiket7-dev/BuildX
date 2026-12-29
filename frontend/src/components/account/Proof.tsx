import { useState } from "react";
import { Link } from "react-router-dom";
import { useAuth } from "../../hooks/useAuth";
import { visitGithub } from "../../lib/github";
import { Refusal } from "../../lib/request";
import { Button } from "../ui/Button";
import { Check, Github } from "../ui/icons";
import { PasswordInput } from "../ui/PasswordInput";

/** Some things are only for the person themself: whoever knows the password, or was at GitHub a moment ago. */
export function useProof(returnTo: string) {
  const { user, confirmed, accept } = useAuth();
  const [password, setPassword] = useState("");
  const needsPassword = !confirmed && Boolean(user?.hasPassword);
  return {
    password,
    setPassword,
    confirmed,
    needsPassword,
    /** Without a password, GitHub has to be asked first. */
    isPossible: confirmed || needsPassword,
    askGithub: () => visitGithub("confirm", returnTo),
    async with<T>(work: (password?: string) => Promise<T>): Promise<T> {
      try {
        return await work(needsPassword ? password : undefined);
      } catch (error) {
        // What GitHub said is only good for a quarter of an hour.
        if (confirmed && user && error instanceof Refusal && error.status === 403) accept({ user, confirmed: false });
        throw error;
      }
    },
  };
}

export function Proof({ proof, disabled }: { proof: ReturnType<typeof useProof>; disabled: boolean }) {
  const { user } = useAuth();
  if (proof.confirmed) {
    return (
      <p className="account-proven">
        <Check size={16} aria-hidden /> GitHub has confirmed that it is you.
      </p>
    );
  }
  if (!proof.needsPassword) {
    return (
      <div className="account-proof">
        <p>First show that it is you. GitHub asks you for it, and sends you back here.</p>
        <Button onClick={proof.askGithub}>
          <Github size={16} />
          Confirm with GitHub
        </Button>
      </div>
    );
  }
  return (
    <div>
      <PasswordInput
        label="Current password"
        autoComplete="current-password"
        value={proof.password}
        onChange={(event) => proof.setPassword(event.target.value)}
        disabled={disabled}
      />
      {user?.githubLinked ? (
        <button type="button" className="auth-forgot text-link" onClick={proof.askGithub} disabled={disabled}>
          Confirm with GitHub instead
        </button>
      ) : (
        <Link className="auth-forgot text-link" to="/forgot-password">
          Forgot your password?
        </Link>
      )}
    </div>
  );
}
