import "@mini/kit";
import { Icon, IconSwapButton, ProgressRing, inShell } from "@mini/kit";
import { mini, type VaultItemMeta } from "@mini/sdk";
import { render } from "preact";
import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import { entropy, filterItems, generatePassphrase, generatePassword, groups, passphraseEntropy, strength, type Filter, type Group, type Item } from "./core";
import { WAIT_HINT_MS, refusalMessage, refusalOf } from "./approval";
import { copyText } from "./clipboard";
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
}));
const filters: [Filter, string][] = [["all", "All"], ["login", "Logins"], ["api_key", "API Keys"], ["note", "Notes"], ["totp", "2FA"]];
const labels: Record<Group, string> = { lower: "a–z", upper: "A–Z", digits: "0–9", symbols: "Symbols" };
const groupOrder: Group[] = ["lower", "upper", "digits", "symbols"];

interface GeneratedStore {
  secret: string;
  rating: string;
  listeners: Set<() => void>;
}

function UseGeneratedButton({ store, onUse }: { store: GeneratedStore; onUse: (secret: string) => void }) {
  const [, bump] = useState(0);
  useEffect(() => {
    const fn = () => bump(n => n + 1);
    store.listeners.add(fn);
    return () => { store.listeners.delete(fn); };
  }, [store]);
  return <button type="button" class="use-generated" disabled={!store.secret} onClick={() => onUse(store.secret)}>Use generated · {store.rating}</button>;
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

  const formattedCode = liveCode?.code.length === 8 ? `${liveCode.code.slice(0, 4)} ${liveCode.code.slice(4)}` : liveCode ? `${liveCode.code.slice(0, 3)} ${liveCode.code.slice(3)}` : "";

  return <div class="totp-card">
    <div class="totp-heading">
      <strong>Two-factor code</strong>
      {liveCode?.code && <ProgressRing done={liveCode.secondsRemaining} total={liveCode.period} size={34} label={`${liveCode.secondsRemaining} seconds remaining`} />}
    </div>
    {liveCode?.code ? <>
      <div class="totp-code" aria-live="polite">{formattedCode}</div>
      <div class="totp-actions">
        <span>{liveCode.secondsRemaining}s remaining</span>
        <IconSwapButton icon="copy" activeIcon="check" label="Copy 2FA code" activeLabel="Copied" kind="ghost" onClick={() => onCopy(liveCode.code)}>Copy code</IconSwapButton>
      </div>
    </> : <button type="button" class="secondary-button" onClick={() => void showCode()}>Show 2FA code</button>}
  </div>;
}

