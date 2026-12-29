import { useEffect, useRef, useState } from "react";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import { useAuth } from "../hooks/useAuth";
import { useEventCallback } from "../hooks/useEventCallback";
import { useToast } from "../hooks/useToast";
import { closeVisit, finishVisit, openVisit, type GithubAnswer, type GithubErrand } from "../lib/github";
import { messageOf } from "../lib/request";
import { AuthLayout } from "./AuthLayout";
import { BrandMark } from "./Logo";
import { FormError } from "./ui/FormError";
import { Github } from "./ui/icons";

const HEADINGS: Record<GithubErrand, string> = {
  login: "Signing in with GitHub",
  link: "Connecting GitHub",
  repositories: "Connecting your repositories",
  confirm: "Checking that it is you",
};
const DECLINED: Record<GithubErrand, string> = {
  login: "GitHub did not say who you are, because you did not allow it. You are not signed in.",
  link: "You did not allow it, so nothing was connected.",
  repositories: "You did not allow it, so BuildX cannot create a repository. You can still download the project as a ZIP file.",
  confirm: "GitHub did not confirm that it is you, because you did not allow it.",
};

/** Where GitHub sends people back to. */
export function GithubCallbackPage() {
  const [params] = useSearchParams();
  const navigate = useNavigate();
  const { user, accept } = useAuth();
  const { toast } = useToast();
  const [visit] = useState(openVisit);
  const [problem, setProblem] = useState("");
  const errand = visit?.errand ?? "login";

  const tell = ({ passwordRemoved, user: account }: GithubAnswer) => {
    if (passwordRemoved) {
      toast("You now sign in with GitHub. Your old password has ended, because your email address was never confirmed.", "info", {
        label: "Choose a new one",
        onClick: () => navigate("/account"),
      });
    } else if (errand === "link") toast("GitHub is connected", "success");
    else if (errand === "repositories") {
      if (account.githubRepositories) toast("BuildX can now export to your GitHub account", "success");
      else toast("GitHub did not give access to your repositories. Allow it there to export projects.", "error");
    }
  };

  const finish = useEventCallback(async () => {
    closeVisit();
    const code = params.get("code");
    if (!visit || params.get("state") !== visit.state) {
      setProblem("This sign-in is over, or was started in another window. Please start it again.");
    } else if (!code) {
      setProblem(params.get("error") === "access_denied" ? DECLINED[errand] : "GitHub could not complete this. Please start it again.");
    } else {
      try {
        const answer = await finishVisit(errand, code);
        accept(answer);
        navigate(visit.returnTo, { replace: true });
        tell(answer);
      } catch (error) {
        setProblem(messageOf(error));
      }
    }
  });
  // A code works once, and React may run an effect twice.
  const isStarted = useRef(false);
  useEffect(() => {
    if (isStarted.current) return;
    isStarted.current = true;
    void finish();
  }, [finish]);

  const back = user ? { to: visit?.returnTo ?? "/gallery?scope=mine", label: "Go back" } : { to: "/login", label: "Back to sign-in" };
  if (problem) {
    return (
      <AuthLayout title="GitHub" heading="That did not work." back={back}>
        <div className="auth-actions">
          <FormError>{problem}</FormError>
          <Link className="ui-button ui-button--primary ui-button--lg" to={back.to} replace>
            {back.label}
          </Link>
        </div>
      </AuthLayout>
    );
  }
  return (
    <AuthLayout title={HEADINGS[errand]} heading={HEADINGS[errand]} about="This takes a few seconds." back={back}>
      <div className="auth-exchange" role="status" aria-label={HEADINGS[errand]}>
        <span><Github size={24} aria-hidden /></span>
        <i aria-hidden />
        <span><BrandMark className="w-6 h-6" /></span>
      </div>
    </AuthLayout>
  );
}
