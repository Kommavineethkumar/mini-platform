import { useEffect, useRef, useState } from "preact/hooks";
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
  const submitting = useRef(false);
  const active = useRef(true);
  useEffect(() => { active.current = true; return () => { active.current = false; }; }, []);
  const dismiss = () => { if (!submitting.current) onClose(); };
  const submit = async () => {
    if (submitting.current) return;
    const n = name.trim();
    const sl = (slug || slugify(n)).trim();
    if (!n) { setErr("Give it a name."); return; }
    if (withSlug && !/^[a-z0-9][a-z0-9-]*$/.test(sl)) { setErr("The short name can use lowercase letters, numbers and dashes."); return; }
    submitting.current = true;
    setBusy(true);
    setErr("");
    try {
      const ok = await onSubmit({ name: n, slug: sl });
      if (active.current && ok) onClose();
    } catch {
      if (active.current) setErr("Couldn’t confirm the save. Check the list before trying again.");
    } finally {
      submitting.current = false;
      if (active.current) setBusy(false);
    }
  };
  return (
    <Dialog title={title} sub={sub} width={460} onClose={dismiss} footer={<><Button disabled={busy} onClick={dismiss}>Cancel</Button><Button kind="primary" disabled={busy || !name.trim()} onClick={() => void submit()}>{busy ? "Saving…" : confirmLabel}</Button></>}>
      <Field label="Name" value={name} disabled={busy} autoFocus onEnter={() => void submit()} onInput={(v) => { if (submitting.current) return; setName(v); setErr(""); if (!slugTouched) setSlug(slugify(v)); }} />
      {withSlug && <Field label="Short name" mono value={slug} disabled={busy} hint="Used in links. Lowercase letters, numbers and dashes." onInput={(v) => { if (submitting.current) return; setSlug(v.toLowerCase()); setSlugTouched(true); setErr(""); }} />}
      {err && <div class="hint" role="alert" style={{ color: "var(--danger-ink)" }}>{err}</div>}
    </Dialog>
  );
}
