import "@mini/kit";
import { AutoChunkSentinel, Banner, Button, Chip, ChipGroup, Disclosure, EmptyPanel, Icon, IconButton, IconSwapButton, Kbd, MenuItem, MenuSep, Popover, ProgressRing, Range, formatShortcut, inShell, listStep, modPressed, useAutoChunk, useListMotion, useUnsaved } from "@mini/kit";
import { mini, type VaultItemMeta } from "@mini/sdk";
import { onBroughtFile } from "@mini/sdk/broughtFile";
import { Fragment, render } from "preact";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";
import { alphabets, countFilterChips, entropy, filterItems, loginName, noMatchTitle, sameLogin, siteUrl, typedSite, generatePassphrase, generatePassword, itemLine, kindIcon, kindLabel, kindTone, passphraseEntropy, passphraseWorth, siteLabel, strength, visibleFilters, withUsername, type Filter, type Group, type Item } from "./core";
import { WAIT_HINT_MS, refusalMessage, lostVault, refusalOf } from "./approval";
import { Bin } from "./Bin";
import { History } from "./History";
import { SORTS, passwordAt, changedAgo, changedAt, isOldLogin, byName, sortItems, type Sort } from "./age";
import { changeFromParams, changedSince, isKept, keptFor, keptForEach, saveTarget, savedId, type ChangeParams } from "./changeCore";
import { AWAY_MS, Change, type ChangeHost } from "./changeFlow";
import { besideParams, loginFromParams } from "./beside";
import { codeBegun, type CodeDraft } from "./codeDraft";
import { Codes } from "./Codes";
import { ChangePassword, KeptNote, generatedStore as newGeneratedStore, type GeneratedStore } from "./ChangePassword";
import { CheckPassphrase } from "./CheckPassphrase";
import { clearCopied, copyText } from "./clipboard";
import { easyBecause } from "./easy";
import { createReuseTracker, type ReuseTracker } from "./reuse";
import { easy as easyToGuess, FineList, HealthHead, HealthShut, HealthStrip, PAGE, StrengthMark } from "./Health";
import { overall, sharedAmong, standing } from "./healthCore";
import { useHealth } from "./useHealth";
import { ExportCard, ImportCard, type ImportUndo } from "./Transfer";
import { Tidy, tidyStart, type TidyPlace } from "./Tidy";
import { nameList, PART_OF, tidyGroups, type TidyRow } from "./tidyCore";
import { SAVED_KEY } from "./saved";
import { LAST_IMPORT_KEY, readLastImport } from "./importUndo";
import { afterPress, focusFell, useFocusBack } from "./focus";
import { heldDelete } from "./heldDelete";
import { NewPassword } from "./NewPassword";
import { readSetup } from "./otpauth";
import { NoteFields } from "./NoteFields";
import { missingField, noteForm, noteText, suggestedName, type NoteFormId, type NoteValues } from "./noteForms";
import { EditItem, draftOf, changesOf, type Changes, type Draft } from "./EditItem";
import { KeptByMini } from "./KeptByMini";
import { allTags, between, favouritesFirst, hasTag, howMany, sameTag, undoOf, type OrderChange, type OrderStep } from "./orderCore";
import { PickBar, type PickAsk } from "./PickBar";
import { ItemTags, RowTags, TagDot } from "./TagEdit";
import { Tags } from "./Tags";
import { splitMinis } from "./minis";
import { useRoom, useShown } from "./motion";
import "@mini/kit/src/parts/homeApp.css";
import "./styles.css";

