// Who looks after a shared app (docs/design/builder-share.md, "Who looks after an app"). One window for the person who has it now, for
// the one they ask, and for an admin when its maker has left: hand it over, say yes or no, retire it, bring it back. Every step says what
// stays: the app and the records people share in it are the same before and after.
import { useEffect, useRef, useState } from "preact/hooks";
import type { ComponentChildren } from "preact";
import { Avatar, Banner, Button, Dialog, ErrorNote, Field, Radio, Select } from "@mini/kit";
import { explain, HostError } from "../../api/client";
import { canCarryOn, carryOnInBuilder } from "../../state/builderHook";
import { refreshInbox } from "../../state/inbox";
import { keepRequest, type KeepRequest } from "../../state/keepApp";
import { appById, contexts } from "../../state/store";
import { useKeepPlaceInDialog } from "../common/keepPlace";
import { SaidWhenSettled } from "../common/said";
import { Loading } from "../common/ui";
import { insteadLabel, openInstead } from "./KeepLine";
import { couldReplace, keepingOf, keepStep, mayKeep, type Keeping, type KeepStep } from "./keepModel";
import "./share.css";

/** With more people than this, the list has a search. */
const SEARCH_FROM = 8;
const MAX_NOTE = 600;
/** The person's own row in the list of who could look after it. */
const ME = "me";

/** The Portal says why somebody may not, such as that they cannot share its updates everywhere. That is more use than "no permission". */
const told = (e: unknown): string => (e instanceof HostError && e.code === "forbidden" && e.message ? e.message : explain(e));

type View = "overview" | "handOver" | "retire" | "answer" | "retired" | { title: string; line: string; build?: true };

export function KeepAppNow() {
  const at = keepRequest.value;
  return at ? <KeepApp key={`${at.account} ${at.org} ${at.packageId}`} at={at} onClose={() => { keepRequest.value = null; }} /> : null;
}

const day = (at: number) => new Date(at).toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" });
const firstView = (k: Keeping, at: KeepRequest): View =>
  k.can.answer ? "answer" : k.retired ? "retired" : at.start === "handOver" && (k.can.handOver || k.can.take) ? "handOver" : at.start === "retire" && k.can.retire ? "retire" : "overview";

export function KeepApp({ at, onClose }: { at: KeepRequest; onClose: () => void }) {
  const [k, setK] = useState<Keeping | null | undefined>();
  const [view, setView] = useState<View>("overview");
  const [error, setError] = useState<string | undefined>();
  const [busy, setBusy] = useState<KeepStep | undefined>();
  const live = useRef(true);
  useEffect(() => () => { live.current = false; }, []);
  const load = async () => {
    setError(undefined);
    try {
      const got = await keepingOf(at, true);
      if (!live.current) return;
      setK(got ?? null);
      if (got) setView(firstView(got, at));
    } catch (e) { if (live.current) setError(told(e)); }
  };
  useEffect(() => { void load(); }, []);
  useKeepPlaceInDialog(".keep-dialog");

  const run = async (step: KeepStep, body: Parameters<typeof keepStep>[2], then: (next: Keeping | undefined) => View | Promise<View>) => {
    if (busy) return;
    setBusy(step); setError(undefined);
    try {
      const next = await keepStep(at, step, body);
      void refreshInbox();
      const shown = await then(next);
      if (live.current) setView(shown);
    } catch (e) { if (live.current) setError(told(e)); } finally { if (live.current) setBusy(undefined); }
  };

  if (!k) {
    return (
      <Dialog class="keep-dialog" title={at.name} width={480} onClose={onClose} footer={<>
        <Button onClick={onClose}>Close</Button>
        {error && <Button kind="primary" onClick={() => void load()}>Try again</Button>}
      </>}>
        {error ? <ErrorNote error={error} /> : k === null ? <p class="sha-line" role="status">There is nothing to answer here any more. It was answered, or taken back.</p> : <Loading rows={3} />}
      </Dialog>
    );
  }
  if (typeof view === "object") {
    const build = view.build && canCarryOn(at.packageId);
    return (
      <Dialog class="keep-dialog" title={view.title} width={460} onClose={onClose} footer={<>
        {build && <Button onClick={() => { onClose(); carryOnInBuilder(at.packageId, k.name, k.newest ?? ""); }}>Open in Builder</Button>}
        <Button kind="primary" onClick={onClose}>Done</Button>
      </>}><p class="sha-line" role="status">{view.line}</p></Dialog>
    );
  }
  const shared = { k, busy, error, run, onClose };
  if (view === "answer" && k.offer) return <Answer {...shared} />;
  if (view === "handOver") return <HandOver {...shared} onBack={() => setView("overview")} />;
  if (view === "retire") return <Retire {...shared} at={at} onBack={() => setView("overview")} />;
  if (k.retired) return <Retired {...shared} />;
  return <Overview {...shared} show={setView} reload={load} />;
}

interface Shared {
  k: Keeping; busy?: KeepStep; error?: string; onClose: () => void;
  run: (step: KeepStep, body: Parameters<typeof keepStep>[2], then: (next: Keeping | undefined) => View | Promise<View>) => Promise<void>;
}

