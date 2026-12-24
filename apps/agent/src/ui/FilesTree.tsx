// Files tab of the inspector: the workspace's folders and files, read through the Files app's listing action (so the
// person's agent mode and rules apply, as for any action the Agent calls). A folder opens in place; a file opens in Editor.
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";
import { Button, EmptyPanel, Icon, IconButton } from "@mini/kit";
import { openInEditor, openView } from "./common";
import type { Controller } from "./controller";
import { useRovingRows } from "./keyFocus";

export interface TreeEntry { name: string; dir: boolean }
type Listing = { state: "loading" } | { state: "ok"; entries: TreeEntry[] } | { state: "error"; error: string } | { state: "missing" };
type Lister = Pick<Controller, "mini">;

const rec = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);

/** One folder's entries from the listing action's output: folders first, then files, each by name. Anything else is dropped. */
export function treeEntries(output: unknown): TreeEntry[] | null {
  if (!rec(output) || !Array.isArray(output.entries)) return null;
  const out: TreeEntry[] = [];
  for (const e of output.entries) {
    if (rec(e) && typeof e.name === "string" && e.name && !e.name.includes("/")) out.push({ name: e.name, dir: e.kind === "dir" || e.kind === "directory" || e.kind === "folder" });
  }
  return out.sort((a, b) => (a.dir === b.dir ? a.name.localeCompare(b.name) : a.dir ? -1 : 1));
}

async function list(c: Lister, path: string): Promise<Listing> {
  try {
    const res = (await c.mini.invoke("files.list.v1", path ? { path } : {})) as { status?: string; output?: unknown; error?: { message?: string } };
    if (res.status !== "ok") return { state: "error", error: res.status === "denied" ? res.error?.message || "Listing files was not allowed." : "Waiting for approval to list files." };
    const entries = treeEntries(res.output);
    return entries ? { state: "ok", entries } : { state: "error", error: "The Files app returned no listing." };
  } catch (e) {
    // No app answers the listing: the host's sentence names the action, which means nothing to a person.
    if ((e as { code?: string } | null)?.code === "not_found" && !path) return { state: "missing" };
    return { state: "error", error: e instanceof Error && e.message ? e.message : "Could not list files." };
  }
}

function Folder({ c, path, depth, current, fold }: { c: Lister; path: string; depth: number; current: () => boolean; fold: number }) {
  const [listing, setListing] = useState<Listing>({ state: "loading" });
  const [open, setOpen] = useState<Record<string, boolean>>({});
  const [again, setAgain] = useState(0);
  // "Collapse all" closes every open folder, at every depth, without reading the listing again.
  useEffect(() => { if (fold) setOpen({}); }, [fold]);
  useEffect(() => {
    let live = true;
    setListing({ state: "loading" });
    void list(c, path).then((l) => { if (live && current()) setListing(l); });
    return () => { live = false; };
  }, [c, path, again]);
  const pad = { paddingLeft: `calc(var(--sp-2) + ${depth} * var(--sp-3))` };
  if (listing.state === "loading") return <div class="ag-tree-note muted" style={pad}>Loading…</div>;
  if (listing.state === "missing") return (
    <EmptyPanel size="compact" icon="folder" title="Files is not installed" body="Add the Files app to see this workspace's folders and files here."
      secondary={{ label: "Open Library", onClick: () => openView(c as Controller, { app: "core", view: "library" }) }} />
  );
  if (listing.state === "error") return (
    <div class="ag-tree-note" style={pad} role="alert">
      {listing.error}{" "}<Button size="sm" onClick={(e) => {
        if (!current()) return;
        const button = e.currentTarget as HTMLElement | null;
        // This button disappears during the read. Leave keyboard focus at the folder it belongs to.
        if (button && document.activeElement === button) {
          const folder = button.closest("[data-ag-tree-folder]")?.querySelector<HTMLButtonElement>(":scope > .ag-tree-row");
          (folder ?? button.closest<HTMLElement>(".ag-tree"))?.focus({ preventScroll: true });
        }
        setAgain((n) => n + 1);
      }}>Retry</Button>
    </div>
  );
  if (!listing.entries.length) return <div class="ag-tree-note muted" style={pad}>Empty folder.</div>;
  return (
    <>
      {listing.entries.map((e) => {
        const full = path ? `${path}/${e.name}` : e.name;
        return e.dir ? (
          <div key={full} data-ag-tree-folder="">
            <button type="button" class="ag-tree-row" style={pad} title={`${open[e.name] ? "Close" : "Open"} folder ${full}`} aria-expanded={!!open[e.name]} onClick={() => { if (current()) setOpen((o) => ({ ...o, [e.name]: !o[e.name] })); }}>
              <Icon name={open[e.name] ? "down" : "right"} size={12} /><span class="ag-tree-name">{e.name}</span>
            </button>
            {open[e.name] && <Folder c={c} path={full} depth={depth + 1} current={current} fold={fold} />}
          </div>
        ) : (
          <button key={full} type="button" class="ag-tree-row ag-tree-file" style={pad} title={`Open ${full} in Editor`} onClick={() => { if (current()) openInEditor(c, full); }}>
            <span class="ag-tree-name">{e.name}</span>
          </button>
        );
      })}
    </>
  );
}

