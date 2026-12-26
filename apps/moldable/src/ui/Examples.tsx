import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import { Button, type DataColumn, DataTable, Empty, Icon, IconButton, Toggle } from "@mini/kit";
import type { ExampleRow, ExampleStatus } from "../core/examples";
import { listPages } from "../pages";
import type { SurfaceProps } from "../services";
import type { SurfaceId } from "./surfaces";
import { useNav } from "./nav";
import { StatusPill } from "./StatusPill";
import { useExamples } from "./useExamples";
import "./surfaces.css";

const ORDER: Record<ExampleStatus, number> = { fail: 0, running: 1, idle: 2, pass: 3 };

export function Examples(p: SurfaceProps & { onOpenSurface?(s: SurfaceId): void }) {
  const { session, store } = p.services;
  const rows = useExamples(session);
  const [failedOnly, setFailedOnly] = useState(false);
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
  const body = useRef<HTMLDivElement>(null);
  useNav("examples", (r) => setCurrent(r.name));
  useEffect(() => { body.current?.querySelector("[aria-current]")?.scrollIntoView?.({ block: "nearest" }); }, [current, rows.length]);
  useEffect(() => {
    void listPages(store).then((pages) => setPageOf(new Map(pages.flatMap((pg) => pg.snippets.map((s) => [s.id, pg.title] as const)))));
  }, [store]);

  const failed = rows.filter((r) => r.status === "fail");
  const shown = useMemo(() => {
    const q = query.trim().toLowerCase();
    const base = failedOnly ? rows.filter((r) => r.status === "fail") : rows;
    return q ? base.filter((r) => r.name.toLowerCase().includes(q) || (pageOf.get(r.origin ?? "") ?? "").toLowerCase().includes(q)) : base;
  }, [rows, failedOnly, pageOf, query]);
  const columns: DataColumn<ExampleRow>[] = [
    { key: "status", title: "Status", value: (r) => ORDER[r.status], render: (r) => <StatusPill status={r.status} /> },
    { key: "name", title: "Name", class: "sf-ex-name", value: (r) => r.name, render: (r) => <>{r.name}{r.after.length > 0 && <div class="sf-after">Runs after {r.after.join(", ")}</div>}{r.error && <div class="sf-error-text">{r.error}</div>}</> },
    { key: "ms", title: "Time", class: "sf-num", value: (r) => r.ms, render: (r) => (r.ms === undefined ? "" : `${Math.round(r.ms)} ms`) },
    { key: "after", title: "Runs after", narrow: "hide", value: (r) => r.after.join(", ") },
    { key: "page", title: "Page", value: (r) => pageOf.get(r.origin ?? "") },
    { key: "act", title: "Actions", hideTitle: true, class: "sf-actions", render: (r) => <>
      <IconButton icon="play" label={`Run ${r.name}`} onClick={() => void session.examples.run(r.name)} />
      {r.status === "pass" && <IconButton icon="eye" label={`Inspect result of ${r.name}`} onClick={() => p.inspect(r.value, r.name)} />}
    </> },
  ];

  if (!rows.length) return <div class="sf sf-center"><Empty icon="check" title="No examples yet" sub="An example is a small check on a notebook page. Add one there and it shows up here."
    action={p.onOpenSurface && <Button kind="primary" onClick={() => p.onOpenSurface?.("notebook")}>Open Notebook</Button>} /></div>;

  const summary = failed.length ? `${failed.length} failed. First: ${failed[0].name} — ${failed[0].error}.`
    : rows.every((r) => r.status === "pass") ? `All ${rows.length} passed.` : `${rows.filter((r) => r.status === "pass").length} of ${rows.length} passed. The rest have not run.`;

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
      <div class="sf-scroll" ref={body}>
        <DataTable label="Examples" class="sf-examples" columns={columns} rows={shown} rowKey={(r) => r.name} current={(r) => r.name === current}
          empty={<p class="sf-muted">{query.trim() ? `No examples match “${query.trim()}”.` : "No failed examples."}</p>} />
      </div>
    </div>
  );
}
