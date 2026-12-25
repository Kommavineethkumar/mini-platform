// Settings › Models › Change key: one field. The new key is tried with the provider first; the old one stays in use until it is taken.
import { useRef, useState } from "preact/hooks";
import { Button, Dialog, Field, Icon, LinkButton } from "@mini/kit";
import type { ModelProvider } from "../../api/client";
import { openUrl } from "../../state/openUrl";
import { humanError } from "../common/errors";
import { kindLabel } from "./modelsLogic";
import { checkKey, keyPage, saveKey } from "./providerKey";

/** Opens the page where the service makes keys, and gets out of its way. Nothing for a service whose page is not known. */
export function GetKey({ kind, onOpened, disabled }: { kind: ModelProvider["kind"]; onOpened: () => void; disabled?: boolean }) {
  const page = keyPage(kind);
  return page ? <div class="hint">No key yet? <LinkButton size="inline" disabled={disabled} onClick={() => { if (openUrl(page)) onOpened(); }}>Get a key from {kindLabel(kind)}</LinkButton></div> : null;
}

export function ProviderKeyDialog({ provider: p, onClose, onSaved }: { provider: ModelProvider; onClose: () => void; onSaved: () => void }) {
  const [key, setKey] = useState("");
  const [busy, setBusy] = useState<"checking" | "saving">();
  const [problem, setProblem] = useState<string>();
  // The key that could not be checked: only that one may be used anyway.
  const [unsure, setUnsure] = useState(false);
  const field = useRef<HTMLDivElement>(null);
  const has = !!p.apiKeyItem, name = kindLabel(p.kind);
  const kept = has ? " The old key is still in use." : "";
  const back = () => field.current?.querySelector("input")?.focus();
  const type = (v: string) => { setKey(v); setProblem(undefined); setUnsure(false); };
  const save = async (anyway = false) => {
    const next = key.trim();
    if (busy) return;
    if (!next) { setProblem("Paste the new key."); back(); return; }
    setProblem(undefined);
    try {
      if (!anyway) {
        setBusy("checking");
        const said = await checkKey(p, next);
        if (said.kind !== "ok") {
          setUnsure(said.kind === "unknown");
          setProblem(`${said.why}${kept}`);
          setBusy(undefined);
          back();
          return;
        }
      }
      setBusy("saving");
      await saveKey(p, next);
      setKey(""); // never kept longer than needed
      onSaved();
    } catch (e) {
      setProblem(`${humanError(e)}${kept}`);
      setBusy(undefined);
    }
  };
  return (
    <Dialog title={has ? `Change the ${name} key` : `Add a key for ${name}`} sub={has ? "The new key is checked before it takes the old one's place." : "The key is checked, then kept in the vault."} width={460}
      onClose={() => { if (!busy) onClose(); }}
      footer={<>
        <Button onClick={onClose} disabled={!!busy}>Cancel</Button>
        {unsure && <Button onClick={() => void save(true)} disabled={!!busy}>Use it anyway</Button>}
        <Button kind="primary" onClick={() => void save()} disabled={!!busy}>{busy === "checking" ? "Checking…" : busy ? "Saving…" : unsure ? "Check again" : has ? "Change key" : "Add key"}</Button>
      </>}>
      <div ref={field}>
        <Field label="New key" type="password" mono autoFocus value={key} onInput={type} onEnter={() => void save()} placeholder="Paste your key" error={problem}
          hint={<span style={{ display: "inline-flex", gap: "var(--sp-15)", alignItems: "center" }}><Icon name="lock" size={12} />Kept in the vault. Mini never shows it again.</span>} />
        <GetKey kind={p.kind} onOpened={onClose} disabled={!!busy} />
      </div>
      <span class="sr-only" role="status">{busy === "checking" ? `Checking the key with ${name}.` : ""}</span>
    </Dialog>
  );
}