/** Up/Down/Home/End move through visible rows; Left and Right collapse/expand or move one level. */
export function treeKeys(e: KeyboardEvent): void {
  if (e.defaultPrevented || e.isComposing || e.keyCode === 229 || e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return;
  const tree = e.currentTarget as HTMLElement | null;
  const rows = [...(tree?.querySelectorAll<HTMLButtonElement>(".ag-tree-row") ?? [])];
  if (!rows.length) return;
  const i = rows.indexOf(document.activeElement as HTMLButtonElement);
  const go = e.key === "ArrowDown" ? (i < 0 ? 0 : Math.min(i + 1, rows.length - 1))
    : e.key === "ArrowUp" ? (i < 0 ? rows.length - 1 : Math.max(i - 1, 0))
    : e.key === "Home" ? 0 : e.key === "End" ? rows.length - 1 : -1;
  const row = rows[i];
  if (row && (e.key === "ArrowLeft" || e.key === "ArrowRight")) {
    const expanded = row.getAttribute("aria-expanded");
    const left = e.key === "ArrowLeft";
    if (expanded === (left ? "true" : "false")) { row.click(); e.preventDefault(); return; }
    const folder = row.closest("[data-ag-tree-folder]");
    const target = left
      ? (expanded === null ? folder : folder?.parentElement?.closest("[data-ag-tree-folder]"))
        ?.querySelector<HTMLButtonElement>(":scope > .ag-tree-row")
      : expanded === "true" ? folder?.querySelector<HTMLButtonElement>(":scope > .ag-tree-file, :scope > [data-ag-tree-folder] > .ag-tree-row") : undefined;
    if (target) { target.focus(); e.preventDefault(); }
    return;
  }
  if (go < 0) return;
  rows[go]?.focus();
  e.preventDefault();
}

const scopeOf = (c: Lister) => {
  const ctx = c.mini.context;
  return JSON.stringify([ctx?.account, ctx?.org, ctx?.workspace, ctx?.project]);
};

export function FilesTree({ c }: { c: Lister }) {
  const [, repaint] = useState(0);
  const generation = useRef(0);
  const controllerGeneration = useRef(0);
  const owner = useMemo(() => ({ active: false, id: ++controllerGeneration.current }), [c]);
  const scope = scopeOf(c);
  const stamp = generation.current;
  useLayoutEffect(() => {
    owner.active = true;
    let seen = scopeOf(c);
    const off = c.mini.on?.("context", () => {
      const next = scopeOf(c);
      if (owner.active && seen !== next) { seen = next; repaint(++generation.current); }
    });
    return () => { owner.active = false; off?.(); };
  }, [c, owner]);
  const current = () => owner.active && generation.current === stamp && scopeOf(c) === scope;
  const [fold, setFold] = useState(0);
  const [reread, setReread] = useState(0);
  // One Tab stop, however many folders are open; `treeKeys` moves between the rows.
  const tree = useRovingRows(".ag-tree-row", { keys: false });
  return (
    <>
      <div class="ag-tree-tools">
        <span class="muted">Files</span>
        <IconButton icon="up" size={12} label="Collapse all folders" onClick={() => setFold((n) => n + 1)} />
        <IconButton icon="refresh" size={12} label="Refresh files" onClick={() => setReread((n) => n + 1)} />
      </div>
      {/* biome-ignore lint/a11y/useSemanticElements: a list of folder and file buttons, not a form; a fieldset brings a form's box and disabled semantics */}
      <div ref={tree} class="ag-tree" role="group" aria-label="Workspace files" tabIndex={-1} onKeyDown={treeKeys}><Folder key={JSON.stringify([owner.id, scope, stamp, reread])} c={c} path="" depth={0} current={current} fold={fold} /></div>
    </>
  );
}
