// Mini's own terminal, command and file actions, carried out inside a benchmark task's VM.
// The definitions come from the apps' manifests, so the model reads what it reads in Mini.
import { posix } from "node:path";
import filesManifest from "../../../files/manifest.json";
import platformManifest from "../../../platform/manifest.json";
import terminalManifest from "../../../terminal/manifest.json";
import type { ActionInfo } from "../../src/core/types";

export interface ExecResult { code: number; stdout: string; stderr: string }
/** Runs one bash line in the VM. Nothing here ever runs on the host. */
export type Exec = (cmd: string, timeoutSec: number) => Promise<ExecResult>;

const OFFERED = new Set([
  "files.list.v1", "files.read.v1", "files.search.v1", "files.write.v1",
  "platform.command.online.v1", "platform.command.run.v1",
  "terminal.task.follow.v1", "terminal.task.run.v1",
]);
const READ_BYTES = 256 * 1024;
const OUTPUT_BYTES = 256 * 1024;
/** As much as Terminal shows of a command still running. */
const RUNNING_BYTES = 4 * 1024;
const SESSIONS = "/tmp/.mini-sessions";

export const vmActions = (): ActionInfo[] => [filesManifest, platformManifest, terminalManifest].flatMap(m =>
  (m.actions as unknown as ActionInfo[]).filter(a => OFFERED.has(a.id)).map(a => ({ ...a, appId: m.id, appName: m.name })));

