import "@mini/kit";
import { mini } from "@mini/sdk";
import { render } from "preact";
import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import { entropy, filterItems, generatePassphrase, generatePassword, groups, passphraseEntropy, strength, type Filter, type Group, type Item } from "./core";
import "./styles.css";

type VaultState = { status: "connecting" | "unavailable" | "locked"; items: Item[] } | { status: "unlocked"; items: Item[] };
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
  const [copied, setCopied] = useState(false);
  const [message, setMessage] = useState("");
  const [detail, setDetail] = useState<Item | null>(null);
  const request = useRef(0);
  const items = useMemo(() => filterItems(vault.items, query, filter), [vault.items, query, filter]);
  const bits = mode === "password" ? entropy(length, selected.reduce((sum, group) => sum + groups[group].length, 0)) : passphraseEntropy(count);

  async function refresh() {
    const id = ++request.current;
    setDetail(null);
    try {
      await mini.ready();
      const result = await mini.cap<{ items: Item[]; locked: boolean }>("vault", "list", {});
      if (id === request.current) setVault(result.locked ? { status: "locked", items: [] } : { status: "unlocked", items: result.items });
    } catch { if (id === request.current) setVault({ status: "unavailable", items: [] }); }
  }
  useEffect(() => {
    let stop = () => {};
    let active = true;
    void mini.ready().then(() => {
      if (!active) return;
      stop = mini.on("vault.status", () => {
        setVault({ status: "connecting", items: [] }); setDetail(null);
        void refresh();
      });
    }).catch(() => {});
    void refresh();
    const onVisibility = () => {
      if (document.visibilityState === "hidden") {
        request.current++; setDetail(null); setVault({ status: "connecting", items: [] }); setVisible(false);
      } else void refresh();
    };
    document.addEventListener("visibilitychange", onVisibility);
    return () => { active = false; request.current++; stop(); document.removeEventListener("visibilitychange", onVisibility); };
  }, []);
  useEffect(() => {
    try { setSecret(mode === "password" ? generatePassword(length, selected) : generatePassphrase(count)); setMessage(""); }
    catch { setSecret(""); setMessage("Secure randomness is unavailable in this environment."); }
    setVisible(false); setCopied(false);
  }, [mode, length, count, selected]);
  useEffect(() => { if (!visible) return; const timer = setTimeout(() => setVisible(false), 15_000); return () => clearTimeout(timer); }, [visible, secret]);
  useEffect(() => { if (!copied) return; const timer = setTimeout(() => setCopied(false), 2_000); return () => clearTimeout(timer); }, [copied, secret]);
  async function copy() {
    try { await navigator.clipboard.writeText(secret); setCopied(true); setMessage(""); }
    catch { setMessage("Copy was blocked. Reveal and select the value to copy it."); }
  }
  function regenerate() {
    try { setSecret(mode === "password" ? generatePassword(length, selected) : generatePassphrase(count)); setVisible(false); setCopied(false); setMessage(""); }
    catch { setSecret(""); setMessage("Secure randomness is unavailable in this environment."); }
  }
  function toggle(group: Group) {
    setSelected(current => current.includes(group) ? (current.length === 1 ? current : current.filter(g => g !== group)) : [...current, group]);
  }
  return <main class="shell">
    <header class="top"><div class="brand"><span class="brand-icon" aria-hidden="true">◇</span><span>MINI <b>/</b> VAULT</span></div><div class="status"><span class={`dot ${vault.status}`} />{vault.status === "connecting" ? "Connecting" : vault.status === "unlocked" ? "Vault unlocked" : vault.status === "locked" ? "Vault locked" : "Preview mode"}</div></header>
    <div class="intro"><div><p class="eyebrow">YOUR PRIVATE SPACE</p><h1>Keep the important<br /><em>things close.</em></h1><p class="lede">A calmer place for your digital keys. Make something strong, or find what you’ve already saved.</p></div><div class="intro-mark" aria-hidden="true">✳</div></div>
    <div class="layout"><section class="library" aria-labelledby="library-title"><div class="section-heading"><div><p class="eyebrow">YOUR COLLECTION</p><h2 id="library-title">The vault <span class="count">{vault.status === "unlocked" ? vault.items.length : "—"}</span></h2></div><button class="text-button" onClick={() => void refresh()}>↻ &nbsp;Refresh</button></div>
      {vault.status !== "unlocked" && <div class="notice" role="status"><strong>{vault.status === "locked" ? "Your vault is locked" : vault.status === "connecting" ? "Connecting to Mini" : "Running outside the vault"}</strong><p>{vault.status === "locked" ? "Unlock it in Mini Settings → Vault, then refresh here." : vault.status === "connecting" ? "Checking for your saved items…" : "Open this app in Mini to browse your saved items. The generator is ready to use here."}</p></div>}
      <label class="search"><span aria-hidden="true">⌕</span><span class="sr-only">Search vault</span><input type="search" placeholder="Search your vault" value={query} onInput={e => setQuery(e.currentTarget.value)} /></label>
      <div class="filters" aria-label="Filter vault items">{filters.map(([value, label]) => <button class={filter === value ? "active" : ""} aria-pressed={filter === value} onClick={() => setFilter(value)}>{label}</button>)}</div>
      {vault.status === "unlocked" && (items.length ? <div class="item-list">{items.map(item => <button class="item" onClick={() => setDetail(item)}><span class="item-icon">{item.kind === "login" ? "↗" : item.kind === "api_key" ? "⌘" : "≡"}</span><span class="item-text"><strong>{item.name}</strong><small>{item.site || item.username || item.kind.replace("_", " ")}</small></span>{item.hasTotp && <span class="tag">2FA</span>}<span aria-hidden="true">›</span></button>)}</div> : <div class="empty"><span aria-hidden="true">✧</span><strong>{vault.items.length ? "No matches found" : "A little space for peace of mind"}</strong><p>{vault.items.length ? "Try another search or filter." : "Your saved items will appear here."}</p></div>)}
      {detail && <div class="detail"><button class="close" aria-label="Close item details" onClick={() => setDetail(null)}>×</button><p class="eyebrow">ITEM DETAILS</p><h3>{detail.name}</h3><p>{detail.site || "No site"}{detail.username ? ` · ${detail.username}` : ""}</p><p>This app can only access item metadata. Manage saved secrets in Mini Settings → Vault.</p></div>}
      <div class="start"><div class="section-heading"><div><p class="eyebrow">A GOOD PLACE TO START</p><h2>Make it yours.</h2></div></div><p>To add or manage items, open <strong>Mini Settings → Vault</strong>.</p><div class="starter-grid"><div><span>↗</span><strong>Website login</strong><small>Passwords + 2FA</small></div><div><span>⌘</span><strong>API / model key</strong><small>For your tools</small></div><div><span>≡</span><strong>Secure note</strong><small>Recovery & more</small></div></div></div>
    </section>
    <aside class="studio" aria-labelledby="studio-title"><div class="studio-head"><div><p class="eyebrow">A LITTLE EXTRA SECURITY</p><h2 id="studio-title">Generator studio<span>.</span></h2></div><div class="studio-icon" aria-hidden="true">✳</div></div><p class="studio-copy">Good security starts with a strong secret. Make one that’s yours alone.</p>
      <div class="segments" aria-label="Generator type"><button class={mode === "password" ? "active" : ""} aria-pressed={mode === "password"} onClick={() => setMode("password")}>Password</button><button class={mode === "phrase" ? "active" : ""} aria-pressed={mode === "phrase"} onClick={() => setMode("phrase")}>Passphrase</button></div>
      <div class="generated"><div class="generated-label">YOUR {mode === "password" ? "PASSWORD" : "PASSPHRASE"}<span>GENERATED LOCALLY</span></div><div class="secret"><input aria-label="Generated secret" readOnly value={visible ? secret : "••••••••••••"} /><button aria-label={visible ? "Hide generated secret" : "Reveal generated secret"} onClick={() => setVisible(!visible)}>{visible ? "Hide" : "Show"}</button></div><div class="secret-actions"><button onClick={regenerate}>↻ &nbsp; Generate again</button><button class="copy" disabled={!secret} onClick={() => void copy()}>{copied ? "✓  Copied" : "▢  Copy"}</button></div></div>
      <div class="control"><label for="length">{mode === "password" ? "Password length" : "Number of words"}</label><output for="length">{mode === "password" ? length : count}</output><input id="length" type="range" min={mode === "password" ? 8 : 3} max={mode === "password" ? 64 : 10} value={mode === "password" ? length : count} onInput={e => mode === "password" ? setLength(Number(e.currentTarget.value)) : setCount(Number(e.currentTarget.value))} /></div>
      {mode === "password" && <fieldset><legend>Include characters</legend><div class="checks">{(Object.keys(groups) as Group[]).map(group => <label><input type="checkbox" checked={selected.includes(group)} disabled={selected.length === 1 && selected.includes(group)} onChange={() => toggle(group)} /><span>{labels[group]}</span></label>)}</div></fieldset>}
      <div class="strength"><div><span>ESTIMATED ENTROPY</span><strong>{bits.toFixed(1)} <small>bits</small></strong></div><span class="strength-badge">{strength(bits)}</span></div><p class="fine">Generated on this device using secure randomness. Revealed values hide after 15 seconds.</p>{message && <p class="error" role="status">{message}</p>}
    </aside></div><footer>VAULT <span>•</span> A LITTLE MORE PEACE OF MIND</footer>
  </main>;
}

const root = document.getElementById("app");
if (root) render(<App />, root);
