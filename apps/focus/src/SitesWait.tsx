// Sites that wait while you focus (Labs): the quiet row on the setup screen, its small editor, the line while a block runs, and the
// pages the Browser kept, offered once no block runs. The rules are in waitingSites.ts; the Browser draws the card itself.
import { mini } from "@mini/sdk";
import { Chip, ChipGroup, Icon, LinkButton, SETTLE_SM, personActed, settle } from "@mini/kit";
import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import {
  BROWSER_APP, hasSite, KEPT_KEY, keptWords, leftOpen, packKept, packSitesOver, parseKept, parseSites, pruneKept, setLeftOpen, siteOf, SITES_KEY, SITES_MAX,
  sitesInWords, STARTERS, tieOpen, withoutKept, withoutSite, withSite, type BlockNow, type KeptPage, type WaitingSites,
} from "./waitingSites";
import { changeKey } from "./store";
import { useSitesSwitch } from "./sitesSwitch";
import { useKept, type KeptKey } from "./useKept";

const SITES: KeptKey<WaitingSites> = { key: SITES_KEY, parse: parseSites, pack: packSitesOver };
const KEPT: KeptKey<KeptPage[]> = { key: KEPT_KEY, parse: (v) => parseKept(v, Date.now()), pack: (list, stored) => packKept(list, stored, Date.now()) };
const NOT_SAVED = "It could not be saved on this device. Try again.";
const SHOWN = 4;

/** The sites and kept pages of the workspace in front. `endsAt` is when the running block ends, for the
 *  word that has the Browser look again. */
export function useSitesWait(workspace: string | undefined, block: BlockNow | undefined, endsAt: number | undefined) {
  const on = useSitesSwitch();
  const kept = useKept(on, workspace, SITES), pages = useKept(on, workspace, KEPT);
  const [editing, setEditing] = useState(false);
  const [problem, setProblem] = useState("");
    const w = kept.value;
  useEffect(() => { setEditing(false); setProblem(""); }, [on, workspace, block?.startedAt]);
  useEffect(() => { if (on && workspace) void changeKey(mini, KEPT_KEY, workspace, (v) => pruneKept(v, Date.now())).catch(() => {}); }, [on, workspace]);
  // "Leave them open", pressed before the block, belongs to it from the moment it starts.
  const tied = !w || tieOpen(w, block, Date.now()) === w;
  useEffect(() => { if (!tied) void kept.change((x) => tieOpen(x, block, Date.now())); }, [tied]);
  const change = async (fn: (w: WaitingSites) => WaitingSites): Promise<boolean> => {
    setProblem("");
    const ok = await kept.change(fn);
    if (!ok) setProblem(NOT_SAVED);
    // The Browser asks again when Focus's timer line is said, so a change made during a block is said with the line as it stands.
    else if (block?.status === "active" && endsAt !== undefined) void mini.cap("notify", "island", { state: "working", text: `Focus · ${Math.max(1, Math.ceil((endsAt - Date.now()) / 60_000))}m left` }).catch(() => {});
    return ok;
  };
  return {
    ready: on && w !== undefined,
    sites: w?.sites ?? [],
    open: !!w && leftOpen(w, block, Date.now()),
    editing: on && editing, problem: on ? problem : "",
    edit: setEditing,
    add: (site: string) => change((x) => withSite(x, site)),
    remove: (site: string) => change((x) => withoutSite(x, site)),
    leaveOpen: (open: boolean) => change((x) => setLeftOpen(x, block, open, Date.now())),
    pages: on ? pages.value ?? [] : [],
    changePages: pages.change,
  };
}
export type SitesWaitLab = ReturnType<typeof useSitesWait>;

