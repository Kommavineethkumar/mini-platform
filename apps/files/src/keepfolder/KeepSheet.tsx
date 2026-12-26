// Keep a folder as it is now (Labs): keep it, choose a kept version, see what changed since, and put back what is ticked.
import { useEffect, useRef, useState } from "preact/hooks";
import { Banner, Button, Dialog, EmptyPanel, Icon, IconButton, Radio, Sheet, Spinner } from "@mini/kit";
import { api, explain } from "../api";
import { formatBytes } from "../core";
import { focusFell } from "../focus";
import { Changes } from "./Changes";
import { changeWords, keyOf, leaf, NAME_LENGTH, plural, putBackLabel, whyWords, type ChangedItem, type KeptFolder, type StayedAs } from "./keep";
import type { PutBack } from "./putBack";
import "./keepfolder.css";

export interface KeepWays {
  keep: (folder: string, name: string, done: (out: { kept: KeptFolder; already: boolean; text: string }) => void, failed: (words: string) => void) => void;
  putBack: (kept: KeptFolder, items: readonly ChangedItem[], done: (out: PutBack) => void, failed: (words: string) => void) => void;
  remove: (id: string, done: () => void, failed: (words: string) => void) => void;
}
type Look = { id: string; items: ChangedItem[] } | { id: string; failed: string };

const placeName = (path: string) => path ? leaf(path) : "the workspace folder";
const when = (at: number) => new Date(at).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" });
const titleOf = (kept: KeptFolder) => kept.name || when(kept.at);
const factsOf = (kept: KeptFolder) => [kept.name ? when(kept.at) : "", plural(kept.files, "file"), formatBytes(kept.bytes)].filter(Boolean).join(" · ");
const newest = (rows: readonly KeptFolder[], folder: string) => rows.find((row) => row.path === folder);

