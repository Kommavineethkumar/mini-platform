// "Turn this page into an API…": a panel under the page that listens while the person uses it. What the page asks its site for shows here,
// one row for each thing it did, the newest on top. A row opens to its name and what can be filled in, and is saved with one press.
import { useEffect, useRef, useState } from "preact/hooks";
import { Button, Checkbox, Disclosure, Empty, Field, Icon } from "@mini/kit";
import { Dock } from "../pagecheck/ui/Dock";
import type { Candidate } from "../siteApi/core/learn";
import { shapeLine } from "../siteApi/core/answer";
import { activeTab } from "../state";
import { closeListening, listening, openApis, saveCall, startApi } from "../websiteApi";
import "./WebsiteApis.css";

const TITLE = "Turn this page into an API";
export const effectWords = (e: "read" | "change", site: string): string => (e === "read" ? "Only looks" : `Changes something on ${site}`);

export function ApiPanel() {
  const l = listening.value, tab = activeTab.value;
  if (!l || l.tabId !== tab?.id) return null;
  return <Panel key={l.tabId} />;
}

function Panel() {
  const l = listening.value, tab = activeTab.value;
  const [open, setOpen] = useState<string | null>(null), [saved, setSaved] = useState<Record<string, string>>({}), first = useRef(new Map<string, number>());
  const heard = l?.heard, site = heard ? new URL(heard.origin).host : "";
  // In the order they were first heard, so that no row moves under the finger.
  for (const c of heard?.calls ?? []) if (!first.current.has(c.key)) first.current.set(c.key, first.current.size + (c.score < 0 ? -1e6 : 0));
  const rows = [...(heard?.calls ?? [])].sort((a, b) => (first.current.get(b.key) ?? 0) - (first.current.get(a.key) ?? 0));
  // Known by something the person did, or by an answer that says something; the rest waits below.
  const good = rows.filter((c) => c.key === open || saved[c.key] || (!c.cannot && c.score >= 0)), rest = rows.filter((c) => !good.includes(c));
  const row = (c: Candidate) => <Row key={c.key} c={c} site={site} open={open === c.key} saved={saved[c.key]} onToggle={() => setOpen(open === c.key ? null : c.key)} onSaved={(api) => { setSaved((s) => ({ ...s, [c.key]: api })); setOpen(null); }} />;
  const some = Object.values(saved)[0];
  if (!l) return null;
  return (
    <Dock label={TITLE} title={TITLE} region="page-api" onClose={closeListening}
      actions={some ? <Button size="sm" kind="primary" onClick={() => void openApis(some)}>See what you saved</Button> : undefined}>
      {l.no ? <Empty icon="globe" title="Not on this site" sub={l.no} />
        : l.state === "deaf" ? <Empty icon="warn" title="Mini can’t see into this page" sub="Reload the page, or open the site in another tab." action={<Button onClick={() => { closeListening(); if (tab) void startApi(tab); }}>Try again</Button>} />
        : <>
          <p class="wa-say" role="status"><span class="wa-beat" aria-hidden="true" />{good.length ? "Go on using the page. Everything it does shows up here." : "Use the page as you always do: search, open something, press a button. What it does shows up here."}</p>
          {good.length > 0 && <ul class="wa-list" aria-label="What the page does">{good.map(row)}</ul>}
          {rest.length > 0 && <Disclosure title={`${rest.length} more that you may not need`}><ul class="wa-list" aria-label="More that the page does">{rest.map(row)}</ul></Disclosure>}
        </>}
    </Dock>
  );
}

function Row({ c, site, open, saved, onToggle, onSaved }: { c: Candidate; site: string; open: boolean; saved?: string; onToggle(): void; onSaved(api: string): void }) {
  const needs = c.call.inputs.filter((i) => c.on.includes(i.id)).map((i) => i.name);
  return (
    <li class="wa-item" data-open={open ? "" : undefined}>
      <button type="button" class="wa-row" aria-expanded={open} onClick={onToggle}>
        <span class="wa-sign" data-effect={c.call.effect} data-saved={saved || undefined} aria-hidden="true"><Icon name={saved ? "check" : c.call.effect === "read" ? "eye" : "edit"} size={16} /></span>
        <b dir="auto">{c.call.title}</b>
        <span class="wa-sub" dir="auto">{[saved ? "Saved" : effectWords(c.call.effect, site), needs.length ? `fill in ${needs.slice(0, 3).join(", ").toLowerCase()}${needs.length > 3 ? " and more" : ""}` : ""].filter(Boolean).join(" · ")}</span>
      </button>
      {open && <Choose c={c} site={site} onSaved={onSaved} />}
    </li>
  );
}

function Choose({ c, site, onSaved }: { c: Candidate; site: string; onSaved(api: string): void }) {
  const [title, setTitle] = useState(c.call.title), [on, setOn] = useState<readonly string[]>(c.on), [looks, setLooks] = useState(false), [busy, setBusy] = useState(false), [problem, setProblem] = useState("");
  const alive = useRef(true), form = useRef<HTMLFormElement>(null);
  useEffect(() => { form.current?.querySelector("input")?.focus({ preventScroll: true }); return () => { alive.current = false; }; }, []);
  if (c.cannot) return <div class="wa-detail"><p class="pc-note" role="note">{c.cannot}</p></div>;
  const save = async () => {
    setBusy(true); setProblem("");
    try {
      const { api } = await saveCall(c, { title: title.trim(), effect: looks ? "read" : c.call.effect, inputs: c.call.inputs.filter((i) => on.includes(i.id)).map((i) => ({ id: i.id, name: i.name })) });
      if (alive.current) onSaved(api.id);
    } catch (e) { if (alive.current) { setBusy(false); setProblem((e as Error).message); } }
  };
  const answers = c.call.answer.shape ? shapeLine(c.call.answer.shape) : "", tick = (id: string, yes: boolean) => setOn(yes ? [...on, id] : on.filter((x) => x !== id));
  const likely = c.call.inputs.filter((i) => c.on.includes(i.id)), others = c.call.inputs.filter((i) => !c.on.includes(i.id)), ticks = (list: typeof likely) => (
    <div class="wa-ticks">{list.map((i) => <Checkbox key={i.id} checked={on.includes(i.id)} onChange={(yes) => tick(i.id, yes)} label={i.name} sub={i.example ? `Now “${i.example.length > 40 ? `${i.example.slice(0, 39)}…` : i.example}”` : "Empty now"} />)}</div>
  );
  return (
    <form ref={form} class="wa-detail" onSubmit={(e) => { e.preventDefault(); if (title.trim() && !busy) void save(); }}>
      <Field label="Name" value={title} onInput={setTitle} />
      {likely.length > 0 && <fieldset class="wa-set"><legend>What you fill in each time</legend>{ticks(likely)}</fieldset>}
      {(others.length > 0 || c.call.effect === "change" || answers) && (
        <Disclosure title="More choices">
          {others.length > 0 && <fieldset class="wa-set"><legend>Stays as it is now, unless you tick it</legend>{ticks(others)}</fieldset>}
          {c.call.effect === "change" && <Checkbox checked={looks} onChange={setLooks} label="This only looks something up" sub={`Mini thinks it changes something on ${site}, so apps have to ask you each time.`} />}
          {answers && <p class="pc-note" dir="auto">{`It answers with ${answers}`}</p>}
        </Disclosure>
      )}
      {problem && <p class="wa-bad" role="alert">{problem}</p>}
      <div><Button type="submit" kind="primary" busy={busy} disabled={busy || !title.trim()}>Save</Button></div>
    </form>
  );
}
