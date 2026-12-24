// A project's downloads go in its folder (Labs: Projects, core setting `labs.projects`; docs/design/projects.md, "Its downloads"): what the
// Browser asks of Mini's window, and what it hears back. The Browser names rows of its own Downloads list and the project it was told
// of. It says no path and no folder, and it cannot move a file: Mini's host does (crates/mini-host/src/project_downloads.rs). Pure.

/** The Browser asks: `{project, ids, auto?}`. `auto`: nobody pressed anything, the project takes its downloads by itself. */
export const DOWNLOADS_ASKED = "project.downloads";
/** The shell answers: `{done, rows}`. `rows` say where files are now, after an Undo too. */
export const DOWNLOADS_TOLD = "labs.project.downloads";
/** The most files in one ask: as many as the Downloads list holds. */
export const DOWNLOADS_MAX = 30;

/** Whether the project the person is in can take downloads: on a press, or each one by itself. */
export type TakesDownloads = "ask" | "always";
export interface DownloadsAsk { project: string; ids: string[]; auto?: true }
/** `filed`: the project's key while the file is in its folder. */
export interface FiledRow { id: string; path: string; name: string; filed?: string }
export interface DownloadsTold { done: string[]; rows: FiledRow[] }

const word = (v: unknown, max: number): v is string => typeof v === "string" && v.length > 0 && v.length <= max && !/\p{Cc}/u.test(v);
const idList = (v: unknown): string[] | null => (Array.isArray(v) && v.length <= DOWNLOADS_MAX && v.every((x) => word(x, 80)) ? [...new Set(v as string[])] : null);
/** A project's lasting id, as the shell gives it to the Browser. */
export const isProjectKey = (v: unknown): v is string => typeof v === "string" && /^[\w:.-]{1,120}$/.test(v);

export function parseDownloadsAsk(d: { project?: unknown; ids?: unknown; auto?: unknown }): DownloadsAsk | null {
  const ids = idList(d.ids);
  if (!ids?.length || !isProjectKey(d.project) || (d.auto !== undefined && d.auto !== true)) return null;
  return { project: d.project, ids, ...(d.auto ? { auto: true as const } : {}) };
}

export function parseDownloadsTold(v: unknown): DownloadsTold | null {
  const { done, rows } = (v ?? {}) as { done?: unknown; rows?: unknown };
  const ids = idList(done);
  if (!ids || !Array.isArray(rows) || rows.length > DOWNLOADS_MAX) return null;
  return {
    done: ids,
    rows: (rows as unknown[]).flatMap((r) => {
      const { id, path, name, filed } = (r ?? {}) as Record<string, unknown>;
      return word(id, 80) && word(path, 4096) && word(name, 255) ? [{ id, path, name, ...(isProjectKey(filed) ? { filed } : {}) }] : [];
    }),
  };
}
