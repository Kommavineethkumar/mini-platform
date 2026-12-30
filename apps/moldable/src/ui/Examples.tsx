import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import { Button, Empty, Icon, IconButton, Toggle, useListMotion } from "@mini/kit";
import type { ExampleRow, ExampleStatus } from "../core/examples";
import { listPages } from "../pages";
import type { SurfaceProps } from "../services";
import type { SurfaceId } from "./surfaces";
import { useNav } from "./nav";
import { StatusPill } from "./StatusPill";
import { useExamples } from "./useExamples";
import "./surfaces.css";

type Key = "status" | "name" | "ms" | "after" | "page";
const COLUMNS: [Key, string][] = [["status", "Status"], ["name", "Name"], ["ms", "Time"], ["after", "Runs after"], ["page", "Page"]];
const ORDER: Record<ExampleStatus, number> = { fail: 0, running: 1, idle: 2, pass: 3 };

export function Examples(p: SurfaceProps & { onOpenSurface?(s: SurfaceId): void }) {
  const { session, store } = p.services;
  const rows = useExamples(session);
  const [failedOnly, setFailedOnly] = useState(false);
  const [sort, setSort] = useState<{ key: Key; dir: 1 | -1 }>();
  const [current, setCurrent] = useState<string>();
  const [query, setQuery] = useState("");
  const search = useRef<HTMLInputElement>(null);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement | null;
      if (e.key !== "/" || e.metaKey || e.ctrlKey || e.altKey || t?.closest("input, textarea, [contenteditable='true']")) return;
      e.preventDefault();
      search.current?.focus();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);
  const [pageOf, setPageOf] = useState<Map<string, string>>(new Map());
  const body = useRef<HTMLTableSectionElement>(null);
  useNav("examples", (r) => setCurrent(r.name));
  useEffect(() => { body.current?.querySelector("[aria-current]")?.scrollIntoView?.({ block: "nearest" }); }, [current, rows.length]);
  useEffect(() => {
    void listPages(store).then((pages) => setPageOf(new Map(pages.flatMap((pg) => pg.snippets.map((s) => [s.id, pg.title] as const)))));
  }, [store]);

  const failed = rows.filter((r) => r.status === "fail");
  const shown = useMemo(() => {
    const value = (r: ExampleRow): string | number | undefined => ({ status: ORDER[r.status], name: r.name.toLowerCase(), ms: r.ms, after: r.after.join(", ") || undefined, page: pageOf.get(r.origin ?? "") || undefined })[sort?.key ?? "name"];
    const q = query.trim().toLowerCase();
    const base = failedOnly ? failed : rows;
    const list = q ? base.filter((r) => r.name.toLowerCase().includes(q) || (pageOf.get(r.origin ?? "") ?? "").toLowerCase().includes(q)) : base;
    return sort ? [...list].sort((a, b) => {
      const left = value(a), right = value(b);
      // A missing result, dependency or page is not an actual sortable value. Keep it last in either direction.
      if (left === undefined) return right === undefined ? 0 : 1;
      if (right === undefined) return -1;
      return left < right ? -sort.dir : left > right ? sort.dir : 0;
    }) : list;
  }, [rows, failedOnly, sort, pageOf, query]);

  // Sorted or filtered another way, the rows settle as a whole.
  useListMotion(body, shown.map((r) => r.name), { view: `${failedOnly}/${sort?.key ?? ""}/${sort?.dir ?? ""}` });

  if (!rows.length) return <div class="sf sf-center"><Empty icon="check" title="No examples yet" sub="An example is a small check on a notebook page. Add one there and it shows up here."
    action={p.onOpenSurface && <Button kind="primary" onClick={() => p.onOpenSurface?.("notebook")}>Open Notebook</Button>} /></div>;

  const summary = failed.length ? `${failed.length} failed. First: ${failed[0].name} — ${failed[0].error}.`
    : rows.every((r) => r.status === "pass") ? `All ${rows.length} passed.` : `${rows.filter((r) => r.status === "pass").length} of ${rows.length} passed. The rest have not run.`;
  const toggleSort = (key: Key) => setSort(sort?.key === key ? { key, dir: sort.dir === 1 ? -1 : 1 } : { key, dir: 1 });

  return (
    <div class="sf sf-ex">
      <div class="sf-toolbar">
        <Button kind="primary" icon="play" onClick={() => void session.examples.runAll()}>Run all examples</Button>
        {(failed.length > 0 || failedOnly) && <label class="sf-switch"><Toggle on={failedOnly} onChange={setFailedOnly} label="Failed only" /><span aria-hidden="true">Failed only</span></label>}
        <p role="status" class="sf-grow sf-summary">{summary}</p>
        <label class="sf-search">
          <Icon name="search" size={14} />
          <input ref={search} type="search" value={query} placeholder="Find examples" aria-label="Find examples"
            onInput={(e) => setQuery(e.currentTarget.value)}
            onKeyDown={(e) => { if (e.key === "Escape") setQuery(""); }} />
          {query ? <button type="button" class="sf-search-clear" aria-label="Clear search" title="Clear search" onClick={() => { setQuery(""); search.current?.focus(); }}><Icon name="x" size={12} /></button>
            : <span aria-hidden="true"><kbd>/</kbd></span>}
        </label>
      </div>
      <div class="sf-scroll">
        <table class="sf-table">
          <thead>
            <tr>
              {COLUMNS.map(([key, title]) => (
                <th scope="col" aria-sort={sort?.key !== key ? "none" : sort.dir === 1 ? "ascending" : "descending"}>
                  <button type="button" class="sf-th" onClick={() => toggleSort(key)}>
                    {title}{sort?.key === key && <Icon name={sort.dir === 1 ? "up" : "down"} size={12} />}
                  </button>
                </th>
              ))}
              <th scope="col"><span class="sf-sr">Actions</span></th>
            </tr>
          </thead>
          <tbody ref={body}>
            {shown.map((r) => (
              <tr key={r.name} data-flip-key={r.name} aria-current={r.name === current ? "true" : undefined}>
                <td><StatusPill status={r.status} /></td>
                <td>{r.name}{r.after.length > 0 && <div class="sf-after">Runs after {r.after.join(", ")}</div>}{r.error && <div class="sf-error-text">{r.error}</div>}</td>
                <td class="sf-num">{r.ms === undefined ? "" : `${Math.round(r.ms)} ms`}</td>
                <td>{r.after.join(", ")}</td>
                <td>{pageOf.get(r.origin ?? "")}</td>
                <td class="sf-actions">
                  <IconButton icon="play" label={`Run ${r.name}`} onClick={() => void session.examples.run(r.name)} />
                  {r.status === "pass" && <IconButton icon="eye" label={`Inspect result of ${r.name}`} onClick={() => p.inspect(r.value, r.name)} />}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        {shown.length === 0 && <p class="sf-muted">{query.trim() ? `No examples match “${query.trim()}”.` : "No failed examples."}</p>}
      </div>
    </div>
  );
}
