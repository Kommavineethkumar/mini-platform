// Signing in to a service on its own page: first where and what it asks for, then its page in the person's browser, then back.
// Mini never sees the password, and the keys go from the service to the Vault without passing this window.
import { useEffect, useRef, useState } from "preact/hooks";
import { Button, Dialog, ErrorNote, Field, Pill } from "@mini/kit";
import { api, HostError } from "../../api/client";
import { humanError } from "../common/errors";
import { Loading } from "../common/ui";
import { accessWords, sameSite } from "./mcpAccess";
import type { McpSignIn } from "./mcpServersModel";

const detailOf = (e: unknown): { reason?: string; back?: string; host?: string; id?: string | null } => (e instanceof HostError && e.detail && typeof e.detail === "object" ? e.detail as object : {});
/** Why the host said no, in its own short code. */
export const reasonOf = (e: unknown): string | undefined => detailOf(e).reason;

const POLL_MS = 1500;

export function McpSignInDialog({ name, onClose, onDone, onOpenVault }: { name: string; onClose: () => void; onDone: () => void; onOpenVault: () => void }) {
  const [ready, setReady] = useState<McpSignIn>();
  const [opened, setOpened] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>();
  const [app, setApp] = useState<{ back: string; host: string }>();
  const [id, setId] = useState(""), [secret, setSecret] = useState(""), [address, setAddress] = useState("");
  const gone = useRef(false);

  const begin = async (known?: { clientId: string; clientSecret?: string; for: string }) => {
    setBusy(true); setError(undefined); setReady(undefined); setOpened(false);
    try {
      const r = await api.mcpSignIn(name, known);
      if (gone.current) return void api.mcpSignInCancel(name, r.id).catch(() => {});
      setApp(undefined); setReady(r);
    } catch (e) {
      const d = detailOf(e);
      if (d.reason === "client_needed") { setApp({ back: d.back ?? "", host: d.host ?? "" }); if (d.id) setId(d.id); } else setError(e);
    } finally { setBusy(false); }
  };
  useEffect(() => { void begin(); }, []);

  const done = useRef(onDone); done.current = onDone;
  const settle = (s: { state: string; message?: string }) => {
    if (s.state === "done") { gone.current = true; done.current(); }
    else if (s.state === "failed") { setReady(undefined); setError(new Error(s.message ?? "The sign-in did not work.")); }
  };
  // Leaving Settings does not stop it: the host waits for the browser, and the list shows how it ended.
  useEffect(() => {
    if (!ready || !opened) return;
    let on = true;
    const t = setInterval(() => { void api.mcpSignInStep(name, ready.id).then((s) => { if (on && !gone.current) settle(s); }).catch(() => {}); }, POLL_MS);
    return () => { on = false; clearInterval(t); };
  }, [ready, opened]);

  const close = () => { gone.current = true; if (ready) void api.mcpSignInCancel(name, ready.id).catch(() => {}); onClose(); };
  const open = () => { if (!ready) return; window.open(ready.page, "_blank", "noopener,noreferrer"); setOpened(true); };
  const paste = async () => {
    if (!ready) return;
    setBusy(true); setError(undefined);
    try { settle(await api.mcpSignInAddress(name, ready.id, address)); } catch (e) { setError(e); } finally { setBusy(false); }
  };
  const elsewhere = ready && !sameSite(ready.host, ready.server);
  const shut = reasonOf(error) === "vault_locked";

  return (
    <Dialog title={`Sign in to ${name}`} width={480} onClose={close} typed={[id, secret, address]}
      footer={<><Button onClick={close}>Cancel</Button>{
        shut ? <Button kind="primary" onClick={onOpenVault}>Open Vault</Button>
          : app ? <Button kind="primary" disabled={busy || !id.trim()} onClick={() => void begin({ clientId: id.trim(), for: app.host, ...(secret ? { clientSecret: secret } : {}) })}>Continue</Button>
            : ready ? (opened ? <Button onClick={open}>Open the page again</Button> : <Button kind="primary" onClick={open}>Open sign-in page</Button>)
              : error ? <Button kind="primary" disabled={busy} onClick={() => void begin()}>Try again</Button> : null
      }</>}>
      {busy && !ready && !app && <Loading rows={2} />}
      {app && (
        <>
          <div class="mcp-does">{app.host ? <b>{app.host}</b> : "It"} has to know Mini before you can sign in. Make an app for Mini in its developer settings, and type what it gives you.</div>
          <div class="mcp-does">Give it this return address:</div>
          <div class="mcp-run">{app.back}</div>
          <Field label="App ID" value={id} onInput={setId} mono autoFocus hint="Often called client ID." />
          <Field label="App secret (if it gave you one)" type="password" value={secret} onInput={setSecret} hint="Kept in your Vault. The agent never sees it." />
        </>
      )}
      {ready && !opened && (
        <>
          <div class="mcp-does">You sign in on <b>{ready.host}</b>, in your browser. Mini never sees your password.</div>
          {ready.scopes.length ? (
            <>
              <div class="mcp-does">Mini will ask it for:</div>
              <ul class="mcp-asks">{ready.scopes.map((s) => (
                <li key={s}><span>{accessWords(s)}</span>{accessWords(s) !== s && <span class="muted mono">{s}</span>}{ready.new.length < ready.scopes.length && ready.new.includes(s) && <Pill kind="warn">New</Pill>}</li>
              ))}</ul>
            </>
          ) : <div class="mcp-does">{name} does not say here what it gives access to. Its own page should.</div>}
          <ul class="mcp-lines">
            {elsewhere && <li class="warn">This is another site than {ready.server}. Go on only if you know it.</li>}
            <li>You can sign out here at any time, and that takes the access away.</li>
          </ul>
        </>
      )}
      {ready && opened && (
        <>
          <div class="mcp-does" role="status">Finish on <b>{ready.host}</b> in your browser. This closes by itself when you are done.</div>
          <details class="set-disc">
            <summary>If the browser shows an error at the end</summary>
            <Field label="Address it ended on" value={address} onInput={setAddress} mono placeholder="http://127.0.0.1…" hint="Copy it from the browser's address bar. This helps when the browser is on another computer." />
            <div class="mcp-end"><Button disabled={busy || !address.trim()} onClick={() => void paste()}>Finish</Button></div>
          </details>
        </>
      )}
      <ErrorNote error={error === undefined ? undefined : humanError(error)} />
    </Dialog>
  );
}