function Choice({ title, line, children }: { title: string; line: string; children: ComponentChildren }) {
  return <div class="keep-choice"><div><b>{title}</b><span class="muted">{line}</span></div>{children}</div>;
}

function Overview({ k, busy, error, run, onClose, show, reload }: Shared & { show: (v: View) => void; reload: () => Promise<void> }) {
  const { offer, owner } = k, pass = k.can.handOver || k.can.take;
  return (
    <Dialog class="keep-dialog" title={k.name} sub={k.isOwner ? "You look after this app." : owner.here ? `${owner.name} looks after this app.` : `${owner.name} looked after this app, and has left.`} width={480} onClose={onClose}
      footer={<Button onClick={onClose}>Close</Button>}>
      {offer && <Banner tone="info" icon="clock" role="status" title={`Waiting for ${offer.to.name}`}
        action={<Button size="sm" disabled={Boolean(busy)} onClick={() => void run("take_back", {}, async (): Promise<View> => { await reload(); return "overview"; })}>{busy === "take_back" ? "Taking back…" : "Take it back"}</Button>}>
        {offer.mine ? "You" : offer.by.name} asked them to look after it.
      </Banner>}
      {k.isOwner && canCarryOn(k.packageId) && <Choice title="Change it" line="It opens in Builder. What you send next reaches everyone who has it.">
        <Button disabled={Boolean(busy)} onClick={() => { onClose(); carryOnInBuilder(k.packageId, k.name, k.newest ?? ""); }}>Open in Builder</Button>
      </Choice>}
      {pass && <Choice title="Hand it over" line="Somebody else sends the next versions. Everyone keeps the app and its records.">
        <Button kind={offer || owner.here ? undefined : "primary"} disabled={Boolean(busy)} onClick={() => show("handOver")}>{offer ? "Ask someone else" : k.isOwner ? "Hand over" : "Choose someone"}</Button>
      </Choice>}
      {!pass && k.blocked && <p class="sha-line muted">{k.blocked}</p>}
      {k.can.retire && <Choice title="Retire it" line="Nobody new adds it. People who have it keep it, with their records.">
        <Button disabled={Boolean(busy)} onClick={() => show("retire")}>Retire</Button>
      </Choice>}
      {!mayKeep(k) && <p class="sha-line">{owner.here ? `Ask ${owner.name} when something in it should change.` : "Ask an admin who should look after it now."}</p>}
      <ErrorNote error={error} />
    </Dialog>
  );
}

function HandOver({ k, busy, error, run, onClose, onBack }: Shared & { onBack: () => void }) {
  const people = (k.people ?? []).filter((p) => p.id !== k.offer?.to.id);
  const [who, setWho] = useState(k.can.take ? ME : "");
  const [query, setQuery] = useState("");
  const [note, setNote] = useState("");
  const q = query.trim().toLowerCase();
  const listed = q ? people.filter((p) => `${p.name} ${p.email}`.toLowerCase().includes(q)) : people;
  const chosen = people.find((p) => p.id === who), mine = who === ME;
  const twice = new Set(people.map((p) => p.name).filter((n, i, all) => all.indexOf(n) !== i));
  const until = k.isOwner ? "you look after it" : k.owner.here ? `${k.owner.name} looks after it` : "nobody looks after it";
  const go = () => mine
    ? run("take", {}, () => ({ title: `You look after ${k.name}`, line: "Everyone keeps the app and its records. You send the next versions.", build: true }))
    : chosen && run("offer", { to: chosen.id, note: note.trim() }, () => ({ title: `${chosen.name} is asked`, line: `They find it in their inbox, and you hear when they answer. Until then ${until}.` }));
  return (
    <Dialog class="keep-dialog" title={k.isOwner ? `Hand over ${k.name}` : `Who looks after ${k.name}?`} sub={`${k.owner.here ? "" : `${k.owner.name} has left. `}Everyone keeps the app and the records in it.`} width={480} onClose={onClose} footer={<>
      <Button onClick={onBack} disabled={Boolean(busy)}>Back</Button>
      <Button kind="primary" disabled={Boolean(busy) || !(mine || chosen)} onClick={() => void go()}>{busy ? (mine ? "Taking it on…" : "Asking…") : mine ? "Look after it" : chosen ? `Ask ${chosen.name}` : "Ask"}</Button>
    </>}>
      {people.length > SEARCH_FROM && <Field icon="search" value={query} onInput={setQuery} placeholder="Search people" ariaLabel="Search people" />}
      {people.length > SEARCH_FROM && <SaidWhenSettled text={!q ? "" : listed.length ? `${listed.length} found` : "Nobody here matches that."} />}
      <div class="sha-rows" role="radiogroup" aria-label="Who looks after it next">
        {k.can.take && !q && <Radio name="keep-who" checked={mine} onChange={() => setWho(ME)} label="You" sub="It is yours at once." />}
        {listed.map((p) => <Radio key={p.id} name="keep-who" checked={who === p.id} onChange={() => setWho(p.id)}
          label={<span class="sha-who"><Avatar name={p.name} size={16} />{p.name}{twice.has(p.name) && <span class="muted">{p.email}</span>}</span>} />)}
        {q && !listed.length && <span class="muted">Nobody here matches that.</span>}
      </div>
      {!people.length && <p class="sha-line muted">{k.offer ? "Nobody else here can share its next versions." : "Nobody else here can share its next versions yet. An admin can let them."}</p>}
      {chosen && <Field label="What should they know? (optional)" value={note} onInput={(v) => setNote(v.slice(0, MAX_NOTE))} placeholder="The supplier list is updated every Monday" />}
      {chosen && <p class="sha-line muted">It changes hands when they say yes. Until then {until}.</p>}
      <ErrorNote error={error} />
    </Dialog>
  );
}

