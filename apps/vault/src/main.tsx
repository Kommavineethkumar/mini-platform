import "@mini/kit";
import { Icon, IconSwapButton, ProgressRing } from "@mini/kit";
import { mini, type VaultItemMeta } from "@mini/sdk";
import { render } from "preact";
import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import { entropy, filterItems, generatePassphrase, generatePassword, groups, passphraseEntropy, strength, type Filter, type Group, type Item } from "./core";
import "./styles.css";

type VaultState = { status: "connecting" | "unavailable" | "locked"; items: Item[] } | { status: "unlocked"; items: Item[] };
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
const labels: Record<Group, string> = { upper: "A–Z", lower: "a–z", digits: "0–9", symbols: "Symbols" };

export function App() {
  const [vault, setVault] = useState<VaultState>({ status: "connecting", items: [] });
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState<Filter>("all");
  const [mode, setMode] = useState<"password" | "phrase">("password");
  const [length, setLength] = useState(20);
  const [count, setCount] = useState(6);
  const [selected, setSelected] = useState<Group[]>(["lower", "upper", "digits", "symbols"]);
  const [secret, setSecret] = useState("");
  const [visible, setVisible] = useState(false);
  const [message, setMessage] = useState("");
  const [detail, setDetail] = useState<Item | null>(null);
  const [formOpen, setFormOpen] = useState(false);
  const [newKind, setNewKind] = useState<NewKind>("login");
  const [form, setForm] = useState<FormState>(blankForm);
  const [formError, setFormError] = useState("");
  const [saving, setSaving] = useState(false);
  const [deleteId, setDeleteId] = useState("");
  const [liveCode, setLiveCode] = useState<LiveCode | null>(null);
  const [liveCodeItemId, setLiveCodeItemId] = useState("");
  const request = useRef(0);
  const refreshingCode = useRef(false);
  const items = useMemo(() => filterItems(vault.items, query, filter), [vault.items, query, filter]);
  const bits = mode === "password" ? entropy(length, selected.reduce((sum, group) => sum + groups[group].length, 0)) : passphraseEntropy(count);

  async function refresh(selectId?: string) {
    const id = ++request.current;
    try {
      await mini.ready();
      const result = await mini.vault.listStatus();
      if (id === request.current) {
        const next = result.locked ? { status: "locked" as const, items: [] } : { status: "unlocked" as const, items: appItems(result.items) };
        setVault(next);
        if (selectId && !result.locked) setDetail(next.items.find(item => item.id === selectId) ?? null);
      }
    } catch { if (id === request.current) setVault({ status: "unavailable", items: [] }); }
  }

  useEffect(() => {
    let stop = () => {};
    let active = true;
    void mini.ready().then(() => {
      if (active) stop = mini.on("vault.status", () => { setVault({ status: "connecting", items: [] }); setDetail(null); setLiveCode(null); void refresh(); });
    }).catch(() => {});
    void refresh();
    const onVisibility = () => {
      if (document.visibilityState === "hidden") {
        request.current++; setDetail(null); setLiveCode(null); setVault({ status: "connecting", items: [] }); setVisible(false);
      } else void refresh();
    };
    document.addEventListener("visibilitychange", onVisibility);
    return () => { active = false; request.current++; stop(); document.removeEventListener("visibilitychange", onVisibility); };
  }, []);

  useEffect(() => {
    try { setSecret(mode === "password" ? generatePassword(length, selected) : generatePassphrase(count)); setMessage(""); }
    catch { setSecret(""); setMessage("Secure randomness is unavailable in this environment."); }
    setVisible(false);
  }, [mode, length, count, selected]);
  useEffect(() => { if (!visible) return; const timer = setTimeout(() => setVisible(false), 15_000); return () => clearTimeout(timer); }, [visible, secret]);
  useEffect(() => {
    if (!liveCode || !detail || detail.id !== liveCodeItemId || document.visibilityState === "hidden") return;
    let active = true;
    const timer = setInterval(() => {
      if (!active) return;
      const now = Date.now();
      if (now >= liveCode.hideAt) { setLiveCode(null); return; }
      const remaining = Math.max(0, Math.ceil((liveCode.expiresAt - now) / 1000));
      if (remaining <= 0) {
        if (refreshingCode.current) return;
        refreshingCode.current = true;
        void mini.vault.totpCode(detail.id).then(code => {
          if (active) setLiveCode(current => current ? { ...current, code: code.code, period: code.period, secondsRemaining: code.secondsRemaining, expiresAt: Date.now() + code.secondsRemaining * 1000 } : null);
        }).catch(() => { if (active) setLiveCode(null); }).finally(() => { refreshingCode.current = false; });
      } else setLiveCode(current => current ? { ...current, secondsRemaining: remaining } : null);
    }, 1000);
    return () => { active = false; clearInterval(timer); };
  }, [liveCode?.expiresAt, liveCode?.hideAt, liveCodeItemId, detail?.id]);
  async function showCode(id: string) {
    setLiveCode(null); setLiveCodeItemId(id);
    try {
      const code = await mini.vault.totpCode(id);
      setLiveCode({ code: code.code, period: code.period, secondsRemaining: code.secondsRemaining, expiresAt: Date.now() + code.secondsRemaining * 1000, hideAt: Date.now() + code.period * 2000 });
    } catch { setMessage("Could not read a 2FA code. Check that the vault is unlocked and try again."); }
  }

  async function saveItem(e: Event) {
    e.preventDefault();
    if (vault.status !== "unlocked" || saving) return;
    const payload = newKind === "login"
      ? { kind: "login" as const, name: form.name, site: form.site, username: form.username, password: form.password, ...(form.totpSecret ? { totpSecret: form.totpSecret } : {}), ...(form.notes ? { notes: form.notes } : {}) }
      : newKind === "api_key"
        ? { kind: "api_key" as const, name: form.name, provider: form.provider, key: form.key }
        : { kind: "note" as const, name: form.name, text: form.text };
    setForm(blankForm()); setFormError(""); setSaving(true);
    try {
      const created = await mini.vault.create(payload);
      setFormOpen(false); setDetail(null); setMessage("");
      await refresh(created.id);
    } catch (error) {
      setFormError(error instanceof Error ? error.message : "Could not save this item.");
    } finally { setSaving(false); }
  }

  async function removeItem() {
    if (!deleteId) return;
    const id = deleteId;
    try {
      await mini.vault.delete(id);
      setVault(current => current.status === "unlocked" ? { ...current, items: current.items.filter(item => item.id !== id) } : current);
      if (detail?.id === id) { setDetail(null); setLiveCode(null); }
      setDeleteId(""); setMessage("");
    } catch { setMessage("Could not delete this item. Check that the vault is unlocked and try again."); }
  }

  function regenerate() {
    try { setSecret(mode === "password" ? generatePassword(length, selected) : generatePassphrase(count)); setVisible(false); setMessage(""); }
    catch { setSecret(""); setMessage("Secure randomness is unavailable in this environment."); }
  }
  function toggle(group: Group) { setSelected(current => current.includes(group) ? (current.length === 1 ? current : current.filter(g => g !== group)) : [...current, group]); }
  function startCreate() { setForm(blankForm()); setFormError(""); setNewKind("login"); setFormOpen(true); }
  const stateLabel = vault.status === "connecting" ? "Connecting" : vault.status === "unlocked" ? "Vault unlocked" : vault.status === "locked" ? "Vault locked" : "Preview mode";
  const formattedCode = liveCode?.code.length === 8 ? `${liveCode.code.slice(0, 4)} ${liveCode.code.slice(4)}` : liveCode ? `${liveCode.code.slice(0, 3)} ${liveCode.code.slice(3)}` : "";

  return <main class="shell">
    <header class="top"><div class="brand"><span class="brand-icon" aria-hidden="true"><Icon name="lock" size={15} /></span><span>MINI <b>/</b> VAULT</span></div><div class="status"><span class={`dot ${vault.status}`} />{stateLabel}</div></header>
    <div class="intro"><div><p class="eyebrow">YOUR PRIVATE SPACE</p><h1>Keep the important<br /><em>things close.</em></h1><p class="lede">A calmer place for your digital keys, secure notes, passwords, and live 2FA codes.</p></div><div class="intro-mark" aria-hidden="true">✳</div></div>
    <div class="layout"><section class="library" aria-labelledby="library-title"><div class="section-heading"><div><p class="eyebrow">YOUR COLLECTION</p><h2 id="library-title">The vault <span class="count">{vault.status === "unlocked" ? vault.items.length : "—"}</span></h2></div><div class="heading-actions"><button class="text-button" onClick={() => void refresh()}><Icon name="refresh" size={13} /> Refresh</button><button class="primary-button" onClick={startCreate} disabled={vault.status !== "unlocked"}><Icon name="plus" size={14} /> New item</button></div></div>
      {vault.status !== "unlocked" && <div class="notice" role="status"><strong>{vault.status === "locked" ? "Your vault is locked" : vault.status === "connecting" ? "Connecting to Mini" : "Running outside the vault"}</strong><p>{vault.status === "locked" ? "Unlock it in Mini Settings → Vault, then refresh here." : vault.status === "connecting" ? "Checking for your saved items…" : "Open this app in Mini to browse and manage saved items."}</p></div>}
      {message && <div class="notice" role="status">{message}</div>}
      <label class="search"><Icon name="search" size={15} /><span class="sr-only">Search vault</span><input type="search" placeholder="Search your vault" value={query} onInput={e => setQuery(e.currentTarget.value)} /></label>
      <div class="filters" aria-label="Filter vault items">{filters.map(([value, label]) => <button class={filter === value ? "active" : ""} aria-pressed={filter === value} onClick={() => setFilter(value)}>{label}</button>)}</div>
      {vault.status === "unlocked" && (items.length ? <div class="item-list">{items.map(item => <div class={`item-row ${detail?.id === item.id ? "selected" : ""}`}><button class="item" onClick={() => { setDetail(item); setLiveCode(null); setLiveCodeItemId(""); setDeleteId(""); }}><span class="item-icon"><Icon name={item.kind === "login" ? "globe" : item.kind === "api_key" ? "key" : "note"} size={16} /></span><span class="item-text"><strong>{item.name}</strong><small>{item.site || item.username || item.kind.replace("_", " ")}</small></span>{item.hasTotp && <span class="tag">2FA</span>}<Icon name="right" size={13} /></button></div>)}</div> : <div class="empty"><span aria-hidden="true"><Icon name={vault.items.length ? "search" : "lock"} size={22} /></span><strong>{vault.items.length ? "No matches found" : "Your vault is ready for its first item"}</strong><p>{vault.items.length ? "Try another search or filter." : "Add a login, API key, or secure note to get started."}</p>{!vault.items.length && <button class="text-button" onClick={startCreate}><Icon name="plus" size={13} /> Add your first item</button>}</div>)}
      {detail && <section class="detail" aria-label="Item details"><button class="close" aria-label="Close item details" onClick={() => { setDetail(null); setLiveCode(null); setLiveCodeItemId(""); setDeleteId(""); }}>×</button><p class="eyebrow">ITEM DETAILS</p><h3>{detail.name}</h3><p>{detail.site || detail.kind.replace("_", " ")}{detail.username ? ` · ${detail.username}` : ""}</p><p class="metadata-note">Secrets stay protected in the vault. This app only receives metadata and short-lived 2FA codes.</p>
        {detail.kind === "login" && detail.hasTotp && <div class="totp-card"><div class="totp-heading"><div><p class="eyebrow">LIVE VERIFICATION CODE</p><strong>Two-factor authentication</strong></div>{liveCode?.code && liveCodeItemId === detail.id && <ProgressRing done={liveCode.secondsRemaining} total={liveCode.period} size={42} label={`${liveCode.secondsRemaining} seconds remaining`} />}</div>{liveCode?.code && liveCodeItemId === detail.id ? <><div class="totp-code" aria-live="polite">{formattedCode}</div><div class="totp-actions"><span>{liveCode.secondsRemaining}s remaining</span><IconSwapButton icon="copy" activeIcon="check" label="Copy 2FA code" activeLabel="Copied" kind="ghost" onClick={() => navigator.clipboard.writeText(liveCode.code).then(() => { setMessage(""); }).catch(() => false)}>Copy code</IconSwapButton></div></> : <button class="secondary-button" onClick={() => void showCode(detail.id)}>Show 2FA code</button>}</div>}
        <div class="delete-area">{deleteId === detail.id ? <><span>Delete this item permanently?</span><button class="danger-button" onClick={() => void removeItem()}>Confirm delete</button><button class="text-button" onClick={() => setDeleteId("")}>Cancel</button></> : <button class="text-button danger-text" onClick={() => setDeleteId(detail.id)}><Icon name="trash" size={13} /> Delete</button>}</div>
      </section>}
      {formOpen && <section class="create-card" aria-labelledby="create-title"><div class="section-heading"><div><p class="eyebrow">ADD TO YOUR VAULT</p><h2 id="create-title">New item</h2></div><button class="close" aria-label="Close new item form" onClick={() => { setFormOpen(false); setForm(blankForm()); }}>×</button></div><div class="segments kind-picker" role="group" aria-label="Item type">{([["login", "Login"], ["api_key", "API Key"], ["note", "Secure Note"]] as [NewKind, string][]).map(([kind, label]) => <button class={newKind === kind ? "active" : ""} aria-pressed={newKind === kind} onClick={() => { setNewKind(kind); setFormError(""); }}>{label}</button>)}</div>
        <form onSubmit={e => void saveItem(e)}>
          <label class="field">Name<input required maxLength={500} value={form.name} onInput={e => setForm(current => ({ ...current, name: e.currentTarget.value }))} placeholder="e.g. Work account" /></label>
          {newKind === "login" && <><label class="field">Site<input required type="url" value={form.site} onInput={e => setForm(current => ({ ...current, site: e.currentTarget.value }))} placeholder="https://example.com" /></label><label class="field">Username<input autoComplete="username" value={form.username} onInput={e => setForm(current => ({ ...current, username: e.currentTarget.value }))} /></label><label class="field">Password<div class="input-action"><input required type="password" autoComplete="new-password" value={form.password} onInput={e => setForm(current => ({ ...current, password: e.currentTarget.value }))} /><button type="button" class="use-generated" disabled={!secret} onClick={() => setForm(current => ({ ...current, password: secret }))}>Use generated · {strength(bits)}</button></div></label><label class="field">2FA TOTP secret <span class="optional">Optional</span><input type="password" autoComplete="off" value={form.totpSecret} onInput={e => setForm(current => ({ ...current, totpSecret: e.currentTarget.value }))} placeholder="Base32 or otpauth://totp/..." /><small>Paste a Base32 secret or a complete otpauth://totp/ URI.</small></label><label class="field">Notes <span class="optional">Optional</span><textarea value={form.notes} onInput={e => setForm(current => ({ ...current, notes: e.currentTarget.value }))} rows={3} /></label></>}
          {newKind === "api_key" && <><label class="field">Provider<input required value={form.provider} onInput={e => setForm(current => ({ ...current, provider: e.currentTarget.value }))} placeholder="e.g. OpenAI" /></label><label class="field">API key<input required type="password" autoComplete="off" value={form.key} onInput={e => setForm(current => ({ ...current, key: e.currentTarget.value }))} /></label></>}
          {newKind === "note" && <label class="field">Secure note<textarea required value={form.text} onInput={e => setForm(current => ({ ...current, text: e.currentTarget.value }))} rows={5} /></label>}
          {formError && <p class="error" role="alert">{formError}</p>}<div class="form-actions"><button type="button" class="text-button" onClick={() => { setFormOpen(false); setForm(blankForm()); }}>Cancel</button><button class="primary-button" type="submit" disabled={saving}>{saving ? "Saving…" : "Save item"}</button></div>
        </form>
      </section>}
    </section>
    <aside class="studio" aria-labelledby="studio-title"><div class="studio-head"><div><p class="eyebrow">A LITTLE EXTRA SECURITY</p><h2 id="studio-title">Generator studio<span>.</span></h2></div><div class="studio-icon" aria-hidden="true"><Icon name="agent" size={18} /></div></div><p class="studio-copy">Good security starts with a strong secret. Make one that’s yours alone.</p>
      <div class="segments" aria-label="Generator type"><button class={mode === "password" ? "active" : ""} aria-pressed={mode === "password"} onClick={() => setMode("password")}>Password</button><button class={mode === "phrase" ? "active" : ""} aria-pressed={mode === "phrase"} onClick={() => setMode("phrase")}>Passphrase</button></div>
      <div class="generated"><div class="generated-label">YOUR {mode === "password" ? "PASSWORD" : "PASSPHRASE"}<span>GENERATED LOCALLY</span></div><div class="secret"><input aria-label="Generated secret" readOnly value={visible ? secret : "••••••••••••"} /><button onClick={() => setVisible(!visible)} aria-label={visible ? "Hide generated secret" : "Reveal generated secret"}>{visible ? "Hide" : "Show"}</button></div><div class="secret-actions"><button onClick={regenerate}><Icon name="refresh" size={13} /> Generate again</button><IconSwapButton icon="copy" activeIcon="check" label="Copy generated secret" activeLabel="Copied" disabled={!secret} onClick={() => navigator.clipboard.writeText(secret).then(() => true).catch(() => false)}>Copy</IconSwapButton></div></div>
      <div class="control"><label for="length">{mode === "password" ? "Password length" : "Number of words"}</label><output for="length">{mode === "password" ? length : count}</output><input id="length" type="range" min={mode === "password" ? 8 : 3} max={mode === "password" ? 64 : 10} value={mode === "password" ? length : count} onInput={e => mode === "password" ? setLength(Number(e.currentTarget.value)) : setCount(Number(e.currentTarget.value))} /></div>
      {mode === "password" && <fieldset><legend>Include characters</legend><div class="checks">{(Object.keys(groups) as Group[]).map(group => <label><input type="checkbox" checked={selected.includes(group)} disabled={selected.length === 1 && selected.includes(group)} onChange={() => toggle(group)} /><span>{labels[group]}</span></label>)}</div></fieldset>}
      <div class="strength"><div><span>ESTIMATED ENTROPY</span><strong>{bits.toFixed(1)} <small>bits</small></strong></div><span class="strength-badge">{strength(bits)}</span></div><p class="fine">Generated on this device using secure randomness. Revealed values hide after 15 seconds.</p>
    </aside></div><footer>VAULT <span>•</span> A LITTLE MORE PEACE OF MIND</footer>
  </main>;
}

const root = document.getElementById("app");
if (root) render(<App />, root);
