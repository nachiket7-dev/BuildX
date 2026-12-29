import { spawn } from "child_process";
import { promises as fs } from "fs";
import os from "os";
import path from "path";
import { randomUUID } from "crypto";
import { neverRan } from "../docker";
import { isWorkspacePath, revision } from "./validation";

export type CheckKind = "typecheck" | "build" | "test" | "security";
export interface CheckResult {
  project?: string;
  kind: CheckKind;
  status: "passed" | "failed" | "unavailable";
  output: string;
  revision: string;
  /** It was only compiled, by BuildX itself, because there is no container to run it in. */
  compiler?: boolean;
}

const SANDBOX_SECURITY_SCAN_SCRIPT = `
const fs = require('fs');
const path = require('path');
const findings = [];
const secretRe = /\\b(?:sk-[a-zA-Z0-9]{20,}|ghp_[a-zA-Z0-9]{20,}|gho_[a-zA-Z0-9]{20,}|AIza[0-9A-Za-z\\-_]{25,}|-----BEGIN (?:RSA |EC )?PRIVATE KEY-----)\\b/;
const clientSecretRe = /\\b(?:VITE_|NEXT_PUBLIC_)[A-Z0-9_]*(?:SECRET|PRIVATE_KEY|SERVICE_ROLE|DATABASE_URL|API_KEY)\\b/;
function walk(dir) {
  for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
    if (ent.name === 'node_modules' || ent.name === '.git' || ent.name === 'dist') continue;
    const full = path.join(dir, ent.name);
    if (ent.isDirectory()) walk(full);
    else if (/\\.(?:ts|tsx|js|jsx|mjs|cjs)$/.test(ent.name)) {
      const src = fs.readFileSync(full, 'utf8');
      if (secretRe.test(src)) findings.push('Potential hardcoded secret literal in ' + full);
      if (clientSecretRe.test(src)) findings.push('Potential server secret exposed to client env in ' + full);
    }
  }
}
walk(process.cwd());
if (findings.length) { console.error(findings.join('\\n')); process.exit(1); }
console.log('Secret/client-env scan found 0 hardcoded secret patterns in workspace.');
`.trim();

export async function runSandboxCheck(
  files: Record<string, string>,
  kind: CheckKind,
  project: string,
  signal: AbortSignal,
): Promise<CheckResult> {
  const hash = revision(files);
  const image = process.env.AGENT_SANDBOX_IMAGE;
  if (!image)
    return {
      kind,
      revision: hash,
      status: "unavailable",
      output:
        "AGENT_SANDBOX_IMAGE is not configured. No build/runtime verification was performed.",
    };
  if (!/^[a-zA-Z0-9][a-zA-Z0-9_./:@-]+$/.test(image))
    throw new Error("Invalid sandbox image configuration");
  if (project !== "." && !isWorkspacePath(project))
    throw new Error("Invalid project directory");
  signal.throwIfAborted();
  const outerDirectory = await fs.mkdtemp(path.join(os.tmpdir(), "buildx-run-"));
  await fs.chmod(outerDirectory, 0o700);
  const directory = path.join(outerDirectory, "workspace");
  await fs.mkdir(directory, { mode: 0o777 });
  const container = `buildx-${randomUUID()}`;
  const idFile = path.join(outerDirectory, "container");
  try {
    for (const [name, content] of Object.entries(files)) {
      if (
        !isWorkspacePath(name) ||
        name.split("/").some((p) => p === "node_modules" || p === ".git") ||
        (/(^|\/)\.env($|\.)/.test(name) && !name.endsWith(".example"))
      )
        continue;
      const target = path.join(directory, name);
      await fs.mkdir(path.dirname(target), { recursive: true, mode: 0o777 });
      await fs.writeFile(target, content, { mode: 0o666 });
      await fs.chmod(target, 0o666);
      for (
        let parent = path.dirname(target);
        parent.startsWith(directory);
        parent = path.dirname(parent)
      ) {
        await fs.chmod(parent, 0o777);
        if (parent === directory) break;
      }
    }
    await fs.chmod(directory, 0o777);
    await fs.symlink("/opt/node_modules", path.join(directory, "node_modules"));
    const command =
      kind === "typecheck"
        ? ["tsc", "--noEmit"]
        : kind === "security"
          ? ["node", "-e", SANDBOX_SECURITY_SCAN_SCRIPT]
          : ["npm", "run", kind];
    const args = [
      "run",
      "--rm",
      "--pull=never",
      "--name",
      container,
      `--cidfile=${idFile}`,
      "--network=none",
      "--read-only",
      "--cap-drop=ALL",
      "--security-opt=no-new-privileges",
      "--pids-limit=128",
      "--memory=768m",
      "--cpus=1",
      "--user=1000:1000",
      "--tmpfs=/tmp:rw,nosuid,nodev,size=128m",
      "--tmpfs=/opt/node_modules/.vite-temp:rw,nosuid,nodev,size=32m,mode=1777",
      "--env=PATH=/opt/node_modules/.bin:/usr/local/bin:/usr/bin:/bin",
      "--env=NODE_PATH=/opt/node_modules",
      "--env=HOME=/tmp",
      "--env=CI=1",
      "--env=NEXT_TELEMETRY_DISABLED=1",
      "--env=UV_THREADPOOL_SIZE=2",
      "--mount",
      `type=bind,source=${directory},target=/workspace`,
      "--workdir",
      `/workspace${project === "." ? "" : "/" + project}`,
      image,
      ...command,
    ];
    return await new Promise<CheckResult>((resolve) => {
      let output = "";
      let stopped = false;
      const child = spawn("docker", args, {
        stdio: ["ignore", "pipe", "pipe"],
      });
      const stop = () => {
        stopped = true;
        child.kill("SIGKILL");
        spawn("docker", ["rm", "-f", container], { stdio: "ignore" }).on(
          "error",
          () => {},
        );
      };
      const timer = setTimeout(stop, 90_000);
      signal.addEventListener("abort", stop, { once: true });
      const cleanup = () => {
        clearTimeout(timer);
        signal.removeEventListener("abort", stop);
      };
      const capture = (chunk: Buffer) => {
        output = (output + chunk.toString()).slice(-24000);
      };
      child.stdout.on("data", capture);
      child.stderr.on("data", capture);
      const unavailable = (reason: string) =>
        resolve({
          kind,
          revision: hash,
          status: "unavailable",
          output: `Docker could not start this check, so nothing was verified.\n${reason}`,
        });
      child.on("error", (error) => {
        cleanup();
        unavailable(error.message);
      });
      child.on("close", async (code) => {
        cleanup();
        if (await neverRan(code, idFile)) return unavailable(output);
        resolve({
          kind,
          revision: hash,
          status: stopped || code !== 0 ? "failed" : "passed",
          output: stopped
            ? "Execution cancelled or timed out.\n" + output
            : output,
        });
      });
    });
  } finally {
    await fs.rm(outerDirectory, { recursive: true, force: true });
  }
}