function Answer({ k, busy, error, run, onClose }: Shared) {
  const offer = k.offer;
  if (!offer) return null;
  return (
    <Dialog class="keep-dialog" title={`Look after ${k.name}?`} sub={`${offer.by.name} asks you to take it on.`} width={480} onClose={onClose} footer={<>
      <Button disabled={Boolean(busy)} onClick={() => void run("decline", {}, () => ({ title: `${offer.by.name} is told`, line: `You said no to looking after ${k.name}. Nothing else changes.` }))}>{busy === "decline" ? "Sending…" : "No, thanks"}</Button>
      <Button kind="primary" disabled={Boolean(busy)} onClick={() => void run("accept", {}, () => ({ title: `You look after ${k.name}`, line: "Everyone keeps the app and its records. Open it in Builder when something should change.", build: true }))}>{busy === "accept" ? "Taking it on…" : "Look after it"}</Button>
    </>}>
      {offer.note && <blockquote class="keep-note">{offer.note}</blockquote>}
      <ul class="sha-list">
        <li>You change it in Builder and send the next versions.</li>
        <li>Everyone keeps the app and the records in it.</li>
        <li>You can hand it on or retire it later.</li>
      </ul>
      <ErrorNote error={error} />
    </Dialog>
  );
}

function Retire({ k, at, busy, error, run, onClose, onBack }: Shared & { at: KeepRequest; onBack: () => void }) {
  const [why, setWhy] = useState("");
  const [instead, setInstead] = useState("");
  const [others, setOthers] = useState<{ id: string; name: string }[]>([]);
  useEffect(() => {
    let live = true;
    // Naming another app is optional, so a list that does not come is left out.
    couldReplace(at, contexts.peek()).then((all) => { if (live) setOthers(all); }, () => {});
    return () => { live = false; };
  }, []);
  return (
    <Dialog class="keep-dialog" title={`Retire ${k.name}?`} width={480} onClose={onClose} footer={<>
      <Button onClick={onBack} disabled={Boolean(busy)}>Back</Button>
      <Button kind="danger" disabled={Boolean(busy)} onClick={() => void run("retire", { note: why.trim(), ...(instead ? { instead } : {}) }, () => ({ title: `${k.name} is retired`, line: "Everyone it was shared with finds a note in their inbox. Copies and records stay, and you can bring it back any time." }))}>{busy ? "Retiring…" : "Retire it"}</Button>
    </>}>
      <ul class="sha-list">
        <li>It leaves the Library, and no new versions go out.</li>
        <li>People who have it keep it, with every record in it.</li>
        <li>You can bring it back any time.</li>
      </ul>
      {others.length > 0 && <Select label="Use instead (optional)" value={instead} onChange={setInstead} options={[{ value: "", label: "Nothing in its place" }, ...others.map((o) => ({ value: o.id, label: o.name }))]} />}
      <Field label="Why (optional)" value={why} onInput={(v) => setWhy(v.slice(0, MAX_NOTE))} placeholder="We track this in Tables now" />
      <ErrorNote error={error} />
    </Dialog>
  );
}

function Retired({ k, busy, error, run, onClose }: Shared) {
  const r = k.retired, instead = r?.instead;
  if (!r) return null;
  const use = instead && <Button kind={k.can.bringBack ? undefined : "primary"} disabled={Boolean(busy)} onClick={() => { onClose(); openInstead(instead.packageId); }}>{insteadLabel(instead)}</Button>;
  return (
    <Dialog class="keep-dialog" title={`${k.name} is retired`} sub={`${r.by.name} retired it${r.at ? ` on ${day(r.at)}` : ""}.`} width={480} onClose={onClose} footer={<>
      <Button onClick={onClose}>Close</Button>
      {use}
      {k.can.bringBack && <Button kind="primary" disabled={Boolean(busy)} onClick={() => void run("bring_back", {}, () => ({ title: `${k.name} is back`, line: "It is in the Library again, and new versions can go out." }))}>{busy ? "Bringing back…" : "Bring it back"}</Button>}
    </>}>
      {r.reason && <blockquote class="keep-note">{r.reason}</blockquote>}
      <p class="sha-line">{appById.value.has(k.packageId) ? "Your copy and its records stay." : "Its records stay. To see them, add it under Retired here in the Library."}{instead ? ` From now on, people use ${instead.name}.` : ""}</p>
      <ErrorNote error={error} />
    </Dialog>
  );
}
