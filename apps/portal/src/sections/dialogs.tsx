import { useState } from "preact/hooks";
import { Button, Dialog, Field } from "@mini/kit";
import { slugify } from "../util";

/** Name (and optional slug) dialog for creating or renaming a workspace or project. */
export function NameDialog({ title, sub, initialName = "", initialSlug = "", withSlug = true, confirmLabel, onClose, onSubmit }: {
  title: string; sub?: string; initialName?: string; initialSlug?: string; withSlug?: boolean; confirmLabel: string;
  onClose: () => void; onSubmit: (v: { name: string; slug: string }) => Promise<boolean>;
}) {
  const [name, setName] = useState(initialName);
  const [slug, setSlug] = useState(initialSlug);
  const [slugTouched, setSlugTouched] = useState(!!initialSlug);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const submit = async () => {
    const n = name.trim();
    const sl = (slug || slugify(n)).trim();
    if (!n) { setErr("Give it a name."); return; }
    if (withSlug && !/^[a-z0-9][a-z0-9-]*$/.test(sl)) { setErr("The short name can use lowercase letters, numbers and dashes."); return; }
    setBusy(true);
    const ok = await onSubmit({ name: n, slug: sl });
    setBusy(false);
    if (ok) onClose();
  };
  return (
    <Dialog title={title} sub={sub} width={460} onClose={onClose} footer={<><Button onClick={onClose}>Cancel</Button><Button kind="primary" disabled={busy || !name.trim()} onClick={submit}>{confirmLabel}</Button></>}>
      <Field label="Name" value={name} autoFocus onEnter={submit} onInput={(v) => { setName(v); setErr(""); if (!slugTouched) setSlug(slugify(v)); }} />
      {withSlug && <Field label="Short name" mono value={slug} hint="Used in links. Lowercase letters, numbers and dashes." onInput={(v) => { setSlug(v.toLowerCase()); setSlugTouched(true); setErr(""); }} />}
      {err && <div class="hint" role="alert" style={{ color: "var(--danger-ink)" }}>{err}</div>}
    </Dialog>
  );
}
