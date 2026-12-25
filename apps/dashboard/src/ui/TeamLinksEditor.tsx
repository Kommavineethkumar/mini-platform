// The editor behind every Team links widget. Unlike Quick links there is nothing to save at the end: each change is the team's at
// once, so the top of the sheet says whose list it is, each row says who added it, and removing offers Undo where the row was.
import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import { Button, Dialog, EmptyPanel, Field, Icon, IconButton, Select, useListMotion } from "@mini/kit";
import { historyKey } from "../core/history";
import { siteName } from "../core/links";
import { TITLE_MAX, addressProblem, siteShown, teamAddress, whoWords, type LinkTarget, type TeamLink } from "../core/teamLinks";
import { teamLinks } from "../teamLinksState";
import { modal, useStore } from "./ctx";
import { SITE, targetName, useTargets } from "./LinksEditor";
import { goesTo, teamIcon } from "./TeamLinks";

const ADDRESS = "team-link-address", TITLE = "team-link-title", URL_NOW = "team-link-url", NEW_TITLE = "team-link-new-title";
const focusOn = (name: string) => document.querySelector<HTMLElement>(`[name="${name}"]`)?.focus();
const TOO_LONG = `Keep the title to ${TITLE_MAX} characters.`;
const tooLong = (title: string) => [...title.trim()].length > TITLE_MAX;

