// What the person has open in Moldable, one row each in Mini's sidebar (@mini/sdk/openItems), each in a view of its own: a notebook
// page, a file in Code, the script in Play. What the person chose, made, edited or ran has a row. A page or script that only came up
// by itself (the last page when the notebook opens, the script a new view starts on) has none, unless it already had one. No DOM:
// the surface on screen gives its answers through `attach`.
import { openItems, type OpenItem, type OpenItems, type OpenItemsHost } from "@mini/sdk/openItems";
import { cutBoth } from "./core/cut";
import type { Page } from "./core/notebook";
import { readPage } from "./pages";
import type { Store, Workspace } from "./services";
import { requestNav } from "./ui/nav";
import { describePage } from "./widgets";

type Kind = "page" | "file" | "play";
const PAGE = "page:", FILE = "file:", PLAY = "play";
const kindOf = (key: string): Kind | undefined => (key === PLAY ? "play" : key.startsWith(PAGE) ? "page" : key.startsWith(FILE) ? "file" : undefined);

/** What the view params ask for: a notebook page (`fresh`: make an empty one with this id), a file in Code, or the script in Play. */
export type OpenRequest = { page: string; fresh?: boolean } | { file: string } | { play: true };

/** An id for a page still to be made. It goes in the params of the view that makes it, so a reload of that view makes no second one. */
export const freshId = (): string => `p_${Math.random().toString(36).slice(2, 10)}`;

const idIn = (v: unknown): string | undefined => (typeof v === "string" && /^[A-Za-z0-9_-]{1,128}$/.test(v) ? v : undefined);

/** A path inside the workspace folder. */
const pathIn = (v: unknown): string | undefined =>
  (typeof v === "string" && v.length > 0 && v.length <= 1024 && !/\p{Cc}/u.test(v) && !v.startsWith("/") && !v.split("/").includes("..") ? v : undefined);

/** Reads `{ page }`, `{ newPage }`, `{ file }` or `{ play: true }` out of view params. */
export function openRequest(params: unknown): OpenRequest | undefined {
  const p = params as { page?: unknown; newPage?: unknown; file?: unknown; play?: unknown } | null | undefined;
  const page = idIn(p?.page), made = idIn(p?.newPage), file = pathIn(p?.file);
  return page ? { page } : made ? { page: made, fresh: true } : file ? { file } : p?.play === true ? { play: true } : undefined;
}

/** Asks the surface that shows it, and says which one that is. */
export function askFor(r: OpenRequest): "notebook" | "code" | "play" {
  if ("page" in r) { requestNav({ surface: "notebook", pageId: r.page, fresh: r.fresh }); return "notebook"; }
  if ("file" in r) { requestNav({ surface: "code", path: r.file }); return "code"; }
  requestNav({ surface: "play" });
  return "play";
}

