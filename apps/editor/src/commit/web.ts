// Review and commit (Labs, `labsCommit`), after Send: the page on the web where this branch can be offered to the others. Known by
// the address git sends to. Mini only opens that page, with the branch filled in; what is made there, the person makes. Pure.

export type WebHost = "github" | "gitlab" | "bitbucket" | "azure" | "gitea";
/** Where a repository lives on the web: `base` has no slash at its end. */
export interface WebPlace { host: WebHost; base: string }

const NAMED: Record<string, WebHost> = { "github.com": "github", "gitlab.com": "gitlab", "bitbucket.org": "bitbucket", "codeberg.org": "gitea", "gitea.com": "gitea" };
/** A server of one's own is known by its name, as in gitlab.example.com. */
const OWN: readonly (readonly [string, WebHost])[] = [["github", "github"], ["gitlab", "gitlab"], ["gitea", "gitea"], ["forgejo", "gitea"]];
const hostOf = (name: string): WebHost | null => NAMED[name] ?? OWN.find(([word]) => name.split(".")[0] === word && name.includes(".") && !name.startsWith(`${word}.com.`))?.[1] ?? null;

const SAFE = /^[\w.~%+@ -]+$/;
/** The folders of a path, without `.git` at its end; null when one of them does not belong in an address. */
function partsOf(path: string): string[] | null {
  const parts = path.replace(/^\/+|\/+$/g, "").replace(/\.git$/, "").split("/");
  return parts.length > 1 && parts.every((p) => p && p !== "." && p !== ".." && SAFE.test(p)) ? parts : null;
}
const enc = (part: string): string => { try { return encodeURIComponent(decodeURIComponent(part)); } catch { return encodeURIComponent(part); } };

/** The web address behind a remote's `url`, or null when it is not one of the kinds known here. A name or a password in it is dropped. */
export function webPlace(url: string): WebPlace | null {
  const far = /^(https?|ssh):\/\/(?:[^/@]*@)?([a-z0-9.-]+)(:\d+)?\/(.+)$/i.exec(url.trim()), short = far ? null : /^(?:[\w.-]+@)?([a-z0-9.-]+\.[a-z0-9-]+):(?!\/\/)(.+)$/i.exec(url.trim());
  const name = (far?.[2] ?? short?.[1] ?? "").toLowerCase(), parts = partsOf(far?.[4] ?? short?.[2] ?? "");
  if (!name || !parts) return null;
  const path = parts.map(enc);
  // Azure has one address for the web and two shapes for git.
  if (name === "ssh.dev.azure.com" && parts.length === 4 && /^v\d$/.test(parts[0] ?? "")) return { host: "azure", base: `https://dev.azure.com/${path[1]}/${path[2]}/_git/${path[3]}` };
  if ((name === "dev.azure.com" || name.endsWith(".visualstudio.com")) && parts.at(-2) === "_git") return { host: "azure", base: `https://${name}/${path.join("/")}` };
  const host = hostOf(name);
  if (!host || (host !== "gitlab" && parts.length !== 2)) return null;
  // A port is git's own for ssh, and the server's for the web.
  const web = /^https?$/i.test(far?.[1] ?? "") ? `${far?.[1]?.toLowerCase()}://${name}${far?.[3] ?? ""}` : `https://${name}`;
  return { host, base: `${web}/${path.join("/")}` };
}

/** The page that starts a pull request from `branch`. The others are compared with the repository's main branch, unless the person picks another there. */
export function requestPage(p: WebPlace, branch: string): string {
  const b = encodeURIComponent(branch);
  switch (p.host) {
    // A slash in a branch's name is one in these two addresses as well.
    case "github": return `${p.base}/compare/${b.replace(/%2F/g, "/")}?expand=1`;
    case "gitea": return `${p.base}/compare/${b.replace(/%2F/g, "/")}`;
    case "gitlab": return `${p.base}/-/merge_requests/new?merge_request%5Bsource_branch%5D=${b}`;
    case "bitbucket": return `${p.base}/pull-requests/new?source=${b}`;
    case "azure": return `${p.base}/pullrequestcreate?sourceRef=${b}`;
  }
}
export const requestWord = (p: WebPlace): string => (p.host === "gitlab" ? "Open a merge request" : "Open a pull request");

/** Where git keeps the name of the other side's main branch: "ref: refs/remotes/origin/main". */
export const mainOf = (text: string, remote: string): string | null => { const start = `ref: refs/remotes/${remote}/`, line = text.split("\n", 1)[0]?.trim() ?? ""; return line.startsWith(start) ? line.slice(start.length) || null : null; };
/** Whether `branch` is the one the others are compared with. Not told by git, the usual names are. */
export const isMain = (branch: string, main: string | null): boolean => (main ? branch === main : /^(?:main|master|trunk)$/.test(branch));