/** The one line about the sites: which wait and what can be done about it. `state` is the timer's. */
export function SitesRow({ lab, state, disabled }: { lab: SitesWaitLab; state: "setup" | "active" | "paused"; disabled?: boolean }) {
  const box = useRef<HTMLDivElement>(null), back = useRef<"edit" | "open">();
  // The button that was pressed is replaced by its opposite, or by the editor and back: focus stays on what took its place.
  useLayoutEffect(() => {
    const to = back.current;
    if (!to || lab.editing) return;
    back.current = undefined;
    box.current?.querySelector<HTMLElement>(`[data-act="${to}"] button`)?.focus();
  });
  if (!lab.ready) return null;
  if (lab.editing) return <SitesEditor lab={lab} onDone={() => { back.current = "edit"; lab.edit(false); }} />;
  const { sites, open } = lab, act = (id: string, label: string, onClick: () => void, name?: string) =>
    <span data-act={id}><LinkButton tone="muted" disabled={disabled} label={name} onClick={onClick}>{label}</LinkButton></span>;
  if (!sites.length) {
    return state === "setup" ? <div ref={box}><span data-act="edit"><LinkButton tone="muted" icon="clock" class="sites-choose" disabled={disabled} onClick={() => lab.edit(true)}>Choose sites that wait while you focus</LinkButton></span></div> : null;
  }
  const names = sitesInWords(sites), them = sites.length === 1 ? "it" : "them", one = sites.length === 1;
  const flip = (to: boolean) => { back.current = "open"; void lab.leaveOpen(to); };
  const say = state === "setup"
    ? open ? <>Open for the next block: {names}.</> : <>Sites that wait: {names}.</>
    : open ? <>{names} {one ? "stays" : "stay"} open for this block.</>
    : state === "paused" ? <>{names} {one ? "is" : "are"} open while the block is paused.</>
    : <>{names} {one ? "waits" : "wait"} until the block ends.</>;
  return <div class="sites-row" ref={box}>
    <p class="lab-line" role="status" title={sites.join(", ")}>{say}</p>
    <div class="sites-acts">
      {act("edit", "Change", () => lab.edit(true), "Change the sites that wait")}
      {(state !== "paused" || open) && act("open", open ? `Let ${them} wait` : state === "setup" ? "Leave open this time" : `Open ${them} now`, () => flip(!open))}
    </div>
    {lab.problem && <p class="lab-line" role="alert">{lab.problem}</p>}
  </div>;
}

/** Every site is one press on and one press off. One that was turned off stays in sight until the editor closes, so it is as easily
 *  turned on again. */
function SitesEditor({ lab, onDone }: { lab: SitesWaitLab; onDone: () => void }) {
  const [draft, setDraft] = useState("");
  const [error, setError] = useState("");
  const [said, setSaid] = useState("");
  // The person's own sites first, then the ones that are only offered. The order holds while the editor is open, so nothing moves
  // under the pointer at a press; a site that was typed joins the end of their own.
  const [own, setOwn] = useState<string[]>(lab.sites);
  const [offered] = useState<string[]>(() => STARTERS.filter((s) => !hasSite(lab.sites, s)));
  const input = useRef<HTMLInputElement>(null), box = useRef<HTMLElement>(null), composing = useRef(false);
  useLayoutEffect(() => { if (box.current && personActed()) settle(box.current, SETTLE_SM); input.current?.focus({ preventScroll: true }); }, []);
  // The editor grows under the plan's card and the presets, so its end can be below the window: what a press brings (a problem, one
  // more row of sites) and Done come into sight with it. Where not all of it fits, the field that is typed in goes first.
  useLayoutEffect(() => {
    box.current?.scrollIntoView?.({ block: "nearest" });
    if (box.current?.contains(document.activeElement)) document.activeElement?.scrollIntoView?.({ block: "nearest" });
  }, [error, lab.problem, lab.sites.length]);
  const known = [...own, ...offered], all = [...own, ...lab.sites.filter((s) => !hasSite(known, s)), ...offered];
  const full = lab.sites.length >= SITES_MAX;
  const add = () => {
    const text = input.current?.value ?? draft;
    if (composing.current || !text.trim()) return;
    const got = siteOf(text);
    if ("problem" in got) { setError(got.problem); return; }
    if (full) { setError(`${SITES_MAX} sites wait, the most Focus keeps. Turn one off to make room.`); return; }
    setDraft(""); setError("");
    if (hasSite(lab.sites, got.site)) { setSaid(`${got.site} already waits.`); return; }
    setOwn((s) => (hasSite(known, got.site) ? s : [...s, got.site]));
    setSaid(`${got.site} waits from now on.`);
    void lab.add(got.site);
  };
  const flip = (site: string, on: boolean) => {
    if (!on && full) { setError(`${SITES_MAX} sites wait, the most Focus keeps. Turn one off to make room.`); return; }
    setError(""); setSaid("");
    void (on ? lab.remove(site) : lab.add(site));
  };
  return <section class="sites-edit" ref={box} aria-labelledby="sites-h" onKeyDown={(e) => { if (e.key === "Escape" && !e.isComposing) { e.preventDefault(); e.stopPropagation(); onDone(); } }}>
    <h3 id="sites-h">Sites that wait while you focus</h3>
    <p class="sites-how">While a block runs, pages on these sites are kept for later.</p>
    <ChipGroup label="Sites" class="sites-chips">
      {all.map((s) => { const on = hasSite(lab.sites, s); return <Chip key={s} pressed={on} icon={on ? undefined : "plus"} title={on ? `${s} waits. Press to leave it open.` : undefined} onClick={() => flip(s, on)}>{s}</Chip>; })}
    </ChipGroup>
    <div class="intention park-field">
      <input ref={input} aria-label="Add a site" aria-invalid={!!error} aria-describedby={error ? "sites-error" : undefined} placeholder="Add a site, like example.com" inputMode="url" enterkeyhint="done" autocomplete="off" autocapitalize="off" spellcheck={false} value={draft}
        onInput={(e) => { setDraft(e.currentTarget.value); setError(""); }}
        onCompositionStart={() => { composing.current = true; }}
        onCompositionEnd={(e) => { composing.current = false; setDraft(e.currentTarget.value); }}
        onKeyDown={(e) => { if (e.key === "Enter" && !e.isComposing && e.keyCode !== 229 && !composing.current) { e.preventDefault(); if (!e.repeat) add(); } }} />
      {draft.trim() && <LinkButton tone="muted" label="Add the site" onClick={() => { add(); input.current?.focus(); }}>Add</LinkButton>}
    </div>
    {(error || lab.problem) && <p id="sites-error" class="sites-error" role="alert">{error || lab.problem}</p>}
    <p class="sr-only" role="status">{said}</p>
    <button type="button" class="sec-btn" onClick={onDone}><Icon name="check" size={14} />Done</button>
  </section>;
}

