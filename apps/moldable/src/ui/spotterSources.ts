// Everything the Spotter can find, as candidates. Pages, examples, views and symbols are quick; files and actions arrive later.
import { useEffect, useMemo, useState } from "preact/hooks";
import type { Page } from "../core/notebook";
import { GROUPS, type Candidate, type Group } from "../core/spotter";
import { listPages } from "../pages";
import type { Services, Workspace } from "../services";
import { listFiles } from "../workspace";
import { indexedSymbols } from "./codeIndex";
import type { NavRequest } from "./nav";
import { statusWord } from "./StatusPill";

const FILE_TTL = 60_000;
let files: { ws: Workspace; at: number; found: ReturnType<typeof listFiles> } | undefined;

/** Listing a big workspace is slow, so opening the Spotter again soon reuses the last listing. */
function cachedFiles(ws: Workspace) {
  if (!files || files.ws !== ws || Date.now() - files.at > FILE_TTL) {
    const found = listFiles(ws);
    const mine = { ws, at: Date.now(), found };
    files = mine;
    // A listing that failed (the folder taken back) is not kept, so the next opening asks again.
    found.catch(() => { if (files === mine) files = undefined; });
  }
  return files.found;
}

const firstText = (page: Page) => page.snippets.find((s) => s.kind === "text")?.source.replace(/\s+/g, " ").slice(0, 160);

export function useCandidates(s: Services): Candidate[] {
  const [parts, setParts] = useState<Partial<Record<Group, Candidate[]>>>({});
  useEffect(() => {
    let live = true;
    const put = (group: Group, items: Candidate[]) => { if (live) setParts((p) => ({ ...p, [group]: items })); };
    put("Examples", s.session.examples.list().map((e) => ({ id: `example:${e.name}`, group: "Examples", title: e.name, detail: statusWord(e.status), payload: e })));
    put("Views", s.session.views.list().map((d) => ({ id: `view:${d.id}`, group: "Views", title: d.title, detail: d.origin === "tool" ? "Your view" : "Built-in view", payload: d })));
    put("Symbols", indexedSymbols().map(({ path, sym }) => ({ id: `symbol:${path}:${sym.line}:${sym.name}`, group: "Symbols", title: sym.name, detail: `${sym.kind} in ${path}:${sym.line}`, payload: { path, ...sym } })));
    void listPages(s.store).then((pages) => put("Pages", pages.map((pg) => ({ id: `page:${pg.id}`, group: "Pages", title: pg.title, detail: firstText(pg), payload: pg }))), () => undefined);
    void s.listActions().then((as) => put("Actions", as.map((a) => ({ id: `action:${a.id}`, group: "Actions", title: a.title, detail: a.app, payload: a }))), () => undefined);
    if (s.workspace.available) {
      void cachedFiles(s.workspace).then(({ files: fs }) => put("Files", fs.map((f) => ({ id: `file:${f.path}`, group: "Files", title: f.path, payload: f }))), () => undefined);
    }
    return () => { live = false; };
  }, []);
  return useMemo(() => GROUPS.flatMap((g) => parts[g] ?? []), [parts]);
}

/** Where opening a result leads, or undefined when it can only be inspected (actions, built-in views). */
export function navFor(c: Candidate): NavRequest | undefined {
  switch (c.group) {
    case "Pages": return { surface: "notebook", pageId: (c.payload as Page).id };
    case "Examples": return { surface: "examples", name: c.title };
    case "Views": return c.id.startsWith("view:tool:") ? { surface: "tools", toolId: c.id.slice("view:tool:".length) } : undefined;
    case "Files": return { surface: "code", path: (c.payload as { path: string }).path };
    case "Symbols": { const s = c.payload as { path: string; line: number }; return { surface: "code", path: s.path, line: s.line }; }
    case "Actions": return undefined;
  }
}