export function TeamLinksEditor({ add }: { /** Start at the box for a new link. */ add?: boolean }) {
  const store = useStore();
  const team = useMemo(() => teamLinks(store), [store]);
  useEffect(() => team.hold(), [team]);
  const links = team.list.value ?? [], writes = team.canWrite.value, gone = team.removed.value;
  const now = store.minute.value, me = team.me(), place = team.place();
  const box = useRef<HTMLDivElement>(null), list = useRef<HTMLUListElement>(null);
  const [said, setSaid] = useState("");
  const [problem, setProblem] = useState("");
  // `was`: the link as it was when the person opened it, so only what they changed themselves is written.
  const [naming, setNaming] = useState<{ key: string; text: string; url: string; was: TeamLink; seq: number; urlSeq: number; problem: string; bad?: "title" | "url" } | null>(null);
  const saving = useRef(false);
  const next = useRef<{ key: string; act: string } | null>(null);
  // The line with Undo stands where the link was, and the rows make room for a link that is being changed.
  const drawn = links.map((l) => l.key);
  if (gone && writes) drawn.splice(Math.min(gone.at, drawn.length), 0, `gone:${gone.key}`);
  useListMotion(list, drawn, { layout: naming?.key ?? "" });

  // An empty list has one thing to do; otherwise the sheet opens where sheets do.
  useEffect(() => {
    if (!add && links.length) return;
    const t = setTimeout(() => focusOn(ADDRESS), 0);
    return () => clearTimeout(t);
  }, []);
  // The button to be on once the list is drawn again: a moved row takes its own along, a removed one leaves it to a neighbour.
  useEffect(() => {
    const n = next.current;
    if (!n || !box.current || naming) return; // the row's buttons are not back yet
    next.current = null;
    const row = [...box.current.querySelectorAll<HTMLElement>(".te-row")].find((r) => r.dataset.link === n.key);
    const on = (act: string) => row?.querySelector<HTMLButtonElement>(`[data-act="${act}"] button:not(:disabled)`);
    (on(n.act) ?? on(n.act === "up" ? "down" : "up") ?? box.current.querySelector<HTMLElement>(`[name="${ADDRESS}"]`))?.focus();
  }, [team.list.value, naming === null]);
  // Somebody removed the link while it was being changed.
  useEffect(() => {
    if (!naming || links.some((l) => l.key === naming.key)) return;
    setNaming(null); setSaid("Someone removed the link you were changing."); focusOn(ADDRESS);
  }, [team.list.value]);
  // The Undo goes with the sheet: closing it right after a removal hands the offer to the toast.
  useEffect(() => { team.removed.value = null; }, []);

  const close = () => {
    const g = team.removed.peek();
    if (g) store.say(`${g.title} is removed for everyone.${team.offline.peek() ? " It is sent when Mini is back online." : ""}`, "check", undefined, () => {
      const release = team.hold();
      void team.undo().then((why) => { release(); store.say(why ?? `${g.title} is back.`, why ? "warn" : "check"); });
    });
    modal.value = null;
  };
  const run = async (what: Promise<string | null>, done: string) => {
    setProblem("");
    const why = await what;
    if (why) { next.current = null; setProblem(why); } else setSaid(done);
    return !why;
  };
  const move = (l: TeamLink, i: number, by: 1 | -1) => {
    next.current = { key: l.key, act: by < 0 ? "up" : "down" };
    void run(team.move(l.key, by), `${l.title}, ${i + by + 1} of ${links.length}.`);
  };
  const remove = (l: TeamLink, i: number) => {
    next.current = { key: (links[i + 1] ?? links[i - 1])?.key ?? "", act: "remove" };
    void run(team.remove(l.key), `${l.title} is removed for everyone. Undo is in the list.`);
  };
  const undo = () => {
    if (!gone) return;
    next.current = { key: gone.key, act: "remove" };
    void run(team.undo(), `${gone.title} is back.`);
  };
  // ⌘Z or Ctrl+Z does the same, except in a box, where it is the box's own.
  const undoing = useRef(undo);
  undoing.current = undo;
  useEffect(() => {
    const k = (e: KeyboardEvent) => {
      if (historyKey(e) !== "undo" || !team.removed.peek() || (e.target as HTMLElement | null)?.closest?.("input,textarea,select")) return;
      e.preventDefault(); undoing.current();
    };
    window.addEventListener("keydown", k);
    return () => window.removeEventListener("keydown", k);
  }, [team]);
  const saveName = async () => {
    const n = naming, l = links.find((x) => x.key === n?.key);
    if (!n || !l || saving.current) return;
    if (tooLong(n.text)) { setNaming({ ...n, problem: TOO_LONG, bad: "title" }); return; }
    const url = n.was.url !== undefined && n.url.trim() !== n.was.url ? teamAddress(n.url) : undefined;
    if (url === null) { setNaming({ ...n, problem: addressProblem(n.url), bad: "url" }); focusOn(URL_NOW); return; }
    // A link that is called after its site and moves to another one is called after that one, unless the person says otherwise.
    const old = n.was.url !== undefined ? siteName(n.was.url) : targetName(store, n.was), typed = n.text.trim();
    const title = !typed || (typed === old && n.was.title === old) ? (url ? siteName(url) : old) : typed;
    saving.current = true;
    let why = url && url !== l.url ? await team.readdress(l.key, url, n.urlSeq) : null;
    if (!why && title !== n.was.title && title !== l.title) why = await team.rename(l.key, title, n.seq);
    saving.current = false;
    if (why) {
      const now = team.list.peek()?.find((x) => x.key === n.key);
      setNaming((cur) => (cur?.key === n.key ? { ...cur, seq: now?.titleSeq ?? n.seq, urlSeq: now?.urlSeq ?? n.urlSeq, problem: why ?? "", bad: undefined } : cur));
      return;
    }
    if (url && url !== l.url) setSaid(`${title} now goes to ${siteShown(url)}, for everyone.`);
    else if (title !== l.title) setSaid(`Renamed to ${title}.`);
    next.current = { key: n.key, act: "edit" };
    setNaming(null);
  };
  const undoLine = gone && (
    <li class="te-gone" key={`gone:${gone.key}`} data-flip-key={`gone:${gone.key}`}>
      <span><bdi>{gone.title}</bdi> is removed for everyone.</span>
      <Button size="sm" kind="ghost" label={`Undo removing ${gone.title}`} onClick={undo}>Undo</Button>
    </li>
  );
  const rows = links.map((l, i) => (
    <li class="te-row" key={l.key} data-link={l.key} data-flip-key={l.key}>
      <span class="lk-ic te-ic"><Icon name={teamIcon(l)} size={14} /></span>
      {naming?.key === l.key && writes ? (
        <form class="te-name" onSubmit={(e) => { e.preventDefault(); void saveName(); }}
          onKeyDown={(e) => { if (e.key !== "Escape" || e.isComposing) return; e.preventDefault(); next.current = { key: l.key, act: "edit" }; setNaming(null); }}>
          <div class="te-both">
            <Field name={TITLE} value={naming.text} ariaLabel={`New title for ${naming.was.title}`} placeholder="Title" invalid={naming.bad === "title"} describedBy="te-name-why" onInput={(text) => setNaming({ ...naming, text, problem: "", bad: undefined })} />
            {naming.was.url !== undefined && <Field name={URL_NOW} value={naming.url} ariaLabel={`Web address of ${naming.was.title}`} placeholder="example.com" invalid={naming.bad === "url"} describedBy="te-name-why" onInput={(url) => setNaming({ ...naming, url, problem: "", bad: undefined })} />}
            {naming.problem && <p id="te-name-why" class="te-problem" role="alert">{naming.problem}</p>}
          </div>
          <Button type="submit" size="sm">Save</Button>
        </form>
      ) : (
        <span class="te-tx">
          <span class="te-t" dir="auto">{l.title}</span>
          <span class="tl-to" dir="ltr" title={l.url}>{goesTo(store, l)}</span>
          <span class="te-who">{l.pending && team.offline.value ? "Waiting to be sent. Your team sees it when Mini is back online." : whoWords(l, me, now)}</span>
        </span>
      )}
      {writes && naming?.key !== l.key && (
        <span class="te-acts">
          <span data-act="up"><IconButton icon="up" label={`Move ${l.title} up`} disabled={i === 0} onClick={() => move(l, i, -1)} /></span>
          <span data-act="down"><IconButton icon="down" label={`Move ${l.title} down`} disabled={i === links.length - 1} onClick={() => move(l, i, 1)} /></span>
          <span data-act="edit"><IconButton icon="edit" label={`Edit ${l.title}`} onClick={() => { setNaming({ key: l.key, text: l.title, url: l.url ?? "", was: l, seq: l.titleSeq, urlSeq: l.urlSeq, problem: "" }); setTimeout(() => focusOn(TITLE), 0); }} /></span>
          <span data-act="remove"><IconButton icon="trash" label={`Remove ${l.title}`} onClick={() => remove(l, i)} /></span>
        </span>
      )}
    </li>
  ));
  if (undoLine && writes) rows.splice(Math.min(gone.at, rows.length), 0, undoLine);

  const sub = !team.scope.value ? "Team links show in a team workspace." : writes ? `Everyone in ${place} sees and can change these links.` : `Everyone in ${place} sees these links. Only members can change them.`;
  return (
    <Dialog title="Team links" sub={sub} width={600} onClose={close} canEscape={() => !document.activeElement?.closest(".te-name")} footer={<Button kind="primary" onClick={close}>Done</Button>}>
      <div class="te" ref={box}>
        {team.offline.value && <p class="te-note" role="status">You are offline. Changes are sent when Mini is back online.</p>}
        {team.failed.value && <div class="te-gone" role="alert"><span>Team links could not be opened.</span><Button size="sm" onClick={() => void team.retry()}>Try again</Button></div>}
        {rows.length > 0 ? <ul class="te-list" ref={list} aria-label="Team links">{rows}</ul> : !writes && team.list.value && <EmptyPanel size="compact" icon="users" title="No team links yet." />}
        {problem && <p class="te-problem" role="alert">{problem}</p>}
        {writes && <NewLink onAdded={(title) => setSaid(`${title} is added for everyone.`)} />}
        <div class="sr" role="status">{said}</div>
      </div>
    </Dialog>
  );
}

