// "Watch this page": what to look for, in the person's words, and how often. While they type, the form says what is so on the page now,
// by the watcher's own rules and its own reading of the page (watch/core/ask.ts, `browser.watch.try.v1`), so nobody waits a day to learn
// that a sentence was too vague. The same form changes a watch. docs/design/page-watch.md, "The screens", says where the rest goes.
import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import { Button, Checkbox, Chip, ChipGroup, Dialog, Disclosure, ErrorNote, Field, Icon, Segmented, Select, Spinner, TextArea, TimeField, textPx, useDelayed } from "@mini/kit";
import { displayHost, normalizeWebUrl } from "../core/url";
import { useOcclusion } from "../tabActions";
import { ANY_CHANGE, SAYS_START, hintFor, starters, type Hint, type PageNow, type PostsNow } from "../watch/core/ask";
import { everyWords } from "../watch/core/cadence";
import { problemWords } from "../watch/core/trouble";
import { checkWords, dayWords, partName, sentence } from "../watch/core/list";
import { NEW_POSTS } from "../watch/posts/words";
import { amountIn } from "../watch/core/priceChoice";
import { goesOn, ruleOf } from "../watch/core/rule";
import { isShopRule } from "../watch/core/shop";
import { ASK_MAX, DAY, DEFAULT_DAYS, type Check, type ShopState } from "../watch/core/types";
import { changeWatch, heardWords, lastChecks, planWatch, quietWords, removeWatch, startWatch, tryWatch, watchAsk, type Tried, type WatchAsk, type WatchChoice } from "../watchPages";
import { signedAsk } from "../signedWatch";
import { PageRow } from "./PageRow";
import { PriceChoices, PriceHistory } from "./WatchPrice";
import { useFocusBack } from "./focusFell";
import "./Watch.css";

const PACES = [["15", "15 min"], ["60", "Hour"], ["1440", "Day"], ["10080", "Week"], ["43200", "Month"]] as const;
const LASTS = [["7", "1 week"], ["30", "1 month"], ["90", "3 months"], ["365", "1 year"]] as const;
/** How long after the last key the form answers: a screen reader hears one answer, not one for every letter. */
const SAY_MS = 350, ADDRESS_MS = 700;

export function WatchDialog() {
  const ask = watchAsk.value;
  return ask && <Form key={ask.watch?.id ?? ask.url} {...ask} />;
}

type Page = { state: "none" | "reading" } | { state: "read"; page: PageNow } | { state: "trouble"; text: string; stops: boolean; /** The page asks a visitor to sign in. */ signIn?: true };
/** An answer of the person's AI service, for the words it was asked about. */
type Read = { ask: string; busy: true } | { ask: string; busy: false; tried?: Tried; error?: string };

/** `v` once it has held still for `ms`. */
function useSettled<T>(v: T, ms: number): T {
  const [held, setHeld] = useState(v);
  useEffect(() => { const t = setTimeout(() => setHeld(v), ms); return () => clearTimeout(t); }, [v, ms]);
  return held;
}

function usePageNow(url: string, tabId: string | undefined): Page {
  const [now, setNow] = useState<Page>({ state: url ? "reading" : "none" });
  useEffect(() => {
    if (!url) { setNow({ state: "none" }); return; }
    let live = true;
    setNow({ state: "reading" });
    tryWatch({ url, ...(tabId ? { tabId } : {}) }).then((t) => {
      if (!live) return;
      if (t.problem) setNow({ state: "trouble", stops: t.problem.lasting, ...(t.problem.code === "sign_in" ? { signIn: true as const } : {}), text: t.problem.lasting ? t.problem.says : `${t.problem.says} You can still watch it, and Mini keeps trying.` });
      else setNow(t.page ? { state: "read", page: t.page } : { state: "none" });
    }, (e: { code?: string; message?: string }) => {
      if (!live) return;
      // The watcher said no to the page itself, in its own words; anything else is about this moment.
      const no = e.code === "forbidden" || e.code === "invalid_input";
      setNow({ state: "trouble", stops: no, text: e.code === "invalid_input" ? "Mini can only watch pages on the public web." : no && e.message ? e.message : "Mini couldn’t look at the page just now. You can still watch it." });
    });
    return () => { live = false; };
  }, [url, tabId]);
  return now;
}

