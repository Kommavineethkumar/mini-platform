// Site searches: the one list of sites the address field and the new tab can search. Turn one off, rename it, change its word, take it
// off the list, or add a site by hand; "Add this site's search…" in a page's menu opens the same form with what the page said about
// itself filled in. The rules are in core/siteSearch.ts, the store and the reading of the page in ../siteSearches.ts.
import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import { Button, Dialog, EmptyPanel, Field, IconButton, Toggle, formatShortcut } from "@mini/kit";
import { SITE_LIMITS, dropSite, freeWord, putSite, restoreSite, siteHost, siteProblems, siteName, siteWord, templateFromTyped, type SiteSearch } from "../core/siteSearch";
import { displayHost } from "../core/url";
import { mini } from "../mini";
import { quietToast } from "../live";
import { allSitesFor, canAddSite, changeSiteSearches, keptSiteOf, readPageSite, siteSearchPanel } from "../siteSearches";
import { activeTab, uid } from "../state";
import { useOcclusion } from "../tabActions";
import { SiteTile } from "./common";
import { focusFell } from "./focusFell";
import "./SiteSearches.css";

const close = () => { siteSearchPanel.value = null; };
const NOT_SAVED = "Mini couldn’t save that. Try again.";
const FULL = `The list is full (${SITE_LIMITS.items} sites). Remove one first.`;
const howTo = (word: string, name: string) => `Type “${word}” in the address field and press ${formatShortcut("Tab")} to search ${name}.`;

/** A form's starting point: a site to change, or a new one with whatever is known about it. */
type Draft = { site?: SiteSearch; name: string; word: string; address: string; /** Where it came from: the page in front, or typed by hand. */ from?: "page" };
type View = { kind: "list" } | { kind: "form"; draft: Draft } | { kind: "reading"; tabId: string } | { kind: "none"; why: "none" | "loading" | "failed" | "gone"; tabId: string };
type Said = { text: string; undo?: () => Promise<unknown> };

export function SiteSearchesDialog() {
  useOcclusion(true, "site-searches");
  const opened = useRef(siteSearchPanel.peek()).current;
  const tab = activeTab.value;
  const [view, setView] = useState<View>(() => startView(opened));
  const [said, setSaid] = useState<Said | null>(null);
  const fromPage = opened?.view === "page";
  // The list and the form are dialogs of their own, so only this knows what all of it was opened from.
  const [opener] = useState(() => document.activeElement);
  useEffect(() => () => {
    setTimeout(() => {
      if (!focusFell()) return;
      if (opener instanceof HTMLElement && opener.isConnected) opener.focus({ preventScroll: true });
      if (focusFell()) document.querySelector<HTMLElement>('.br-bar button[aria-label="More"], .omni input')?.focus({ preventScroll: true });
    }, 0);
  }, []);
  /** The site whose form was open: the list comes back at its row. */
  const last = useRef<string>();
  // A private tab came to the front, or another workspace: the panel was about something else.
  useEffect(() => mini.on?.("context", close), []);
  useEffect(() => { if (tab?.private) close(); }, [tab?.private]);

  const asked = useRef(0);
  useEffect(() => () => { asked.current++; }, []);
  const reading = view.kind === "reading" ? view.tabId : undefined;
  useEffect(() => {
    if (!reading) return;
    const mine = ++asked.current;
    void readPageSite(reading).then((r) => {
      if (asked.current !== mine) return;
      setView(r.state === "found" ? { kind: "form", draft: newDraft(r.name, r.template) } : { kind: "none", why: r.state, tabId: reading });
    });
  }, [reading]);

  if (view.kind === "reading") return <Dialog title="Add this site’s search" width={480} onClose={close} footer={<Button onClick={close}>Cancel</Button>}><EmptyPanel size="compact" kind="loading" announce title="Looking for this site’s search…" /></Dialog>;
  if (view.kind === "none") {
    const says = NONE[view.why];
    return (
      <Dialog title="Add this site’s search" width={480} onClose={close} footer={<>
        <Button onClick={close}>Close</Button>
        {view.why !== "gone" && <Button kind="primary" onClick={() => setView({ kind: "form", draft: newDraft("", "") })}>Add it by hand</Button>}
      </>}>
        <EmptyPanel size="compact" kind="empty" icon={null} announce title={says.title} body={says.body}
          action={view.why === "loading" || view.why === "failed" ? { label: "Try again", onClick: () => setView({ kind: "reading", tabId: view.tabId }) } : undefined} />
      </Dialog>
    );
  }
  if (view.kind === "form") {
    return <SiteForm key={view.draft.site?.id ?? "new"} draft={view.draft} onCancel={() => { last.current = view.draft.site?.id; if (fromPage) close(); else setView({ kind: "list" }); }}
      onList={fromPage ? () => { setSaid(null); setView({ kind: "list" }); } : undefined}
      onSaved={(site, changed) => {
        last.current = site.id;
        const text = changed ? `Saved ${site.name}.` : `Added ${site.name}. ${howTo(site.word, site.name)}`;
        if (fromPage) { close(); quietToast(text); } else { setSaid({ text }); setView({ kind: "list" }); }
      }} />;
  }
  return <SiteList at={last.current} said={said} onSaid={setSaid} onForm={(draft) => setView({ kind: "form", draft })} />;
}