export const quote = (s: string) => `'${s.replaceAll("'", `'\\''`)}'`;

/** A path in the workspace, absolute. Files refuses what is outside it, as in Mini. */
export function inside(workspace: string, path = ""): string {
  const full = posix.resolve(workspace, path);
  if (workspace !== "/" && full !== workspace && !full.startsWith(`${workspace}/`)) throw new Error(`${path} is outside the workspace folder ${workspace}. Use the terminal for it.`);
  return full;
}

type Input = Record<string, unknown>;
const str = (v: unknown) => typeof v === "string" ? v : "";
const lines = (s: string) => s.split("\n").filter(Boolean);

export function vmTools(workspace: string, exec: Exec) {
  let sessions = 0;
  const ok = async (cmd: string, timeout = 60) => {
    const r = await exec(cmd, timeout);
    if (r.code !== 0) throw new Error((r.stderr || r.stdout).trim().slice(-2_000) || `Failed with exit code ${r.code}`);
    return r.stdout;
  };
  const command = async (i: Input) => {
    const args = Array.isArray(i.args) ? i.args.map(String) : [];
    const limit = Math.ceil(Number(i.timeoutMs ?? 120_000) / 1000);
    const r = await exec(`cd ${quote(inside(workspace, str(i.cwd)))} && timeout ${limit} ${[str(i.command), ...args].map(quote).join(" ")}`, limit + 15);
    const cut = (s: string) => s.slice(0, OUTPUT_BYTES);
    return { code: r.code, stdout: cut(r.stdout), stderr: cut(r.stderr), timedOut: r.code === 124, truncated: r.stdout.length > OUTPUT_BYTES || r.stderr.length > OUTPUT_BYTES };
  };
  const follow = async (sessionId: string, waitSeconds: number) => {
    const dir = `${SESSIONS}/${sessionId}`;
    if (!/^s\d+$/.test(sessionId)) return { state: "closed", exitCode: null, output: "", truncated: false };
    const wait = Math.min(55, Math.max(0, waitSeconds));
    const out = await ok(`[ -d ${dir} ] || { echo closed; exit 0; }; end=$((SECONDS+${wait})); while [ ! -f ${dir}/code ] && [ $SECONDS -lt $end ]; do sleep 0.3; done; `
      + `if [ -f ${dir}/code ]; then echo finished $(cat ${dir}/code) $(wc -c < ${dir}/out); tail -c ${OUTPUT_BYTES} ${dir}/out; else echo running - $(wc -c < ${dir}/out); tail -c ${RUNNING_BYTES} ${dir}/out; fi`, wait + 30);
    const at = out.indexOf("\n"), [state, code, size] = out.slice(0, at).split(" ");
    return { state, exitCode: state === "finished" ? Number(code) : null, output: out.slice(at + 1), truncated: Number(size) > (state === "running" ? RUNNING_BYTES : OUTPUT_BYTES) };
  };
  const run: Record<string, (i: Input) => Promise<unknown>> = {
    "platform.command.run.v1": command,
    "platform.command.online.v1": command,
    async "terminal.task.run.v1"(i) {
      const sessionId = `s${++sessions}`, dir = `${SESSIONS}/${sessionId}`, cwd = posix.resolve(workspace, str(i.cwd));
      const job = `cd ${quote(cwd)} && bash -lc ${quote(str(i.command))}; echo $? > ${dir}/code.part; mv ${dir}/code.part ${dir}/code`;
      await ok(`mkdir -p ${dir} && cd ${quote(cwd)} && { $(command -v setsid) nohup bash -c ${quote(job)} > ${dir}/out 2>&1 < /dev/null & }`);
      const wait = Number(i.waitSeconds ?? 30), look = wait > 0 ? await follow(sessionId, wait) : {};
      return { started: true, sessionId, mark: "0:0", cwd, shellIntegration: true, reused: false, ...look };
    },
    "terminal.task.follow.v1": i => follow(str(i.sessionId), Number(i.waitSeconds ?? 30)),
    async "files.list.v1"(i) {
      const path = inside(workspace, str(i.path));
      const out = await ok(`cd ${quote(path)} && find . -mindepth 1 -maxdepth 1 ${i.includeHidden ? "" : "! -name '.*'"} -exec stat -c '%F|%s|%Y|%n' {} + | head -2000`);
      return { path: str(i.path), entries: lines(out).map(l => {
        const [kind, size, mtime, ...name] = l.split("|"), file = name.join("|").replace(/^\.\//, "");
        return { path: posix.join(str(i.path), file), name: file, kind: kind === "directory" ? "dir" : "file", size: Number(size), mtime: Number(mtime) * 1000 };
      }) };
    },
    async "files.read.v1"(i) {
      const path = inside(workspace, str(i.path)), limit = Math.min(Number(i.maxBytes ?? READ_BYTES), READ_BYTES);
      const size = Number(await ok(`[ -f ${quote(path)} ] || { echo 'No such file' >&2; exit 1; }; wc -c < ${quote(path)}`));
      if (size > limit) return { path: str(i.path), size, preview: { kind: "oversize", size, summary: `Larger than ${limit} bytes` } };
      const bytes = Buffer.from(await ok(`base64 < ${quote(path)}`), "base64");
      return { path: str(i.path), size, preview: bytes.includes(0) ? { kind: "binary", size } : { kind: "text", content: bytes.toString("utf8") } };
    },
    async "files.write.v1"(i) {
      const path = inside(workspace, str(i.path)), bytes = Buffer.from(str(i.content)), data = bytes.toString("base64");
      const part = `${path}.mini-part`;
      await ok(`${i.createDirs ? `mkdir -p ${quote(posix.dirname(path))} && ` : ""}: > ${quote(part)}`);
      for (let at = 0; at < data.length; at += 64_000) await ok(`printf %s ${quote(data.slice(at, at + 64_000))} | base64 -d >> ${quote(part)}`);
      // Written over, not moved, so the file keeps its owner and mode.
      await ok(`cat ${quote(part)} > ${quote(path)} && rm ${quote(part)}`);
      return { path: str(i.path), bytes: bytes.length };
    },
    async "files.search.v1"(i) {
      const path = inside(workspace, str(i.path)), q = quote(str(i.query));
      const names = await ok(`cd ${quote(path)} && { find . -path ./.git -prune -o -iname ${quote(`*${str(i.query)}*`)} -print | head -100; }`);
      const texts = i.namesOnly || !i.query ? "" : await ok(`cd ${quote(path)} && { grep -rniIF --exclude-dir=.git -m 3 -- ${q} . | cut -c1-300 | head -100; }`);
      return { results: [
        ...lines(names).map(l => ({ path: posix.join(str(i.path), l), kind: "file", match: "name" })),
        ...lines(texts).map(l => { const [file, line, ...rest] = l.split(":"); return { path: posix.join(str(i.path), file), kind: "file", match: "text", snippet: `${line}: ${rest.join(":")}` }; }),
      ], bytesScanned: 0, truncated: false };
    },
  };
  return async (action: string, input: unknown): Promise<unknown> => {
    const f = run[action];
    if (!f) throw new Error(`${action} is not available here`);
    return f((input ?? {}) as Input);
  };
}