function PasswordGenerator({ store, hideSignal, onCopy, onMessage }: {
  store: GeneratedStore;
  hideSignal: number;
  onCopy: (text: string) => Promise<boolean>;
  onMessage: (text: string) => void;
}) {
  const [mode, setMode] = useState<"password" | "phrase">("password");
  const [length, setLength] = useState(20);
  const [count, setCount] = useState(6);
  const [selected, setSelected] = useState<Group[]>(["lower", "upper", "digits", "symbols"]);
  const [secret, setSecret] = useState("");
  const [visible, setVisible] = useState(false);
  const hadError = useRef(false);

  const bits = mode === "password" ? entropy(length, selected.reduce((sum, group) => sum + groups[group].length, 0)) : passphraseEntropy(count);
  const rating = strength(bits);

  const publish = (nextSecret: string, nextRating: string) => {
    store.secret = nextSecret;
    store.rating = nextRating;
    for (const fn of store.listeners) fn();
  };

  useEffect(() => {
    try {
      const next = mode === "password" ? generatePassword(length, selected) : generatePassphrase(count);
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
  }, [mode, length, count, selected]);

  useEffect(() => {
    if (hideSignal > 0) setVisible(false);
  }, [hideSignal]);

  useEffect(() => {
    if (!visible) return;
    const timer = setTimeout(() => setVisible(false), 15_000);
    return () => clearTimeout(timer);
  }, [visible, secret]);

  function regenerate() {
    try {
      const next = mode === "password" ? generatePassword(length, selected) : generatePassphrase(count);
      setSecret(next);
      publish(next, rating);
      setVisible(false);
      if (hadError.current) { hadError.current = false; onMessage(""); }
    } catch {
      setSecret("");
      publish("", rating);
      hadError.current = true;
      onMessage("Secure randomness is unavailable in this environment.");
    }
  }

  function toggle(group: Group) {
    setSelected(current => current.includes(group) ? (current.length === 1 ? current : current.filter(g => g !== group)) : [...current, group]);
  }

  return <aside class="studio" aria-labelledby="studio-title">
    <div class="studio-head">
      <h2 id="studio-title">Password generator</h2>
      <div class="segments" role="group" aria-label="Generator type">
        <button type="button" class={mode === "password" ? "active" : ""} aria-pressed={mode === "password"} onClick={() => setMode("password")}>Password</button>
        <button type="button" class={mode === "phrase" ? "active" : ""} aria-pressed={mode === "phrase"} onClick={() => setMode("phrase")}>Passphrase</button>
      </div>
    </div>

    <div class="secret-box">
      <input aria-label="Generated secret" readOnly value={visible ? secret : "••••••••••••"} />
      <div class="secret-inline-actions">
        <button type="button" class="inline-btn" onClick={() => setVisible(!visible)} aria-label={visible ? "Hide generated secret" : "Reveal generated secret"}>{visible ? "Hide" : "Show"}</button>
        <button type="button" class="inline-btn" onClick={regenerate} title="Generate again"><Icon name="refresh" size={12} /> Generate again</button>
        <IconSwapButton icon="copy" activeIcon="check" label="Copy generated secret" activeLabel="Copied" kind="ghost" disabled={!secret} onClick={() => onCopy(secret)}>Copy</IconSwapButton>
      </div>
    </div>

    <div class="studio-controls">
      <div class="control">
        <div class="control-head">
          <label for="length">{mode === "password" ? "Password length" : "Words"}</label>
          <output for="length">{mode === "password" ? length : count}</output>
        </div>
        <input id="length" type="range" min={mode === "password" ? 8 : 3} max={mode === "password" ? 64 : 10} value={mode === "password" ? length : count} onInput={e => mode === "password" ? setLength(Number(e.currentTarget.value)) : setCount(Number(e.currentTarget.value))} />
      </div>

      {mode === "password" && <fieldset class="char-sets">
        <legend class="sr-only">Include characters</legend>
        <div class="checks">
          {groupOrder.map(group => <label key={group}>
            <input type="checkbox" checked={selected.includes(group)} disabled={selected.length === 1 && selected.includes(group)} onChange={() => toggle(group)} />
            <span>{labels[group]}</span>
          </label>)}
        </div>
      </fieldset>}

      <div class="strength">
        <span class="mono">{bits.toFixed(1)} bits</span>
        <span class={`strength-badge${rating === "Excellent" || rating === "Strong" ? " ok" : ""}`}>{rating}</span>
      </div>
    </div>
  </aside>;
}

export function App() {
  const embedded = inShell();
  const [vault, setVault] = useState<VaultState>({ status: "connecting", items: [] });
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState<Filter>("all");
  const [message, setMessage] = useState("");
  const [detail, setDetail] = useState<Item | null>(null);
  const [formOpen, setFormOpen] = useState(false);
  const [newKind, setNewKind] = useState<NewKind>("login");
  const [form, setForm] = useState<FormState>(blankForm);
  const [formError, setFormError] = useState("");
  const [saving, setSaving] = useState(false);
  const [deleteId, setDeleteId] = useState("");
  const [hideSignal, setHideSignal] = useState(0);
  const generatedStore = useRef<GeneratedStore>({ secret: "", rating: "", listeners: new Set() }).current;
  const request = useRef(0);
  const items = useMemo(() => filterItems(vault.items, query, filter), [vault.items, query, filter]);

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
    const leave = () => { request.current++; setDetail(null); setVault({ status: "connecting", items: [] }); setHideSignal(n => n + 1); };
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
      ];
    }).catch(() => {});
    if (wasVisible) void refresh();
    const onVisibility = () => { docVisible = document.visibilityState !== "hidden"; syncVisibility(); };
    document.addEventListener("visibilitychange", onVisibility);
    return () => { active = false; request.current++; for (const stop of stops) stop(); document.removeEventListener("visibilitychange", onVisibility); };
  }, []);

  async function copyAndReport(text: string): Promise<boolean> {
    const ok = await copyText(text);
    setMessage(ok ? "" : "Could not copy to the clipboard. Select the text and copy it by hand.");
    return ok;
  }

  async function saveItem(e: Event) {
    e.preventDefault();
    if (vault.status !== "unlocked" || saving) return;
    const payload = newKind === "login"
      ? { kind: "login" as const, name: form.name, site: form.site, username: form.username, password: form.password, ...(form.totpSecret ? { totpSecret: form.totpSecret } : {}), ...(form.notes ? { notes: form.notes } : {}) }
      : newKind === "api_key"
        ? { kind: "api_key" as const, name: form.name, provider: form.provider, key: form.key }
        : { kind: "note" as const, name: form.name, text: form.text };
    const typed = form;
    setForm(blankForm()); setFormError(""); setSaving(true);
    try {
      const created = await waitingOn(mini.vault.create(payload));
      setFormOpen(false); setDetail(null); setMessage("");
      await refresh(created.id);
    } catch (error) {
      // Typed values leave the form while the save is pending; a refused save gives them back so nothing is retyped.
      setForm(typed);
      setFormError(refusalMessage(error, error instanceof Error ? error.message : "Could not save this item."));
    } finally { setSaving(false); }
  }

  async function removeItem() {
    if (!deleteId) return;
    const id = deleteId;
    try {
      await waitingOn(mini.vault.delete(id));
      setVault(current => current.status === "unlocked" ? { ...current, items: current.items.filter(item => item.id !== id) } : current);
      if (detail?.id === id) setDetail(null);
      setDeleteId(""); setMessage("");
    } catch (error) { setMessage(refusalMessage(error, "Could not delete this item. Check that the vault is unlocked and try again.")); }
  }

  function startCreate() { setForm(blankForm()); setFormError(""); setNewKind("login"); setFormOpen(true); }

  const stateLabel = vault.status === "connecting" ? (waiting ? "Waiting for approval" : "Connecting") : vault.status === "unlocked" ? "Vault unlocked" : vault.status === "locked" ? "Vault locked" : vault.status === "declined" ? "Not allowed" : "Preview mode";
  const activeTitle = detail ? detail.name : formOpen ? "New item" : filters.find(([value]) => value === filter)?.[1] ?? "All";
  useEffect(() => { try { mini.ui?.setTitle?.(activeTitle, "Vault"); } catch { /* not hosted */ } }, [activeTitle]);

  const notice = vault.status === "locked" ? { title: "Your vault is locked", body: "Unlock it in Mini Settings → Vault, then refresh here." }
    : vault.status === "declined" ? { title: vault.expired ? "Nobody answered in Mini" : "Mini didn't open your vault", body: vault.expired ? "Mini asked before Vault could read your items, and the request timed out." : "You didn't allow Vault to read your items. Try again and choose Allow when Mini asks." }
    : vault.status === "connecting" && waiting ? { title: "Waiting for your approval in Mini", body: "Mini asks before Vault reads your items. Open Requests in Mini and choose Allow." }
    : vault.status === "connecting" ? { title: "Connecting to Mini", body: "Checking for your saved items…" }
    : { title: "Running outside the vault", body: "Open this app in Mini to browse and manage saved items." };
  const status = <div class="status"><span class={`dot ${vault.status}`} />{stateLabel}</div>;

  return <main class={`shell${embedded ? " embedded" : ""}`}>
    {!embedded && <header class="top">
      <div class="brand">
        <Icon name="lock" size={14} />
        <span>Vault</span>
        <span class="sr-only">VAULT</span>
      </div>
      {status}
    </header>}
    {!embedded && <div class="intro">
      <p class="lede">Logins, API keys, secure notes, and two-factor verification codes.</p>
    </div>}

    <div class="layout">
      <section class="library" aria-labelledby="library-title">
        <div class="section-heading">
          <h2 id="library-title">Items <span class="count">{vault.status === "unlocked" ? vault.items.length : "—"}</span></h2>
          <div class="heading-actions">
            {embedded && status}
            <button type="button" class="ghost-button" onClick={() => void refresh()}><Icon name="refresh" size={13} /> Refresh</button>
            <button type="button" class="primary-button" onClick={startCreate} disabled={vault.status !== "unlocked"}><Icon name="plus" size={13} /> New item</button>
          </div>
        </div>

        {vault.status !== "unlocked" && <div class={`notice state-notice ${vault.status}`} role="status">
          <Icon name={vault.status === "locked" ? "lock" : "shield"} size={18} />
          <div>
            <strong>{notice.title}</strong>
            <p>{notice.body}</p>
            {vault.status === "declined" && <button type="button" class="secondary-button" onClick={() => { setVault({ status: "connecting", items: [] }); void refresh(); }}>Try again</button>}
          </div>
        </div>}

        {waiting && vault.status === "unlocked" && <div class="notice" role="status">Waiting for your approval in Mini. Open Requests in Mini and choose Allow.</div>}
        {message && <div class="notice" role="status">{message}</div>}

        <div class="find">
          <label class="search">
            <Icon name="search" size={14} />
            <span class="sr-only">Search vault</span>
            <input type="search" placeholder="Search items…" value={query} onInput={e => setQuery(e.currentTarget.value)} />
          </label>
          <div class="filters" role="group" aria-label="Filter vault items">
            {filters.map(([value, label]) => <button key={value} type="button" class={`filter-chip${filter === value ? " active" : ""}`} aria-pressed={filter === value} onClick={() => setFilter(value)}>{label}</button>)}
          </div>
        </div>

        {formOpen && <section class="create-card" aria-labelledby="create-title">
          <div class="card-head">
            <h2 id="create-title">New item</h2>
            <button type="button" class="close" aria-label="Close new item form" onClick={() => { setFormOpen(false); setForm(blankForm()); }}>×</button>
          </div>
          <div class="segments kind-picker" role="group" aria-label="Item type">
            {([["login", "Login"], ["api_key", "API Key"], ["note", "Secure Note"]] as [NewKind, string][]).map(([kind, label]) => (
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
              <label class="field">2FA TOTP secret <span class="optional">Optional</span><input type="password" autoComplete="off" value={form.totpSecret} onInput={e => setForm(current => ({ ...current, totpSecret: e.currentTarget.value }))} placeholder="Base32 or otpauth://totp/..." /><small>Paste a Base32 secret or a complete otpauth://totp/ URI.</small></label>
              <label class="field">Notes <span class="optional">Optional</span><textarea value={form.notes} onInput={e => setForm(current => ({ ...current, notes: e.currentTarget.value }))} rows={3} /></label>
            </>}
            {newKind === "api_key" && <>
              <label class="field">Provider<input required value={form.provider} onInput={e => setForm(current => ({ ...current, provider: e.currentTarget.value }))} placeholder="e.g. OpenAI" /></label>
              <label class="field">API key<input required type="password" autoComplete="off" value={form.key} onInput={e => setForm(current => ({ ...current, key: e.currentTarget.value }))} /></label>
            </>}
            {newKind === "note" && <label class="field">Secure note<textarea required value={form.text} onInput={e => setForm(current => ({ ...current, text: e.currentTarget.value }))} rows={4} /></label>}
            {formError && <p class="error" role="alert">{formError}</p>}
            <div class="form-actions">
              <button type="button" class="ghost-button" onClick={() => { setFormOpen(false); setForm(blankForm()); }}>Cancel</button>
              <button class="primary-button" type="submit" disabled={saving}>{saving ? "Saving…" : "Save item"}</button>
            </div>
          </form>
        </section>}

        <div class={`browse${detail ? " with-detail" : ""}`}>
          {vault.status === "unlocked" && (items.length ? <div class="item-list">
            {items.map(item => <div key={item.id} class={`item-row${detail?.id === item.id ? " selected" : ""}`}>
              <button type="button" class="item" onClick={() => { setDetail(item); setDeleteId(""); }}>
                <span class="item-icon"><Icon name={item.kind === "login" ? "globe" : item.kind === "api_key" ? "key" : "note"} size={15} /></span>
                <span class="item-text">
                  <strong>{item.name}</strong>
                  <small>{item.site || item.username || item.kind.replace("_", " ")}</small>
                </span>
                {item.hasTotp && <span class="tag"><Icon name="clock" size={11} />2FA</span>}
                <Icon name="right" size={13} />
              </button>
            </div>)}
          </div> : <div class="empty">
            <span class="empty-icon" aria-hidden="true"><Icon name={vault.items.length ? "search" : "lock"} size={18} /></span>
            <strong>{vault.items.length ? "No matches found" : "Your vault is ready for its first item"}</strong>
            <p>{vault.items.length ? "Try another search or filter." : "Save logins, API keys, and secure notes in your encrypted vault."}</p>
            {!vault.items.length && <button type="button" class="secondary-button" onClick={startCreate}><Icon name="plus" size={13} /> Add first item</button>}
          </div>)}

          {detail && <section class="detail" aria-label="Item details">
            <span class="sr-only">ITEM DETAILS</span>
            <button type="button" class="close" aria-label="Close item details" onClick={() => { setDetail(null); setDeleteId(""); }}>×</button>
            <div class="detail-head">
              <span class="item-icon lg" aria-hidden="true"><Icon name={detail.kind === "login" ? "globe" : detail.kind === "api_key" ? "key" : "note"} size={16} /></span>
              <div class="detail-title">
                <h3>{detail.name}</h3>
                <p>{detail.site || detail.kind.replace("_", " ")}{detail.username ? ` · ${detail.username}` : ""}</p>
              </div>
            </div>
            <dl class="fields">
              {detail.site && <div><dt>Site</dt><dd class="mono">{detail.site}</dd></div>}
              {detail.username && <div><dt>Username</dt><dd class="mono">{detail.username}</dd></div>}
              <div>
                <dt>{detail.kind === "api_key" ? "Key" : detail.kind === "note" ? "Note" : "Password"}</dt>
                <dd class="mono masked">
                  <span class="sr-only">Hidden; stored in the vault</span>
                  <span aria-hidden="true">••••••••••••</span>
                  <span class="lock-pill"><Icon name="lock" size={11} />Protected</span>
                </dd>
              </div>
              <div>
                <dt>Type</dt>
                <dd>{detail.kind === "api_key" ? "API key" : detail.kind === "note" ? "Secure note" : "Login"}{detail.hasTotp && <span class="tag"><Icon name="clock" size={11} />2FA</span>}</dd>
              </div>
            </dl>
            <p class="metadata-note"><Icon name="shield" size={13} /> Secrets stay in the vault; only metadata and short-lived 2FA codes are read here.</p>
            {detail.kind === "login" && detail.hasTotp && <TotpCard key={detail.id} itemId={detail.id} waitingOn={waitingOn} onCopy={copyAndReport} onMessage={setMessage} />}
            <div class="delete-area">
              {deleteId === detail.id
                ? <><span>Delete this item permanently?</span><button type="button" class="danger-button" onClick={() => void removeItem()}>Confirm delete</button><button type="button" class="ghost-button" onClick={() => setDeleteId("")}>Cancel</button></>
                : <button type="button" class="ghost-button danger-text" onClick={() => setDeleteId(detail.id)}><Icon name="trash" size={13} /> Delete</button>}
            </div>
          </section>}
        </div>
      </section>

      <PasswordGenerator store={generatedStore} hideSignal={hideSignal} onCopy={copyAndReport} onMessage={setMessage} />
    </div>
  </main>;
}

const root = document.getElementById("app");
if (root) render(<App />, root);
