import "@mini/kit";
import { Banner, Button, Chip, ChipGroup, Disclosure, EmptyPanel, Icon, IconButton, IconSwapButton, Kbd, MenuItem, MenuSep, Popover, ProgressRing, Range, inShell, listStep, useListMotion } from "@mini/kit";
import { mini, type VaultItemMeta } from "@mini/sdk";
import { onBroughtFile } from "@mini/sdk/broughtFile";
import { render } from "preact";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";
import { alphabets, entropy, filterItems, noMatchTitle, siteUrl, generatePassphrase, generatePassword, kindLabel, passphraseEntropy, passphraseWorth, siteLabel, strength, visibleFilters, type Filter, type Group, type Item } from "./core";
import { WAIT_HINT_MS, refusalMessage, refusalOf } from "./approval";
import { SORTS, changedAgo, changedAt, sortItems, type Sort } from "./age";
import { changeFromParams, saveTarget, savedId, type ChangeParams } from "./changeCore";
import { ChangePassword, generatedStore as newGeneratedStore, type GeneratedStore } from "./ChangePassword";
import { clearCopied, copyText } from "./clipboard";
import { createReuseTracker, type ReuseTracker } from "./reuse";
import { ExportCard, ImportCard } from "./Transfer";
import { focusFell } from "./focus";
import { heldDelete } from "./heldDelete";
import { KeptByMini } from "./KeptByMini";
import { splitMinis } from "./minis";
import "./styles.css";

type VaultState = { status: "connecting" | "unavailable" | "locked"; items: Item[] } | { status: "unlocked"; items: Item[] } | { status: "declined"; items: Item[]; expired: boolean };
type NewKind = "login" | "api_key" | "note";
type FormState = { name: string; site: string; username: string; password: string; totpSecret: string; notes: string; provider: string; key: string; text: string };
type LiveCode = { code: string; period: number; secondsRemaining: number; expiresAt: number; hideAt: number };
const blankForm = (): FormState => ({ name: "", site: "", username: "", password: "", totpSecret: "", notes: "", provider: "", key: "", text: "" });
const appItems = (items: VaultItemMeta[]): Item[] => items.map(item => ({
  id: item.id,
  name: item.name ?? item.title ?? item.site ?? "Untitled",
  kind: item.kind ?? "note",
  site: item.site,
  username: item.username,
  hasTotp: item.hasTotp ?? false,
  updatedAt: changedAt(item.updatedAt),
}));
const filters: [Filter, string][] = [["all", "All"], ["login", "Logins"], ["api_key", "API keys"], ["note", "Secure notes"], ["totp", "2FA"], ["old", "Not changed in a year"]];
const filterLabel = Object.fromEntries(filters) as Record<Filter, string>;
const labels: Record<Group, string> = { lower: "a–z", upper: "A–Z", digits: "0–9", symbols: "Symbols" };
const groupOrder: Group[] = ["lower", "upper", "digits", "symbols"];
const MENU_WIDTH = 220;
/** "Bank", "Bank and Mail", "Bank, Mail and 3 more": the other logins by name, never by id. */
function reuseNames(ids: string[], items: Item[]): string {
  const names = ids.map(id => items.find(item => item.id === id)?.name).filter((name): name is string => !!name);
  const shown = names.slice(0, 2);
  const more = names.length - shown.length;
  return more > 0 ? `${shown.join(", ")} and ${more} more` : shown.join(" and ");
}
/** The new password went before it was saved here. `inSettings`: this login is saved there, so Vault cannot know whether it was. */
const droppedNote = (name: string, inSettings = false) => `${inSettings ? `If you did not save the new password for ${name} in Settings, it is gone` : `The new password for ${name} was not saved`}: Vault was hidden or locked, so it dropped it. If the site already accepted it, set another one there with “Forgot password”.`;
// The generator folds away by default; whether the person left it open is remembered on this device. Storage can throw
// in a sandboxed frame, so both ways are guarded.
const GEN_OPEN_KEY = "vault.generatorOpen";
function readGenOpen(): boolean {
  try { return localStorage.getItem(GEN_OPEN_KEY) === "1"; } catch { return false; }
}
function storeGenOpen(open: boolean) {
  try { localStorage.setItem(GEN_OPEN_KEY, open ? "1" : "0"); } catch { /* not stored: it opens closed next time */ }
}

/** Vault is where the next thing opened from it goes, so opening a site hides it. Not so in the side panel or its own window. */
const inMainArea = (): boolean => { const slot = viewSlot(); return slot === "full-page" || slot === "pane"; };
/** The slot this view is drawn in, or undefined outside Mini. */
function viewSlot(): string | undefined {
  try { return mini.view?.slot; } catch { return undefined; }
}

function UseGeneratedButton({ store, onUse }: { store: GeneratedStore; onUse: (secret: string) => void }) {
  const [, bump] = useState(0);
  useEffect(() => {
    const fn = () => bump(n => n + 1);
    store.listeners.add(fn);
    return () => { store.listeners.delete(fn); };
  }, [store]);
  return <button type="button" class="use-generated" disabled={!store.secret} title={`Fill in a strong generated password · ${store.rating}`} onClick={() => onUse(store.secret)}>Suggest password</button>;
}

