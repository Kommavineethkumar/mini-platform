// Watching a page with the person's own sign-in (../signedWatch.ts; docs/design/watch-signed-in.md): the form, whose one button is the
// yes for the site, and the rows in Watched pages. What Mini will and will not do stands in the form in full and is never folded away.
import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import { Button, Checkbox, Chip, ChipGroup, Dialog, ErrorNote, Icon, IconButton, MenuItem, MenuSep, TextArea } from "@mini/kit";
import { mini } from "../mini";
import { quietToast } from "../live";
import { againSigned, allowAndWatch, editSigned, pauseSigned, seenSigned, signedAsk, signedWatches, stopSigned, whyNotSigned, type SignedAsk } from "../signedWatch";
import { useOcclusion } from "../tabActions";
import { removeWatch } from "../watchPages";
import { ANY_CHANGE, SAYS_START } from "../watch/core/ask";
import { dayWords, since, wants, type Line } from "../watch/core/list";
import { allowedAt, mayRefresh, notSigned, shows, signedNews, signedRule, siteName, WHY_NOT, type SignedWatch } from "../watch/core/signed";
import { ASK_MAX, MINUTE } from "../watch/core/types";
import { blockFor } from "../orgPolicy";
import { ownNeverHosts } from "../lookAgain";
import { activeTab, tabs } from "../state";
import { Popup, SiteTile, anchorBelow } from "./common";
import { PageRow } from "./PageRow";
import { useFocusBack } from "./focusFell";
import { ROW_MENU_WIDTH, bookmarkSearchText } from "./Pages";
import "./ReadLater.css";
import "./Watch.css";

export function SignedDialog() {
  const ask = signedAsk.value;
  return ask && <Form key={ask.watch?.id ?? ask.url} {...ask} />;
}

function Form({ tabId, url, title, ask: startAsk, watch, instead }: SignedAsk) {
  useOcclusion(true, "watch-signed-in");
  const host = siteName(url), before = allowedAt(signedWatches.value, host), refreshable = mayRefresh(url);
  const [ask, setAsk] = useState(watch?.ask ?? startAsk ?? "");
  const [refresh, setRefresh] = useState(watch?.refresh ?? false);
  const [no, setNo] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  useFocusBack(busy);
  useEffect(() => {
    if (watch) return;
    let live = true;
    whyNotSigned(tabId).then((w) => { if (live) setNo(w); }, () => { if (live) setNo("Mini couldn’t check this site just now. Try again."); });
    return () => { live = false; };
  }, [tabId]);

  const box = useRef<HTMLDivElement>(null), words = () => box.current?.querySelector("textarea");
  useLayoutEffect(() => { words()?.focus(); }, []);
  const put = (next: string) => { setAsk(next); setError(""); requestAnimationFrame(() => { const el = words(), to = next === SAYS_START ? next.length - 1 : next.length; el?.focus(); el?.setSelectionRange(to, to); }); };

  const empty = /["“”„«]\s*["”»]/.test(ask), rule = empty ? null : signedRule(ask);
  const hint = empty ? "Type the words between the quotes, as they stand on the page."
    : !rule ? "With your sign-in, Mini looks only for words in quotes or for anything new. Nothing is sent to an AI service."
    : rule.kind === "change" ? "Mini tells you that something is new. Open the page to see what."
    : rule.not ? `Mini tells you when “${rule.words}” is gone.` : `Mini tells you when the page says “${rule.words}”.`;
  const close = () => { if (!busy) signedAsk.value = null; };
  const save = async () => {
    if (busy || no || !rule) return;
    setBusy(true); setError("");
    try {
      const choice = { ask: ask.trim(), rule, refresh };
      if (watch) { await editSigned(watch.id, choice); quietToast("Saved."); }
      else { const w = await allowAndWatch({ id: tabId, url, title }, choice); if (instead) await removeWatch(instead, true); quietToast(`Watching this page while it’s open. Stop any time in Watched pages.`, { label: "Undo", run: () => { void stopSigned({ id: w.id }).catch(sorry); } }, 7000); }
      signedAsk.value = null;
    } catch (e) { setError((e as Error).message || "Mini couldn’t save that. Try again."); setBusy(false); }
  };
  return (
    <Dialog title={watch ? "Edit watch" : "Watch with your sign-in"} width={440} onClose={close} typed={[ask, refresh]} class="wd"
      footer={<>
        <span style={{ flex: 1 }} />
        <Button disabled={busy} onClick={close}>Cancel</Button>
        <Button kind="primary" disabled={busy || !!no || !rule} onClick={() => void save()}>{watch ? "Save" : before ? "Watch page" : "Allow and watch"}</Button>
      </>}>
      {/* biome-ignore lint/a11y/noStaticElementInteractions: Enter in the words presses the button in the footer */}
      <div ref={box} class="wd-form" onKeyDown={(e) => {
        if (e.key !== "Enter" || e.isComposing || e.shiftKey || !(e.target instanceof HTMLTextAreaElement)) return;
        e.preventDefault();
        if (!e.repeat) void save();
      }}>
        <PageRow url={url} title={title} />
        {no ? <div class="wd-now" data-tone="warn" role="status"><Icon name="warn" size={15} /><div><p>{no}</p></div></div> : <>
          <div>
            <TextArea label="What should Mini look for?" value={ask} onInput={(v) => { setAsk(v); setError(""); }} rows={2} maxLength={ASK_MAX} disabled={busy} placeholder="Leave empty for anything new" />
            {(!ask || (!rule && !empty)) && <ChipGroup label="Ways to start" class="wd-chips"><Chip size="sm" onClick={() => put(SAYS_START)}>When it says certain words</Chip>{!!ask && <Chip size="sm" onClick={() => put(ANY_CHANGE)}>{ANY_CHANGE}</Chip>}</ChipGroup>}
            <p class="wd-hint" role="status" data-tone={rule || empty ? undefined : "warn"}>{hint}</p>
          </div>
          {refreshable && <div class="wd-refresh">
            <Checkbox checked={refresh} disabled={busy} onChange={setRefresh} label="Refresh the tab every hour" />
            <p class="muted">Opens the page again as you while it’s behind another tab, for a day after you last looked.</p>
          </div>}
          {!watch && <section class="wd-allow" aria-label={`What you allow on ${host}`}>
            <h3>{before ? `You allowed ${host} ${dayWords(before, Date.now())}` : `Allow Mini to read this page on ${host}?`}</h3>
            <ul>
              <li><Icon name="eye" size={15} /><span>Mini reads it only in your open tab, on this computer. Close the tab, and it waits.</span></li>
              <li><Icon name="shield" size={15} /><span>It never presses, types or signs in there. No AI service, other app or teammate gets anything from it.</span></li>
              <li><Icon name="trash" size={15} /><span>It keeps the page’s name and address, and none of its words. Stop watching, and your permission ends.</span></li>
            </ul>
            <p class="muted">Not for banking or health pages.</p>
          </section>}
        </>}
        {error && <ErrorNote error={error} />}
      </div>
    </Dialog>
  );
}
const sorry = () => { mini.ui.toastError("Couldn’t save that. Try again."); };