/** One new link: what it opens, and what to call it. Its title follows from the address when it is left empty. */
function NewLink({ onAdded }: { onAdded: (title: string) => void }) {
  const store = useStore();
  const team = useMemo(() => teamLinks(store), [store]);
  const targets = useTargets(store);
  const [to, setTo] = useState(SITE);
  const [address, setAddress] = useState("");
  const [title, setTitle] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const site = to === SITE;
  const [app = "", view = "main"] = to.split("|");
  const name = title.trim() || (site ? siteName(teamAddress(address) ?? "") : (app !== "core" && targets.find((t) => t.value === to)?.label) || targetName(store, { app, view }));
  const add = async () => {
    if (busy) return;
    const url = site ? teamAddress(address) : null;
    if (site && !url) { setError(addressProblem(address)); focusOn(ADDRESS); return; }
    if (tooLong(title)) { setError(TOO_LONG); return; }
    const target: LinkTarget = url ? { url } : { app, view };
    setBusy(true); setError("");
    const why = await team.add(target, name);
    setBusy(false);
    if (why) { setError(why); return; }
    setAddress(""); setTitle("");
    onAdded(name);
    focusOn(site ? ADDRESS : NEW_TITLE);
  };
  return (
    <form class="te-new" aria-label="Add a team link" onSubmit={(e) => { e.preventDefault(); void add(); }}>
      <div class="te-to"><Select value={to} ariaLabel="Opens" options={targets} onChange={(v) => { setTo(v); setError(""); }} /></div>
      {site && <div class="te-url"><Field name={ADDRESS} value={address} ariaLabel="Web address" placeholder="example.com" invalid={error !== "" && error === addressProblem(address)} onInput={(v) => { setAddress(v); setError(""); }} /></div>}
      <div class="te-title"><Field name={NEW_TITLE} value={title} ariaLabel="Title" placeholder={name || "Title"} invalid={error === TOO_LONG} onInput={(v) => { setTitle(v); setError(""); }} /></div>
      <Button type="submit" busy={busy} disabled={busy}>Add link</Button>
      {error && <p class="te-problem" role="alert">{error}</p>}
    </form>
  );
}