/** A page that lists no posts by itself may name a feed, or draw its list with a script: looked for once, when the person asks for new posts. */
function usePostsNow(url: string, wanted: boolean, now: PageNow | null, tabId: string | undefined): { page: PageNow | null; looking: boolean; none?: string } {
  const [found, setFound] = useState<{ url: string; posts?: PostsNow; none?: string } | null>(null), look = wanted && !!url && !!now && !now.posts, mine = found?.url === url ? found : null;
  useEffect(() => {
    if (!look || mine) return;
    let live = true;
    tryWatch({ url, ask: NEW_POSTS, ...(tabId ? { tabId } : {}) }).then((t) => { if (live) setFound({ url, ...(t.posts ? { posts: t.posts } : t.problem?.code === "no_posts" ? { none: t.problem.says } : {}) }); }, () => { if (live) setFound({ url }); });
    return () => { live = false; };
  }, [look, url]);
  return { page: now && mine?.posts ? { ...now, posts: mine.posts } : now, looking: look && !mine, ...(look && mine?.none ? { none: mine.none } : {}) };
}

function Form({ url: given, title, tabId, ask: startAsk, watch }: WatchAsk) {
  useOcclusion(true, "watch-page");
  // "Follow this site" has said already what to look for. Any other words make it a watch of the page.
  const [address, setAddress] = useState(given ? "" : watch?.url ?? "");
  const typedUrl = useSettled(address, ADDRESS_MS);
  const url = given || normalizeWebUrl(typedUrl.trim()) || "";
  /** The address as it stands in the field: a press right after the last key must not save the one before. */
  const to = given || normalizeWebUrl(address.trim()) || "";
  const [ask, setAsk] = useState(watch?.ask ?? startAsk ?? ""), follows = !watch && startAsk === NEW_POSTS && ask === NEW_POSTS;
  /** Which size, or which of the page's prices, the person means. */
  const [held, setHeld] = useState<ShopState>({ ...(watch?.shop?.size ? { size: watch.shop.size } : {}), ...(watch?.shop?.pick ? { pick: watch.shop.pick } : {}) }), picked = !!(held.size || held.pick);
  const [every, setEvery] = useState(String(watch?.every ?? 60));
  const [at, setAt] = useState(watch?.at ?? "");
  const [once, setOnce] = useState<boolean | null>(watch?.once ?? null);
  const [heard, setHeard] = useState<boolean | null>(watch ? watch.tell === "notice" : null);
  const [days, setDays] = useState(watch ? "" : String(DEFAULT_DAYS));
  const [allow, setAllow] = useState(watch?.allowModel ?? false);
  const [model, setModel] = useState<boolean | null>(null);
  const [read, setRead] = useState<Read | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  // Said at the end, which is out of sight with More options open.
  const told = useRef<HTMLDivElement>(null);
  useEffect(() => { if (error) told.current?.scrollIntoView?.({ block: "nearest" }); }, [error]);
  const [needsYes, setNeedsYes] = useState(false);
  useFocusBack(busy);

  // Of one part of a page the form does not say how it is now: a line elsewhere on the page would answer for it.
  const page = usePageNow(watch?.part ? "" : url, given ? tabId : undefined), rule = ruleOf(ask);
  const posts = usePostsNow(url, rule.kind === "posts" && !watch, page.state === "read" ? page.page : null, given ? tabId : undefined), now = posts.page;
  const hint = posts.none ? noPosts(posts.none) : hintFor(ask, now, rule, held), said = useSettled(ask, SAY_MS), shown = posts.none ? hint : hintFor(said, now, undefined, held);
  const reader = hint.kind === "reader", tellOnce = once ?? !goesOn(rule), rightAway = heard ?? !goesOn(rule), slow = Number(every) >= 1440;
  // A tab that never got a name is called by its address: the page's own name says more.
  const name = watch?.title || (title && title !== displayHost(given) ? title : "") || now?.title || "";
  useEffect(() => { if (reader && model === null) planWatch(ask).then((p) => setModel(p.modelReady === true), () => setModel(false)); }, [reader]);

  const box = useRef<HTMLDivElement>(null), words = () => box.current?.querySelector("textarea");
  // The words are what the form is for; an address that is still missing comes first.
  useLayoutEffect(() => { if (given) (words() ?? box.current?.closest("[role=dialog]")?.querySelector<HTMLElement>(".btn.primary"))?.focus(); }, []);
  const put = (next: string) => {
    setAsk(next); setError("");
    requestAnimationFrame(() => { const el = words(), to = next === SAYS_START ? next.length - 1 : next.length; el?.focus(); el?.setSelectionRange(...(amountIn(next) ?? [to, to] as const)); });
  };
  // A press that takes its own button away hands the keyboard on.
  const refocus = (to: string) => requestAnimationFrame(() => box.current?.querySelector<HTMLElement>(to)?.focus());
  const askReader = async () => {
    const about = ask;
    setNeedsYes(false);
    setRead({ ask: about, busy: true });
    let next: Read;
    try { next = { ask: about, busy: false, tried: await tryWatch({ url, ask: about, allowModel: true, ...(given && tabId ? { tabId } : {}) }) }; }
    catch (e) { next = { ask: about, busy: false, error: (e as { code?: string }).code === "conflict" ? (e as Error).message : "Mini couldn’t ask your AI service just now." }; }
    setRead((r) => (r?.ask === about ? next : r));
  };

  const stopped = !to || !url || (!watch && page.state === "trouble" && page.stops) || hint.kind === "cannot" || hint.kind === "choose" || hint.kind === "unfinished" || (reader && model === false);
  const close = () => { if (!busy) watchAsk.value = null; };
  const save = async () => {
    if (busy || stopped) return;
    if (reader && !allow) { setNeedsYes(true); box.current?.querySelector<HTMLElement>(".wd-yes input")?.focus(); return; }
    setBusy(true); setError("");
    const choice: WatchChoice = { ask: ask.trim(), every: Number(every), at: at || null, once: tellOnce, rightAway, allowModel: allow, ...(days ? { days: Number(days) } : {}), ...(isShopRule(rule) && (picked || watch?.shop?.size || watch?.shop?.pick) ? { shop: picked ? held : null } : {}) };
    try {
      await (watch ? changeWatch(watch, choice, to) : startWatch({ url: to, title: to === url && rule.kind !== "posts" ? name : "", ...(to === url && rule.kind === "posts" ? { name } : {}), tabId }, choice)); // new posts go by the name the site has itself: the page may be one post of it
      watchAsk.value = null;
    } catch (e) {
      setError((e as Error).message || "Mini couldn’t save that. Try again.");
      setBusy(false);
    }
  };
  /** The same words, in the form that asks for the person's own sign-in (SignedWatch.tsx). Only for a page that is open in a tab. */
  const signed = given && tabId && !watch?.part ? () => { watchAsk.value = null; signedAsk.value = { tabId, url: given, title: title ?? "", ask, ...(watch ? { instead: watch } : {}) }; } : undefined;
  const remove = async () => { setBusy(true); if (watch && await removeWatch(watch)) watchAsk.value = null; else setBusy(false); };

  const paces = PACES.some(([v]) => v === every) ? PACES : [...PACES, [every, sentence(everyWords(Number(every)).replace(/^every /, ""))] as const];
  const end = days ? Date.now() + Number(days) * DAY : watch?.until ?? 0;
  return (
    <Dialog title={watch ? "Edit watch" : follows ? "Follow this site" : given ? "Watch this page" : "Watch a page"} width={440} onClose={close} typed={[address, ask, every, at, once, heard, days, allow]} class="wd"
      footer={<>
        {watch && <Button kind="danger" disabled={busy} onClick={() => void remove()}>Remove</Button>}
        <span style={{ flex: 1 }} />
        <Button disabled={busy} onClick={close}>Cancel</Button>
        <Button kind="primary" disabled={busy || stopped} onClick={() => void save()}>{watch ? "Save" : follows ? "Follow" : "Watch page"}</Button>
      </>}>
      {/* biome-ignore lint/a11y/noStaticElementInteractions: Enter in the words presses the button in the footer */}
      <div ref={box} class="wd-form" onKeyDown={(e) => {
        if (e.key !== "Enter" || e.isComposing || e.shiftKey || !(e.target instanceof HTMLTextAreaElement)) return;
        e.preventDefault();
        if (!e.repeat) void save();
      }}>
        {given
          ? <PageRow url={given} title={follows ? "" : name} part={watch?.part && partName(watch)} />
          : <Field label="Address of the page" value={address} onInput={setAddress} placeholder="example.com/tickets" error={typedUrl.trim() && !url ? "That isn’t the address of a web page." : undefined} />}

        {!follows && <div>
          <TextArea label="What should Mini look for?" value={ask} onInput={(v) => { setAsk(v); setError(""); }} rows={2} maxLength={ASK_MAX} disabled={busy} placeholder="Leave empty for anything new" />
          {!ask && <ChipGroup label="Ways to start" class="wd-chips">
            {starters(now).filter((s) => s !== ANY_CHANGE).map((s) => <Chip key={s} size="sm" onClick={() => put(s)}>{s}</Chip>)}
            <Chip size="sm" onClick={() => put(SAYS_START)}>When it says certain words</Chip>
          </ChipGroup>}
        </div>}

        {watch?.lastOkAt !== undefined && isShopRule(watch.rule) && <PriceHistory watch={watch} />}
        <Now page={page} onSigned={signed} busy={posts.looking ? "Looking for the posts of this site…" : ""} hint={shown} onChoose={(s) => { setHeld(s); setError(""); refocus("textarea"); }} onAgain={picked && isShopRule(rule) ? () => { setHeld({}); refocus(".wd-choices button"); } : undefined} stale={said !== ask} editing={!!watch} model={model} onPick={put}
          reader={<ReaderNow allow={allow} onAllow={(v) => { setAllow(v); setNeedsYes(false); if (v && url) void askReader(); else setRead(null); }} needsYes={needsYes} ask={ask} read={read} onAsk={() => void askReader()} better={shown.better} onPick={put} />} />

        <div class="wd-pace">
          <div>
            <span class="lbl" aria-hidden="true">Check every</span>
            <Segmented kind="choice" label="Check every" value={every} onChange={setEvery} items={paces.map(([value, label]) => ({ value, label }))} />
          </div>
          {slow && <TimeField label="At (optional)" value={at} onInput={setAt} step={60} width={textPx(118)} />}
        </div>

        <Disclosure title="More options" sub={`Tells you ${heardWords(rightAway)}, ${tellOnce ? "once" : "every time"}. Stops ${dayWords(end, Date.now())}`}>
          <div class="wd-more">
            <div class="wd-when">
              <span class="lbl" aria-hidden="true">When Mini tells you</span>
              <Segmented kind="choice" label="When Mini tells you" value={rightAway ? "now" : "summary"} onChange={(v) => setHeard(v === "now")} items={[{ value: "now", label: "Right away" }, { value: "summary", label: "In the daily summary" }]} />
              {quietWords() && <p class="muted">{quietWords()}</p>}
            </div>
            <div>
              <span class="lbl" aria-hidden="true">How often</span>
              <Segmented kind="choice" label="How often" value={tellOnce ? "once" : "each"} onChange={(v) => setOnce(v === "once")} items={[{ value: "once", label: "Once" }, { value: "each", label: "Every time" }]} />
            </div>
            {signed && !follows && !(page.state === "trouble" && page.signIn) && <div class="wd-when"><Button size="sm" icon="lock" onClick={signed}>Use my sign-in…</Button><p class="muted">For a page that shows you more than a visitor. Mini reads it in your open tab.</p></div>}
            <Select label="Stop after" value={days} onChange={setDays} options={[...(watch ? [{ value: "", label: `As it is: ${dayWords(watch.until, Date.now())}` }] : []), ...LASTS.map(([value, label]) => ({ value, label }))]} />
          </div>
        </Disclosure>
        {watch && watch.lastAt !== undefined && <Disclosure title="Last checks"><LastChecks id={watch.id} /></Disclosure>}
        {error && <div ref={told}><ErrorNote error={error} /></div>}
      </div>
    </Dialog>
  );
}

