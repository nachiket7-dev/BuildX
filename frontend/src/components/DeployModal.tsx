import { useEffect, useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { Link, useLocation } from "react-router-dom";
import {
  Archive,
  ArrowUpRight,
  Check,
  Copy,
  Github,
  Globe,
  Terminal,
} from './ui/icons';
import type { SavedBlueprint } from "../lib/types";
import {
  createBlueprintPreviewLink,
  downloadAgentExportZip,
  downloadBlueprintZip,
  exportBlueprintToGithub,
} from "../lib/api";
import { useAuth } from "../hooks/useAuth";
import { useBlueprintDetail } from "../hooks/useBlueprints";
import { useSubmit } from "../hooks/useSubmit";
import { visitGithub } from "../lib/github";
import { queryKeys } from "../lib/queryKeys";
import { Refusal } from "../lib/request";
import { Modal } from "./ui/Modal";
import { Button } from "./ui/Button";
import { FormError } from "./ui/FormError";

export type ExportTarget = "sandbox" | "github" | "zip" | "agent";
/** What people can take along from the project of somebody else. */
const FOR_EVERYONE: ExportTarget[] = ["zip", "agent"];
const targets = [
  {
    id: "sandbox" as const,
    title: "Create preview link",
    description: "Opens the app for one hour, for everyone who has the link.",
    done: "Your preview link is ready",
    Icon: Globe,
  },
  {
    id: "github" as const,
    title: "Export to GitHub",
    description: "Creates a private repository in your GitHub account.",
    done: "Your project is on GitHub",
    Icon: Github,
  },
  {
    id: "zip" as const,
    title: "Download source ZIP",
    description: "All files of the project, to go on with on your computer.",
    done: "Your download has started",
    Icon: Archive,
  },
  {
    id: "agent" as const,
    title: "Export for AI coding agent",
    description: "AGENTS.md, a tasks.md checklist, and rules for Cursor.",
    done: "Your download has started",
    Icon: Terminal,
  },
];

function CopyLink({ url, onError }: { url: string; onError: (message: string) => void }) {
  const [isCopied, setIsCopied] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout>>();
  useEffect(() => () => clearTimeout(timer.current), []);
  const copy = () =>
    navigator.clipboard.writeText(new URL(url, window.location.origin).href).then(
      () => {
        setIsCopied(true);
        clearTimeout(timer.current);
        timer.current = setTimeout(() => setIsCopied(false), 2000);
      },
      () => onError("Could not copy the link. Open it instead."),
    );
  return (
    <Button onClick={() => void copy()} icon={isCopied ? <Check size={14} /> : <Copy size={14} />}>
      {isCopied ? "Copied" : "Copy link"}
    </Button>
  );
}

function ExportForm({ project, initialTarget, onClose }: { project: SavedBlueprint; initialTarget: ExportTarget; onClose: () => void }) {
  const { user, accept } = useAuth();
  const { pathname } = useLocation();
  const queryClient = useQueryClient();
  const { isBusy, error, setError, submit } = useSubmit();
  const [chosen, setSelected] = useState(initialTarget);
  const [result, setResult] = useState<{ url: string } | null>(null);
  const isUpdate = Boolean(project.githubUrl);
  const shown = targets.filter(({ id }) => project.isOwner || FOR_EVERYONE.includes(id)).map((target) =>
    target.id === "github" && isUpdate
      ? { ...target, title: "Update on GitHub", description: "Brings the repository of this project up to date." }
      : target,
  );
  const target = shown.find(({ id }) => id === chosen) ?? shown[0];
  const selected = target.id;
  const needsAccess = selected === "github" && !user?.githubRepositories;

  async function exportToGithub(): Promise<string> {
    try {
      const { repoUrl } = await exportBlueprintToGithub(project.id);
      queryClient.setQueryData<SavedBlueprint>(queryKeys.blueprints.detail(project.id), (saved) => saved && { ...saved, githubUrl: repoUrl });
      return repoUrl;
    } catch (problem) {
      // Somebody has taken the permission back, here or on GitHub.
      if (user && problem instanceof Refusal && problem.data.require_github_auth) accept({ user: { ...user, githubRepositories: false } });
      throw problem;
    }
  }

  const run = () =>
    submit(async () => {
      let url = "";
      if (selected === "zip") await downloadBlueprintZip(project.id, project);
      else if (selected === "agent") await downloadAgentExportZip(project.id, project);
      else url = await (selected === "github" ? exportToGithub() : createBlueprintPreviewLink(project.id));
      setResult({ url });
    });

  if (result) {
    return (
      <div className="export-result" role="status">
        <Check size={30} />
        <h3>{target.done}</h3>
        {result.url && (
          <>
            <a className="ui-button ui-button--primary" href={result.url} target="_blank" rel="noreferrer">
              Open {selected === "github" ? "repository" : "preview"}
              <ArrowUpRight size={16} />
            </a>
            <CopyLink url={result.url} onError={setError} />
          </>
        )}
        <Button variant="ghost" onClick={onClose}>Done</Button>
        <FormError>{error}</FormError>
      </div>
    );
  }
  return (
    <div className="export-options">
      <fieldset disabled={isBusy}>
        <legend className="sr-only">Export format</legend>
        {shown.map(({ id, title, description, Icon }) => (
          <label key={id} className={selected === id ? "selected" : ""}>
            <input
              type="radio"
              name="export-target"
              value={id}
              checked={selected === id}
              onChange={() => {
                setSelected(id);
                setError("");
              }}
            />
            <Icon size={20} />
            <span>
              <strong>{title}</strong>
              <small>{description}</small>
            </span>
          </label>
        ))}
      </fieldset>
      <FormError>{error}</FormError>
      {needsAccess ? (
        <>
          <p className="text-ui text-zinc-300">
            BuildX needs your permission for this. GitHub has a single one, which covers all of your repositories. BuildX uses it
            to create a private repository for this project and to update it. You can take it back in{" "}
            <Link className="text-link" to="/account">your account</Link>.
          </p>
          <Button variant="primary" icon={<Github size={16} />} onClick={() => visitGithub("repositories", `${pathname}?export=github`)}>
            Allow it on GitHub
          </Button>
        </>
      ) : (
        <Button variant="primary" loading={isBusy} onClick={() => void run()}>
          {isBusy ? "Exporting…" : target.title}
        </Button>
      )}
      {project.isOwner && <p className="text-ui text-zinc-400">Exports use saved files. Save your latest edits in the workspace first.</p>}
    </div>
  );
}

interface DeployModalProps {
  isOpen: boolean;
  onClose: () => void;
  blueprintId?: string;
  initialTarget?: ExportTarget;
}

export function DeployModal({ isOpen, onClose, blueprintId, initialTarget = "zip" }: DeployModalProps) {
  // The page has loaded it already.
  const { data: project } = useBlueprintDetail(blueprintId, isOpen);
  return (
    <Modal
      isOpen={isOpen}
      onClose={onClose}
      title={`Export ${project?.appName || "project"}`}
      description="Choose how you want to take the next step."
      size="lg"
    >
      {project && <ExportForm project={project} initialTarget={initialTarget} onClose={onClose} />}
    </Modal>
  );
}