function TotpCard({ itemId, waitingOn, onCopy, onMessage }: {
  itemId: string;
  waitingOn: <T>(work: Promise<T>) => Promise<T>;
  onCopy: (text: string) => Promise<boolean>;
  onMessage: (text: string) => void;
}) {
  const [liveCode, setLiveCode] = useState<LiveCode | null>(null);
  const refreshingCode = useRef(false);
  const mounted = useRef(true);

  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);

  useEffect(() => {
    if (!liveCode || document.visibilityState === "hidden") return;
    let active = true;
    const timer = setInterval(() => {
      if (!active) return;
      const now = Date.now();
      if (now >= liveCode.hideAt) { setLiveCode(null); return; }
      const remaining = Math.max(0, Math.ceil((liveCode.expiresAt - now) / 1000));
      if (remaining <= 0) {
        if (refreshingCode.current) return;
        refreshingCode.current = true;
        void mini.vault.totpCode(itemId).then(code => {
          if (active) setLiveCode(current => current ? { ...current, code: code.code, period: code.period, secondsRemaining: code.secondsRemaining, expiresAt: Date.now() + code.secondsRemaining * 1000 } : null);
        }).catch(() => { if (active) setLiveCode(null); }).finally(() => { refreshingCode.current = false; });
      } else setLiveCode(current => current ? { ...current, secondsRemaining: remaining } : null);
    }, 1000);
    return () => { active = false; clearInterval(timer); };
  }, [liveCode?.expiresAt, liveCode?.hideAt, itemId]);

  async function showCode() {
    setLiveCode(null);
    try {
      const code = await waitingOn(mini.vault.totpCode(itemId));
      if (mounted.current) {
        setLiveCode({ code: code.code, period: code.period, secondsRemaining: code.secondsRemaining, expiresAt: Date.now() + code.secondsRemaining * 1000, hideAt: Date.now() + code.period * 2000 });
      }
    } catch (error) {
      if (mounted.current) onMessage(refusalMessage(error, "Could not read a 2FA code. Check that the vault is unlocked and try again."));
    }
  }

  // Said from a line that is always there: the code itself appears with its card, which a screen reader would miss.
  const [codeSaid, setCodeSaid] = useState("");
  const shownCode = liveCode?.code;
  useEffect(() => {
    setCodeSaid(was => shownCode ? `2FA code ${[...shownCode].join(" ")}. ${liveCode?.secondsRemaining ?? 0} seconds left.` : was ? "2FA code hidden." : "");
  }, [shownCode]);

  // The button pressed goes away when the code shows, and "Copy code" goes when it hides: focus moves to the one that came.
  const card = useRef<HTMLDivElement>(null);
  const shown = !!liveCode?.code;
  const wasShown = useRef(shown);
  useLayoutEffect(() => {
    if (wasShown.current === shown) return;
    wasShown.current = shown;
    if (focusFell()) card.current?.querySelector("button")?.focus({ preventScroll: true });
  }, [shown]);

  const formattedCode = liveCode?.code.length === 8 ? `${liveCode.code.slice(0, 4)} ${liveCode.code.slice(4)}` : liveCode ? `${liveCode.code.slice(0, 3)} ${liveCode.code.slice(3)}` : "";

  return <div ref={card} class="totp-card">
    <p class="sr-only" role="status">{codeSaid}</p>
    {liveCode?.code ? <>
      <div class="totp-heading">
        <div class="totp-code">{formattedCode}</div>
        <ProgressRing done={liveCode.secondsRemaining} total={liveCode.period} size={34} label={`${liveCode.secondsRemaining} seconds remaining`} />
      </div>
      <div class="totp-actions">
        <span aria-hidden="true">{liveCode.secondsRemaining}s remaining</span>
        <IconSwapButton icon="copy" activeIcon="check" label="Copy 2FA code" activeLabel="Copied" kind="ghost" onClick={() => onCopy(liveCode.code)}>Copy code</IconSwapButton>
      </div>
    </> : <Button size="sm" onClick={() => void showCode()}>Show 2FA code</Button>}
  </div>;
}

function PasswordGenerator({ id = "vault-gen", store, hideSignal, onCopy, onMessage, onSaid }: {
  /** Starts the ids inside: the page can show two of these. */
  id?: string;
  store: GeneratedStore;
  hideSignal: number;
  /** Left out where the card around it has its own Copy button. */
  onCopy?: (text: string) => Promise<boolean>;
  onMessage: (text: string) => void;
  /** Says a line to screen readers. */
  onSaid: (text: string) => void;
}) {
  const [mode, setMode] = useState<"password" | "phrase">("password");
  const [length, setLength] = useState(20);
  const [count, setCount] = useState(6);
  const [selected, setSelected] = useState<Group[]>(["lower", "upper", "digits", "symbols"]);
  const [easyToRead, setEasyToRead] = useState(false);
  const [forSites, setForSites] = useState(false);
  const make = () => mode === "password" ? generatePassword(length, selected, easyToRead) : generatePassphrase(count, forSites);
  const [secret, setSecret] = useState("");
  const [visible, setVisible] = useState(false);
  const hadError = useRef(false);

  const bits = mode === "password" ? entropy(length, alphabets(selected, easyToRead).join("").length) : passphraseEntropy(count) + (forSites ? Math.log2(10) : 0);
  const rating = strength(bits);

  const publish = (nextSecret: string, nextRating: string) => {
    store.secret = nextSecret;
    store.rating = nextRating;
    for (const fn of store.listeners) fn();
  };

  useEffect(() => {
    try {
      const next = make();
      setSecret(next);
      publish(next, rating);
      if (hadError.current) { hadError.current = false; onMessage(""); }
    } catch {
      setSecret("");
      publish("", rating);
      hadError.current = true;
      onMessage("Secure randomness is unavailable in this environment.");
    }
    setVisible(false);
  }, [mode, length, count, selected, easyToRead, forSites]);

  useEffect(() => {
    if (hideSignal > 0) setVisible(false);
  }, [hideSignal]);

  useEffect(() => {
    if (!visible) return;
    const timer = setTimeout(() => setVisible(false), 15_000);
    return () => clearTimeout(timer);
  }, [visible, secret]);

  function regenerate(quiet = false) {
    try {
      const next = make();
      setSecret(next);
      publish(next, rating);
      setVisible(false);
      if (!quiet) onSaid("");
      // Cleared first and said a moment later, so the same words are heard on every press.
      if (!quiet) setTimeout(() => onSaid(`New ${mode === "password" ? "password" : "passphrase"} made. Strength: ${rating}.`), 50);
      if (hadError.current) { hadError.current = false; onMessage(""); }
    } catch {
      setSecret("");
      publish("", rating);
      hadError.current = true;
      onMessage("Secure randomness is unavailable in this environment.");
    }
  }

  store.renew = () => regenerate(true);
  useEffect(() => () => { store.renew = undefined; }, [store]);

  function toggle(group: Group) {
    setSelected(current => current.includes(group) ? (current.length === 1 ? current : current.filter(g => g !== group)) : [...current, group]);
  }

  const charSummary = (selected.length === groupOrder.length ? "All types" : groupOrder.filter(g => selected.includes(g)).map(g => labels[g]).join(", ")) + (easyToRead ? ", no look-alikes" : "");

  return <aside class="studio" aria-label="Password generator">
    <div class="studio-head">
      <div class="segments" role="group" aria-label="Generator type">
        <button type="button" class={mode === "password" ? "active" : ""} aria-pressed={mode === "password"} onClick={() => setMode("password")}>Password</button>
        <button type="button" class={mode === "phrase" ? "active" : ""} aria-pressed={mode === "phrase"} onClick={() => setMode("phrase")}>Passphrase</button>
      </div>
    </div>

    <div class="secret-box">
      <input aria-label="Generated secret" aria-describedby={visible ? undefined : `${id}-hidden`} readOnly value={visible ? secret : "••••••••••••"} />
      <span id={`${id}-hidden`} hidden>Hidden. Reveal it to read it, or copy it without showing it.</span>
      <div class="secret-inline-actions">
        <button type="button" class="inline-btn" onClick={() => setVisible(!visible)} aria-label={visible ? "Hide generated secret" : "Reveal generated secret"}>{visible ? "Hide" : "Show"}</button>
        <button type="button" class="inline-btn" onClick={() => regenerate()} title="Generate again"><Icon name="refresh" size={12} /> Generate again</button>
        {onCopy && <IconSwapButton icon="copy" activeIcon="check" label="Copy generated secret" activeLabel="Copied" kind="ghost" disabled={!secret} onClick={() => onCopy(secret)}>Copy</IconSwapButton>}
      </div>
    </div>

    <div class="studio-controls">
      <div class="control">
        <Range label={mode === "password" ? "Password length" : "Words"} min={mode === "password" ? 8 : 3} max={mode === "password" ? 64 : 10} value={mode === "password" ? length : count} onInput={v => mode === "password" ? setLength(v) : setCount(v)} />
      </div>

      <div class="strength" title={`${bits.toFixed(1)} bits of entropy`}>
        <Chip tone={rating === "Excellent" || rating === "Strong" ? "ok" : "neutral"}><span class="sr-only">Strength: </span>{rating}</Chip>
      </div>
    </div>

    {mode === "password" && <Disclosure id={`${id}-chars`} title="Characters" sub={charSummary}>
      <fieldset class="char-sets">
        <legend class="sr-only">Include characters</legend>
        <div class="checks">
          {groupOrder.map(group => <label key={group}>
            <input type="checkbox" checked={selected.includes(group)} disabled={selected.length === 1 && selected.includes(group)} onChange={() => toggle(group)} />
            <span>{labels[group]}</span>
          </label>)}
        </div>
      </fieldset>
      <label class="gen-option">
        <input type="checkbox" checked={easyToRead} onChange={() => setEasyToRead(!easyToRead)} />
        <span>Leave out look-alikes <small>No l, I, 1, O, o or 0, so it is easy to type by hand.</small></span>
      </label>
    </Disclosure>}
    {mode === "phrase" && <p class="gen-worth">{passphraseWorth(count, forSites)}</p>}
    {mode === "phrase" && <label class="gen-option">
      <input type="checkbox" checked={forSites} onChange={() => setForSites(!forSites)} />
      <span>Add capitals and a number <small>For sites that ask for them.</small></span>
    </label>}
  </aside>;
}