/** Whether a search finds it. Without words it finds all. */
export const foundIn = (w: SignedWatch, words: readonly string[]): boolean => { const text = bookmarkSearchText(`${w.title} ${w.host} ${w.ask} ${wants(w)}`); return words.every((x) => text.includes(x)); };

/** Where the page is: only one in an awake tab is read. */
export type SignedTab = "open" | "asleep" | "snoozed" | "closed";
const tabOf = (w: SignedWatch): SignedTab => {
  const its = tabs.value.tabs.filter((t) => shows(w, t));
  return its.some((t) => !t.sleeping && !t.snoozedUntil) ? "open" : its.some((t) => !t.snoozedUntil) ? "asleep" : its.length ? "snoozed" : "closed";
};

/** How one goes, in a line. None of it is the page's words. */
export function signedLine(w: SignedWatch, now: number, tab: SignedTab): Line {
  const read = w.readAt ? `Last read ${since(w.readAt, now)}` : "Not read yet";
  if (w.status === "done") return { tone: "news", text: `${signedNews(w)}. Seen ${since(w.lastAt ?? w.createdAt, now)}` };
  if (w.status === "ended") return { tone: "calm", text: `Its last day was ${dayWords(w.until, now)}` };
  if (w.status === "paused") return { tone: "calm", text: read };
  const no = notSigned({ url: w.url }, { never: ownNeverHosts.value, blocked: (u) => !!blockFor(u) });
  if (no) return { tone: "warn", text: no === "private_site" ? "You told Mini never to keep this site, so it doesn’t read it." : WHY_NOT[no] };
  if (w.out) return { tone: "warn", text: w.out === "signed_out" ? "You’re signed out there. Sign in and open the page, and Mini goes on." : "The site showed another page. Open this one, and Mini goes on." };
  // Said beside news too: else nobody would know that Mini stopped looking after it.
  const off = tab === "open" ? "" : `Not being checked: its tab is ${tab}`;
  if (w.news) return { tone: "news", text: `${signedNews(w)}, ${since(w.news.at, now)}${off && `. ${off}`}` };
  if (off) return { tone: "note", text: `${off}. ${read}` };
  return { tone: "calm", text: `Nothing new · ${read.toLowerCase()}` };
}