const NONE = {
  none: { title: "Mini couldn’t find a search on this page", body: "Search the site as you usually do, then choose “Add this site’s search…” on the page of results. Or add it by hand." },
  loading: { title: "This page is still loading", body: "Wait until it has finished, then try again." },
  failed: { title: "Mini couldn’t read this page", body: "Try again in a moment, or add the site by hand." },
  gone: { title: "This page has changed", body: "Open the menu again on the page whose site you want to add." },
} as const;

function startView(opened: typeof siteSearchPanel.value): View {
  if (opened?.view !== "page") return { kind: "list" };
  const tab = activeTab.peek();
  if (!canAddSite(tab) || tab.id !== opened.tabId) return { kind: "none", why: "gone", tabId: opened.tabId };
  const kept = keptSiteOf(tab.url);
  return kept ? { kind: "form", draft: editDraft(kept) } : { kind: "reading", tabId: tab.id };
}
const editDraft = (site: SiteSearch): Draft => ({ site, name: site.name, word: site.word, address: site.template });
/** A site found on a page. One Mini already learned from visits keeps its word: the person may be using it. */
function newDraft(name: string, template: string): Draft {
  if (!template) return { name, word: "", address: "" };
  const all = allSitesFor(activeTab.peek()), host = siteHost({ template });
  const learned = all.find((s) => s.learned && siteHost(s) === host);
  return { name, word: learned?.word ?? freeWord(host, new Set(all.map((s) => s.word)), name), address: template, from: "page" };
}

// ---------------------------------------------------------------- the list

function SiteList({ at, said, onSaid, onForm }: { /** Start at this site. */ at?: string; said: Said | null; onSaid(s: Said | null): void; onForm(d: Draft): void }) {
  const tab = activeTab.value, sites = allSitesFor(tab);
  const [problem, setProblem] = useState("");
  const list = useRef<HTMLUListElement>(null);
  const add = useRef<HTMLSpanElement>(null);
  // After the dialog has put the keyboard on its first control.
  useEffect(() => { if (at) list.current?.querySelector<HTMLElement>(`[data-site="${CSS.escape(at)}"] button`)?.focus(); }, []);
  const busy = useRef(false);
  const change = async (fn: Parameters<typeof changeSiteSearches>[0], done: Said | null) => {
    if (busy.current) return;
    busy.current = true;
    setProblem("");
    try { if (await changeSiteSearches(fn)) onSaid(done); else setProblem(FULL); } catch { setProblem(NOT_SAVED); } finally { busy.current = false; }
  };
  // A row that goes takes its button with it: focus goes to the row now in its place, or to "Add a site" after the last one.
  const gone = useRef<number>();
  useLayoutEffect(() => {
    const at = gone.current;
    if (at === undefined) return;
    gone.current = undefined;
    if (!focusFell()) return;
    const left = list.current?.querySelectorAll<HTMLElement>('[data-act="remove"] button') ?? [];
    (left[Math.min(at, left.length - 1)] ?? add.current?.querySelector("button"))?.focus({ preventScroll: true });
  }, [sites]);

  const remove = (s: SiteSearch, row: number) => {
    let at = -1;
    gone.current = row;
    void change((l) => { at = l.items.findIndex((x) => x.id === s.id); return dropSite(l, s); }, { text: `Removed ${s.name}.`, undo: () => changeSiteSearches((l) => restoreSite(l, s, at)) });
  };
  const undo = async () => {
    const back = said?.undo;
    if (!back) return;
    try { await back(); onSaid(null); if (focusFell()) add.current?.querySelector("button")?.focus({ preventScroll: true }); } catch { setProblem(NOT_SAVED); }
  };
  return (
    <Dialog title="Site searches" width={560} onClose={close} class="ss-dialog"
      sub={`Type a site’s word in the address field, press ${formatShortcut("Tab")}, then type what to look for.`}
      footer={<>
        <span class="ss-said" role="status">{said && <><span>{said.text}</span>{said.undo && <Button size="sm" kind="ghost" onClick={() => void undo()}>Undo</Button>}</>}</span>
        <Button onClick={close}>Done</Button>
        <span ref={add}><Button kind="primary" onClick={() => onForm({ name: "", word: "", address: "" })}>Add a site</Button></span>
      </>}>
      {problem && <p class="ss-problem" role="alert">{problem}</p>}
      {sites.length
        ? <ul ref={list} class="ss-list" aria-label="Sites you can search">
            {sites.map((s, i) => (
              <li key={s.id} data-site={s.id} class="ss-row" data-off={s.off ? "" : undefined}>
                <SiteTile url={s.template} title={s.name} />
                <span class="ss-t">
                  <span class="ss-n" dir="auto">{s.name}</span>
                  <span class="ss-w"><kbd class="ss-word">{s.word}</kbd><span class="ss-h">{[s.name === displayHost(s.template) ? "" : displayHost(s.template), s.learned ? "From your history" : "", s.off ? "Off" : ""].filter(Boolean).join(" · ")}</span></span>
                </span>
                <IconButton icon="edit" label={`Edit ${s.name}`} size={14} onClick={() => onForm(editDraft(s))} />
                <span data-act="remove"><IconButton icon="trash" label={`Remove ${s.name}`} size={14} onClick={() => remove(s, i)} /></span>
                <Toggle on={!s.off} label={`Search ${s.name} from the address field`} onChange={(on) => { const { off: _, ...rest } = s; void change((l) => putSite(l, on ? rest : { ...rest, off: true }), null); }} />
              </li>
            ))}
          </ul>
        : <EmptyPanel size="compact" kind="empty" icon={null} title="No sites yet" body="Add a site you search often, and look things up there straight from the address field." />}
      <p class="ss-note">Sites you search a few times are added here from your history on this device. Private tabs never add any.</p>
    </Dialog>
  );
}