/** What waited, once no block runs. Nothing is said when nothing did. */
export function KeptPages({ lab, onSay }: { lab: SitesWaitLab; onSay: (line: string) => void }) {
  const [all, setAll] = useState(false);
  const [cleared, setCleared] = useState<KeptPage[]>();
  const [problem, setProblem] = useState("");
  const box = useRef<HTMLElement>(null), next = useRef<number>();
  const pages = [...lab.pages].reverse();
  useLayoutEffect(() => {
    if (next.current === undefined) return;
    const at = next.current, rows = box.current?.querySelectorAll<HTMLElement>("li button");
    next.current = undefined;
    (rows?.[Math.min(at, rows.length - 1)] ?? box.current?.querySelector<HTMLElement>("button"))?.focus();
  }, [pages.map((p) => p.id).join(), cleared]);
  // A new block's pages are no part of what was cleared before.
  useEffect(() => { if (pages.length) setCleared(undefined); }, [pages.length > 0]);

  const open = async (p: KeptPage, i: number) => {
    setProblem("");
    try { await mini.ui.openView({ app: BROWSER_APP, view: "main", params: { url: p.url } }); } catch { setProblem("The Browser did not open. The page is still kept."); return; }
    next.current = i;
    if (!(await lab.changePages((l) => withoutKept(l, p.id)))) setProblem(NOT_SAVED);
  };
  const clear = async () => {
    const was = lab.pages;
    setProblem(""); next.current = 0; setCleared(was);
    onSay("Kept pages cleared.");
    if (await lab.changePages((l) => l.filter((p) => !was.some((x) => x.id === p.id)))) return;
    setCleared(undefined); setProblem(NOT_SAVED);
  };
  const undo = async () => {
    const was = cleared ?? [];
    next.current = 0; setCleared(undefined);
    if (!(await lab.changePages((l) => [...was.filter((p) => !l.some((x) => x.url === p.url)), ...l]))) { setCleared(was); setProblem(NOT_SAVED); }
  };
  const alert = problem && <p class="sites-error" role="alert">{problem}</p>;
  if (!pages.length) {
    if (!cleared && !problem) return null;
    return <section class="kept-pages kept-gone" ref={box} aria-label="Kept for you">{cleared && <p class="lab-line">Cleared {cleared.length === 1 ? "1 page" : `${cleared.length} pages`}. <LinkButton size="inline" onClick={() => void undo()}>Undo</LinkButton></p>}{alert}</section>;
  }
  const shown = all || pages.length <= SHOWN + 1 ? pages : pages.slice(0, SHOWN);
  return <section class="kept-pages next-card" ref={box} aria-labelledby="kept-h">
    <div class="kept-head">
      <h3 id="kept-h">Kept for you: {pages.length === 1 ? "1 page" : `${pages.length} pages`}</h3>
      <LinkButton tone="muted" label="Clear the kept pages" onClick={() => void clear()}>Clear</LinkButton>
    </div>
    {/* biome-ignore lint/a11y/noRedundantRoles: WebKit takes the list role off a list drawn without bullets. */}
    <ul role="list">
      {shown.map((p, i) => { const { name, where } = keptWords(p); return <li key={p.id}>
        <span class="kept-t" title={p.url}><span class="kept-name">{name}</span>{where && <span class="kept-where">{where}</span>}</span>
        <LinkButton underline="hover" label={`Open ${name}`} onClick={() => void open(p, i)}>Open</LinkButton>
      </li>; })}
    </ul>
    {shown.length < pages.length && <LinkButton tone="muted" onClick={() => { next.current = SHOWN; setAll(true); }}>Show {pages.length - shown.length} more</LinkButton>}
    {alert}
  </section>;
}