type VaultState = { status: "connecting" | "unavailable" | "locked"; items: Item[] } | { status: "unlocked"; items: Item[] } | { status: "declined"; items: Item[]; expired: boolean } | { status: "lost"; items: Item[]; why: "missing" | "damaged" };
type NewKind = "login" | "api_key" | "note";
type FormState = { name: string; site: string; username: string; password: string; totpSecret: string; notes: string; provider: string; key: string; text: string; /** Of a secure note that starts from a form (noteForms.ts). */ fields: NoteValues };
type LiveCode = { code: string; period: number; secondsRemaining: number; expiresAt: number; hideAt: number };
/** Moved by a key, so the ring shows: WebKit leaves it out when a script moves the focus. */
const BY_KEY = { focusVisible: true } as FocusOptions;
const blankForm = (): FormState => ({ name: "", site: "", username: "", password: "", totpSecret: "", notes: "", provider: "", key: "", text: "", fields: {} });
const holdsTyped = ({ fields, ...rest }: FormState): boolean => [...Object.values(rest), ...Object.values(fields)].some(value => value !== "");
/** What a new item starts with when a search found nothing: the site that was looked for, or else the name. */
type Start = Partial<Pick<FormState, "site" | "name" | "username" | "totpSecret">>;
const appItems = (items: VaultItemMeta[]): Item[] => items.map(item => ({
  id: item.id,
  name: item.name ?? item.title ?? item.site ?? "Untitled",
  kind: item.kind ?? "note",
  site: item.site,
  username: item.username,
  hasTotp: item.hasTotp ?? false,
  updatedAt: changedAt(item.updatedAt),
  passwordChangedAt: changedAt(item.passwordChangedAt),
  ...(typeof item.earlierPasswords === "number" && item.earlierPasswords > 0 ? { earlierPasswords: item.earlierPasswords } : {}),
  ...(item.hasNotes === true ? { hasNotes: true } : {}),
  ...(item.favourite === true ? { favourite: true } : {}),
  ...(Array.isArray(item.tags) && item.tags.length ? { tags: item.tags.filter((tag): tag is string => typeof tag === "string") } : {}),
}));
const filters: [Filter, string][] = [["all", "All"], ["login", "Logins"], ["api_key", "API keys"], ["note", "Secure notes"], ["totp", "2FA"], ["old", "Old passwords"]];
const filterLabel = Object.fromEntries(filters) as Record<Filter, string>;
const labels: Record<Group, string> = { lower: "a–z", upper: "A–Z", digits: "0–9", symbols: "Symbols" };
const groupOrder: Group[] = ["lower", "upper", "digits", "symbols"];
const MENU_WIDTH = 220;
/** The tags the menu beside the filters shows. The rest are behind "Edit tags…", each a press away from its items. */
const MENU_TAGS = 8;
const UNDO_MS = 10_000;
/** Mini tells no app when the vault locks, so it is asked while names are on screen. Hidden, or already locked, nothing is asked. */
export const LOCK_LOOK_MS = 10_000;
/** Mini tells every view of a change, the one that made it too: what comes this soon after a change made here is about that one. */
const OWN_NEWS_MS = 500;
/** The new password went before it was saved, and there was no copy of it. `inSettings`: this login is saved there, so Vault cannot know whether it was. */
const droppedNote = (name: string, why: "locked" | "away", inSettings: boolean) => `${inSettings ? `If you did not save the new password for ${name} in Settings, it is gone` : `The new password for ${name} was not saved`}: ${why === "locked" ? "the vault was locked" : "Vault was hidden for more than 30 minutes"}, so Vault dropped it. If the site already accepted it, set another one there with “Forgot password”.`;
// The generator folds away by default; whether the person left it open is remembered on this device. Storage can throw
// in a sandboxed frame, so both ways are guarded.
/** How the list is ordered, and nothing about what is in it. */
const SORT_KEY = "vault.sort";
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
    {mode === "phrase" && onCopy && <CheckPassphrase id={`${id}-check`} hideSignal={hideSignal} />}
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
  /** A 2FA code being added (AddCode.tsx). */
  const [codeDraft, setCodeDraft] = useState<CodeDraft | null>(null);
  const [newKind, setNewKind] = useState<NewKind>("login");
  const [noteStart, setNoteStart] = useState<NoteFormId>("blank");
  const [form, paintForm] = useState<FormState>(blankForm);
  const currentForm = useRef(form);
  /** What the form was given to start with: nobody typed it, so it is dropped without a question. */
  const begun = useRef<Start>({});
  const typedIn = (f: FormState) => holdsTyped({ ...f, ...(f.site === begun.current.site ? { site: "" } : {}), ...(f.name === begun.current.name ? { name: "" } : {}) });
  const setForm = (next: FormState | ((current: FormState) => FormState)) => {
    currentForm.current = typeof next === "function" ? next(currentForm.current) : next;
    paintForm(currentForm.current);
  };
  const savePending = useRef(false);
  /** The form closed because its item was saved, or is there already: the keyboard goes on once the list shows it. */
  const justSaved = useRef(false);
  const [savedCount, setSavedCount] = useState(0);
  const [formError, setFormError] = useState("");
  const [siteError, setSiteError] = useState(false);
  const [userDetailsOpen, setDetailsOpen] = useState(false);
  // The rare login fields fold under "More details", which opens itself while one of them holds a value or a save failed.
  const detailsOpen = userDetailsOpen || !!form.totpSecret || !!form.notes || !!formError;
  const [saving, setSaving] = useState(false);
  useFocusBack(saving);
  // Said once the person leaves the password or rests, not while its first letters are typed.
  const [passwordTyped, setPasswordTyped] = useState(false);
  useEffect(() => {
    if (!form.password || passwordTyped) return;
    const timer = setTimeout(() => setPasswordTyped(true), 1000);
    return () => clearTimeout(timer);
  }, [form.password, passwordTyped]);
  const easy = passwordTyped && newKind === "login" ? easyBecause(form.password, form) : null;
  // A form that holds typed values asks before it drops them: once more for Escape, and in words for a press that would close it.
  const [asked, setAsked] = useState<{ by: "escape" } | { by: "press"; then: () => void } | null>(null);
  // The import, export and tidy up cards. One thing is open at a time: a card, or the new item form.
  const [panel, setPanel] = useState<"import" | "export" | "tidy" | "bin" | "tags" | "codes" | null>(null);
  const [tidyPlace, setTidyPlace] = useState<TidyPlace>(tidyStart);
  /** The item a press in Tidy up led to: closing it leads back there. */
  const fromTidy = useRef<string>();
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
  const [tagsAt, setTagsAt] = useState<{ x: number; y: number } | null>(null);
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
  const [changing, paintChanging] = useState<Change | null>(null);
  const changeNow = useRef<Change | null>(null);
  /** The item that was open when Vault was hidden: its id and when, nothing of what it holds. It opens again on return. */
  const openAway = useRef<{ id: string; at: number }>();
  /** The change that was open when Vault was hidden (changeFlow.ts). In memory only; it opens again on return. */
  const changeAway = useRef<Change | null>(null);
  const setChanging = (change: Change | null) => { changeNow.current = change; paintChanging(change); };
  /** For what the person does that would close the change card: true when it stays, and asks, while its new password is not saved. */
  const changeStays = () => editStays() || (changeOpen.current && !!changeNow.current?.hold());
  // The item being edited, in place of its details (EditItem.tsx), with what is typed: in memory only. It is there again after Vault
  // was hidden, and gone once the vault is locked.
  const [editing, paintEditing] = useState<{ id: string; /** As it was when the edit began. */ item: Item; draft: Draft } | null>(null);
  const editNow = useRef<typeof editing>(null);
  const setEditing = (next: typeof editing) => { editNow.current = next; paintEditing(next); setEditAsked(false); };
  const [editAsked, setEditAsked] = useState(false);
  /** The item that was just saved, to say so beside its name. */
  const [justEdited, setJustEdited] = useState("");
  /** Hidden or locked, Vault holds no list: then what the edit began with is compared. */
  const editDirty = () => { const edit = editNow.current, item = edit && (shownItems.current.find(i => i.id === edit.id) ?? edit.item); return !!edit && !!item && Object.keys(changesOf(item, edit.draft, shownItems.current)).length > 0; };
  /** True when words typed in an edit are not saved: it stays, and asks. */
  function editStays(): boolean {
    if (!editNow.current || selectedDetail.current?.id !== editNow.current.id) return false;
    if (editDirty()) { setEditAsked(true); return true; }
    setEditing(null);
    return false;
  }
  const changeOpen = useRef(false);
  const changeWanted = useRef<string | null>(null);
  const besideWanted = useRef<string | null>(null);
  /** The login on screen was handed over on the way to its site: its details say how to go on there. */
  const [signingIn, setSigningIn] = useState("");
  /** The login something was copied from in the main area, where the copy goes as soon as another app is opened. */
  const [copiedFrom, setCopiedFrom] = useState("");
  /** How a change ended while nobody could see it. Names the login, never the password. */
  const [changeNote, setChangeNote] = useState("");
  /** Beside "Your vault is locked": the login whose new password has its copy in there. */
  const [keptLocked, setKeptLocked] = useState("");
  /** The kept copies whose line above the list was sent away, until Vault opens again. */
  const [quietCopies, setQuietCopies] = useState<ReadonlySet<string>>(new Set());
  const onScreen = useRef(true);
  /** The id that `signingIn` and `copiedFrom` are about. */
  const lastOpen = useRef<string>();
  const setDetail = (item: Item | null) => {
    selectedDetail.current = item;
    if (changeNow.current && changeNow.current.login.id !== item?.id) { changeNow.current.end(); setChanging(null); }
    if (editNow.current && item && editNow.current.id !== item.id) setEditing(null);
    if (item?.id !== justEdited) setJustEdited("");
    setDeleteId("");
    if (item?.id !== lastOpen.current) { setSigningIn(""); setCopiedFrom(""); }
    lastOpen.current = item?.id;
    paintDetail(item);
  };
  const [hideSignal, setHideSignal] = useState(0);
  const generatedStore = useRef(newGeneratedStore()).current;
  const request = useRef(0);
  const [sort, setSort] = useState<Sort>("name");
  // The order the person chose stays. Until it is read the list is by name, and a choice made meanwhile wins.
  const sorted = useRef(false);
  useEffect(() => { void Promise.resolve().then(() => mini.kv.get(SORT_KEY)).then((v) => { if (!sorted.current && SORTS.some(([s]) => s === v)) setSort(v as Sort); }).catch(() => { /* by name */ }); }, []);
  const chooseSort = (value: Sort) => { sorted.current = true; setSort(value); void Promise.resolve().then(() => mini.kv.set(SORT_KEY, value)).catch(() => { /* by name the next time */ }); };
  // What Mini keeps for itself is shown apart (minis.ts): the counts, the filters and the empty vault are about the person's things.
  const { own, minis } = useMemo(() => splitMinis(vault.items), [vault.items]);
  // A tag narrows whatever the filters and the search show. One that is on nothing any more narrows nothing.
  const [wantedTag, setWantedTag] = useState("");
  const tags = useMemo(() => allTags(own), [own]);
  const tag = wantedTag ? tags.find(t => sameTag(t.name, wantedTag))?.name ?? "" : "";
  const tagged = useMemo(() => tag ? own.filter(item => hasTag(item, tag)) : own, [own, tag]);
  const items = useMemo(() => favouritesFirst(sortItems(filterItems(tagged, query, filter), sort)), [tagged, query, filter, sort]);
  const starred = useMemo(() => items.reduce((n, item) => n + (item.favourite ? 1 : 0), 0), [items]);
  const same = useMemo(() => formOpen && newKind === "login" ? sameLogin(form.site, form.username, own) : undefined, [formOpen, newKind, form.site, form.username, own]);
  const named = useMemo(() => withUsername(items, query), [items, query]);
  // A search that found nothing can be the start of the item that is missing.
  const wanted = query.trim();
  const missed: Start | undefined = !own.length || !wanted || filterItems(own, query, "all").length ? undefined : typedSite(wanted) && (filter === "all" || filter === "login") ? { site: wanted } : { name: wanted };
  // The order or the filter is about when things were changed: each row says when that was.
  const dated = sort !== "name" || filter === "old";
  const statusNow = useRef(stored.status);
  statusNow.current = stored.status;
  const listRef = useRef<HTMLUListElement>(null);
  const listView = `${filter}|${query}|${sort}|${tag}`;
  // A long list draws the rows near what is in sight, and more as the page is scrolled to them. `openAt`: the open item is among them.
  const openAt = detail ? items.findIndex(item => item.id === detail.id) + 1 : 0;
  const rows = useAutoChunk(items.length, { resetKey: listView, minShown: openAt });
  const drawnItems = rows.shown < items.length ? items.slice(0, rows.shown) : items;
  // More rows of the same list are simply there: only what the person changed moves.
  const drawnBefore = useRef({ shown: rows.shown, of: items.length });
  useListMotion(listRef, drawnItems.map(item => item.id), { view: listView, still: drawnBefore.current.of === items.length && drawnBefore.current.shown !== rows.shown });
  useLayoutEffect(() => { drawnBefore.current = { shown: rows.shown, of: items.length }; }, [rows.shown, items.length]);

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

  // How good each password is, from Mini. Without that (an older Mini, or a no) only what was saved while Vault is open is compared.
  const logins = useMemo(() => own.filter(item => item.kind === "login"), [own]);
  const { health, reading, readAgain } = useHealth(vault.status === "unlocked", logins, () => waitingOn(mini.vault.health()));
  const coded = useMemo(() => sortItems(logins.filter(item => item.hasTotp), sort), [logins, sort]);
  const reused = useMemo(() => health ? sharedAmong(logins, health.shared) : reuse.current?.groups(logins.map(item => item.id)) ?? new Map<string, string[]>(), [logins, health, reuseTick]);
  const stands = useMemo(() => health ? overall(logins, health) : null, [logins, health]);
  const healthState = stands ?? (reading ? "reading" as const : "failed" as const);
  /** The first score of this visit: what was fixed since shows as points up. */
  const firstScore = useRef<number>();
  if (stands) firstScore.current ??= stands.score;

  /** Another view of Vault may be open: it hears that something changed (saved.ts), and only that. This one shows it already. */
  const toldAt = useRef(Number.NEGATIVE_INFINITY);
  function tellOthers() { toldAt.current = Date.now(); void Promise.resolve().then(() => mini.kv.set(SAVED_KEY, Date.now())).catch(() => { /* the other view reads the vault when it shows again */ }); }

  /** Deleted, as Mini said. A reading that began after that and still has one: it was brought back. */
  const gone = useRef(new Set<string>()).current;
  async function refresh(selectId?: string) {
    const id = ++request.current;
    const goneBefore = new Set(gone);
    try {
      await mini.ready();
      const result = await waitingOn(mini.vault.listStatus());
      if (id === request.current) {
        const next = result.locked ? { status: "locked" as const, items: [] } : { status: "unlocked" as const, items: appItems(result.items) };
        reuse.current?.settle(next.items);
        if (result.locked) {
          dropChange();
          if (editNow.current && editDirty()) setChangeNote(`What you changed on ${editNow.current.item.name} was not saved and is gone: the vault was locked.`);
          setEditing(null);
        } else changeReturns(next.items);
        setVault(next);
        for (const item of next.items) if (goneBefore.has(item.id)) { gone.delete(item.id); stays(item.id); }
        if (selectId && !result.locked) {
          const item = next.items.find(item => item.id === selectId) ?? null, edit = editNow.current;
          if (!item && edit?.id === selectId) {
            if (editDirty()) setChangeNote(`What you changed on ${edit.item.name} was not saved and is gone: the item was deleted somewhere else.`);
            setEditing(null);
          }
          setDetail(item);
        } else if (selectedDetail.current && !result.locked && !editNow.current && !changeNow.current) {
          // Saved or deleted somewhere else: what is open follows the list.
          const item = next.items.find(item => item.id === selectedDetail.current?.id);
          if (item) { selectedDetail.current = item; paintDetail(item); } else setDetail(null);
        }
      }
    } catch (error) {
      if (id !== request.current) return;
      const refusal = refusalOf(error), lost = lostVault(error);
      setVault(lost ? { status: "lost", items: [], why: lost } : refusal ? { status: "declined", items: [], expired: refusal === "expired" } : { status: "unavailable", items: [] });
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
    const leave = () => {
      held.now(); clearCopied(); stopPicking(); setUndoable(undefined); onScreen.current = false;
      const change = changeNow.current;
      setChanging(null);
      if (change?.away()) changeAway.current = change;
      openAway.current = selectedDetail.current ? { id: selectedDetail.current.id, at: Date.now() } : undefined;
      request.current++; setDetail(null); setBrought(null); setSaid(""); setVault({ status: "connecting", items: [] }); setHideSignal(n => n + 1);
    };
    const back = () => {
      onScreen.current = true;
      const was = openAway.current;
      openAway.current = undefined;
      void refresh(editNow.current ? editNow.current.id : was && Date.now() - was.at < AWAY_MS ? was.id : undefined);
    };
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
        // A login saved in the Browser shows in the list at once. While Vault is hidden nothing is read: coming back does that.
        mini.on("storage.changed", (e) => { if (e.key === SAVED_KEY && wasVisible && Date.now() - toldAt.current > OWN_NEWS_MS) void refresh(); }),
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
    const pageGoes = () => { held.now(); clearCopied(true); };
    window.addEventListener("pagehide", pageGoes);
    return () => { active = false; held.now(); changeNow.current?.end(); changeAway.current?.end(); request.current++; for (const stop of stops) stop(); document.removeEventListener("visibilitychange", onVisibility); window.removeEventListener("pagehide", pageGoes); };
  }, []);

  useEffect(() => {
    if (stored.status !== "unlocked") return;
    let active = true;
    const timer = setInterval(() => void Promise.resolve().then(() => mini.vault.status()).then(now => { if (active && now?.locked === true) void refresh(); }).catch(() => { /* an older Mini, or a no: coming back to Vault reads it again */ }), LOCK_LOOK_MS);
    return () => { active = false; clearInterval(timer); };
  }, [stored.status]);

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
    const id = changeFromParams(params), login = loginFromParams(params);
    if (id) changeWanted.current = id;
    if (login) besideWanted.current = login;
    if (id || login) wantTick(n => n + 1);
  }
  // A login handed over from the main area on the way to its site. What is being typed or changed here stays.
  useEffect(() => {
    const id = besideWanted.current;
    if (!id || vault.status !== "unlocked") return;
    besideWanted.current = null;
    const item = vault.items.find(i => i.id === id && i.kind === "login");
    if (!item || changeStays() || (formOpen && typedIn(currentForm.current))) return;
    closeForm(); setPanel(null); setDetail(item); setSigningIn(id);
    setSaid(`Showing details of ${item.name}.`);
  });
  useEffect(() => {
    const id = changeWanted.current;
    if (!id || vault.status !== "unlocked") return;
    changeWanted.current = null;
    const item = vault.items.find(i => i.id === id && i.kind === "login");
    if (!item || (changeNow.current?.login.id === id && changeNow.current.password) || changeStays()) return;
    setFormOpen(false); setPanel(null); startChange(item, true);
  });

  function startChange(item: Item, opened: boolean) { setChangeNote(""); setDetail(item); changeNow.current?.end(); setChanging(new Change(item, opened, changeHost, !saveTarget(item, vault.items).ok)); }
  /** The change that was open when Vault was hidden, on its card again at the step it was on. */
  function changeReturns(items: Item[]) {
    const change = changeAway.current;
    changeAway.current = null;
    if (!change?.back(items)) return;
    const item = items.find(i => i.id === change.login.id);
    if (!item) {
      // Deleted elsewhere meanwhile. A kept copy is still in the list under its own name.
      if (change.password && !change.kept) setChangeNote(`${change.login.name} is no longer in Vault, so its new password was not saved and is gone. If the site already accepted it, set another one there with “Forgot password”.`);
      change.end();
      return;
    }
    setDetail(item); setChanging(change);
    if (change.password) setSaid(`The new password for ${item.name} is not saved on it yet.`);
  }
  /** The vault is locked: no new password stays in memory. */
  function dropChange() {
    const change = changeNow.current ?? changeAway.current;
    if (!change) return;
    clearCopied(); changeAway.current = null; setChanging(null);
    change.lapse("locked");
  }
  const changeHost: ChangeHost = {
    items: () => shownItems.current,
    read: async () => {
      const now = await waitingOn(mini.vault.listStatus());
      if (now.locked) return null;
      const items = appItems(now.items);
      setVault(current => current.status === "unlocked" ? { ...current, items } : current);
      return items;
    },
    keep: async (name, text) => {
      const made = await waitingOn(mini.vault.create({ kind: "note", name, text }));
      tellOthers();
      const [item] = appItems([{ ...made, name: made.name ?? name, kind: "note" }]);
      if (item) setVault(current => current.status === "unlocked" ? { ...current, items: [...current.items.filter(i => i.id !== item.id), item] } : current);
      return { id: made.id, name: item?.name ?? name };
    },
    // For good: it was only a copy, and the card says that it goes. Deleted somewhere else first, it is as gone.
    remove: async id => { try { await waitingOn(mini.vault.delete(id, { forever: true })); } catch (error) { if ((error as { code?: unknown } | null)?.code !== "not_found") throw error; } forgetItem(id); tellOthers(); },
    copy: copyText,
    save: saveChange,
    isLocked: async () => (await mini.vault.status()).locked,
    shown: () => onScreen.current,
    said: setSaid,
    ended: (change, why, lost) => {
      if (lost) setChangeNote(droppedNote(change.login.name, why, change.elsewhere));
      setKeptLocked(!lost && why === "locked" ? change.login.name : "");
      if (changeAway.current === change) changeAway.current = null;
      // Found locked while the card was open: the page says so. In dropChange the card is gone already, and the page is being read.
      if (changeNow.current === change) { clearCopied(); setChanging(null); void refresh(); }
    },
    savedLate: change => { setKeptLocked(""); setChangeNote(`The new password for ${change.login.name} is saved.`); },
  };
  const shownItems = useRef<Item[]>([]);
  shownItems.current = vault.items;
  const forgetItem = (id: string) => setVault(current => current.status === "unlocked" ? { ...current, items: current.items.filter(item => item.id !== id) } : current);
  async function removeEarlier(copies: Item[]): Promise<string | null> {
    try { for (const copy of copies) await changeHost.remove(copy.id); return null; } catch (error) {
      return `Not all of them are deleted. ${refusalMessage(error, "Check that the vault is unlocked and try again.")}`;
    }
  }

  /**
   * Opens a page of the site for the change. From the main area the site would take Vault's place, and the person needs both:
   * Vault opens in the side panel first and goes on there. Only the login's id is handed over.
   */
  function openForChange(item: Item, url: string | null) {
    if (inMainArea()) {
      const params: ChangeParams = { changePassword: item.id, at: Date.now() };
      mini.ui.openView({ view: "main", slot: "sidebar-panel", params });
      changeNow.current?.end(); setChanging(null);
    }
    if (url) void openSite(url);
  }

  /** Stores a new password on this login and no other. Answers a sentence when it did not. */
  async function saveChange(item: Item, password: string): Promise<string | null> {
    try {
      // The list on screen can be behind: another view or Settings may have added a login this one could be mistaken for.
      const now = await waitingOn(mini.vault.listStatus());
      if (now.locked) { void refresh(); return "The vault is locked."; }
      const fresh = appItems(now.items);
      const target = saveTarget(fresh.find(i => i.id === item.id) ?? { ...item, kind: "gone" }, fresh);
      if (!target.ok) return `${target.why} Edit it in Settings › Privacy and security › Vault instead.`;
      const id = savedId(await waitingOn(mini.cap("vault", "saveLogin", { site: target.site, username: target.username, password })));
      tellOthers();
      if (id) notePasswords([{ id, password }]);
      if (onScreen.current) await refresh(id === item.id ? id : undefined);
      if (id === item.id) { setSaid(`New password saved for ${item.name}.`); return null; }
      return id ? "Mini saved the new password on another login with the same site and username, not on this one. Open Settings › Privacy and security › Vault to check both." : "Mini did not say whether the new password was saved. Check this login in Settings › Privacy and security › Vault.";
    } catch (error) {
      return refusalMessage(error, "Could not save the new password. Check that the vault is unlocked and try again.");
    }
  }

  function startEdit(item: Item) { if (changeStays()) return; setChangeNote(""); setJustEdited(""); setDetail(item); setEditing({ id: item.id, item, draft: draftOf(item) }); }
  /** Stores what was changed. Answers a sentence when it did not. */
  async function saveEdit(item: Item, changes: Changes): Promise<string | null> {
    try {
      const saved = await waitingOn(mini.vault.update(item.id, changes, item.updatedAt === undefined ? {} : { ifUpdatedAt: item.updatedAt }));
      const [now] = appItems([saved]) as [Item];
      tellOthers();
      if (changes.password) { notePasswords([{ id: item.id, password: changes.password }]); if (changes.password === generatedStore.secret) generatedStore.renew?.(); }
      // A reading that began before this would bring the old state back.
      request.current++;
      setVault(current => current.status === "unlocked" ? { ...current, items: current.items.map(i => i.id === now.id ? now : i) } : current);
      setEditing(null); setMessage(""); setSaid(`${now.name} saved.`);
      if (selectedDetail.current?.id === now.id && !backToTidy()) { setDetail(now); setJustEdited(now.id); }
      return null;
    } catch (error) {
      if ((error as { code?: unknown } | null)?.code === "conflict") {
        await refresh(item.id);
        // What the person did not touch follows the item as it is now, so saving again does not take the other change back.
        const now = selectedDetail.current?.id === item.id ? selectedDetail.current : null, edit = editNow.current, was = draftOf(item);
        if (now && edit) { const is = draftOf(now), kept = (field: "name" | "site" | "username") => edit.draft[field] === was[field] ? is[field] : edit.draft[field]; setEditing({ id: edit.id, item: now, draft: { ...edit.draft, name: kept("name"), site: kept("site"), username: kept("username") } }); }
        return "This was changed somewhere else meanwhile, for example in Settings. What you typed is still here: check it, then save again.";
      }
      if ((error as { code?: unknown } | null)?.code === "not_found") {
        // The list follows; the form stays with what was typed until the person closes it.
        void refresh();
        return "This was deleted somewhere else meanwhile, so there is nothing to save it on. Copy what you still need before you close this.";
      }
      if ((error as { code?: unknown } | null)?.code === "forbidden") void refresh(item.id);
      return refusalMessage(error, "Could not save it. Check that the vault is unlocked and try again.");
    }
  }

  function openVaultSettings() {
    try { mini.ui.openView({ app: "core", view: "settings", params: { section: "vault" } }); } catch { setMessage("Could not open Settings from here. Open Settings › Privacy and security › Vault."); }
  }
  const showDetail = (item: Item | null) => {
    if (changeStays() || (!item && backToTidy())) return;
    // From a login to its kept copy: still on the way that began in Tidy up.
    if (fromTidy.current !== undefined) fromTidy.current = fromTidy.current === selectedDetail.current?.id ? item?.id : undefined;
    setDetail(item);
  };
  /** Closing what a press in Tidy up opened. False when this item was opened from the list. */
  function backToTidy(): boolean {
    const back = fromTidy.current !== undefined && fromTidy.current === selectedDetail.current?.id;
    fromTidy.current = undefined;
    if (back) { setDetail(null); setPanel("tidy"); }
    return back;
  }
  function tidyPress(row: TidyRow) {
    const item = row.items[0];
    if (!item) return;
    setPanel(null);
    if (row.press === "change") startChange(item, false); else if (row.press === "edit") startEdit(item); else setDetail(item);
    fromTidy.current = item.id;
  }
  function leaveRow(row: TidyRow) {
    setTidyPlace(place => ({ ...place, left: new Set([...place.left, row.key]) }));
    // The line above the list is about the same copies, so it is answered too.
    if (row.kind === "kept") setQuietCopies(quiet => new Set([...quiet, ...row.items.flatMap(item => isKept(item) ? [item] : keptFor(item, vault.items)).map(copy => copy.id)]));
  }

  /** Hands the site's address to the Browser, or to the app the person picks. Only the address: never the username or the item. */
  async function openSite(url: string) {
    const result = await Promise.resolve().then(() => mini.intents.send({ intent: "open.url", data: { url } })).catch(() => null);
    if (!result || (!result.ok && result.status === "error")) setMessage("Could not open the site from here. Copy its address into your browser.");
  }

  /** To the site of a login, or only to the side: from the main area Vault opens beside it first, on this login. */
  function openBeside(item: Item, url: string | null) {
    if (item.kind === "login" && inMainArea()) mini.ui.openView({ view: "main", slot: "sidebar-panel", params: { ...besideParams(item.id) } });
    if (url) void openSite(url);
  }
  async function copyFromLogin(item: Item, text: string): Promise<boolean> {
    const ok = await copyAndReport(text);
    if (ok && inMainArea() && selectedDetail.current?.id === item.id) setCopiedFrom(item.id);
    return ok;
  }

  async function saveItem(e: Event) {
    e.preventDefault();
    if (savePending.current) return;
    if (vault.status !== "unlocked") { setFormError("Your vault is not open here, so this is not saved. What you typed stays: open the vault, then save again."); return; }
    savePending.current = true;
    const typed = currentForm.current;
    const site = newKind === "login" ? typedSite(typed.site) : "";
    if (site === null) { savePending.current = false; setSiteError(true); focusOn(".site-field input"); return; }
    // Read here first, as when a code is added by itself: it says in words what is wrong with it, and nothing has left the form yet.
    const setup = newKind === "login" && typed.totpSecret.trim() ? readSetup(typed.totpSecret) : undefined;
    if (setup && !setup.ok) { savePending.current = false; setFormError(`2FA setup key: ${setup.why}`); focusOn(".setup-key input"); return; }
    const ready = newKind === "note" ? noteForm(noteStart) : undefined;
    const missing = ready && missingField(ready, typed.fields);
    if (ready && missing) { savePending.current = false; setFormError(`Fill in “${missing.label}” first.`); focusOn(`#vault-note-${ready.id}-${missing.id}`); return; }
    const payload = newKind === "login"
      ? { kind: "login" as const, name: typed.name.trim() || loginName(site, typed.username, vault.items), site, username: typed.username, password: typed.password, ...(setup?.ok ? { totpSecret: setup.setup.secret } : {}), ...(typed.notes ? { notes: typed.notes } : {}) }
      : newKind === "api_key"
        ? { kind: "api_key" as const, name: typed.name, provider: typed.provider, key: typed.key }
        : ready ? { kind: "note" as const, name: typed.name.trim() || suggestedName(ready, typed.fields, vault.items), text: noteText(ready, typed.fields, typed.text) }
        : { kind: "note" as const, name: typed.name, text: typed.text };
    setForm(blankForm()); setFormError(""); setSaving(true);
    try {
      const created = await waitingOn(mini.vault.create(payload));
      tellOthers();
      if (payload.kind === "login") {
        notePasswords([{ id: created.id, password: payload.password }]);
        if (payload.password === generatedStore.secret) generatedStore.renew?.();
      }
      justSaved.current = true;
      setFormOpen(false); setMessage("");
      // Shown from the answer: reading the vault again could make Mini ask a second time before the new item is seen.
      const [item] = appItems([{ ...created, kind: created.kind ?? payload.kind, name: created.name ?? payload.name }]) as [Item];
      if (statusNow.current === "unlocked") {
        request.current++;
        reuse.current?.settle([item]);
        setVault(current => current.status === "unlocked" ? { ...current, items: byName([...current.items.filter(i => i.id !== item.id), item]) } : current);
        setDetail(item);
      } else await refresh(item.id);
      // Saved while the list showed something else: what was just made is not left out of sight.
      if (!filterItems([item], query, filter).length) { setQuery(""); setFilter("all"); }
      setWantedTag("");
      // The button was not there before a first item, so the keyboard waits for the list.
      setSavedCount(n => n + 1);
      setSaid(`${payload.name} saved.`);
    } catch (error) {
      // Typed values leave the form while the save is pending; a refused save gives them back so nothing is retyped.
      setForm(typed);
      const locked = (error as { code?: unknown } | null)?.code === "forbidden";
      setFormError(locked ? "This is not saved yet: the vault was locked. Save it again." : refusalMessage(error, error instanceof Error ? error.message : "Could not save this item."));
      // Locked meanwhile, most likely: then the page says so, and the form waits out of sight.
      if (locked) void refresh();
    } finally { savePending.current = false; setSaving(false); }
  }

  function removeItem(review: { id: string }) {
    const { id } = review;
    const reviewed = selectedDetail.current;
    if (reviewedDelete.current !== review || reviewed?.id !== id || leaving.has(id)) return;
    if (!backToTidy()) setDetail(null);
    holdItems([reviewed]);
  }
  /** "Mail", or "3 items": what a delete is about. */
  const naming = (some: readonly Item[]) => some.length === 1 ? some[0]?.name ?? "" : howMany(some.length);
  function holdItems(all: Item[]) {
    const some = all.filter(item => !leaving.has(item.id));
    if (!some.length) return;
    setMessage(""); setUndoable(undefined);
    setLeaving(ids => new Set([...ids, ...some.map(item => item.id)]));
    held.hold(some);
    setSaid(`${naming(some)} ${some.length === 1 ? "is" : "are"} about to be deleted. Choose Undo to keep ${some.length === 1 ? "it" : "them"}.`);
  }

  /**
   * Mini changes several items together: all of them or none. One that was deleted somewhere else meanwhile, in Settings or another view of
   * Vault, does not keep the others back. `rest`: the ones that were there, perhaps none.
   */
  async function onThoseHere<T>(ids: string[], work: (ids: string[]) => Promise<T>): Promise<{ rest: string[]; answer?: T }> {
    try { return { rest: ids, answer: await waitingOn(work(ids)) }; } catch (error) {
      if ((error as { code?: unknown } | null)?.code !== "not_found") throw error;
      const now = await waitingOn(mini.vault.listStatus());
      const rest = ids.filter(id => now.items.some(item => item.id === id));
      if (now.locked || rest.length === ids.length) throw error;
      return rest.length ? { rest, answer: await waitingOn(work(rest)) } : { rest };
    }
  }
  async function deleteNow(some: Item[]) {
    const ids = some.map(item => item.id), name = naming(some), one = some.length === 1;
    try {
      const { rest } = await onThoseHere<unknown>(ids, some => some.length === 1 ? mini.vault.delete(some[0] ?? "") : mini.vault.deleteMany(some));
      for (const id of ids) { reuse.current?.forget(id); forgetItem(id); gone.add(id); }
      tellOthers();
      setSaid(!rest.length ? `${name} ${one ? "was" : "were"} deleted already.` : keeps ? `${name} ${one ? "is" : "are"} in Recently deleted.` : `${name} deleted.`);
    } catch (error) {
      setMessage(`${name} ${one ? "is" : "are"} still in your vault. ${refusalMessage(error, `Could not delete ${one ? "it" : "them"}. Check that the vault is unlocked and try again.`)}`);
      for (const id of ids) stays(id);
    }
  }
  // An id that is gone stays marked: a reading of the vault that began before the delete cannot bring it back on screen. One that
  // began after it can: the item was brought back from Recently deleted, here or in Settings.
  function stays(id: string) { setLeaving(ids => { const rest = new Set(ids); rest.delete(id); return rest; }); }

  const deleteLatest = useRef(deleteNow);
  deleteLatest.current = deleteNow;
  const [waitingItems, setWaitingItems] = useState<Item[]>();
  const held = useRef(heldDelete<Item[]>(some => void deleteLatest.current(some), setWaitingItems)).current;
  function undoDelete() {
    const some = held.undo();
    if (!some) return undoOrder();
    for (const item of some) stays(item.id);
    if (some.length > 1) setPicked(new Set(some.map(item => item.id)));
    else if (panel !== "tidy" && some[0]) setDetail(some[0]);
    setSaid(`${naming(some)} ${some.length === 1 ? "was" : "were"} kept.`);
    // The line goes away with its button: on to the item that is back.
    setTimeout(() => { if (focusFell()) focusOn(...(panel === "tidy" ? tidyStops : ['.item[aria-current="true"]', ".detail button"])); }, 0);
    return true;
  }
  const undoLatest = useRef(undoDelete);
  undoLatest.current = undoDelete;

  // Favourites and tags. Mini answers with the items as they are now, so the list is not read again.
  /** What was just done to several items, and the steps that take it back. */
  const [undoable, setUndoable] = useState<{ text: string; steps: OrderStep[] }>();
  const undoRest = useRef(false);
  useEffect(() => {
    if (!undoable) return;
    const timer = setInterval(() => { if (!undoRest.current) setUndoable(undefined); }, UNDO_MS);
    return () => clearInterval(timer);
  }, [undoable]);
  async function organise(steps: OrderStep[], said: string): Promise<boolean> {
    const wanted = new Set(steps.flatMap(([ids]) => ids)), missing = new Set<string>();
    try {
      for (const [ids, change] of steps) {
        const { rest, answer } = await onThoseHere(ids, some => mini.vault.organise(some, change));
        for (const id of ids) if (!rest.includes(id)) missing.add(id);
        const now = new Map(appItems(answer?.items ?? []).map(item => [item.id, item]));
        // A reading that began before this would bring the old state back.
        request.current++;
        setVault(current => current.status === "unlocked" ? { ...current, items: current.items.map(item => now.get(item.id) ?? item) } : current);
        const open = selectedDetail.current && now.get(selectedDetail.current.id);
        if (open) { selectedDetail.current = open; paintDetail(open); }
      }
      tellOthers();
      if (missing.size) void refresh();
      if (missing.size === wanted.size && wanted.size) { setMessage(`Nothing was changed: ${wanted.size === 1 ? "the item was" : "the items were"} deleted somewhere else.`); return false; }
      setMessage(""); setSaid(said);
      return true;
    } catch (error) {
      setMessage(refusalMessage(error, error instanceof Error && /at most/.test(error.message) ? "An item can have 20 tags at most. Nothing was changed." : "Could not change it. Check that the vault is unlocked and try again."));
      if (steps.length > 1) void refresh();
      return false;
    }
  }
  const toggleFavourite = (item: Item) => void organise([[[item.id], { favourite: !item.favourite }]], item.favourite ? `${item.name} is no favourite any more.` : `${item.name} is a favourite.`);
  /** On every selected item, with a way back. */
  async function organisePicked(change: OrderChange) {
    const some = pickedItems, steps = undoOf(some, change), name = change.addTags?.[0] ?? change.removeTags?.[0];
    if (!steps.length) return;
    const what = change.favourite !== undefined ? `${howMany(some.length)} ${change.favourite ? "added to" : "taken off"} favourites` : change.addTags ? `“${name}” added to ${howMany(some.length)}` : `“${name}” taken off ${howMany(some.length)}`;
    if (await organise([[some.map(item => item.id), change]], `${what}.`)) setUndoable({ text: what, steps });
  }
  function undoOrder(): boolean {
    if (!undoable) return false;
    setUndoable(undefined);
    void organise(undoable.steps, "Undone.").then(() => setTimeout(() => { if (focusFell()) focusOn(".pick-tag", ".tag-row .btn", '[data-flip-key] .item[tabindex="0"]'); }, 0));
    return true;
  }
  async function renameTag(from: string, to: string | null): Promise<boolean> {
    const had = own.filter(item => hasTag(item, from));
    const steps: OrderStep[] = [...(to !== null && !sameTag(from, to) ? undoOf(had, { addTags: [to] }) : []), ...(had.length ? [[had.map(item => item.id), { addTags: [from] }] as OrderStep] : [])];
    try {
      await waitingOn(mini.vault.renameTag(from, to));
      tellOthers();
      if (tag && sameTag(tag, from)) setWantedTag(to ?? "");
      const what = to === null ? `The tag “${from}” is gone` : `“${from}” is now “${to}”`;
      await refresh();
      setMessage(""); setSaid(`${what}.`);
      // Another way to write the same name has no way back but writing it again.
      setUndoable(to !== null && sameTag(from, to) ? undefined : { text: what, steps });
      return true;
    } catch (error) {
      setMessage(refusalMessage(error, "Could not change the tag. Check that the vault is unlocked and try again."));
      return false;
    }
  }
  function showTag(name: string) { setPanel(null); setWantedTag(name); setQuery(""); setFilter("all"); setDetail(null); }

  // Several at once: with Ctrl or Command and a click, Shift for all between, Shift and the arrows, or "Select items" in the menu.
  const [picked, setPicked] = useState<ReadonlySet<string>>(new Set());
  const [pickMode, setPickMode] = useState(false);
  const [pickAsk, setPickAsk] = useState<PickAsk>(null);
  const pickFrom = useRef<string>();
  // Only what the list shows counts: nothing out of sight is changed or deleted.
  const pickedItems = useMemo(() => picked.size ? items.filter(item => picked.has(item.id)) : [], [items, picked]);
  const picking = vault.status === "unlocked" && !panel && !formOpen && (pickMode || pickedItems.length > 0);
  const stopPicking = () => { setPicked(new Set()); setPickMode(false); setPickAsk(null); pickFrom.current = undefined; };
  function donePicking() { stopPicking(); setSaid("Nothing is selected."); setTimeout(() => { if (focusFell()) focusOn('[data-flip-key] .item[tabindex="0"]'); }, 0); }
  /** False when a password change in progress asks to be finished first. */
  function startPicking(): boolean { if (!picking) { if (changeStays()) return false; fromTidy.current = undefined; if (selectedDetail.current) { pickFrom.current ??= selectedDetail.current.id; setDetail(null); } } return true; }
  const pickSaid = (n: number) => setSaid(`${n} selected.`);
  function pickOne(id: string) {
    if (!startPicking()) return;
    const next = new Set(pickedItems.map(item => item.id));
    if (!next.delete(id)) next.add(id);
    pickFrom.current = id; setPickAsk(null); setPicked(next); pickSaid(next.size);
  }
  /** From the last one pressed to this one, as a list in a file window does. */
  function pickTo(id: string) {
    if (!startPicking()) return;
    const next = between(items.map(item => item.id), pickFrom.current, id);
    pickFrom.current ??= id; setPickAsk(null); setPicked(new Set(next)); pickSaid(next.length);
  }
  const pickAll = () => { if (!startPicking()) return; setPickAsk(null); setPicked(new Set(items.map(item => item.id))); pickSaid(items.length); };
  function deletePicked() { const some = pickedItems; stopPicking(); holdItems(some); }

  /** The form starts as the kind the list is showing, with what was looked for and not found. */
  function startCreate(start: Start = {}) { if (changeStays()) return; fromTidy.current = undefined; begun.current = start; setForm({ ...blankForm(), ...start }); setFormError(""); setPasswordTyped(false); setDetailsOpen(!!start.name); setNewKind(filter === "note" || filter === "api_key" ? filter : "login"); setNoteStart("blank"); setPanel(null); stopPicking(); setDetail(null); setSiteError(false); setFormOpen(true); }
  /** False when a password change in progress asks to be finished first. */
  function openPanel(next: "import" | "export" | "tidy" | "bin" | "tags" | "codes"): boolean { if (changeStays() || formStays(() => { closeForm(); openPanel(next); })) return false; fromTidy.current = undefined; closeForm(); stopPicking(); setDetail(null); setPanel(next); return true; }
  function closePanel() { setPanel(null); setBrought(null); }
  /** Something is typed in the new item form, or an import runs: neither is thrown away for a file or a link. */
  const atWork = () => importing.current || savePending.current || typedIn(currentForm.current);
  const arrive = useRef({ file: (_: File): unknown => undefined, startWith: (_: unknown) => {} });
  arrive.current = {
    file: file => {
      if (atWork()) return importing.current ? "Vault is still adding the last file. Try again when it is done." : "Save or close the new item you are writing in Vault first.";
      if (!openPanel("import")) return "Finish the password change in Vault first.";
      setBrought(file);
    },
    // `{ startWith: "import" }` opens the import, "health" the password health. Twice is the same as once: an import that is open stays as it is.
    startWith: params => {
      const wish = (params as { startWith?: unknown } | null | undefined)?.startWith, to = wish === "import" ? "import" : wish === "health" ? "tidy" : null;
      if (to && panel !== to && !atWork()) openPanel(to);
    },
  };
  useEffect(() => onBroughtFile(mini, file => arrive.current.file(file)), []);
  // What an import saved: fingerprint the passwords, read the list again, and answer how many of them are reused.
  async function imported(saved: { id: string; password: string }[]): Promise<number> {
    notePasswords(saved);
    tellOthers();
    await refresh();
    const groups = reuse.current?.groups(saved.map(s => s.id));
    return groups ? saved.filter(s => groups.has(s.id)).length : 0;
  }
  /** The way back from the last import (importUndo.ts). Only ids and times are kept; storage that refuses costs only the later take-back. */
  const importUndo: ImportUndo = {
    load: async () => { try { return readLastImport(await mini.kv.get(LAST_IMPORT_KEY)); } catch { return null; } },
    save: async last => { try { await (last ? mini.kv.set(LAST_IMPORT_KEY, last) : mini.kv.delete(LAST_IMPORT_KEY)); } catch { /* see above */ } },
    items: async () => {
      const now = await waitingOn(mini.vault.listStatus());
      if (now.locked) throw new Error("The vault is locked.");
      return appItems(now.items);
    },
    remove: id => waitingOn(mini.vault.delete(id, { forever: true })),
    removed: async ids => { for (const id of ids) reuse.current?.forget(id); tellOthers(); await refresh(); },
  };
  function closeForm() { setFormOpen(false); setForm(blankForm()); setAsked(null); }
  /** True when the new item form holds something typed: it stays, and asks before it goes on to `then`. */
  function formStays(then: () => void): boolean {
    if (!typedIn(currentForm.current)) return false;
    setAsked({ by: "press", then });
    // The question opens on its safe answer, once the More menu has closed and handed focus back.
    // Its ring shows after a press too: it says which answer Enter gives.
    setTimeout(() => library.current?.querySelector<HTMLElement>(".keep-writing")?.focus(BY_KEY), 0);
    return true;
  }
  /** From the new item form to the login that is there already. Its site and username are all that was typed: no question then. */
  function showSame() {
    if (!same) return;
    const item = same, go = () => { justSaved.current = true; closeForm(); showDetail(item); setTimeout(() => { if (focusFell()) focusOn('.item[aria-current="true"]', ".detail-close button"); }, 0); };
    const { site: _site, username: _username, ...rest } = currentForm.current;
    if (!holdsTyped({ ...blankForm(), ...rest }) || !formStays(go)) go();
  }
  function keepWriting() { setAsked(null); focusOn(".create-card form input, .create-card form textarea"); }
  /** In a box of several lines Enter starts a new one, so the platform's own send key saves. */
  function onFormKey(e: KeyboardEvent) {
    if (e.key !== "Enter" || !modPressed(e) || e.shiftKey || e.altKey || e.repeat || e.isComposing || (e.target as Element).tagName !== "TEXTAREA") return;
    e.preventDefault();
    (e.currentTarget as HTMLFormElement).requestSubmit();
  }
  function onFormEscape(e: KeyboardEvent) {
    // Escape that ends an input method's composition is not a wish to close the form.
    if (e.key !== "Escape" || e.isComposing || e.keyCode === 229) return;
    if (asked?.by === "press") keepWriting();
    else if (!asked && typedIn(currentForm.current)) setAsked({ by: "escape" });
    else closeForm();
  }

  // Keyboard focus. A card that opens takes it; when a card, the details or a question goes away with focus inside, it goes
  // to what the person came from (never to the page, where the next Tab would start from the top).
  const library = useRef<HTMLElement>(null);
  const [stop, setStop] = useState(0); // the row the list's one Tab stop is on
  const tabRow = Math.min(stop, drawnItems.length - 1);
  const focusOn = (...choices: string[]) => {
    for (const choice of choices) {
      const el = library.current?.querySelector<HTMLElement>(choice);
      if (el) { el.focus({ preventScroll: true }); el.scrollIntoView?.({ block: "nearest" }); return; }
    }
  };
  const tidyStops = [".tidy-back", ".tidy-row .btn", ".tidy-card"];
  useEffect(() => { if (panel !== "codes") setCodeDraft(null); }, [panel]);
  useUnsaved((formOpen && typedIn(form)) || codeBegun(codeDraft) || (!!editing && editDirty()));
  const card = formOpen ? "form" : panel;
  const wasCard = useRef(card);
  useEffect(() => {
    const before = wasCard.current;
    wasCard.current = card;
    if (before === card) return;
    const saved = justSaved.current;
    justSaved.current = false;
    if (saved && !card) return;
    // After the More menu has closed and handed focus back.
    const timer = setTimeout(() => {
      if (card) focusOn(...(card === "form" && begun.current.site ? ['.create-card [autocomplete="username"]'] : []), ".create-card form input, .create-card .bring-drop button", ".create-card");
      else if (focusFell()) focusOn(before === "tidy" ? ".detail .btn" : before === "form" ? ".new-item" : '[aria-haspopup="menu"]', '[aria-haspopup="menu"]');
    }, 0);
    return () => clearTimeout(timer);
  }, [card]);
  useEffect(() => { if (savedCount && focusFell()) focusOn(".new-item", '[aria-haspopup="menu"]'); }, [savedCount]);
  const detailId = detail?.id;
  const wasDetail = useRef(detailId);
  const wasAway = useRef(false);
  useLayoutEffect(() => {
    const before = wasDetail.current;
    wasDetail.current = detailId;
    const list = listRef.current;
    if (before && !detailId && vault.status === "unlocked") {
      // In a narrow pane the list was away while the item was open: back at the row that was pressed, not at the top. After
      // a delete the top is right: Undo is there.
      if (wasAway.current && !leaving.has(before)) list?.querySelector('.item[tabindex="0"]')?.scrollIntoView?.({ block: "center" });
      if (focusFell()) focusOn('[data-flip-key] .item[tabindex="0"]', ".new-item", '[aria-haspopup="menu"]');
    }
    wasAway.current = !!detailId && !!list && getComputedStyle(list).display === "none";
    if (!before && wasAway.current && (focusFell() || list?.contains(document.activeElement))) focusOn(".detail-close button");
  }, [detailId, vault.status]);
  const isChanging = vault.status === "unlocked" && !!detail && detail.kind === "login" && changing?.login.id === detail.id;
  changeOpen.current = isChanging;
  const wasChanging = useRef(isChanging);
  useLayoutEffect(() => {
    if (wasChanging.current === isChanging) return;
    wasChanging.current = isChanging;
    if (!isChanging && detailId && focusFell()) focusOn(".change-open");
  }, [isChanging, detailId]);
  const isEditing = vault.status === "unlocked" && !!detail && editing?.id === detail.id;
  const wasEditing = useRef(isEditing);
  useLayoutEffect(() => {
    if (wasEditing.current === isEditing) return;
    wasEditing.current = isEditing;
    if (!isEditing && detailId && focusFell()) focusOn(".edit-open");
  }, [isEditing, detailId]);
  const asking = !!deleteReview && deleteReview.id === detailId;
  const wasAsking = useRef(asking);
  useLayoutEffect(() => {
    if (wasAsking.current === asking) return;
    wasAsking.current = asking;
    // The question opens on its safe answer, never on Confirm delete.
    if (detailId && focusFell()) focusOn(asking ? ".delete-area .btn:last-child" : ".delete-area .btn");
  }, [asking, detailId]);
  function onListKey(e: KeyboardEvent) {
    if (e.defaultPrevented || e.isComposing || e.altKey) return;
    const row = e.currentTarget as HTMLElement, here = items[Number(row.dataset.at)];
    if (modPressed(e) && !e.shiftKey && e.key.toLowerCase() === "a") { e.preventDefault(); pickAll(); return; }
    if (e.ctrlKey || e.metaKey) return;
    if (e.shiftKey && e.key === " " && here) { e.preventDefault(); pickOne(here.id); return; }
    if (e.key === "Escape" && picking) { e.preventDefault(); donePicking(); return; }
    if (e.key === "Delete" && pickedItems.length) { e.preventDefault(); setPickAsk("delete"); setTimeout(() => focusOn(".pick-keep"), 0); return; }
    if (e.shiftKey && e.key !== "ArrowDown" && e.key !== "ArrowUp") return;
    const drawn = () => [...(listRef.current?.querySelectorAll<HTMLElement>("[data-flip-key] .item") ?? [])];
    const to = listStep(e.key, drawn().indexOf(row), items.length);
    if (to === null) return;
    e.preventDefault();
    // Shift takes the rows it passes along.
    if (e.shiftKey) { const next = items[to]; if (here && next) { pickFrom.current ??= here.id; pickTo(next.id); } }
    // Past the rows drawn so far (End, or down from the last of them): drawn first, then given the keyboard.
    if (to < drawnItems.length) { drawn()[to]?.focus(BY_KEY); return; }
    rows.ensureShown(to + 1);
    setTimeout(() => drawn()[to]?.focus(BY_KEY), 0);
  }

  /** From the search on to what it found: Down goes to the first item, Enter opens it, Escape empties the box. */
  function onSearchKey(e: KeyboardEvent) {
    if (e.isComposing || e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return;
    if (e.key === "Escape" && query) { e.preventDefault(); e.stopPropagation(); setQuery(""); return; }
    const first = e.key === "ArrowDown" || (e.key === "Enter" && query.trim()) ? listRef.current?.querySelector<HTMLElement>("[data-flip-key] .item") : null;
    if (!first) return;
    e.preventDefault();
    first.focus(BY_KEY);
    if (e.key === "Enter") first.click();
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

  const stateLabel = vault.status === "connecting" ? (waiting ? "Waiting for approval" : "Connecting") : vault.status === "unlocked" ? "Vault unlocked" : vault.status === "locked" ? "Vault locked" : vault.status === "declined" ? "Not allowed in Mini" : vault.status === "lost" ? "Vault not open" : "Running outside Mini";
  const activeTitle = detail ? detail.name : formOpen ? "New item" : panel === "tidy" ? "Password health" : panel === "bin" ? "Recently deleted" : panel === "tags" ? "Tags" : panel === "codes" ? "2FA codes" : tag && filter === "all" ? tag : filters.find(([value]) => value === filter)?.[1] ?? "All";
  useEffect(() => { try { mini.ui?.setTitle?.(activeTitle, "Vault"); } catch { /* not hosted */ } }, [activeTitle]);

  const notice = vault.status === "locked" ? { title: "Your vault is locked", body: `Unlock it in Settings › Privacy and security › Vault, then choose Refresh.${formOpen && typedIn(form) ? " The new item you were writing is still here once you unlock it." : codeBegun(codeDraft) ? " The 2FA code you were adding is still here once you unlock it." : ""}${keptLocked ? ` The new password for ${keptLocked} is not saved on it yet. A copy is in the vault.` : changeNote ? ` ${changeNote}` : ""}` }
    : vault.status === "declined" ? { title: vault.expired ? "Nobody answered in Mini" : "Mini didn't open your vault", body: vault.expired ? "Mini asked before Vault could read your items, and the request timed out." : "You didn't allow Vault to read your items. Try again and choose Allow when Mini asks." }
    : vault.status === "lost" ? { title: vault.why === "missing" ? "Your saved passwords are missing" : "Your saved passwords cannot be read", body: `The file that holds them is ${vault.why === "missing" ? "gone from this computer" : "damaged"}. Open Settings › Privacy and security › Vault to see what you can do, then choose Refresh.` }
    : vault.status === "connecting" && waiting ? { title: "Waiting for your approval in Mini", body: "Mini asks before Vault reads your items. Press Review in the request, then choose Allow once." }
    : vault.status === "connecting" ? { title: "Connecting to Mini", body: "Checking for your saved items…" }
    : { title: "Running outside the vault", body: "Open this app in Mini to browse and manage saved items." };
  const status = <div class="status"><span class={`dot ${vault.status}`} aria-hidden="true" />{stateLabel}</div>;
  // A change left half way, on this or an earlier day: the copy in the vault is how anyone knows of it.
  const copiesHere = detail && vault.status === "unlocked" && !isChanging ? keptFor(detail, vault.items) : [];
  const unfinished = useMemo(() => {
    if (vault.status !== "unlocked" || !vault.items.some(isKept)) return undefined;
    const each = keptForEach(vault.items);
    for (const login of vault.items) {
      const copies = each(login).filter(copy => !quietCopies.has(copy.id) && !changedSince(login, copy));
      if (copies.length) return { login, copies };
    }
  }, [vault, quietCopies]);
  const tidying = panel === "tidy" && vault.status === "unlocked";
  // The same page while the vault is locked or being read, so that nothing jumps when it opens.
  const healthShut = panel === "tidy" && (vault.status === "locked" || vault.status === "connecting");
  const toTidy = useMemo(() => tidying ? tidyGroups(own, reused, tidyPlace.left, undefined, health?.ratings) : [], [tidying, own, reused, tidyPlace.left, health]);
  const fine = useMemo(() => tidying && health ? logins.filter(login => health.ratings.has(login.id) && standing(login, health.ratings.get(login.id), reused.has(login.id)) === "fine") : [], [tidying, health, logins, reused]);
  const binning = panel === "bin" && vault.status === "unlocked";
  const showStrip = vault.status === "unlocked" && logins.length > 0 && !panel && !formOpen && !picking;
  function goToPart(part: "weak" | "shared" | "old" | "fine") {
    if (part === "fine") setTidyPlace(place => ({ ...place, fine: true }));
    const group = () => document.getElementById(part === "fine" ? "vault-fine-btn" : `tidy-group-${PART_OF[part]}`);
    setTimeout(() => { const el = group(); el?.scrollIntoView?.({ block: "start" }); el?.focus({ preventScroll: true }); }, 0);
  }
  /** Whether these logins all have one password. Undefined when Mini did not say. */
  const samePassword = (items: Item[]) => health && items.every(item => health.ratings.has(item.id)) ? items.slice(1).every(item => health.shared.get(items[0]?.id ?? "")?.includes(item.id)) : undefined;
  // One banner at a time: something that just went wrong, else why the vault cannot be read, else a pending approval.
  const banner = message ? <Banner key="message" role="status" onDismiss={() => setMessage("")}>{message}</Banner>
    : healthShut ? null
    : vault.status !== "unlocked" ? <Banner key="state" role="status" icon={vault.status === "locked" ? "lock" : vault.status === "lost" ? "warn" : "shield"} title={notice.title}
      action={vault.status === "declined" ? <Button size="sm" onClick={() => { setVault({ status: "connecting", items: [] }); void refresh(); }}>Try again</Button>
        : vault.status === "locked" || vault.status === "lost" ? <Button size="sm" onClick={() => void refresh()}>Refresh</Button> : undefined}>
      {notice.body}
    </Banner>
    : waiting ? <Banner key="waiting" role="status">Waiting for your approval in Mini. Press Review in the request, then choose Allow once.</Banner>
    : changeNote ? <Banner key="change" role="status" onDismiss={() => setChangeNote("")}>{changeNote}</Banner>
    : unfinished && !isChanging && !tidying && detail?.id !== unfinished.login.id ? <Banner key="kept" role="status" icon="key" onDismiss={() => setQuietCopies(quiet => new Set([...quiet, ...unfinished.copies.map(copy => copy.id)]))}
      action={<Button size="sm" onClick={() => showDetail(unfinished.login)}>Show how</Button>}>
      The new password for {unfinished.login.name} is not saved on it yet. Vault kept a copy.
    </Banner> : null;
  const detailUrl = siteUrl(detail?.site);
  /** Mini keeps deleted items and earlier passwords. One that rates passwords or dates them does. */
  const keepsNow = useRef(false);
  keepsNow.current ||= !!health || vault.items.some(item => item.passwordChangedAt !== undefined);
  const keeps = keepsNow.current;
  const isWeak = (item: Item) => (health?.ratings.get(item.id)?.score ?? 4) < 2;
  const hasItems = vault.status === "unlocked" && own.length > 0;
  const chips = visibleFilters(tagged, filter);
  // Each chip says how many items it would show for the words in the search, so a search shows where its matches are.
  // The most used, and the one the list is narrowed to, by name.
  const menuTags = tags.length <= MENU_TAGS ? tags : [...tags].sort((a, b) => Number(b.name === tag) - Number(a.name === tag) || b.count - a.count).slice(0, MENU_TAGS).sort((a, b) => a.name.localeCompare(b.name));
  const chipCounts = useMemo(() => countFilterChips(tagged, query, chips), [tagged, query, chips.join()]);

  // What a search or filter found, said once the typing rests.
  const found = !hasItems || (!query.trim() && filter === "all" && !tag) ? "" : items.length ? `${items.length} of ${own.length} ${own.length === 1 ? "item" : "items"} shown.` : "No items match.";
  useEffect(() => {
    if (!found) return;
    const timer = setTimeout(() => setSaid(found), 600);
    return () => clearTimeout(timer);
  }, [found]);

  // What a press brings comes in where it stands, and what is under it makes room (motion.ts).
  const bannerRoom = useRoom(banner ? String(banner.key) : ""), heldRoom = useRoom(vault.status !== "unlocked" ? "" : waitingItems ? waitingItems[0]?.id ?? "" : undoable && (picking || panel === "tags" || !panel) ? undoable.text : ""), pickRoom = useRoom(picking ? `pick${pickAsk ?? ""}` : "");
  const panelRoom = useRoom(tidying ? "tidy" : panel === "tidy" ? "" : panel ?? (formOpen ? "form" : ""));
  const copiedRoom = useRoom(detail && copiedFrom === detail.id ? "copied" : "");
  const kindFields = useRef<HTMLFormElement>(null), detailBox = useRef<HTMLElement>(null), deleteBox = useRef<HTMLDivElement>(null);
  useShown(kindFields, newKind);
  useShown(detailBox, detail?.id);
  useShown(deleteBox, asking ? "ask" : "button");

  return <main class={`shell${embedded ? " embedded" : ""}${isChanging ? " changing" : ""}${tidying || healthShut ? " tidying" : ""}${binning ? " binning" : ""}${(panel === "tags" || panel === "codes") && vault.status === "unlocked" ? " binning" : ""}${picking ? " picking" : ""}`}>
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
          <h2 id="library-title">Items {hasItems && chips.length < 2 && <span class="count">{own.length}</span>}</h2>
          <div class="heading-actions">
            {/* Not beside the banner that says the same in full: waiting, locked, not allowed. */}
            {embedded && (vault.status === "unlocked" || message) && status}
            {hasItems && !formOpen && !panel && !isChanging && !picking && <Button kind="primary" icon="plus" class="new-item" onClick={() => startCreate()}>New item</Button>}
            <IconButton icon="more" label="More" haspopup="menu" expanded={!!menuAt} onClick={openMenu} />
          </div>
        </div>
        {menuAt && <Popover x={menuAt.x} y={menuAt.y} width={MENU_WIDTH} label="Vault" onClose={() => setMenuAt(null)}>
          <MenuItem icon="refresh" onClick={() => { setMenuAt(null); void refresh(); }}>Refresh</MenuItem>
          <MenuItem icon="key" check={genOpen} onClick={() => { setMenuAt(null); toggleGenerator(); }}>Password generator</MenuItem>
          {vault.status === "unlocked" && <>
            {own.length > 1 && <>
              <MenuSep />
              {SORTS.map(([value, label]) => <MenuItem key={value} check={sort === value} onClick={() => { setMenuAt(null); chooseSort(value); setSaid(`Sorted by ${label.toLowerCase()}.`); }}>{`Sort: ${label.toLowerCase()}`}</MenuItem>)}
            </>}
            <MenuSep />
            {hasItems && !panel && !formOpen && !picking && <MenuItem icon="check" onClick={() => { setMenuAt(null); if (startPicking()) { setPickMode(true); setSaid("Choose the items to change together."); } }}>Select items</MenuItem>}
            {/* With logins there, the line over the list is the way in. */}
            {hasItems && !showStrip && !picking && panel !== "tidy" && <MenuItem icon="shield" onClick={() => { setMenuAt(null); openPanel("tidy"); }}>Password health</MenuItem>}
            {/* Without a login there is nothing to put a code on. */}
            {logins.length > 0 && panel !== "codes" && <MenuItem icon="clock" onClick={() => { setMenuAt(null); openPanel("codes"); }}>2FA codes</MenuItem>}
            <MenuItem icon="upload" onClick={() => { setMenuAt(null); openPanel("import"); }}>Import…</MenuItem>
            <MenuItem icon="trash" onClick={() => { setMenuAt(null); openPanel("bin"); }}>Recently deleted</MenuItem>
            {hasItems && <MenuItem icon="download" onClick={() => { setMenuAt(null); openPanel("export"); }}>Save a list without passwords…</MenuItem>}
          </>}
        </Popover>}

        <div class="room" ref={bannerRoom}>{banner}</div>

        <div class="room" ref={heldRoom}>{waitingItems && vault.status === "unlocked" ? <fieldset class="held-delete" aria-label={`Deleting ${naming(waitingItems)}`}
          onMouseEnter={() => held.pause(true)} onMouseLeave={() => held.pause(false)} onFocusIn={() => held.pause(true)} onFocusOut={() => held.pause(false)}>
          <span class="held-text"><strong>{naming(waitingItems)}</strong> {waitingItems.length === 1 ? "is" : "are"} about to be deleted</span>
          <Button size="sm" onClick={undoDelete}>Undo</Button>
          <Button size="sm" kind="ghost" onClick={() => { held.now(); setTimeout(() => { if (focusFell()) focusOn(...(panel === "tidy" ? tidyStops : ['[data-flip-key] .item[tabindex="0"]', ".new-item", '[aria-haspopup="menu"]'])); }, 0); }}>Delete now</Button>
        </fieldset> : undoable && vault.status === "unlocked" && <fieldset class="held-delete" aria-label="What just changed"
          onMouseEnter={() => { undoRest.current = true; }} onMouseLeave={() => { undoRest.current = false; }} onFocusIn={() => { undoRest.current = true; }} onFocusOut={() => { undoRest.current = false; }}>
          <span class="held-text">{undoable.text}</span>
          <Button size="sm" onClick={undoOrder}>Undo</Button>
        </fieldset>}</div>

        {showStrip && <HealthStrip state={healthState} onOpen={() => openPanel("tidy")} />}
        {hasItems && <div class="find">
          <label class="search">
            <Icon name="search" size={14} />
            <span class="sr-only">Search vault</span>
            <input ref={searchRef} type="search" autoCapitalize="none" autoCorrect="off" spellcheck={false} placeholder="Search items" value={query} onInput={e => setQuery(e.currentTarget.value)}
              onKeyDown={onSearchKey} />
            {!query && <span class="search-key" aria-hidden="true" title="Press / to search"><Kbd>/</Kbd></span>}
          </label>
          {(chips.length > 1 || tags.length > 0) && <ChipGroup label="Filter vault items">
            {chips.length > 1 && chips.map(value => <Chip key={value} pressed={filter === value} count={chipCounts[value]} onClick={() => setFilter(value)}>{filterLabel[value]}</Chip>)}
            {tags.length > 0 && <span class="tag-filter"><Chip icon="tag" haspopup="menu" expanded={!!tagsAt} pressed={tag ? true : undefined} label={tag ? `Tag: ${tag}. Choose another` : "Tags"} onClick={e => { const rect = (e.currentTarget as HTMLElement).getBoundingClientRect(); setTagsAt(tagsAt ? null : { x: rect.left, y: rect.bottom + 4 }); }}>{tag || "Tags"}</Chip>
            {tag && <IconButton icon="x" size={12} label={`Show items without ${tag} too`} onClick={() => { setWantedTag(""); focusOn(".tag-filter .chip"); }} />}</span>}
          </ChipGroup>}
          {filter === "totp" && coded.length > 0 && !picking && <Button size="sm" kind="ghost" icon="clock" onClick={() => openPanel("codes")}>Show all codes</Button>}
          {tagsAt && <Popover x={tagsAt.x} y={tagsAt.y} width={MENU_WIDTH} label="Tags" onClose={() => setTagsAt(null)}>
            {menuTags.map(({ name, count }) => <MenuItem key={name} check={name === tag} sub={String(count)} onClick={() => { setTagsAt(null); setWantedTag(name === tag ? "" : name); }}><TagDot name={name} />{name}</MenuItem>)}
            <MenuSep />
            <MenuItem icon="edit" onClick={() => { setTagsAt(null); openPanel("tags"); }}>{tags.length > menuTags.length ? `All ${tags.length} tags…` : "Edit tags…"}</MenuItem>
          </Popover>}
        </div>}

        <div class="room" ref={panelRoom}>
        {panel === "import" && <ImportCard items={own} file={vault.status === "unlocked" ? brought : null} waitsFor={brought && vault.status !== "unlocked" ? brought.name : undefined} busyRef={importing} hideSignal={hideSignal} create={item => waitingOn(mini.vault.create(item))} tag={(ids, name) => waitingOn(mini.vault.organise(ids, { addTags: [name] }))} onAdded={imported} undo={importUndo} onClose={closePanel} />}
        {panel === "export" && <ExportCard items={own} onClose={() => setPanel(null)} />}

        {tidying && <Tidy groups={toTidy} place={tidyPlace} onPlace={setTidyPlace} onPress={tidyPress} onLeave={leaveRow} onDelete={item => holdItems([item])} keeps={keeps} openSettings={openVaultSettings} onClose={() => setPanel(null)}
          onlyNews={toTidy.length > 0 ? !stands : logins.length > 0 && !stands} samePassword={samePassword}
          head={logins.length ? <HealthHead state={healthState} gained={stands ? stands.score - (firstScore.current ?? stands.score) : 0} onGo={goToPart} onRetry={readAgain} />
            : <EmptyPanel size="compact" icon="shield" title="No logins to check yet" body="Save a login, or import the ones your browser keeps, and see here how strong each password is." action={{ label: "Import passwords from a browser", icon: "upload", onClick: () => openPanel("import") }} secondary={{ label: "New item", icon: "plus", onClick: () => startCreate() }} />}
          foot={<FineList logins={fine} ratings={health?.ratings ?? new Map()} open={tidyPlace.fine} shown={tidyPlace.more.get("fine") ?? PAGE} onToggle={open => setTidyPlace(place => ({ ...place, fine: open }))}
            onMore={() => setTidyPlace(place => ({ ...place, more: new Map([...place.more, ["fine", (place.more.get("fine") ?? PAGE) + PAGE]]) }))} onShow={item => { setPanel(null); setDetail(item); fromTidy.current = item.id; }} />} />}
        {binning && <Bin waitingOn={waitingOn} onSaid={setSaid} onRestored={() => { tellOthers(); return refresh(); }} onMoved={() => refresh()} onClose={() => setPanel(null)} />}
        {panel === "codes" && vault.status === "unlocked" && <Codes draft={codeDraft} onDraft={setCodeDraft} items={coded} logins={logins} waitingOn={waitingOn} onCopy={copyAndReport} onSaid={setSaid} onOpen={item => { setPanel(null); setDetail(item); }}
          onCreate={start => { startCreate(start); setNewKind("login"); }} onSaved={() => { tellOthers(); return refresh(); }} onClose={() => setPanel(null)} />}
        {panel === "tags" && vault.status === "unlocked" && <Tags tags={tags} onShow={showTag} onRename={renameTag} onClose={() => setPanel(null)} />}
        {healthShut && <section class="create-card transfer-card tidy-card" tabIndex={-1} aria-labelledby="health-shut-title">
          <div class="card-head"><h2 id="health-shut-title">Password health</h2><IconButton icon="x" label="Close password health" onClick={() => setPanel(null)} /></div>
          <HealthShut locked={vault.status === "locked"} title={notice.title} body={vault.status === "locked" ? `${notice.body} The score shows once it is open.` : notice.body} onRefresh={() => void refresh()} openSettings={openVaultSettings} />
        </section>}

        {formOpen && vault.status !== "locked" && <section class="create-card" aria-labelledby="create-title" onKeyDown={onFormEscape} onInput={() => setAsked(null)}>
          <div class="card-head">
            <h2 id="create-title">New item</h2>
            <IconButton icon="x" label="Close new item form" onClick={() => { if (!formStays(closeForm)) closeForm(); }} />
          </div>
          <div class="segments kind-picker" role="group" aria-label="Item type">
            {([["login", "Login"], ["api_key", "API key"], ["note", "Secure note"]] as [NewKind, string][]).map(([kind, label]) => (
              <button type="button" class={newKind === kind ? "active" : ""} aria-pressed={newKind === kind} onClick={() => { setNewKind(kind); setFormError(""); setSiteError(false); }}>{label}</button>
            ))}
          </div>
          <form ref={kindFields} onSubmit={e => void saveItem(e)} onKeyDown={onFormKey}>
            {newKind === "api_key" && <label class="field">Name<input required maxLength={500} value={form.name} onInput={e => setForm(current => ({ ...current, name: e.currentTarget.value }))} placeholder="e.g. Work account" /></label>}
            {newKind === "login" && <>
              <label class="field site-field">Site<input required aria-invalid={siteError} aria-describedby={siteError ? "vault-site-error" : undefined} inputMode="url" autoCapitalize="none" autoCorrect="off" spellcheck={false} value={form.site} onInput={e => { setSiteError(false); setForm(current => ({ ...current, site: e.currentTarget.value })); }} placeholder="e.g. example.com" /></label>
              {siteError && <p id="vault-site-error" class="error" role="alert">Give the site as a web address, such as example.com.</p>}
              <label class="field">Username<input autoComplete="username" autoCapitalize="none" autoCorrect="off" spellcheck={false} value={form.username} onInput={e => setForm(current => ({ ...current, username: e.currentTarget.value }))} /></label>
              <p class="same-note" role="status">{same && <>This login is in Vault already. Saving makes a second one. <button type="button" class="change-link" onClick={showSame}>Show it</button></>}</p>
              <NewPassword value={form.password} describedBy={easy ? "vault-easy" : undefined} hideSignal={hideSignal} fleeting={inMainArea()} onCopy={copyAndReport}
                onLeave={() => afterPress(() => setPasswordTyped(!!currentForm.current.password))} onInput={password => setForm(current => ({ ...current, password }))}
                suggest={<UseGeneratedButton store={generatedStore} onUse={password => setForm(current => ({ ...current, password }))} />} />
              <p id="vault-easy" class="easy-note" role="status">{easy && `Easy to guess: ${easy}. Suggest password makes a strong one.`}</p>
              <Disclosure id="vault-more-details" title="More details" sub="Name, 2FA setup key, notes" open={detailsOpen} onToggle={setDetailsOpen}>
                <label class="field">Name<input maxLength={500} value={form.name} onInput={e => setForm(current => ({ ...current, name: e.currentTarget.value }))} placeholder={loginName(typedSite(form.site) ?? "", form.username, vault.items) || "Taken from the site"} /></label>
                <label class="field setup-key">2FA setup key<input type="password" autoComplete="off" value={form.totpSecret} onInput={e => setForm(current => ({ ...current, totpSecret: e.currentTarget.value }))} placeholder="Setup key (Base32) or otpauth:// link" /><small>The key or link from the site's 2FA setup page.</small></label>
                <label class="field">Notes<textarea value={form.notes} onInput={e => setForm(current => ({ ...current, notes: e.currentTarget.value }))} rows={3} /></label>
              </Disclosure>
            </>}
            {newKind === "api_key" && <>
              <label class="field">Provider<input required value={form.provider} onInput={e => setForm(current => ({ ...current, provider: e.currentTarget.value }))} placeholder="e.g. OpenAI" /></label>
              <label class="field">API key<input required type="password" autoComplete="off" value={form.key} onInput={e => setForm(current => ({ ...current, key: e.currentTarget.value }))} /></label>
            </>}
            {newKind === "note" && <NoteFields form={noteStart} values={form.fields} text={form.text} name={form.name} items={vault.items} hideSignal={hideSignal}
              onForm={next => { setNoteStart(next); setFormError(""); }} onValue={(key, value) => setForm(current => ({ ...current, fields: { ...current.fields, [key]: value } }))}
              onText={text => setForm(current => ({ ...current, text }))} onName={name => setForm(current => ({ ...current, name }))} />}
            {formError && <p class="error" role="alert">{formError}</p>}
            {asked?.by === "escape" && <p class="transfer-note" role="status">Press Esc again to drop what you typed.</p>}
            {asked?.by === "press" && <fieldset class="held-delete form-ask" aria-label="What you typed is not saved">
              <span class="held-text" role="status">What you typed is not saved.</span>
              <Button size="sm" kind="danger" onClick={asked.then}>Discard it</Button>
              <Button size="sm" kind="ghost" class="keep-writing" onClick={keepWriting}>Keep writing</Button>
            </fieldset>}
            <div class="form-actions">
              <Button kind="primary" type="submit" disabled={saving} title={formatShortcut("Mod+Enter")}>{saving ? "Saving…" : "Save item"}</Button>
            </div>
          </form>
        </section>}

        </div>

        <div class="room pick-room" ref={pickRoom}>{picking && <PickBar items={pickedItems} all={tags} total={items.length} keeps={keeps} ask={pickAsk} setAsk={setPickAsk} onChange={change => void organisePicked(change)} onDelete={deletePicked} onAll={pickAll} onClose={donePicking} />}</div>
        <div class={`browse${detail ? " with-detail" : ""}`}>
          {vault.status === "unlocked" && (items.length ? // biome-ignore lint/a11y/noRedundantRoles: WebKit takes the list role off a list drawn without bullets.
          <ul class="item-list" role="list" aria-label="Items" ref={listRef}>
            {drawnItems.map((item, index) => <Fragment key={item.id}>
              {starred > 0 && (index === 0 || index === starred) && <li class="item-group" aria-hidden="true">{index === 0 ? "Favourites" : "Everything else"}</li>}
              <li data-flip-key={item.id} class={`item-row${detail?.id === item.id ? " selected" : ""}${item.favourite ? " starred" : ""}${picked.has(item.id) ? " picked" : ""}`}>
              <button type="button" class="item" data-at={index} aria-current={detail?.id === item.id ? "true" : undefined} aria-pressed={picking ? picked.has(item.id) : undefined} tabIndex={index === tabRow ? 0 : -1} onFocus={() => setStop(index)} onKeyDown={onListKey} onClick={e => {
                setStop(index);
                if (e.shiftKey) { pickTo(item.id); return; }
                if (modPressed(e) || picking) { pickOne(item.id); return; }
                if (changeStays()) return;
                fromTidy.current = undefined; pickFrom.current = item.id; setDetail(item); setSaid(`Showing details of ${item.name}.`);
              }}>
                {picking ? <span class="item-tick" aria-hidden="true"><span><Icon name="check" size={12} /></span></span>
                  : <span class="item-icon mini-tone" data-tone={kindTone(item.kind)}><Icon name={kindIcon(item.kind)} size={16} /></span>}
                <span class="item-text">
                  <strong>{item.name}</strong>{(item.site || item.username) && <span class="sr-only">, {item.kind === "login" && `${kindLabel(item.kind)}, `}</span>}
                  {/* The small picture is not enough to tell a note from a login of the same name. */}
                  <small class={dated ? "dated" : undefined}><span class="item-line">{item.kind !== "login" && <span class="item-kind">{kindLabel(item.kind)}{(item.site || item.username) && " · "}</span>}{itemLine(item)}{named.has(item.id) && ` · ${item.username}`}</span>
                    {dated && item.updatedAt !== undefined && <span class="item-when"> · changed {changedAgo((filter === "old" && passwordAt(item)) || item.updatedAt)}</span>}</small>
                </span>
                {(reused.has(item.id) || item.hasTotp || isWeak(item) || !!item.tags?.length) && <span class="item-marks">
                  {!!item.tags?.length && <RowTags tags={item.tags} />}
                  {isWeak(item) ? <Chip size="sm" tone="danger" icon="warn">Weak password</Chip> : reused.has(item.id) && <Chip size="sm" tone="warn" icon="warn">Reused password</Chip>}
                  {item.hasTotp && <Chip size="sm" icon="clock">2FA</Chip>}
                </span>}
                {item.favourite && <span class="sr-only">, favourite</span>}
                <Icon name="right" size={14} />
              </button>
              <button type="button" class="item-star" aria-pressed={!!item.favourite} aria-label={`Favourite ${item.name}`} title={item.favourite ? "Remove from favourites" : "Add to favourites"} tabIndex={index === tabRow ? 0 : -1} onFocus={() => setStop(index)} onClick={() => toggleFavourite(item)}><Icon name="star" size={15} /></button>
            </li></Fragment>)}
            {rows.hasMore && <li aria-hidden="true"><AutoChunkSentinel onReach={rows.loadMore} /></li>}
          </ul> : (own.length > 0 || (!formOpen && !panel)) && <EmptyPanel size={own.length ? "compact" : undefined} icon={own.length ? "search" : "lock"}
            title={own.length ? noMatchTitle(query, filter === "all" ? (tag ? `Items tagged ${tag}` : "") : filter === "old" ? "Passwords over a year old" : filterLabel[filter]) : "Keep your passwords here"}
            body={own.length ? `${own.length} ${own.length === 1 ? "item is" : "items are"} saved. ${query.trim() ? "Clear the search" : "Show all items"} to see them again.` : "Import the ones your browser keeps, or save one by hand. They are sealed on this computer."}
            action={own.length ? { label: query.trim() ? "Clear search" : "Show all items", icon: query.trim() ? "x" : "list", onClick: () => { setQuery(""); setFilter("all"); setWantedTag(""); searchRef.current?.focus(); } } : { label: "Import passwords from a browser", icon: "upload", onClick: () => openPanel("import") }}
            secondary={!own.length ? { label: "New item", icon: "plus", onClick: () => startCreate() } : missed ? { label: missed.site ? `New login for ${missed.site}` : "New item with this name", icon: "plus", onClick: () => startCreate(missed) } : undefined} />)}

          {detail && <section ref={detailBox} class="detail" aria-label={`Item details: ${detail.name}`} onKeyDown={e => { if (e.key === "Escape" && !e.isComposing) showDetail(null); }}>
            <span class="detail-close"><IconButton icon="x" label="Close item details" onClick={() => showDetail(null)} /></span>
            <div class="detail-head">
              <span class="item-icon mini-tone lg" data-tone={kindTone(detail.kind)} aria-hidden="true"><Icon name={kindIcon(detail.kind)} size={16} /></span>
              <div class="detail-title">
                <h3>{detail.name}</h3>
                <p>{kindLabel(detail.kind)}{justEdited === detail.id && <Chip size="sm" tone="ok" icon="check">Saved</Chip>}{detail.hasTotp && <Chip size="sm" icon="clock">2FA</Chip>}</p>
              </div>
              <span class={`detail-star${detail.favourite ? " star-on" : ""}`}><IconButton icon="star" label="Favourite" title={detail.favourite ? "Remove from favourites" : "Add to favourites"} pressed={!!detail.favourite} color={detail.favourite ? "var(--warn-ink)" : undefined} onClick={() => toggleFavourite(detail)} /></span>
            </div>
            {isChanging && changing ? <ChangePassword key={detail.id} change={changing} target={saveTarget(detail, vault.items)} asideFirst={inMainArea()}
              earlier={keptFor(detail, vault.items).filter(copy => copy.id !== changing.kept?.id)}
              generator={store => <PasswordGenerator id="vault-change-gen" store={store} hideSignal={hideSignal} onMessage={setMessage} onSaid={setSaid} />}
              openPage={url => openForChange(detail, url)} openSettings={openVaultSettings} removeEarlier={removeEarlier} onClose={() => { if (!backToTidy()) setChanging(null); }} />
            : isEditing && editing ? <EditItem key={detail.id} item={detail} items={vault.items} draft={editing.draft} asked={editAsked} onAsked={setEditAsked} hideSignal={hideSignal} fleeting={inMainArea()} onCopy={copyAndReport} openSettings={openVaultSettings}
              onDraft={change => { const now = editNow.current; if (now) { const next = { ...now, draft: change(now.draft) }; editNow.current = next; paintEditing(next); } }}
              suggest={use => <UseGeneratedButton store={generatedStore} onUse={use} />}
              onSave={changes => saveEdit(detail, changes)} onClose={() => { setEditing(null); if (!backToTidy() && !vault.items.some(item => item.id === detail.id)) setDetail(null); }} /> : <>
            {copiesHere.length > 0 && <KeptNote login={detail} copies={copiesHere} openSettings={openVaultSettings} showCopy={showDetail} />}
            {isKept(detail) && <p class="changed-note">The new password from a password change that was not finished. To read it, open Settings › Privacy and security › Vault, find this note under Notes and press Show. Delete it once the login has it, or if you never used it on the site.</p>}
            <dl class="fields">
              {detail.site && <div><dt>{detail.kind === "api_key" ? "Provider" : "Site"}</dt><dd class="mono copyable"><span class="field-text" title={detail.site}>{siteLabel(detail.site)}</span>
                {detailUrl && <IconButton icon="popout" size={13} label={`Open ${siteLabel(detail.site)}`} title={detail.kind === "login" && inMainArea() ? "Open site, with Vault beside it" : "Open site"} onClick={() => openBeside(detail, detailUrl)} />}
              </dd></div>}
              {detail.username && <div><dt>Username</dt><dd class="mono copyable"><span class="field-text">{detail.username}</span>
                <IconSwapButton key={detail.id} icon="copy" activeIcon="check" size={13} label="Copy username" activeLabel="Username copied" kind="ghost" onClick={() => copyFromLogin(detail, detail.username ?? "")} />
              </dd></div>}
              <div>
                <dt>{detail.kind === "api_key" ? "Key" : detail.kind === "note" ? "Note" : "Password"}</dt>
                <dd class="mono masked">
                  <span class="sr-only">Hidden. Stays in the vault; Vault reads only names, sites and short-lived 2FA codes.</span>
                  <span aria-hidden="true">{health?.ratings.has(detail.id) ? "••••••••" : "••••••••••••"}</span>
                  {detail.kind === "login" && <StrengthMark rated={health?.ratings.get(detail.id)} />}
                  <span class="masked-lock" title="Stays in the vault. Vault reads only names, sites and short-lived 2FA codes." aria-hidden="true"><Icon name="lock" size={12} /></span>
                </dd>
              </div>
            </dl>
            <ItemTags key={detail.id} tags={detail.tags ?? []} all={tags} onShow={showTag} onAdd={name => void organise([[[detail.id], { addTags: [name] }]], `Tag ${name} added to ${detail.name}.`)} onRemove={name => void organise([[[detail.id], { removeTags: [name] }]], `Tag ${name} taken off ${detail.name}.`)} />
            {signingIn === detail.id && <p class="beside-note">To sign in with Mini’s Browser, press the username box on the page, then “Use saved login” beside the address. You can also copy the username here.</p>}
            {detail.updatedAt !== undefined && <p class="changed-note" title={new Date(detail.updatedAt).toLocaleDateString(undefined, { dateStyle: "long" })}>Last changed {changedAgo(detail.updatedAt)}
              {detail.kind === "login" && detail.passwordChangedAt !== undefined && changedAgo(detail.passwordChangedAt) !== changedAgo(detail.updatedAt) && `. Password changed ${changedAgo(detail.passwordChangedAt)}`}
              {isOldLogin(detail) && detail.passwordChangedAt === undefined && <small>Any change counts, such as a new name, so the password can be older.</small>}</p>}
            {isWeak(detail) && health && <p class="reuse-note">
              <Icon name="warn" size={13} />
              <span>Easy to guess: {easyToGuess(health.ratings.get(detail.id) ?? { score: 0 })}</span>
            </p>}
            {reused.has(detail.id) && <p class="reuse-note">
              <Icon name="warn" size={13} />
              <span>Uses the same password as {nameList((reused.get(detail.id) ?? []).flatMap(id => own.find(item => item.id === id)?.name ?? []))}. A different password for each site is safer.{!health && <small>Vault compares only passwords added while it is open.</small>}</span>
            </p>}
            <div class="detail-actions">
              {!isKept(detail) && <Button size="sm" icon="edit" class="edit-open" onClick={() => startEdit(detail)}>Edit</Button>}
              {detail.kind === "login" && <Button size="sm" icon="key" class="change-open" onClick={() => startChange(detail, false)}>Change password</Button>}
              <Button size="sm" kind="ghost" icon="eye" title="Opens Settings › Privacy and security › Vault, where what is saved can be seen" onClick={openVaultSettings}>{detail.kind === "note" ? "Read in Settings" : "Show in Settings"}</Button>
            </div>
            {detail.kind === "login" && <History key={detail.id} item={detail} waitingOn={waitingOn} openSettings={openVaultSettings} onChanged={async said => { tellOthers(); await refresh(detail.id); setSaid(said); }} />}
            </>}
            {!isEditing && detail.kind === "login" && detail.hasTotp && <TotpCard key={detail.id} itemId={detail.id} waitingOn={waitingOn} onCopy={text => copyFromLogin(detail, text)} onMessage={setMessage} />}
            <div class="copied" ref={copiedRoom}>{copiedFrom === detail.id && <p class="beside-note" role="status">Copied for as long as Vault is in view. To paste it in Mini, move Vault to the side and copy it there. <button type="button" class="change-link" onClick={() => openBeside(detail, null)}>Move Vault to the side</button></p>}</div>
            {!isChanging && !isEditing && <div ref={deleteBox} class="delete-area">
              {deleteReview?.id === detail.id
                ? <><span>{keeps ? "Delete this item? It stays in Recently deleted for 30 days." : "Delete this item permanently?"}</span><Button size="sm" kind="danger" onClick={() => removeItem(deleteReview)}>Confirm delete</Button><Button size="sm" kind="ghost" onClick={() => setDeleteId("")}>Cancel</Button></>
                : <Button size="sm" kind="ghost" icon="trash" class="danger-text" onClick={() => { setDeleteId(detail.id); setSaid(`Delete ${detail.name}${keeps ? "" : " permanently"}? Choose Confirm delete or Cancel.`); }}>Delete</Button>}
            </div>}
          </section>}
        </div>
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