export function KeepSheet({ folder, draft, ways, onClose }: { folder: string; /** A file in it with edits that are not saved. */ draft?: string; ways: KeepWays; onClose: () => void }) {
  const [rows, setRows] = useState<KeptFolder[]>();
  const [chosen, setChosen] = useState<string>();
  const [look, setLook] = useState<Look>();
  const [turn, setTurn] = useState(0);
  const [ticked, setTicked] = useState<ReadonlySet<string>>(new Set());
  const [name, setName] = useState("");
  const [busy, setBusy] = useState<"keep" | "put" | "remove">();
  const [said, setSaid] = useState("");
  const [wrong, setWrong] = useState("");
  const [stayed, setStayed] = useState<{ words: string; left: readonly StayedAs[]; count: number }>();
  const [asking, setAsking] = useState<KeptFolder>();
  /** What the last comparison of a version listed. */
  const known = useRef<{ id: string; keys: ReadonlySet<string> }>();
  const live = useRef(true), list = useRef<HTMLElement>(null);
  const here = placeName(folder);

  const load = async (choose?: string) => {
    try {
      const reply = await api.keptFolders();
      if (!live.current) return;
      if (!Array.isArray(reply?.kept)) throw new Error("Files could not read what is kept.");
      setRows(reply.kept);
      setChosen((id) => choose ?? (reply.kept.some((row) => row.id === id) ? id : newest(reply.kept, folder)?.id));
      setTurn((n) => n + 1);
    } catch (e) { if (live.current) { setRows((had) => had ?? []); setWrong(explain(e)); } }
  };
  useEffect(() => { void load(); return () => { live.current = false; }; }, []);

  useEffect(() => {
    if (!chosen) { setLook(undefined); return; }
    let mine = true;
    setLook((had) => had?.id === chosen && !("failed" in had) ? had : undefined);
    api.compareKept(chosen).then((reply) => {
      if (!mine) return;
      if (!Array.isArray(reply?.items)) throw new Error("Files could not compare this folder.");
      const had = known.current?.id === chosen ? known.current.keys : undefined;
      known.current = { id: chosen, keys: new Set(reply.items.map(keyOf)) };
      setLook({ id: chosen, items: reply.items });
      // What changed or is gone is what a person came to put back. New files stay unless they say so, and what they ticked or
      // left out by hand stays that way when the same version is compared again.
      setTicked((ticks) => new Set(reply.items.filter((item) => had?.has(keyOf(item)) ? ticks.has(keyOf(item)) : item.change !== "new").map(keyOf)));
    }).catch((e) => { if (mine) setLook({ id: chosen, failed: explain(e) }); });
    return () => { mine = false; };
  }, [chosen, turn]);

  const begin = (what: "keep" | "put" | "remove") => { setBusy(what); setWrong(""); setSaid(""); setStayed(undefined); };
  const failed = (words: string) => { if (live.current) { setBusy(undefined); setWrong(words); } };
  const keep = () => {
    if (busy) return;
    begin("keep");
    ways.keep(folder, name, (out) => {
      if (!live.current) return;
      setBusy(undefined); setSaid(out.text); setName("");
      void load(out.kept.id);
    }, failed);
  };
  const row = rows?.find((one) => one.id === chosen), shown = look && look.id === chosen ? look : undefined;
  const items = shown && !("failed" in shown) ? shown.items : undefined, picked = items?.filter((item) => ticked.has(keyOf(item))) ?? [];
  const put = () => {
    if (busy || !row || !picked.length) return;
    begin("put");
    ways.putBack(row, picked, (out) => {
      if (!live.current) return;
      setBusy(undefined);
      if (!out.left.length) return;
      setStayed({ words: out.text.split("\n")[0] ?? "", left: out.left, count: out.leftCount });
      // It is not what the person looked at any more, so it is theirs to tick again.
      const names = new Set(out.left.map((item) => item.name));
      setTicked((ticks) => new Set([...ticks].filter((key) => !names.has(key.slice(key.indexOf("\n") + 1)))));
      setTurn((n) => n + 1);
    }, failed);
  };
  const remove = (gone: KeptFolder) => {
    setAsking(undefined);
    begin("remove");
    ways.remove(gone.id, () => {
      if (!live.current) return;
      setBusy(undefined); setSaid(`Deleted the kept version “${titleOf(gone)}”.`);
      void load();
    }, failed);
  };
  // The deleted row takes its button with it.
  useEffect(() => { if (!busy && !asking && focusFell()) list.current?.focus({ preventScroll: true }); }, [rows, busy]);

  const mine = rows?.filter((one) => one.path === folder) ?? [], others = rows?.filter((one) => one.path !== folder) ?? [];
  const version = (one: KeptFolder) => <li key={one.id}>
    <Radio name="kept-version" checked={one.id === chosen} disabled={!!busy} onChange={() => { setChosen(one.id); setStayed(undefined); setSaid(""); }}
      label={<span class="kept-name">{titleOf(one)}</span>} sub={<>{one.path === folder ? "" : `${one.path || "Workspace"} · `}{factsOf(one)}</>} />
    <IconButton icon="trash" size={14} label={`Delete the kept version ${titleOf(one)}`} disabled={!!busy} onClick={() => setAsking(one)} />
  </li>;

  return <>
    <Sheet title={`Keep or put back ${here}`} sub="Keep this folder as it is now. Later, see what changed since and put back all of it or some of it." width={560} scrim onClose={onClose}
      footer={items?.length ? <><Button onClick={onClose}>Close</Button><Button kind="primary" disabled={!picked.length || !!busy} onClick={put}>{busy === "put" ? "Putting back…" : putBackLabel(picked)}</Button></> : undefined}>
      <form class="kept-form" onSubmit={(e) => { e.preventDefault(); keep(); }}>
        <label for="kept-name">Name <span class="muted">(optional)</span></label>
        <div><input id="kept-name" class="inp" value={name} maxLength={NAME_LENGTH} placeholder="Before the clean-up" disabled={!!busy} onInput={(e) => setName(e.currentTarget.value)} />
          <Button type="submit" kind={rows && !mine.length ? "primary" : undefined} disabled={!!busy || !rows}>{busy === "keep" ? "Keeping…" : "Keep as it is now"}</Button></div>
        {draft && <p class="kept-note"><Icon name="info" size={13} />Your unsaved edits to {leaf(draft)} will not be in it. Save them first to keep them too.</p>}
      </form>
      {wrong && <Banner tone="danger" role="alert" dismissLabel="Dismiss message" onDismiss={() => setWrong("")}>{wrong}</Banner>}
      {stayed && <Banner tone="warn" role="alert" dismissLabel="Dismiss message" onDismiss={() => setStayed(undefined)}>
        {stayed.words}
        <ul class="kept-stayed">{stayed.left.slice(0, 5).map((item) => <li key={item.name}><strong>{item.name}</strong>: {item.reason}</li>)}{stayed.count > 5 && <li>{plural(stayed.count - 5, "more item")}</li>}</ul>
      </Banner>}
      <p class={said ? "kept-said" : "sr-only"} role="status">{said && <Icon name="check" size={13} />}{said}</p>
      {!rows && <p class="kept-wait" role="status"><Spinner /> Reading what is kept…</p>}
      {rows && !rows.length && !wrong && <EmptyPanel size="compact" icon="history" title="Nothing kept yet" body="A kept version is a copy inside this workspace. Files never deletes one by itself." />}
      {rows && rows.length > 0 && <section ref={list} tabIndex={-1} class="kept-versions" aria-label="Kept versions">
        {mine.length > 0 && <><h3>Kept versions</h3><ul>{mine.map(version)}</ul></>}
        {others.length > 0 && <details class="kept-more" open={!mine.length || others.some((one) => one.id === chosen)}><summary>Other kept folders ({others.length})</summary><ul>{others.map(version)}</ul></details>}
      </section>}
      {row && <section class="kept-since" aria-label="What changed since">
        <h3>{items ? changeWords(items) : "What changed"} since then{row.path === folder ? "" : ` in ${placeName(row.path)}`}</h3>
        {!shown && <p class="kept-wait" role="status"><Spinner /> Comparing…</p>}
        {shown && "failed" in shown && <Banner tone="danger" role="alert" action={<Button size="sm" onClick={() => setTurn((n) => n + 1)}>Retry</Button>}>{shown.failed}</Banner>}
        {items && <Changes key={row.id} kept={row} items={items} ticked={ticked} disabled={!!busy} onTick={(some, on) => setTicked((had) => { const next = new Set(had); for (const item of some) if (on) next.add(keyOf(item)); else next.delete(keyOf(item)); return next; })} />}
        {row.leftCount > 0 && <details class="kept-more"><summary>{plural(row.leftCount, "item")} {row.leftCount === 1 ? "was" : "were"} left out of this version</summary>
          <ul class="kept-out">{row.left.map((item) => <li key={item.path}><span>{item.path}</span><span>{whyWords(item.why)}</span></li>)}{row.leftCount > row.left.length && <li>{plural(row.leftCount - row.left.length, "more item")}</li>}</ul>
        </details>}
      </section>}
    </Sheet>
    {asking && <Dialog title={`Delete “${titleOf(asking)}”?`} sub={`The copies of ${plural(asking.files, "file")} kept on ${when(asking.at)} will be deleted for good. ${asking.path ? `The folder ${placeName(asking.path)}` : "The workspace folder"} itself does not change.`} onClose={() => setAsking(undefined)}
      footer={<><Button onClick={() => setAsking(undefined)}>Cancel</Button><Button kind="danger" onClick={() => remove(asking)}>Delete kept version</Button></>} />}
  </>;
}
