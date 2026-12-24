// "Weekly round-up" (Labs): the button beside Recent check-ins and the page it opens. See roundup.ts.
import { useMemo, useState } from "preact/hooks";
import { Button, Dialog, Disclosure, Segmented } from "@mini/kit";
import type { Update } from "./core";
import { asText, caveats, counts, lineNote, roundUp, SECTIONS, usedLabel, weekWords, type Asked, type Grouping, type Lines, type RoundUp } from "./roundup";

const WEEKS = [{ value: "0", label: "This week" }, { value: "1", label: "Last week" }] as const;
const GROUPS = [{ value: "person", label: "By person" }, { value: "section", label: "By section" }] as const;

export function RoundUpPage({ feed, shared }: { feed: Update[]; shared: boolean }) {
  const [open, setOpen] = useState(false);
  const now = Date.now();
  const any = [0, 1].some(back => { const { start, end } = roundUp([], now, back, shared); return feed.some(u => u.createdAt >= start && u.createdAt < end); });
  if (!any && !open) return null;
  return <>
    <Button size="sm" haspopup="dialog" onClick={() => setOpen(true)}>Round-up</Button>
    {open && <Page feed={feed} shared={shared} onClose={() => setOpen(false)} />}
  </>;
}

function Page({ feed, shared, onClose }: { feed: Update[]; shared: boolean; onClose(): void }) {
  // The page stays on the weeks it was opened with, so its words and its copied text agree past midnight.
  const [now] = useState(() => Date.now());
  const weeks = useMemo(() => [0, 1].map(back => roundUp(feed, now, back, shared)), [feed, now, shared]);
  const [back, setBack] = useState<"0" | "1">(() => (weeks[0]?.used.length || !weeks[1]?.used.length ? "0" : "1"));
  const [by, setBy] = useState<Grouping>("person");
  const [said, setSaid] = useState("");
  const page = weeks[Number(back)];
  if (!page) return null;
  const several = page.people.length > 1, group: Grouping = several ? by : "person", empty = !page.used.length;
  const copy = async (format: "text" | "markdown") => {
    setSaid("");
    try { await navigator.clipboard.writeText(asText(page, group, format, now)); setSaid(format === "text" ? "Copied as text." : "Copied as Markdown."); }
    catch { setSaid("Could not copy the round-up."); }
  };
  return <Dialog title="Weekly round-up" sub={weekWords(page, now)} width={640} onClose={onClose} footer={<>
    <span class="muted lab-small roundup-said" role="status">{said}</span>
    {!empty && <><Button onClick={() => void copy("markdown")}>Copy as Markdown</Button><Button kind="primary" onClick={() => void copy("text")}>Copy as text</Button></>}
  </>}>
    <div class="actions">
      <Segmented kind="choice" label="Week" value={back} onChange={v => { setBack(v); setSaid(""); }} items={[...WEEKS]} />
      {several && <Segmented kind="choice" label="Group by" value={by} onChange={v => { setBy(v); setSaid(""); }} items={[...GROUPS]} />}
    </div>
    {empty ? <p class="muted roundup-p">No check-ins {back === "0" ? "this week yet" : "last week"}.</p> : <Body page={page} by={group} now={now} />}
  </Dialog>;
}

function Body({ page, by, now }: { page: RoundUp; by: Grouping; now: number }) {
  const names = page.shared, notes = caveats(page);
  return <div class="roundup">
    <p class="roundup-p">{counts(page, by)}</p>
    {by === "person" ? page.people.map(p => <section key={p.key} class="roundup-group">
      {names && <h3>{p.name}</h3>}
      {p.health && <p class="muted roundup-p">{p.health}</p>}
      <Sections lines={p.lines} asked={p.asked} names={false} now={now} top={!names} />
    </section>) : <>
      <section class="roundup-group"><h3>Health</h3><ul class="roundup-list">{page.people.filter(p => p.health).map(p => <li key={p.key}>{p.name}: {p.health}</li>)}</ul></section>
      <section class="roundup-group"><Sections lines={page.sections} asked={page.asked} names={names} now={now} top /></section>
    </>}
    {page.others.length > 0 && <section class="roundup-group"><h3>Other updates</h3>{page.others.map(u => <article key={u.id}>
      <p class="muted lab-small roundup-p">{usedLabel(u, names, now)}</p><p class="body">{u.body}</p>
    </article>)}</section>}
    <Disclosure title={`Made from ${page.used.length} ${page.used.length === 1 ? "post" : "posts"}`}><ul class="roundup-list lab-small">{page.used.map(u => <li key={u.id}>{usedLabel(u, names, now)}</li>)}</ul></Disclosure>
    {notes.map(n => <p key={n} class="muted lab-small roundup-p">{n}</p>)}
  </div>;
}

function Sections({ lines, asked, names, now, top }: { lines: Lines; asked: readonly Asked[]; names: boolean; now: number; top?: boolean }) {
  return <>{[...SECTIONS.map(s => ({ title: s.title, list: lines[s.id] })), ...asked.map(a => ({ title: a.question, list: a.lines }))].filter(s => s.list.length).map(({ title, list }, k) => <div key={k}>
    {top ? <h3 dir="auto">{title}</h3> : <h4 dir="auto">{title}</h4>}
    <ul class="roundup-list">{list.map((line, i) => {
      const note = lineNote(line, names, now);
      return <li key={i}>{line.text}{note && <span class="muted lab-small"> ({note})</span>}{line.more.length > 0 && <ul class="roundup-list">{line.more.map((m, k) => <li key={k}>{m}</li>)}</ul>}</li>;
    })}</ul>
  </div>)}</>;
}