const MARK: Record<Hint["kind"], string> = { new: "check", there: "eye", away: "clock", already: "info", reader: "eye", cannot: "warn", unfinished: "edit", choose: "list" };

const noPosts = (says: string): Hint => ({ kind: "cannot", text: says, better: [ANY_CHANGE] });

/** What is so on the page now, and better words where these won't do. One place that a screen reader hears change. */
function Now({ page, onSigned, busy, hint, stale, editing, model, onPick, onChoose, onAgain, reader }: { page: Page; onSigned?: (() => void) | undefined; /** What Mini is still looking for. */ busy: string; hint: Hint; onChoose(s: ShopState): void; onAgain?: () => void; stale: boolean; editing: boolean; model: boolean | null; onPick(s: string): void; reader: preact.ComponentChildren }) {
  const slow = useDelayed(page.state === "reading" || !!busy);
  const trouble = page.state === "trouble" ? page : null;
  if (trouble && (trouble.stops || hint.kind === "new")) return <div class="wd-now" data-tone={trouble.stops && !editing ? "warn" : undefined} role="status"><Icon name="warn" size={15} /><div><p>{trouble.text}</p>{trouble.signIn && onSigned && <><p>Mini can read it in your own tab instead, while it’s open.</p><div><Button size="sm" onClick={onSigned}>Use my sign-in…</Button></div></>}</div></div>;
  if (hint.kind === "reader" && model) return <div class="wd-now"><Icon name="eye" size={15} /><div>{reader}</div></div>;
  const text = hint.kind === "reader"
    ? model === null ? hint.text : "Mini can’t tell this without an AI service. These need none:"
    : hint.text;
  return (
    <div class="wd-now" data-tone={hint.kind === "cannot" || (hint.kind === "reader" && model === false) ? "warn" : undefined} data-stale={stale ? "" : undefined}>
      {(page.state === "reading" || busy) && slow ? <Spinner size={13} color="var(--muted)" label="" /> : <Icon name={MARK[hint.kind]} size={15} />}
      <div>
        <div role="status">
          <p>{text}</p>
          {hint.quote && <q class="wd-q" dir="auto">{hint.quote}</q>}
          {page.state === "reading" && slow && <p class="muted">Reading the page to see how it is now…</p>}
          {busy && slow && <p class="muted">{busy}</p>}
        </div>
        {hint.choices && <PriceChoices choices={hint.choices} onPick={onChoose} />}
        {onAgain && <div><Button size="sm" kind="ghost" onClick={onAgain}>Choose another price</Button></div>}
        <Better list={hint.better} onPick={onPick} />
      </div>
    </div>
  );
}
function Better({ list, onPick }: { list: readonly string[]; onPick(s: string): void }) {
  return list.length ? <ChipGroup label="Try instead" class="wd-chips">{list.map((s) => <Chip key={s} size="sm" onClick={() => onPick(s)}>{s}</Chip>)}</ChipGroup> : null;
}