const pageItem = (page: Page): OpenItem => ({ key: PAGE + page.id, title: page.title.trim() || "Untitled", subtitle: describePage(page) });
const fileItem = (path: string): OpenItem => {
  const cut = path.lastIndexOf("/");
  return { key: FILE + path, title: path.slice(cut + 1), subtitle: cut > 0 ? `Code in ${path.slice(0, cut)}` : "Code" };
};
/** The script is told by its first line with words on it. */
const scriptItem = (source: string): OpenItem => {
  const line = source.split("\n").map((l) => l.replace(/^[\s/*#]+/, "").trim()).find((l) => /\w/.test(l));
  return { key: PLAY, title: "Playground", ...(line ? { subtitle: cutBoth(line, 0, 80) } : {}) };
};

/** The surface on screen that shows a kind of item. `id`: the page's id or the file's path; the script has none. */
export interface OpenSurface {
  /** Save what waits; false when it could not be saved. */
  flush?(): Promise<boolean>;
  /** Show the surface with the item not open any more. */
  close(id: string): void;
}

export class OpenPages {
  /**
   * The page this view's notebook showed last, for coming back to it from another tab of the app: `nb:page` in storage is shared by
   * all views. Null: the person closed it. Undefined: none yet.
   */
  last: string | null | undefined;
  /** The file this view's Code surface showed last, for the same. */
  lastFile: string | undefined;
  private items: OpenItems;
  private surfaces = new Map<Kind, OpenSurface>();
  private toSurface: ((s: ReturnType<typeof askFor>) => void) | undefined;
  private asked: ReturnType<typeof askFor> | undefined;
  private showing: string | null = null;
  /** The item the person closed last, which may stay on screen (the script does) but takes its row up only when it is used again. */
  private closed: string | null = null;

  constructor(private host: OpenItemsHost, store: Store, ws: Pick<Workspace, "list">) {
    // One list for the three kinds, since a view shows one thing at a time. The keys are the whole ids (`page:p_1`, `file:src/a.ts`, `play`).
    this.items = openItems(host, {
      prefix: "",
      open: async (key) => {
        const r = requestOf(key);
        if (!r) return false;
        if ("page" in r && !(await readPage(store, r.page))) return false;
        if ("file" in r && !(await isThere(ws, r.file))) return false;
        this.go(r);
        return true;
      },
      params: (key) => ({ ...requestOf(key) }),
      close: async (key) => {
        const kind = kindOf(key), surface = kind && this.surfaces.get(kind);
        if (surface?.flush && !(await surface.flush())) return false;
        this.closed = key;
        surface?.close(key.slice(key.indexOf(":") + 1));
        return true;
      },
      create: () => this.go({ page: freshId(), fresh: true }),
      // Read at each press, so every new view gets an id of its own.
      get createParams() { return { newPage: freshId() }; },
    });
  }

  private go(r: OpenRequest): void {
    const surface = askFor(r);
    if (this.toSurface) this.toSurface(surface); else this.asked = surface;
  }

  /** The app's way to its tabs. A press that came before it is answered at once. */
  onOpen(toSurface: (s: ReturnType<typeof askFor>) => void): () => void {
    this.toSurface = toSurface;
    if (this.asked) { toSurface(this.asked); this.asked = undefined; }
    return () => { this.toSurface = undefined; };
  }

  attach(kind: Kind, surface: OpenSurface): () => void {
    this.surfaces.set(kind, surface);
    return () => { if (this.surfaces.get(kind) === surface) { this.surfaces.delete(kind); this.say(kind, null); } };
  }

  /** This view shows `page` now, or no page. `chosen`: the person picked, made or edited it here. */
  showPage(page: Page | null, chosen = false): void { this.say("page", page && pageItem(page), chosen); }

  /** This view shows this file now, or none. A file is always one the person opened. */
  showFile(path: string | null): void { this.say("file", path === null ? null : fileItem(path), true); }

  /** Play is on screen with this script, or is not. `chosen`: the person edited or ran it here. */
  showScript(source: string | null, chosen = false): void { this.say("play", source === null ? null : scriptItem(source), chosen); }

  private say(kind: Kind, item: OpenItem | null, chosen = false): void {
    if (!item) {
      // Another surface may have come up already, with something of its own.
      if (this.showing === null || kindOf(this.showing) === kind) { this.showing = null; this.items.show(null); }
      return;
    }
    this.showing = item.key;
    if (chosen || this.items.shown() === item.key) { this.closed = null; this.items.show(item); return; }
    this.items.show(null);
    void this.takeUp(item);
  }

  /** What came up by itself keeps the row it already had, unless another view shows it. */
  private async takeUp(item: OpenItem): Promise<void> {
    if (this.closed === item.key) return;
    try {
      const row = (await this.host.sidebar.list()).find((r) => r.id === item.key);
      if (!row || (row.ownerInstance && row.ownerInstance !== this.host.instance)) return;
      if (this.showing === item.key && this.closed !== item.key && this.items.shown() === null) this.items.show(item);
    } catch { /* no sidebar to ask: no row */ }
  }

  /** The page was deleted. */
  forgetPage(id: string): void { this.items.forget(PAGE + id); }

  /** The view is on screen again, or about to go. */
  lifecycle(state: string): void {
    if (state === "active") this.items.again();
    else for (const s of this.surfaces.values()) void s.flush?.();
  }

  settled(): Promise<void> { return this.items.settled(); }
}

function requestOf(key: string): OpenRequest | undefined {
  const kind = kindOf(key), rest = key.slice(key.indexOf(":") + 1);
  return openRequest(kind === "page" ? { page: rest } : kind === "file" ? { file: rest } : { play: kind === "play" });
}

/** False only when its folder was read and does not have it. A folder that can't be read now is for Code to say so. */
async function isThere(ws: Pick<Workspace, "list">, path: string): Promise<boolean> {
  const cut = path.lastIndexOf("/");
  try { return (await ws.list(path.slice(0, Math.max(cut, 0)))).some((e) => e.kind === "file" && e.name === path.slice(cut + 1)); }
  catch { return true; }
}