/** True when a key press lands in a place that takes text, where "/" is just a character. */
export function isTyping(target: EventTarget | null): boolean {
  const el = target as HTMLElement | null;
  if (!el || typeof el.tagName !== "string") return false;
  return el.tagName === "INPUT" || el.tagName === "TEXTAREA" || el.tagName === "SELECT" || el.isContentEditable;
}

export function App() {
  const embedded = inShell();
  const [stored, setVault] = useState<VaultState>({ status: "connecting", items: [] });
  // Deleted here, and still in the vault: waiting for its few seconds of Undo, or for Mini to say it is gone.
  const [leaving, setLeaving] = useState<ReadonlySet<string>>(new Set());
  const vault = useMemo<VaultState>(() => stored.status === "unlocked" && leaving.size ? { ...stored, items: stored.items.filter(item => !leaving.has(item.id)) } : stored, [stored, leaving]);
  const [query, setQuery] = useState("");
  const searchRef = useRef<HTMLInputElement>(null);
  const [filter, setFilter] = useState<Filter>("all");
  const [message, setMessage] = useState("");
  /** What just happened, for screen readers only: the list and the details beside it change without a word. */
  const [said, setSaid] = useState("");
  const [detail, paintDetail] = useState<Item | null>(null);
  const selectedDetail = useRef<Item | null>(null);
  const [formOpen, setFormOpen] = useState(false);
  const [newKind, setNewKind] = useState<NewKind>("login");
  const [form, paintForm] = useState<FormState>(blankForm);
  const currentForm = useRef(form);
  const setForm = (next: FormState | ((current: FormState) => FormState)) => {
    currentForm.current = typeof next === "function" ? next(currentForm.current) : next;
    paintForm(currentForm.current);
  };
  const savePending = useRef(false);
  const [formError, setFormError] = useState("");
  const [userDetailsOpen, setDetailsOpen] = useState(false);
  // The rare login fields fold under "More details", which opens itself while one of them holds a value or a save failed.
  const detailsOpen = userDetailsOpen || !!form.totpSecret || !!form.notes || !!formError;
  const [saving, setSaving] = useState(false);
  // Escape in a form that holds typed values asks once more before it drops them.
  const [escapeAgain, setEscapeAgain] = useState(false);
  // The import and export cards. One thing is open at a time: a card, or the new item form.
  const [panel, setPanel] = useState<"import" | "export" | null>(null);
  // A password file the person brought into Mini and chose Vault for (the shell's "Bring something in"): the import card
  // reads it once the vault can be read. Let go when the card closes or the app is hidden.
  const [brought, setBrought] = useState<File | null>(null);
  const importing = useRef(false);
  // Fingerprints of the passwords saved while Vault is open (reuse.ts). Made on first use, kept in memory only.
  const reuse = useRef<ReuseTracker | null>(null);
  const [reuseTick, setReuseTick] = useState(0);
  const notePasswords = (saved: { id: string; password: string }[]) => {
    try {
      reuse.current ??= createReuseTracker();
      const tracker = reuse.current;
      for (const { id, password } of saved) tracker.note(id, password);
      setReuseTick(n => n + 1);
    } catch { /* no secure randomness here: the marker is left out rather than made with a guessable salt */ }
  };
  const [menuAt, setMenuAt] = useState<{ x: number; y: number } | null>(null);
  const [genOpen, setGenOpen] = useState(readGenOpen);
  const setGenOpenAndStore = (open: boolean) => { setGenOpen(open); storeGenOpen(open); };
  const [deleteReview, paintDeleteReview] = useState<{ id: string }>();
  const reviewedDelete = useRef<typeof deleteReview>();
  const setDeleteId = (id: string) => {
    const review = id ? { id } : undefined;
    reviewedDelete.current = review;
    paintDeleteReview(review);
  };
  // The login whose password is being changed, in place of its details (ChangePassword.tsx).
  const [changing, setChanging] = useState<{ id: string; opened: boolean } | null>(null);
  const holdChange = useRef<(() => boolean) | null>(null);
  const changeWanted = useRef<string | null>(null);
  /** How a change ended while nobody could see it: Vault was hidden, or the vault locked. Names the login, never the password. */
  const [changeNote, setChangeNote] = useState("");
  const leaves = useRef(0);
  const setDetail = (item: Item | null) => {
    selectedDetail.current = item;
    setChanging(current => current && current.id === item?.id ? current : null);
    setDeleteId("");
    paintDetail(item);
  };
  const [hideSignal, setHideSignal] = useState(0);
  const generatedStore = useRef(newGeneratedStore()).current;
  const request = useRef(0);
  const [sort, setSort] = useState<Sort>("name");
  // What Mini keeps for itself is shown apart (minis.ts): the counts, the filters and the empty vault are about the person's things.
  const { own, minis } = useMemo(() => splitMinis(vault.items), [vault.items]);
  const items = useMemo(() => sortItems(filterItems(own, query, filter), sort), [own, query, filter, sort]);
  const listRef = useRef<HTMLUListElement>(null);
  useListMotion(listRef, items.map(item => item.id), { view: `${filter}|${query}|${sort}` });
  const reused = useMemo(() => reuse.current?.groups(own.filter(item => item.kind === "login").map(item => item.id)) ?? new Map<string, string[]>(), [own, reuseTick]);

  // Mini holds a vault call until the person answers its approval request, and says nothing meanwhile: after a
  // short delay a call still running is shown as waiting for that answer.
  const [waiting, setWaiting] = useState(false);
  const busy = useRef(0);
  const hint = useRef<ReturnType<typeof setTimeout> | null>(null);
  async function waitingOn<T>(work: Promise<T>): Promise<T> {
    if (busy.current++ === 0) hint.current = setTimeout(() => setWaiting(true), WAIT_HINT_MS);
    try { return await work; } finally {
      if (--busy.current === 0) { if (hint.current) clearTimeout(hint.current); setWaiting(false); }
    }
  }

  async function refresh(selectId?: string) {
    const id = ++request.current;
    try {
      await mini.ready();
      const result = await waitingOn(mini.vault.listStatus());
      if (id === request.current) {
        const next = result.locked ? { status: "locked" as const, items: [] } : { status: "unlocked" as const, items: appItems(result.items) };
        reuse.current?.settle(next.items);
        setVault(next);
        if (selectId && !result.locked) setDetail(next.items.find(item => item.id === selectId) ?? null);
      }
    } catch (error) {
      if (id !== request.current) return;
      const refusal = refusalOf(error);
      setVault(refusal ? { status: "declined", items: [], expired: refusal === "expired" } : { status: "unavailable", items: [] });
    }
  }

  useEffect(() => {
    let stops: Array<() => void> = [];
    let active = true;
    let bridgeVisible = true;
    let docVisible = document.visibilityState !== "hidden";
    let wasVisible = bridgeVisible && docVisible;
    // Leaving the app hides what it shows and drops every code; coming back reads the vault again, so a lock or
    // unlock made in Mini Settings in the meantime shows at once.
    const leave = () => { held.now(); clearCopied(); leaves.current++; request.current++; setDetail(null); setBrought(null); setSaid(""); setVault({ status: "connecting", items: [] }); setHideSignal(n => n + 1); };
    const back = () => void refresh();
    const syncVisibility = () => {
      const next = bridgeVisible && docVisible;
      if (next === wasVisible) return;
      wasVisible = next;
      if (next) back(); else leave();
    };
    void mini.ready().then(() => {
      if (!active) return;
      stops = [
        // The bridge's own signal: the shell hides a view without the document ever seeing `visibilitychange`.
        mini.on("visibility", (shown) => { bridgeVisible = !!shown; syncVisibility(); }),
        // One listener for every hand-off: a password to change (changeCore.ts), or the import to open.
        mini.on("params", params => { wantChange(params); arrive.current.startWith(params); }),
      ];
      try { wantChange(mini.view?.params); arrive.current.startWith(mini.view?.params); } catch { /* not hosted */ }
    }).catch(() => {});
    if (wasVisible) void refresh();
    const onVisibility = () => { docVisible = document.visibilityState !== "hidden"; syncVisibility(); };
    document.addEventListener("visibilitychange", onVisibility);
    // A parked frame's timers may be throttled, so a pending clear is done before the page goes away.
    const pageGoes = () => { held.now(); clearCopied(); };
    window.addEventListener("pagehide", pageGoes);
    return () => { active = false; held.now(); request.current++; for (const stop of stops) stop(); document.removeEventListener("visibilitychange", onVisibility); window.removeEventListener("pagehide", pageGoes); };
  }, []);

  // ⌘Z or Ctrl+Z keeps an item whose delete still waits, unless text is being typed.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key.toLowerCase() !== "z" || !(e.metaKey || e.ctrlKey) || e.altKey || e.shiftKey || e.repeat || e.defaultPrevented || isTyping(e.target)) return;
      if (undoLatest.current()) e.preventDefault();
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, []);

  // "/" anywhere outside a text box jumps to the search, as on most sites; the pill shows the key while it is empty.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "/" || e.metaKey || e.ctrlKey || e.altKey || e.defaultPrevented) return;
      if (isTyping(e.target)) return;
      const input = searchRef.current;
      if (!input) return;
      e.preventDefault();
      input.focus();
      input.select();
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, []);

  async function copyAndReport(text: string): Promise<boolean> {
    const ok = await copyText(text);
    setMessage(ok ? "" : "Could not copy to the clipboard. Select the text and copy it by hand.");
    return ok;
  }

  // A change handed over from the main area: it opens once the list is here to find the login in.
  const [, wantTick] = useState(0);
  function wantChange(params: unknown) {
    const id = changeFromParams(params);
    if (id) { changeWanted.current = id; wantTick(n => n + 1); }
  }
  useEffect(() => {
    const id = changeWanted.current;
    if (!id || vault.status !== "unlocked") return;
    changeWanted.current = null;
    const item = vault.items.find(i => i.id === id && i.kind === "login");
    if (!item || holdChange.current?.()) return;
    setFormOpen(false); setPanel(null); setDetail(item); setChanging({ id, opened: true });
  });

  /**
   * Opens a page of the site for the change. From the main area the site would take Vault's place, and a hidden Vault drops
   * the new password: Vault opens in the side panel first and goes on there. Only the login's id is handed over.
   */
  function openForChange(item: Item, url: string | null) {
    if (inMainArea()) {
      const params: ChangeParams = { changePassword: item.id, at: Date.now() };
      mini.ui.openView({ view: "main", slot: "sidebar-panel", params });
      setChanging(null);
    }
    if (url) void openSite(url);
  }

  /** Stores a new password on this login and no other. Answers a sentence when it did not. */
  async function saveChange(item: Item, password: string): Promise<string | null> {
    const seen = leaves.current;
    const done = (problem: string | null) => {
      // Hidden while Mini waited for the answer: the card is gone, so the list says how it ended.
      if (leaves.current !== seen) setChangeNote(problem === null ? `The new password for ${item.name} is saved.` : droppedNote(item.name));
      return problem;
    };
    try {
      // The list on screen can be behind: another view or Settings may have added a login this one could be mistaken for.
      const now = await waitingOn(mini.vault.listStatus());
      if (now.locked) { clearCopied(); setChangeNote(droppedNote(item.name)); void refresh(); return "The vault is locked."; }
      const fresh = appItems(now.items);
      const target = saveTarget(fresh.find(i => i.id === item.id) ?? { ...item, kind: "gone" }, fresh);
      if (!target.ok) return done(`${target.why} Edit it in Settings, Vault instead.`);
      const id = savedId(await waitingOn(mini.cap("vault", "saveLogin", { site: target.site, username: target.username, password })));
      if (id) notePasswords([{ id, password }]);
      if (leaves.current === seen) await refresh(id === item.id ? id : undefined);
      if (id === item.id) { setSaid(`New password saved for ${item.name}.`); return done(null); }
      return done(id ? "Mini saved the new password on another login with the same site and username, not on this one. Open Settings, Vault to check both." : "Mini did not say whether the new password was saved. Check this login in Settings, Vault.");
    } catch (error) {
      return done(refusalMessage(error, "Could not save the new password. Check that the vault is unlocked and try again."));
    }
  }

  function openVaultSettings() {
    try { mini.ui.openView({ app: "core", view: "settings", params: { section: "vault" } }); } catch { setMessage("Could not open Settings from here. Open Mini Settings, then Vault."); }
  }
  /** For what the person does that would close the change card: it stays, and asks, while its new password is not saved. */
  const showDetail = (item: Item | null) => { if (!holdChange.current?.()) setDetail(item); };

  /** Hands the site's address to the Browser, or to the app the person picks. Only the address: never the username or the item. */
  async function openSite(url: string) {
    const result = await Promise.resolve().then(() => mini.intents.send({ intent: "open.url", data: { url } })).catch(() => null);
    if (!result || (!result.ok && result.status === "error")) setMessage("Could not open the site from here. Copy its address into your browser.");
  }

  async function saveItem(e: Event) {
    e.preventDefault();
    if (vault.status !== "unlocked" || savePending.current) return;
    savePending.current = true;
    const typed = currentForm.current;
    const payload = newKind === "login"
      ? { kind: "login" as const, name: typed.name, site: typed.site, username: typed.username, password: typed.password, ...(typed.totpSecret ? { totpSecret: typed.totpSecret } : {}), ...(typed.notes ? { notes: typed.notes } : {}) }
      : newKind === "api_key"
        ? { kind: "api_key" as const, name: typed.name, provider: typed.provider, key: typed.key }
        : { kind: "note" as const, name: typed.name, text: typed.text };
    setForm(blankForm()); setFormError(""); setSaving(true);
    try {
      const created = await waitingOn(mini.vault.create(payload));
      if (payload.kind === "login") {
        notePasswords([{ id: created.id, password: payload.password }]);
        if (payload.password === generatedStore.secret) generatedStore.renew?.();
      }
      setFormOpen(false); setDetail(null); setMessage("");
      await refresh(created.id);
      setSaid(`${payload.name} saved.`);
    } catch (error) {
      // Typed values leave the form while the save is pending; a refused save gives them back so nothing is retyped.
      setForm(typed);
      setFormError(refusalMessage(error, error instanceof Error ? error.message : "Could not save this item."));
    } finally { savePending.current = false; setSaving(false); }
  }

  function removeItem(review: { id: string }) {
    const { id } = review;
    const reviewed = selectedDetail.current;
    if (reviewedDelete.current !== review || reviewed?.id !== id || leaving.has(id)) return;
    setDetail(null);
    setMessage("");
    setLeaving(ids => new Set(ids).add(id));
    held.hold(reviewed);
    setSaid(`${reviewed.name} is about to be deleted. Choose Undo to keep it.`);
  }

  async function deleteNow(item: Item) {
    const { id, name } = item;
    try {
      await waitingOn(mini.vault.delete(id));
      reuse.current?.forget(id);
      setVault(current => current.status === "unlocked" ? { ...current, items: current.items.filter(item => item.id !== id) } : current);
      setSaid(`${name} deleted.`);
    } catch (error) {
      setMessage(`${name} is still in your vault. ${refusalMessage(error, "Could not delete it. Check that the vault is unlocked and try again.")}`);
      stays(id);
    }
  }
  // An id that is gone stays marked: a reading of the vault that began before the delete cannot bring it back on screen.
  function stays(id: string) { setLeaving(ids => { const rest = new Set(ids); rest.delete(id); return rest; }); }

  const deleteLatest = useRef(deleteNow);
  deleteLatest.current = deleteNow;
  const [waitingItem, setWaitingItem] = useState<Item>();
  const held = useRef(heldDelete<Item>(item => void deleteLatest.current(item), setWaitingItem)).current;
  function undoDelete() {
    const item = held.undo();
    if (!item) return false;
    stays(item.id);
    setDetail(item);
    setSaid(`${item.name} was kept.`);
    // The line goes away with its button: on to the item that is back.
    setTimeout(() => { if (focusFell()) focusOn('.item[aria-current="true"]', ".detail button"); }, 0);
    return true;
  }
  const undoLatest = useRef(undoDelete);
  undoLatest.current = undoDelete;

  function startCreate() { if (holdChange.current?.()) return; setForm(blankForm()); setFormError(""); setDetailsOpen(false); setNewKind("login"); setPanel(null); setFormOpen(true); }
  /** False when a password change in progress asks to be finished first. */
  function openPanel(next: "import" | "export"): boolean { if (holdChange.current?.()) return false; closeForm(); setDetail(null); setPanel(next); return true; }
  function closePanel() { setPanel(null); setBrought(null); }
  /** Something is typed in the new item form, or an import runs: neither is thrown away for a file or a link. */
  const atWork = () => importing.current || savePending.current || Object.values(currentForm.current).some(value => value !== "");
  const arrive = useRef({ file: (_: File): unknown => undefined, startWith: (_: unknown) => {} });
  arrive.current = {
    file: file => {
      if (atWork()) return importing.current ? "Vault is still adding the last file. Try again when it is done." : "Save or close the new item you are writing in Vault first.";
      if (!openPanel("import")) return "Finish the password change in Vault first.";
      setBrought(file);
    },
    // `{ startWith: "import" }` opens the import. Twice is the same as once: an import that is open stays as it is.
    startWith: params => { if ((params as { startWith?: unknown } | null | undefined)?.startWith === "import" && panel !== "import" && !atWork()) openPanel("import"); },
  };
  useEffect(() => onBroughtFile(mini, file => arrive.current.file(file)), []);
  // What an import saved: fingerprint the passwords, read the list again, and answer how many of them are reused.
  async function imported(saved: { id: string; password: string }[]): Promise<number> {
    notePasswords(saved);
    await refresh();
    const groups = reuse.current?.groups(saved.map(s => s.id));
    return groups ? saved.filter(s => groups.has(s.id)).length : 0;
  }
  function closeForm() { setFormOpen(false); setForm(blankForm()); setEscapeAgain(false); }
  function onFormEscape(e: KeyboardEvent) {
    // Escape that ends an input method's composition is not a wish to close the form.
    if (e.key !== "Escape" || e.isComposing || e.keyCode === 229) return;
    if (!escapeAgain && Object.values(currentForm.current).some(value => value !== "")) setEscapeAgain(true);
    else closeForm();
  }

  // Keyboard focus. A card that opens takes it; when a card, the details or a question goes away with focus inside, it goes
  // to what the person came from (never to the page, where the next Tab would start from the top).
  const library = useRef<HTMLElement>(null);
  const [stop, setStop] = useState(0); // the row the list's one Tab stop is on
  const tabRow = Math.min(stop, items.length - 1);
  const focusOn = (...choices: string[]) => {
    for (const choice of choices) {
      const el = library.current?.querySelector<HTMLElement>(choice);
      if (el) { el.focus({ preventScroll: true }); el.scrollIntoView?.({ block: "nearest" }); return; }
    }
  };
  const card = formOpen ? "form" : panel;
  const wasCard = useRef(card);
  useEffect(() => {
    const before = wasCard.current;
    wasCard.current = card;
    if (before === card) return;
    // After the More menu has closed and handed focus back.
    const timer = setTimeout(() => {
      if (card) focusOn(".create-card form input, .create-card input", ".create-card");
      else if (focusFell()) focusOn(before === "form" ? ".new-item" : '[aria-haspopup="menu"]', '[aria-haspopup="menu"]');
    }, 0);
    return () => clearTimeout(timer);
  }, [card]);
  const detailId = detail?.id;
  const wasDetail = useRef(detailId);
  useLayoutEffect(() => {
    const before = wasDetail.current;
    wasDetail.current = detailId;
    if (before && !detailId && vault.status === "unlocked" && focusFell()) focusOn('[data-flip-key] .item[tabindex="0"]', ".new-item", '[aria-haspopup="menu"]');
  }, [detailId, vault.status]);
  const isChanging = vault.status === "unlocked" && !!detail && detail.kind === "login" && changing?.id === detail.id;
  const wasChanging = useRef(isChanging);
  useLayoutEffect(() => {
    if (wasChanging.current === isChanging) return;
    wasChanging.current = isChanging;
    if (!isChanging && detailId && focusFell()) focusOn(".change-open");
  }, [isChanging, detailId]);
  const asking = !!deleteReview && deleteReview.id === detailId;
  const wasAsking = useRef(asking);
  useLayoutEffect(() => {
    if (wasAsking.current === asking) return;
    wasAsking.current = asking;
    // The question opens on its safe answer, never on Confirm delete.
    if (detailId && focusFell()) focusOn(asking ? ".delete-area .btn:last-child" : ".delete-area .btn");
  }, [asking, detailId]);
  function onListKey(e: KeyboardEvent) {
    if (e.defaultPrevented || e.isComposing || e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return;
    const row = e.currentTarget as HTMLElement;
    const rows = [...(row.closest(".item-list")?.querySelectorAll<HTMLElement>("[data-flip-key] .item") ?? [])];
    const to = listStep(e.key, rows.indexOf(row), rows.length);
    if (to === null) return;
    e.preventDefault();
    rows[to]?.focus();
  }

  function openMenu(e: MouseEvent) {
    const rect = (e.currentTarget as HTMLElement).getBoundingClientRect();
    setMenuAt(menuAt ? null : { x: rect.right - MENU_WIDTH, y: rect.bottom + 4 });
  }
  function toggleGenerator() {
    const next = !genOpen;
    setGenOpenAndStore(next);
    if (!next) return;
    // After the menu has closed and handed focus back, take the person to the generator they asked for.
    setTimeout(() => {
      const head = document.getElementById("vault-gen-btn");
      head?.scrollIntoView?.({ block: "nearest" });
      head?.focus();
    }, 0);
  }

  const stateLabel = vault.status === "connecting" ? (waiting ? "Waiting for approval" : "Connecting") : vault.status === "unlocked" ? "Vault unlocked" : vault.status === "locked" ? "Vault locked" : vault.status === "declined" ? "Not allowed in Mini" : "Running outside Mini";
  const activeTitle = detail ? detail.name : formOpen ? "New item" : filters.find(([value]) => value === filter)?.[1] ?? "All";
  useEffect(() => { try { mini.ui?.setTitle?.(activeTitle, "Vault"); } catch { /* not hosted */ } }, [activeTitle]);

  const notice = vault.status === "locked" ? { title: "Your vault is locked", body: "Unlock it in Mini Settings → Vault, then choose Refresh." }
    : vault.status === "declined" ? { title: vault.expired ? "Nobody answered in Mini" : "Mini didn't open your vault", body: vault.expired ? "Mini asked before Vault could read your items, and the request timed out." : "You didn't allow Vault to read your items. Try again and choose Allow when Mini asks." }
    : vault.status === "connecting" && waiting ? { title: "Waiting for your approval in Mini", body: "Mini asks before Vault reads your items. Open Requests in Mini and choose Allow." }
    : vault.status === "connecting" ? { title: "Connecting to Mini", body: "Checking for your saved items…" }
    : { title: "Running outside the vault", body: "Open this app in Mini to browse and manage saved items." };
  const status = <div class="status"><span class={`dot ${vault.status}`} aria-hidden="true" />{stateLabel}</div>;
  // One banner at a time: something that just went wrong, else why the vault cannot be read, else a pending approval.
  const banner = message ? <Banner key="message" role="status" onDismiss={() => setMessage("")}>{message}</Banner>
    : vault.status !== "unlocked" ? <Banner key="state" role="status" icon={vault.status === "locked" ? "lock" : "shield"} title={notice.title}
      action={vault.status === "declined" ? <Button size="sm" onClick={() => { setVault({ status: "connecting", items: [] }); void refresh(); }}>Try again</Button>
        : vault.status === "locked" ? <Button size="sm" onClick={() => void refresh()}>Refresh</Button> : undefined}>
      {notice.body}
    </Banner>
    : waiting ? <Banner key="waiting" role="status">Waiting for your approval in Mini. Open Requests in Mini and choose Allow.</Banner>
    : changeNote ? <Banner key="change" role="status" onDismiss={() => setChangeNote("")}>{changeNote}</Banner> : null;
  const detailUrl = siteUrl(detail?.site);
  const hasItems = vault.status === "unlocked" && own.length > 0;
  const chips = visibleFilters(own, filter);
  // Each chip says how many items it would show for the words in the search, so a search shows where its matches are.
  const chipCounts = useMemo(() => Object.fromEntries(chips.map(value => [value, filterItems(own, query, value).length])) as Partial<Record<Filter, number>>, [own, query, chips.join()]);

  // What a search or filter found, said once the typing rests.
  const found = !hasItems || (!query.trim() && filter === "all") ? "" : items.length ? `${items.length} of ${own.length} ${own.length === 1 ? "item" : "items"} shown.` : "No items match.";
  useEffect(() => {
    if (!found) return;
    const timer = setTimeout(() => setSaid(found), 600);
    return () => clearTimeout(timer);
  }, [found]);

  return <main class={`shell${embedded ? " embedded" : ""}${isChanging ? " changing" : ""}`}>
    <h1 class="sr-only">Vault</h1>
    <p class="sr-only" role="status">{said}</p>
    {!embedded && <header class="top">
      <div class="brand">
        <Icon name="lock" size={14} />
        <span>Vault</span>
      </div>
      {status}
    </header>}
    {!embedded && <div class="intro">
      <p class="lede">Logins, API keys, secure notes, and two-factor verification codes.</p>
    </div>}

    <div class="layout">
      <section ref={library} class="library" aria-labelledby="library-title">
        <div class="section-heading">
          <h2 id="library-title">Items {hasItems && <span class="count">{own.length}</span>}</h2>
          <div class="heading-actions">
            {embedded && status}
            {hasItems && !formOpen && !panel && !isChanging && <Button kind="primary" icon="plus" class="new-item" onClick={startCreate}>New item</Button>}
            <IconButton icon="more" label="More" haspopup="menu" expanded={!!menuAt} onClick={openMenu} />
          </div>
        </div>
        {menuAt && <Popover x={menuAt.x} y={menuAt.y} width={MENU_WIDTH} label="Vault" onClose={() => setMenuAt(null)}>
          <MenuItem icon="refresh" onClick={() => { setMenuAt(null); void refresh(); }}>Refresh</MenuItem>
          <MenuItem icon="key" check={genOpen} onClick={() => { setMenuAt(null); toggleGenerator(); }}>Password generator</MenuItem>
          {vault.status === "unlocked" && <>
            {own.length > 1 && <>
              <MenuSep />
              {SORTS.map(([value, label]) => <MenuItem key={value} check={sort === value} onClick={() => { setMenuAt(null); setSort(value); setSaid(`Sorted by ${label.toLowerCase()}.`); }}>{`Sort: ${label.toLowerCase()}`}</MenuItem>)}
            </>}
            <MenuSep />
            <MenuItem icon="upload" onClick={() => { setMenuAt(null); openPanel("import"); }}>Import logins…</MenuItem>
            {hasItems && <MenuItem icon="download" onClick={() => { setMenuAt(null); openPanel("export"); }}>Export list…</MenuItem>}
          </>}
        </Popover>}

        {banner}

        {waitingItem && vault.status === "unlocked" && <fieldset class="held-delete" aria-label={`Deleting ${waitingItem.name}`}
          onMouseEnter={() => held.pause(true)} onMouseLeave={() => held.pause(false)} onFocusIn={() => held.pause(true)} onFocusOut={() => held.pause(false)}>
          <span class="held-text"><strong>{waitingItem.name}</strong> is about to be deleted</span>
          <Button size="sm" onClick={undoDelete}>Undo</Button>
          <Button size="sm" kind="ghost" onClick={() => { held.now(); setTimeout(() => { if (focusFell()) focusOn('[data-flip-key] .item[tabindex="0"]', ".new-item", '[aria-haspopup="menu"]'); }, 0); }}>Delete now</Button>
        </fieldset>}

        {hasItems && <div class="find">
          <label class="search">
            <Icon name="search" size={14} />
            <span class="sr-only">Search vault</span>
            <input ref={searchRef} type="search" placeholder="Search items…" value={query} onInput={e => setQuery(e.currentTarget.value)}
              onKeyDown={e => { if (e.key === "Escape" && query) { e.preventDefault(); e.stopPropagation(); setQuery(""); } }} />
            {!query && <span class="search-key" aria-hidden="true" title="Press / to search"><Kbd>/</Kbd></span>}
          </label>
          {chips.length > 1 && <ChipGroup label="Filter vault items">
            {chips.map(value => <Chip key={value} pressed={filter === value} count={chipCounts[value]} onClick={() => setFilter(value)}>{filterLabel[value]}</Chip>)}
          </ChipGroup>}
        </div>}

        {panel === "import" && <ImportCard items={own} file={vault.status === "unlocked" ? brought : null} waitsFor={brought && vault.status !== "unlocked" ? brought.name : undefined} busyRef={importing} hideSignal={hideSignal} create={item => waitingOn(mini.vault.create(item))} onAdded={imported} onClose={closePanel} />}
        {panel === "export" && <ExportCard items={own} onClose={() => setPanel(null)} />}

        {formOpen && <section class="create-card" aria-labelledby="create-title" onKeyDown={onFormEscape} onInput={() => setEscapeAgain(false)}>
          <div class="card-head">
            <h2 id="create-title">New item</h2>
            <IconButton icon="x" label="Close new item form" onClick={closeForm} />
          </div>
          <div class="segments kind-picker" role="group" aria-label="Item type">
            {([["login", "Login"], ["api_key", "API key"], ["note", "Secure note"]] as [NewKind, string][]).map(([kind, label]) => (
              <button type="button" class={newKind === kind ? "active" : ""} aria-pressed={newKind === kind} onClick={() => { setNewKind(kind); setFormError(""); }}>{label}</button>
            ))}
          </div>
          <form onSubmit={e => void saveItem(e)}>
            <label class="field">Name<input required maxLength={500} value={form.name} onInput={e => setForm(current => ({ ...current, name: e.currentTarget.value }))} placeholder="e.g. Work account" /></label>
            {newKind === "login" && <>
              <label class="field">Site<input required type="url" value={form.site} onInput={e => setForm(current => ({ ...current, site: e.currentTarget.value }))} placeholder="https://example.com" /></label>
              <label class="field">Username<input autoComplete="username" value={form.username} onInput={e => setForm(current => ({ ...current, username: e.currentTarget.value }))} /></label>
              <label class="field">Password
                <div class="input-action">
                  <input required type="password" autoComplete="new-password" value={form.password} onInput={e => setForm(current => ({ ...current, password: e.currentTarget.value }))} />
                  <UseGeneratedButton store={generatedStore} onUse={password => setForm(current => ({ ...current, password }))} />
                </div>
              </label>
              <Disclosure id="vault-more-details" title="More details" sub="2FA setup key, notes" open={detailsOpen} onToggle={setDetailsOpen}>
                <label class="field">2FA setup key<input type="password" autoComplete="off" value={form.totpSecret} onInput={e => setForm(current => ({ ...current, totpSecret: e.currentTarget.value }))} placeholder="Setup key (Base32) or otpauth:// link" /><small>The key or link from the site's 2FA setup page.</small></label>
                <label class="field">Notes<textarea value={form.notes} onInput={e => setForm(current => ({ ...current, notes: e.currentTarget.value }))} rows={3} /></label>
              </Disclosure>
            </>}
            {newKind === "api_key" && <>
              <label class="field">Provider<input required value={form.provider} onInput={e => setForm(current => ({ ...current, provider: e.currentTarget.value }))} placeholder="e.g. OpenAI" /></label>
              <label class="field">API key<input required type="password" autoComplete="off" value={form.key} onInput={e => setForm(current => ({ ...current, key: e.currentTarget.value }))} /></label>
            </>}
            {newKind === "note" && <label class="field">Secure note<textarea required value={form.text} onInput={e => setForm(current => ({ ...current, text: e.currentTarget.value }))} rows={4} /></label>}
            {formError && <p class="error" role="alert">{formError}</p>}
            {escapeAgain && <p class="transfer-note" role="status">Press Esc again to drop what you typed.</p>}
            <div class="form-actions">
              <Button kind="primary" type="submit" disabled={saving}>{saving ? "Saving…" : "Save item"}</Button>
            </div>
          </form>
        </section>}

        <div class={`browse${detail ? " with-detail" : ""}`}>
          {vault.status === "unlocked" && (items.length ? // biome-ignore lint/a11y/noRedundantRoles: WebKit takes the list role off a list drawn without bullets.
          <ul class="item-list" role="list" aria-label="Items" ref={listRef}>
            {items.map((item, index) => <li key={item.id} data-flip-key={item.id} class={`item-row${detail?.id === item.id ? " selected" : ""}`}>
              <button type="button" class="item" aria-current={detail?.id === item.id ? "true" : undefined} tabIndex={index === tabRow ? 0 : -1} onFocus={() => setStop(index)} onKeyDown={onListKey} onClick={() => { setStop(index); if (holdChange.current?.()) return; setDetail(item); setSaid(`Showing details of ${item.name}.`); }}>
                <span class="item-icon"><Icon name={item.kind === "login" ? "globe" : item.kind === "api_key" ? "key" : "note"} size={15} /></span>
                <span class="item-text">
                  <strong>{item.name}</strong>{(item.site || item.username) && <span class="sr-only">, {kindLabel(item.kind)}, </span>}
                  <small>{item.site ? siteLabel(item.site) : item.username || kindLabel(item.kind)}</small>
                </span>
                {reused.has(item.id) && <Chip size="sm" tone="warn" icon="warn">Reused password</Chip>}
                {item.hasTotp && <Chip size="sm" icon="clock">2FA</Chip>}
                <Icon name="right" size={13} />
              </button>
            </li>)}
          </ul> : (own.length > 0 || (!formOpen && !panel)) && <EmptyPanel size="compact" icon={own.length ? "search" : "lock"}
            title={own.length ? noMatchTitle(query, filter === "all" ? "" : filter === "old" ? "Logins unchanged for a year" : filterLabel[filter]) : "Your vault is ready for its first item"}
            body={own.length ? `${own.length} ${own.length === 1 ? "item is" : "items are"} saved. ${query.trim() ? "Clear the search" : "Show all items"} to see them again.` : "Bring in the passwords your browser keeps, or save one by hand. They are sealed on this computer."}
            action={own.length ? { label: query.trim() ? "Clear search" : "Show all items", icon: "x", onClick: () => { setQuery(""); setFilter("all"); searchRef.current?.focus(); } } : { label: "Bring in passwords from a browser", icon: "upload", onClick: () => openPanel("import") }}
            secondary={own.length ? undefined : { label: "New item", icon: "plus", onClick: startCreate }} />)}

          {detail && <section class="detail" aria-label={`Item details: ${detail.name}`} onKeyDown={e => { if (e.key === "Escape" && !e.isComposing) showDetail(null); }}>
            <span class="detail-close"><IconButton icon="x" label="Close item details" onClick={() => showDetail(null)} /></span>
            <div class="detail-head">
              <span class="item-icon lg" aria-hidden="true"><Icon name={detail.kind === "login" ? "globe" : detail.kind === "api_key" ? "key" : "note"} size={16} /></span>
              <div class="detail-title">
                <h3>{detail.name}</h3>
                <p>{kindLabel(detail.kind)}{detail.hasTotp && <Chip size="sm" icon="clock">2FA</Chip>}</p>
              </div>
            </div>
            {isChanging ? <ChangePassword key={detail.id} item={detail} target={saveTarget(detail, vault.items)} opened={changing?.opened === true} asideFirst={inMainArea()} hold={holdChange}
              generator={store => <PasswordGenerator id="vault-change-gen" store={store} hideSignal={hideSignal} onMessage={setMessage} onSaid={setSaid} />}
              openPage={url => openForChange(detail, url)} openSettings={openVaultSettings} copy={copyAndReport} save={password => saveChange(detail, password)}
              isLocked={async () => (await mini.vault.status()).locked} onLocked={() => { clearCopied(); void refresh(); }}
              onSaid={setSaid} onClose={() => setChanging(null)} onDropped={inSettings => setChangeNote(droppedNote(detail.name, inSettings))} /> : <>
            <dl class="fields">
              {detail.site && <div><dt>Site</dt><dd class="mono copyable"><span class="field-text">{detail.site}</span>
                {detailUrl && <IconButton icon="popout" size={13} label={`Open ${siteLabel(detail.site)}`} title="Open site" onClick={() => void openSite(detailUrl)} />}
              </dd></div>}
              {detail.username && <div><dt>Username</dt><dd class="mono copyable"><span class="field-text">{detail.username}</span>
                <IconSwapButton key={detail.id} icon="copy" activeIcon="check" size={13} label="Copy username" activeLabel="Username copied" kind="ghost" onClick={() => copyAndReport(detail.username ?? "")} />
              </dd></div>}
              <div>
                <dt>{detail.kind === "api_key" ? "Key" : detail.kind === "note" ? "Note" : "Password"}</dt>
                <dd class="mono masked">
                  <span class="sr-only">Hidden. Stays in the vault; Vault reads only names, sites and short-lived 2FA codes.</span>
                  <span aria-hidden="true">••••••••••••</span>
                  <span class="masked-lock" title="Stays in the vault. Vault reads only names, sites and short-lived 2FA codes." aria-hidden="true"><Icon name="lock" size={12} /></span>
                </dd>
              </div>
            </dl>
            {detail.updatedAt !== undefined && <p class="changed-note" title={new Date(detail.updatedAt).toLocaleDateString(undefined, { dateStyle: "long" })}>Last changed {changedAgo(detail.updatedAt)}
              {detail.kind === "login" && <small>Any change counts, such as a new name, so the password can be older.</small>}</p>}
            {reused.has(detail.id) && <p class="reuse-note">
              <Icon name="warn" size={13} />
              <span>Uses the same password as {reuseNames(reused.get(detail.id) ?? [], own)}. A different password for each site is safer. <small>Vault compares only passwords added while it is open.</small></span>
            </p>}
            {detail.kind !== "portal_token" && <div class="detail-actions">
              {detail.kind === "login" && <Button size="sm" icon="key" class="change-open" onClick={() => { setChangeNote(""); setChanging({ id: detail.id, opened: false }); }}>Change password</Button>}
              <Button size="sm" kind="ghost" icon="edit" title="Opens Settings, Vault, where items are edited" onClick={openVaultSettings}>Edit in Settings</Button>
            </div>}
            </>}
            {detail.kind === "login" && detail.hasTotp && <TotpCard key={detail.id} itemId={detail.id} waitingOn={waitingOn} onCopy={copyAndReport} onMessage={setMessage} />}
            {!isChanging && <div class="delete-area">
              {deleteReview?.id === detail.id
                ? <><span>Delete this item permanently?</span><Button size="sm" kind="danger" onClick={() => removeItem(deleteReview)}>Confirm delete</Button><Button size="sm" kind="ghost" onClick={() => setDeleteId("")}>Cancel</Button></>
                : <Button size="sm" kind="ghost" icon="trash" class="danger-text" onClick={() => { setDeleteId(detail.id); setSaid(`Delete ${detail.name} permanently? Choose Confirm delete or Cancel.`); }}>Delete</Button>}
            </div>}
          </section>}
        </div>
        {hasItems && items.length > 0 && <p class="key-hint"><Kbd>/</Kbd> to search <span aria-hidden="true">·</span> <Kbd>Esc</Kbd> to clear it</p>}
      </section>

      <Disclosure id="vault-gen" title="Password generator" sub="Strong passwords and passphrases" open={genOpen} onToggle={setGenOpenAndStore}>
        <PasswordGenerator store={generatedStore} hideSignal={hideSignal} onCopy={copyAndReport} onMessage={setMessage} onSaid={setSaid} />
      </Disclosure>
      {vault.status === "unlocked" && <KeptByMini items={minis} />}
    </div>
  </main>;
}

const root = document.getElementById("app");
if (root) render(<App />, root);
