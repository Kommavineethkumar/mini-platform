// The "Changes to commit" widget: what git says of the workspace folder (host.git `status`, which only reads). Paths only, never
// file text. Pure shaping, no DOM, no ctx; it stays clear of the changes view's own model, which needs a browser's Intl.
import type { GitStatus, GitStatusFile, WidgetData } from "@mini/types";
import { basename, dirname } from "./paths";
import { APP_ID, iconOf } from "./widgets";

const TITLE = "Changes to commit";
const ROWS = 8;
const changes = { app: APP_ID, view: "main", params: { changes: true } };

const filesText = (n: number): string => (n === 1 ? "1 file" : `${n} files`);
const commits = (n: number): string => (n === 1 ? "1 commit" : `${n} commits`);

/** What happened to a file, in the words of the changes view. */
function wordOf(f: GitStatusFile): string {
  if (f.conflicted) return "Two versions to settle";
  if (f.untracked) return "New";
  if (f.index === "D" || f.worktree === "D") return "Deleted";
  if (f.index === "R") return "Renamed";
  return f.index === "A" ? "New" : "";
}

/** Where the branch stands beside the one it is sent to, when git knows one: "2 to send, 1 to get". */
const standing = (s: GitStatus, count: (n: number) => string): string =>
  s.upstream ? [s.ahead > 0 ? `${count(s.ahead)} to send` : "", s.behind > 0 ? `${count(s.behind)} to get` : ""].filter(Boolean).join(", ") : "";

export function changesWidget(s: GitStatus, now = Date.now()): WidgetData {
  const n = s.files.length;
  if (!n) {
    const where = standing(s, commits);
    return {
      kind: "empty", title: TITLE, updatedAt: now, glance: { text: "Nothing to commit", icon: "check" },
      empty: { text: `Nothing to commit${s.branch ? ` on ${s.branch}` : ""}.${where ? ` ${where}.` : ""}` }, ...(where ? { footer: { text: "Open the changes view", open: changes } } : {}),
    };
  }
  // A file with two versions comes first: nothing can be committed before it is settled.
  const files = [...s.files].sort((a, b) => Number(b.conflicted) - Number(a.conflicted) || (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
  return {
    // The branch may name what is being worked on, so the whole card is private, and the glance is only a count.
    kind: "list", title: TITLE, updatedAt: now, private: true, value: n, subtitle: `${n === 1 ? "file" : "files"}${s.branch ? ` on ${s.branch}` : ""}`,
    glance: { text: `${filesText(n)} to commit`, icon: "code" },
    items: files.slice(0, ROWS).map((f) => {
      const path = f.path.replace(/\/$/, ""), folder = path !== f.path, word = folder ? "New folder" : wordOf(f), gone = !f.untracked && word === "Deleted";
      const dir = dirname(path), sub = [dir.length > 200 ? `…${dir.slice(-199)}` : dir, word].filter(Boolean).join(" · ");
      // A row holds at most 300 characters of each, or the whole widget is refused.
      return { id: f.path.slice(-300), title: basename(path), ...(sub ? { subtitle: sub } : {}), icon: folder ? "folder" : iconOf(path), private: true, open: folder || gone || f.conflicted ? changes : { app: APP_ID, view: "main", params: { path } } };
    }),
    footer: { text: ["Look and commit", standing(s, String)].filter(Boolean).join(" · "), open: changes },
  };
}

/** Why there is nothing to say, in a sentence, or null when it is worth another try. */
export function noChanges(e: unknown, now = Date.now()): WidgetData | null {
  const x = e as { code?: string; message?: string; detail?: { reason?: string } } | null, said = x?.message ?? String(e);
  const text = x?.detail?.reason === "no_workspace_folder" || /no folder is available/i.test(said) ? "No workspace folder yet. Choose one in Settings, under Workspaces."
    : x?.detail?.reason === "not_a_repository" || /not (?:inside )?a git repository/i.test(said) ? "This folder is not kept in git, so there is nothing to commit."
    : /reaches outside/i.test(said) ? "This folder is part of a larger git repository that begins above it, so its changes can't be read here."
    : /git is not installed/i.test(said) ? "Git is not installed on this computer."
    : x?.code === "unsupported_role" ? "This works only where Mini runs on a computer with your files." : null;
  return text === null ? null : { kind: "empty", title: TITLE, updatedAt: now, glance: { text: "Nothing to commit", icon: "code" }, empty: { text } };
}