/** The pages watched with the person's sign-in, under a heading of their own in Watched pages. */
export function SignedRows({ onOpen, words }: { onOpen(w: SignedWatch): void; words: readonly string[] }) {
  const all = signedWatches.value;
  const [now, setNow] = useState(Date.now());
  useEffect(() => { setNow(Date.now()); const t = setInterval(() => setNow(Date.now()), MINUTE); return () => clearInterval(t); }, [all]);
  const [menu, setMenu] = useState<{ id: string; x: number; y: number; opener: HTMLElement } | null>(null);
  const row = menu && all.find((w) => w.id === menu.id);
  const closeMenu = () => { const o = menu?.opener; setMenu(null); if (o?.isConnected) o.focus({ preventScroll: true }); };
  const pick = (run: () => unknown) => () => { closeMenu(); void Promise.resolve(run()).catch(sorry); };
  const list = all.filter((w) => foundIn(w, words));
  if (!list.length) return null;
  const stop = async (o: { id: string } | { host: string }, host: string) => {
    await stopSigned(o);
    quietToast(signedWatches.peek().some((w) => w.host === host) ? "Stopped. Everything kept of that page is gone." : `Stopped. Mini no longer reads ${host} with your sign-in.`);
  };
  return (
    <section aria-label="With your sign-in">
      <h2 class="sec-title">With your sign-in</h2>
      <ul class="hist-rows" aria-label="With your sign-in">
        {list.map((w) => {
          const name = w.title || w.host, tab = tabOf(w), line = signedLine(w, now, tab), done = w.status === "done" || w.status === "ended";
          const act = done ? { label: "Watch again", icon: "refresh" as const, run: () => againSigned(w.id) } : w.status === "paused" ? { label: "Resume", icon: "play" as const, run: () => pauseSigned(w.id, false) }
            : tab !== "open" || w.out ? { label: "Open page", icon: "popout" as const, run: () => onOpen(w) } : { label: "Pause", icon: "pause" as const, run: () => pauseSigned(w.id, true) };
          const openMenu = (x: number, y: number, opener: HTMLElement) => setMenu(menu?.id === w.id ? null : { id: w.id, x, y, opener });
          return (
            <li key={w.id} class={`hist-row rl-row wp-row${w.status === "paused" ? " read" : ""}`}>
              <SiteTile url={w.url} title={name} />
              <button type="button" class="lnk" title={w.url} onClick={() => onOpen(w)} onContextMenu={(e) => { e.preventDefault(); openMenu(e.clientX, e.clientY, e.currentTarget); }}>
                <span class="ti" dir="auto">{name}</span>
                <span class="ho" dir="auto">{[wants(w), done ? "" : w.refresh ? "while it’s open, refreshed every hour" : "while it’s open"].filter(Boolean).join(" · ")}</span>
                <span class="wp-line" data-tone={line.tone}>{line.text}</span>
              </button>
              <span class="row-acts"><IconButton icon="more" label={`More for ${name}`} size={13} haspopup="menu" expanded={menu?.id === w.id} onClick={(e) => { const el = e.currentTarget as HTMLElement, p = anchorBelow(el, ROW_MENU_WIDTH); openMenu(p.x, p.y, el); }} /></span>
              <span class="row-acts rl-done"><Button size="sm" kind="ghost" icon={act.icon} label={`${act.label}: ${name}`} title={act.label} onClick={() => void Promise.resolve(act.run()).catch(sorry)}><span class="rl-word">{act.label}</span></Button></span>
            </li>
          );
        })}
      </ul>
      {menu && row && <Popup x={menu.x} y={menu.y} width={ROW_MENU_WIDTH} label="Page actions" onClose={closeMenu}>
        <MenuItem icon="edit" onClick={pick(() => { signedAsk.value = { tabId: activeTab.peek()?.id ?? "", url: row.url, title: row.title, watch: row }; })}>Edit…</MenuItem>
        {row.news && <MenuItem icon="check" onClick={pick(() => seenSigned(row.id))}>Mark as seen</MenuItem>}
        {row.status === "on" && <MenuItem icon="pause" onClick={pick(() => pauseSigned(row.id, true))}>Pause</MenuItem>}
        <MenuSep />
        <MenuItem icon="trash" sub="Mini forgets the page" onClick={pick(() => stop({ id: row.id }, row.host))}>Stop watching</MenuItem>
        {all.filter((w) => w.host === row.host).length > 1 && <MenuItem icon="trash" sub={`Takes back your permission for ${row.host}`} onClick={pick(() => stop({ host: row.host }, row.host))}>{`Stop all ${all.filter((w) => w.host === row.host).length} on this site`}</MenuItem>}
      </Popup>}
    </section>
  );
}