// ---------------------------------------------------------------- one site

function SiteForm({ draft, onCancel, onList, onSaved }: { draft: Draft; onCancel(): void; onList?: () => void; onSaved(site: SiteSearch, changed: boolean): void }) {
  const [name, setName] = useState(draft.name), [word, setWord] = useState(draft.word), [address, setAddress] = useState(draft.address);
  // The word follows the address until the person writes one.
  const ownWord = useRef(draft.word !== "");
  const [tried, setTried] = useState(false);
  const [error, setError] = useState("");
  const sending = useRef(false);
  const box = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => { const el = box.current?.querySelector("input"); el?.focus(); el?.select(); }, []);
  // As the list was when the form opened: once this site is saved it is on the list itself, and must not count against its own word.
  const [others] = useState(() => allSitesFor(activeTab.peek()).filter((s) => s.id !== draft.site?.id && !(s.learned && draft.from === "page" && siteHost(s) === siteHost({ template: draft.address }))));
  const template = templateFromTyped(address);
  const known = draft.site || draft.from === "page";
  const title = draft.site ? `Edit ${draft.site.name}` : draft.from === "page" ? "Add this site’s search" : "Add a site";
  const problems = siteProblems({ name: name.trim() || (template ? displayHost(template) : ""), word, template }, others);
  const show = tried ? problems : {};
  const typeAddress = (v: string) => {
    setAddress(v); setError("");
    const t = templateFromTyped(v);
    if (t && !ownWord.current) setWord(freeWord(siteHost({ template: t }), new Set(others.map((s) => s.word))));
  };
  const save = async () => {
    if (sending.current) return;
    setTried(true); setError("");
    const clean = siteWord(word);
    if (problems.name || problems.word || problems.template || !template || !clean) {
      requestAnimationFrame(() => box.current?.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus());
      return;
    }
    sending.current = true;
    const site: SiteSearch = { id: draft.site && !draft.site.learned ? draft.site.id : uid("s"), name: siteName(name) || displayHost(template), word: clean, template, ...(draft.site?.off ? { off: true as const } : {}) };
    let taken = "";
    try {
      const ok = await changeSiteSearches((l) => {
        // Another window may have given the word away since this form was drawn.
        taken = l.items.find((s) => s.word === clean && s.id !== site.id)?.name ?? "";
        return taken ? null : putSite(l, site);
      });
      if (ok) onSaved(site, !!draft.site);
      else setError(taken ? `${taken} already uses that word.` : FULL);
    } catch { setError(NOT_SAVED); } finally { sending.current = false; }
  };
  const field = (
    <Field label={known ? "Search address" : "Address of a results page"} value={address} onInput={typeAddress} onEnter={() => void save()} mono error={show.template}
      hint={known ? "%s is where your words go." : "Search the site for anything, then copy that page’s address here. Mini finds where the words go."} />
  );
  return (
    <Dialog title={title} width={480} typed={[name, ownWord.current && word, address]} onClose={onCancel} class="ss-dialog"
      sub={template ? `Searches ${displayHost(template)}` : undefined}
      footer={<>
        {onList && <Button kind="ghost" onClick={onList}>All sites</Button>}
        <span class="ss-gap" />
        <Button onClick={onCancel}>Cancel</Button>
        <Button kind="primary" onClick={() => void save()}>{draft.site ? "Save" : "Add"}</Button>
      </>}>
      <div ref={box} class="ss-form">
        {!known && field}
        <Field label="Name" value={name} onInput={(v) => { setName(v); setError(""); }} onEnter={() => void save()} placeholder={template ? displayHost(template) : undefined} error={show.name} />
        <Field label="Word" value={word} onInput={(v) => { ownWord.current = true; setWord(v); setError(""); }} onEnter={() => void save()} error={show.word}
          hint={`Type it in the address field and press ${formatShortcut("Tab")}.`} />
        {known && <details class="ss-more" open={!!show.template || undefined}><summary>More details</summary>{field}</details>}
        {error && <p class="ss-problem" role="alert">{error}</p>}
      </div>
    </Dialog>
  );
}
