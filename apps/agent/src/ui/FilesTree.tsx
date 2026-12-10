// Files tab of the inspector: the workspace's folders and files, read through the Files app's listing action (so the
// person's agent mode and rules apply, as for any action the Agent calls). A folder opens in place; a file opens in Editor.
import { useEffect, useState } from "preact/hooks";
import { Icon } from "@mini/kit";
import { openInEditor } from "./common";
import type { Controller } from "./controller";

export interface TreeEntry { name: string; dir: boolean }
type Listing = { state: "loading" } | { state: "ok"; entries: TreeEntry[] } | { state: "error"; error: string };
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
    return { state: "error", error: e instanceof Error && e.message ? e.message : "Could not list files." };
  }
}

function Folder({ c, path, depth }: { c: Lister; path: string; depth: number }) {
  const [listing, setListing] = useState<Listing>({ state: "loading" });
  const [open, setOpen] = useState<Record<string, boolean>>({});
  const [again, setAgain] = useState(0);
  useEffect(() => {
    let live = true;
    setListing({ state: "loading" });
    void list(c, path).then((l) => { if (live) setListing(l); });
    return () => { live = false; };
  }, [c, path, again]);
  const pad = { paddingLeft: `calc(var(--sp-2) + ${depth} * var(--sp-3))` };
  if (listing.state === "loading") return <div class="ag-tree-note muted" style={pad}>Loading…</div>;
  if (listing.state === "error") return (
    <div class="ag-tree-note" style={pad} role="alert">
      {listing.error} <button type="button" class="ag-look-reset" onClick={() => setAgain((n) => n + 1)}>Retry</button>
    </div>
  );
  if (!listing.entries.length) return <div class="ag-tree-note muted" style={pad}>Empty folder.</div>;
  return (
    <>
      {listing.entries.map((e) => {
        const full = path ? `${path}/${e.name}` : e.name;
        return e.dir ? (
          <div key={full}>
            <button type="button" class="ag-tree-row" style={pad} aria-expanded={!!open[e.name]} onClick={() => setOpen((o) => ({ ...o, [e.name]: !o[e.name] }))}>
              <Icon name={open[e.name] ? "down" : "right"} size={12} /><span class="ag-tree-name">{e.name}</span>
            </button>
            {open[e.name] && <Folder c={c} path={full} depth={depth + 1} />}
          </div>
        ) : (
          <button key={full} type="button" class="ag-tree-row ag-tree-file" style={pad} title={`Open ${full} in Editor`} onClick={() => openInEditor(c, full)}>
            <span class="ag-tree-name">{e.name}</span>
          </button>
        );
      })}
    </>
  );
}

export function FilesTree({ c }: { c: Lister }) {
  // biome-ignore lint/a11y/useSemanticElements: a list of folder and file buttons, not a form; a fieldset brings a form's box and disabled semantics
  return <div class="ag-tree" role="group" aria-label="Workspace files"><Folder c={c} path="" depth={0} /></div>;
}
