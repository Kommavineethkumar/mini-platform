// How a request signs in. A key in Vault is the way that lasts: Mini adds it on the way out and this app never sees it. What
// is typed here instead is kept until Tests closes.
import { Button, Dialog, Empty, ErrorNote, Field, Icon, IconButton, LinkButton, Select, Spinner } from "@mini/kit";
import { useState } from "preact/hooks";
import type { SignIn, SignInAs } from "../core/types";
import { namesIn } from "../core/values";
import type { VaultKey } from "../host";
import { explain } from "../host";

const WAYS: { value: SignInAs; label: string }[] = [{ value: "none", label: "Nothing" }, { value: "bearer", label: "A token" }, { value: "basic", label: "User name and password" }, { value: "header", label: "A key in a header" }, { value: "query", label: "A key in the address" }];

export function SignInPanel({ value, onChange, keys, onKeep }: { value: SignIn; onChange: (s: SignIn) => void; keys: (again?: boolean) => Promise<{ keys: VaultKey[]; locked: boolean }>; onKeep: () => Promise<void> }) {
  const [picking, setPicking] = useState<null | { busy: true } | { keys: VaultKey[]; locked: boolean } | { error: string }>(null), [busy, setBusy] = useState(false), [error, setError] = useState<string | null>(null);
  const set = (patch: Partial<SignIn>) => { const { lost: _lost, ...rest } = value; onChange({ ...rest, ...patch }); };
  const typed = value.secret.trim() !== "" && !namesIn(value.secret).length, secret = value.as === "basic" ? "Password" : value.as === "bearer" ? "Token" : "Key";
  const pick = async (again = false) => { setPicking({ busy: true }); try { setPicking(await keys(again)); } catch (e) { setPicking({ error: explain(e) }); } };
  const keep = async () => { setBusy(true); setError(null); try { await onKeep(); } catch (e) { setError(explain(e)); } finally { setBusy(false); } };
  const fits = picking && "keys" in picking ? picking.keys.filter((k) => value.as !== "basic" || k.kind === "login").sort((a, b) => (a.kind === b.kind ? 0 : (a.kind === "api_key") === (value.as !== "basic") ? -1 : 1)) : [];
  return (
    <div class="ts-sign">
      <Select<SignInAs> label="Sign in with" value={value.as} options={WAYS} width={220} onChange={(as) => set({ as, ...(as === "header" && !value.name ? { name: "X-API-Key" } : as === "query" && (!value.name || value.name === "X-API-Key") ? { name: "api_key" } : {}), ...(as === "none" ? { item: undefined, secret: "", user: "" } : {}) })} />
      {(value.as === "header" || value.as === "query") && <Field label={value.as === "header" ? "Header" : "Name in the address"} value={value.name} width={180} mono onInput={(name) => set({ name })} />}
      {value.as !== "none" && (value.item ? (
        <div class="ts-key">
          <Icon name="key" size={16} />
          <div><strong>{value.item.label}</strong><span>From Vault. Mini adds it as the request leaves; Tests never sees it.</span></div>
          <Button size="sm" onClick={() => void pick()}>Change</Button>
          <IconButton icon="x" label={`Stop using ${value.item.label}`} size={14} onClick={() => set({ item: undefined })} />
        </div>
      ) : (
        <>
          <Button icon="key" onClick={() => void pick()}>Use a key from Vault</Button>
          <div class="ts-or">or type it for now</div>
          {value.as === "basic" && <Field label="User name" value={value.user} width={200} onInput={(user) => set({ user })} />}
          <Field label={secret} type="password" value={value.secret} width={260} placeholder={value.lost ? "Type it again" : ""} onInput={(s) => set({ secret: s })} />
          {typed ? <p class="ts-pair-note"><Icon name="lock" size={12} />Kept only until Tests closes. <LinkButton onClick={keep} disabled={busy}>Keep it in Vault</LinkButton></p>
            : value.lost && <p class="ts-pair-note"><Icon name="lock" size={12} />Passwords and keys are not saved, so this one is empty.</p>}
        </>
      ))}
      <ErrorNote error={error} />
      {picking && (
        <Dialog title="Use a key from Vault" sub="Tests sees only their names. Mini asks you before one is sent to a server." width={420} onClose={() => setPicking(null)} footer={<>{!("busy" in picking) && <Button kind="ghost" onClick={() => void pick(true)}>Look again</Button>}<Button onClick={() => setPicking(null)}>Cancel</Button></>}>
          {"busy" in picking ? <p class="ts-wait"><Spinner size={12} />Mini asks you first. Allow it to see your keys here by name.</p> : "error" in picking ? <ErrorNote error={picking.error} />
            : fits.length ? <ul class="ts-keys">{fits.map((k) => <li key={k.id}><button type="button" onClick={() => { setPicking(null); set({ item: { id: k.id, label: k.label }, secret: "", user: "" }); }}><Icon name={k.kind === "login" ? "user" : "key"} size={15} /><span><strong>{k.label}</strong>{k.sub && <span>{k.sub}</span>}</span></button></li>)}</ul>
            : <Empty icon="key" title={picking.locked ? "Vault is locked" : value.as === "basic" ? "No logins in Vault yet" : "No keys in Vault yet"} sub={picking.locked ? "Unlock it in the Vault app, then try again." : "Type the key here, then press Keep it in Vault."} />}
        </Dialog>
      )}
    </div>
  );
}