/** Words that a model has to read the page for: the yes comes first, and the answer for this moment right after it. */
function ReaderNow({ allow, onAllow, needsYes, ask, read, onAsk, better, onPick }: { allow: boolean; onAllow(v: boolean): void; needsYes: boolean; ask: string; read: Read | null; onAsk(): void; better: readonly string[]; onPick(s: string): void }) {
  const mine = read?.ask === ask ? read : null, tried = mine && !mine.busy ? mine.tried : undefined;
  const unsure = !!tried && !tried.problem && tried.met === null;
  const answer = !mine || mine.busy ? "" : mine.error ?? tried?.problem?.says ?? (tried?.met ? "It’s so already. Mini would tell you the next time, after it has stopped." : unsure ? "Your AI service couldn’t tell from this page. Say it more exactly, or try one of these:" : "Not yet. Mini tells you when it is.");
  return (
    <>
      <p>Your AI service has to read the page for this. Its text is sent there when the page changes.</p>
      <div class="wd-yes"><Checkbox checked={allow} onChange={onAllow} label="My AI service may read this page" /></div>
      {needsYes && <p role="alert" class="wd-err">Tick this first, or use words that need no AI service.</p>}
      <div role="status">
        {mine?.busy && <p class="wd-busy"><Spinner size={12} color="var(--muted)" label="" />Looking at the page now…</p>}
        {answer && <p>{answer}</p>}
        {tried?.quote && <q class="wd-q" dir="auto">{tried.quote}</q>}
      </div>
      {allow && !mine && <Button size="sm" onClick={onAsk}>See what it finds now</Button>}
      {(!allow || unsure) && <Better list={better} onPick={onPick} />}
    </>
  );
}

