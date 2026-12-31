// Add: one address, and the two things that can be done with it. What a site sends is shown before the person follows it.
import { BusyButton, Button, Dialog, Field, Icon, Spinner, useDelayed } from "@mini/kit";
import { useEffect, useRef, useState } from "preact/hooks";
import { call, explain, noConnection } from "../api";
import { cadenceWords } from "../core/cadence";
import { KINDS } from "../core/plays";
import type { FeedPreview } from "../core/types";
import { addressKey } from "../core/url";
import { asAddress } from "./address";
import type { State, Store } from "./store";
import { fullDate, hostOf, iso, mine, PAGE_PROMISE, shortAge } from "./words";

const REST = 550;
const NOTHING = "This address has no posts to follow. You can still save the page.";
type Found = { url: string; feeds: FeedPreview[]; note?: string; closed?: true };

const howOften = (f: FeedPreview) => cadenceWords(f.perWeek, f.latest[0]?.at);
/** "example.org/notes/first", the part of an address a person reads. */
const plainAddress = (url: string) => { try { const u = new URL(url); return hostOf(url) + (u.pathname === "/" ? "" : decodeURI(u.pathname)); } catch { return url; } };

export function AddDialog({ store, state, start, page, onClose, onSite, onSaved }: {
  store: Store; state: State; start: string;
  /** Opened to save a page (a page shared with Articles): Save page is the main button. */
  page: boolean;
  onClose: () => void; onSite: (id: string) => void; onSaved: (id: string) => void;
}) {
  const [typed, setTyped] = useState(start);
  const [found, setFound] = useState<Found | null>(null);
  const [trouble, setTrouble] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const url = asAddress(typed);
  const looking = !!url && found?.url !== url && !trouble;
  const slow = useDelayed(looking, 300);
  const asking = useRef("");

  const find = async (to: string) => {
    if (asking.current === to) return;
    asking.current = to;
    try { const r = await call("articles.site.find.v1", { url: to }); if (asking.current === to) setFound({ url: to, ...r }); }
    catch (e) { if (asking.current === to) setTrouble(noConnection(e) ? "There is no connection right now." : explain(e)); }
  };
  useEffect(() => {
    setTrouble(null);
    if (!url) { asking.current = ""; setFound(null); return; }
    const t = setTimeout(() => void find(url), start === typed ? 0 : REST);
    return () => clearTimeout(t);
  }, [url]);

  const feeds = found && found.url === url ? found.feeds : [];
  const follow = async (f: FeedPreview) => { setBusy(f.feed); const site = await store.follow({ feed: f.feed, home: f.home, title: f.title }); setBusy(null); if (site) onClose(); };
  const saved = url ? mine(state.saved).find((p) => addressKey(p.url) === addressKey(url)) : undefined;
  const saving = url && url in state.saving ? state.saving[url] ?? { pictures: 0, of: 0 } : null;
  /** An address whose page cannot be read is not offered to be saved. One saved earlier can still be read. */
  const cannot = !!trouble || (!!found?.closed && found.url === url);
  const save = async () => {
    if (!url || cannot) return;
    const p = await store.save({ url });
    if (!p) return;
    onClose();
    store.toast({ text: "Saved on this device.", sub: p.title, kind: "ok", duration: 8000, actions: [{ label: "Read now", run: () => onSaved(p.id) }] });
  };
  const first = feeds[0];
  const saveFirst = page || !first || !!first.following;

  return (
    <Dialog title="Add a site or a page" width={460} typed={[typed]} onClose={onClose}>
      <div class="add">
        <Field label="Address" value={typed} onInput={setTyped} placeholder="example.org" type="url" autoFocus name="address"
          onEnter={() => { if (!url) return; if (looking) void find(url); else if (saveFirst) void save(); else if (first) void follow(first); }}
          trailing={slow ? <Spinner color="var(--muted)" label="Looking at the address" /> : undefined}
          hint={typed.trim() && !url ? "Write a web address, such as example.org." : undefined} />
        <div class="add-found" aria-live="polite">
          {feeds.map((f) => (
            <section class="add-site" key={f.feed}>
              <div class="add-line">
                <div class="add-what"><h3 dir="auto">{f.title}</h3><p class="row-facts">{f.plays && <span>{KINDS[f.plays]}</span>}<span>{hostOf(f.home)}</span>{howOften(f) && <span>{howOften(f)}</span>}</p></div>
                {f.following
                  ? <Button onClick={() => { onClose(); if (f.following) onSite(f.following); }}>See its posts</Button>
                  : <BusyButton kind={!saveFirst && f === first ? "primary" : ""} label={feeds.length > 1 ? `Follow ${f.title}` : undefined} busy={busy === f.feed} busyLabel="Following…" onClick={() => void follow(f)}>Follow</BusyButton>}
              </div>
              {f === first && f.latest.length > 0 && (
                <ul class="add-posts" aria-label="Its last posts">
                  {f.latest.slice(0, 3).map((p) => <li class="add-post" key={p.url}>{p.at ? <time dateTime={iso(p.at)} title={fullDate(p.at)}>{shortAge(p.at)}</time> : <span />}<span dir="auto">{p.title}</span></li>)}
                </ul>
              )}
              {f.via === "page" && !f.following && <p class="add-note">{PAGE_PROMISE}</p>}
              {f.following && <p class="add-note"><Icon name="check" size={13} /> You follow this site.</p>}
            </section>
          ))}
          {url && (trouble || (found?.url === url && !first)) && <p class="add-note">{trouble ?? found?.note ?? NOTHING}</p>}
          {url && trouble && <Button class="add-again" onClick={() => { asking.current = ""; setTrouble(null); void find(url); }}>Try again</Button>}
          {url && (saved || !cannot) && (
            <section class="add-page">
              <div class="add-line">
                <div class="add-what"><h3>This page</h3><p title={url}>{plainAddress(url)}</p></div>
                {saved && !saving
                  ? <Button onClick={() => { onClose(); onSaved(saved.id); }}>Read saved page</Button>
                  : <Button kind={saveFirst && !looking ? "primary" : page ? "primary" : ""} disabled={!!saving} onClick={() => void save()}>{saving ? (saving.of ? `Saving ${saving.pictures} of ${saving.of}` : "Saving…") : "Save page"}</Button>}
              </div>
            </section>
          )}
        </div>
        {!url && <p class="add-hint">Follow a site to get its new posts here, or save one page with its pictures to read later.</p>}
      </div>
    </Dialog>
  );
}
