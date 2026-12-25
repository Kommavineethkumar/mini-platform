// What counts as a project's setup (Labs: `labs.projectdesk`; docs/design/projects.md, "In the Editor"): a fixed list of well-known files at
// the top of a project's folder and in a few known places below it, and which of the workspace's projects have a folder to look in. Pure.
// The Editor's own part reads this one; the comparison itself (./setup) loads with the panel.
import { type DeskProject, deskFolderIn, type ProjectDesk } from "@mini/kit";
import { maySecret } from "../gitchanges/secrets";

/** Settings a tool takes as a program or as data. */
const CODE = "[cm]?[jt]s", DATA = "json5?|jsonc|ya?ml|toml";
/**
 * In the order the rows have: what the project is, its language, how it is written, how it is built and run. Paths from the project's folder
 * down. Nothing on it holds passwords by what it is for: `.env` and its kin and `.npmrc` stay out, also when a pattern would take them in.
 */
const SETUP: readonly RegExp[] = [
  "package\\.json", "pnpm-workspace\\.yaml", "turbo\\.json", "tsconfig(?:[.-][^/]+)?\\.json", "jsconfig\\.json",
  "Cargo\\.toml", "rust-toolchain(?:\\.toml)?", "pyproject\\.toml", "requirements(?:[._-][^/]+)?\\.txt", "go\\.mod",
  "\\.editorconfig", "biome\\.jsonc?", `eslint\\.config\\.${CODE}`, "\\.eslintrc(?:\\.(?:[cm]?js|json|ya?ml))?", "\\.eslintignore",
  `prettier\\.config\\.${CODE}`, `\\.prettierrc(?:\\.(?:${CODE}|${DATA}))?`, "\\.prettierignore", "\\.?rustfmt\\.toml", "\\.?clippy\\.toml", "\\.?ruff\\.toml",
  `vite\\.config\\.${CODE}`, `vitest\\.config\\.${CODE}`, `tailwind\\.config\\.${CODE}`, `postcss\\.config\\.${CODE}`,
  "(?:GNUm|m|M)akefile", "\\.?[jJ]ustfile", "Dockerfile", "(?:docker-)?compose(?:[.-][^/]+)?\\.ya?ml", "\\.dockerignore",
  "\\.gitignore", "\\.gitattributes", "\\.nvmrc", "\\.node-version", "\\.tool-versions",
  "\\.vscode/settings\\.json", "\\.github/workflows/[^/]+\\.ya?ml",
].map((s) => new RegExp(`^${s}$`));
/** The known places below the top: the folder that must be there, and the one that is listed. */
export const PLACES: readonly { within: string; list: string }[] = [{ within: ".vscode", list: ".vscode" }, { within: ".github", list: ".github/workflows" }];

/** Which row it is, or -1 for a file that is not setup. `rel`: from the project's folder down. */
export const setupRank = (rel: string): number => (maySecret(rel) || /(?:^|\/)\.npmrc$/i.test(rel) ? -1 : SETUP.findIndex((r) => r.test(rel)));
export const isSetup = (rel: string): boolean => setupRank(rel) >= 0;

export interface SetupProject { project: DeskProject; /** Its folder, from the workspace folder down. */ folder: string }
/** Projects to pick from: as many as the comparison of one file knows (./twins). */
export const PROJECTS_MAX = 12;

/**
 * The projects with a folder in this workspace, the one the person is in first, then the ones opened last. Two with the same folder count
 * once, and one whose folder is a place for passwords or keys not at all.
 */
export function setupProjects(word: ProjectDesk | null, here: DeskProject | null): SetupProject[] {
  const out: SetupProject[] = [];
  for (const project of word ? (here ? [here, ...word.projects.filter((p) => p.id !== here.id)] : word.projects) : []) {
    const folder = deskFolderIn(project);
    if (!folder || maySecret(`${folder}/x`) || out.some((o) => o.folder === folder)) continue;
    out.push({ project, folder });
    if (out.length === PROJECTS_MAX) break;
  }
  return out;
}

/** Projects side by side. */
export const COLUMNS_MAX = 4;
/** The ones that show: those chosen while they are still there, else the first ones. */
export function shownColumns(all: readonly SetupProject[], chosen: readonly string[] | null): SetupProject[] {
  const kept = chosen?.flatMap((id) => all.find((p) => p.project.id === id) ?? []) ?? [];
  return kept.length > 1 ? kept : all.slice(0, COLUMNS_MAX);
}
/** `id` comes in for the last one that is neither compared with nor the project the person is in. */
export function swapColumn(shown: readonly SetupProject[], id: string, stay: readonly (string | null | undefined)[]): string[] {
  const ids = shown.map((c) => c.project.id);
  if (ids.length < COLUMNS_MAX) return [...ids, id];
  const out = [...ids].reverse().find((x) => !stay.includes(x));
  return [...ids.filter((x) => x !== out), id];
}