function LastChecks({ id }: { id: string }) {
  const [list, setList] = useState<readonly Check[] | null | undefined>();
  useEffect(() => { let live = true; lastChecks(id).then((c) => { if (live) setList(c); }, () => { if (live) setList(null); }); return () => { live = false; }; }, [id]);
  if (list === undefined) return null;
  if (!list?.length) return <p class="muted">{list ? "Nothing yet." : "Couldn’t load the last checks."}</p>;
  const now = Date.now();
  // A run of checks with the same answer is one line: what matters is where the answer changed.
  const runs = list.reduce<{ c: Check; n: number; words: string }[]>((out, c) => {
    const words = checkWords(c, problemWords), last = out.at(-1);
    if (last && last.words === words && !c.quote && !c.added && !c.gone) last.n++; else out.push({ c, n: 1, words });
    return out;
  }, []).slice(0, 10);
  return (
    <ul class="wd-checks">
      {runs.map(({ c, n, words }) => (
        <li key={c.at}><span class="num muted">{sentence(dayWords(c.at, now, true))}</span><span>{words}{n > 1 ? `, ${n} times` : ""}{(c.quote ?? c.added?.[0]) && <q class="wd-q" dir="auto">{c.quote ?? c.added?.[0]}</q>}{!c.quote && !c.added && c.gone?.[0] && <> Gone: <q class="wd-q" dir="auto">{c.gone[0]}</q></>}</span></li>
      ))}
    </ul>
  );
}
