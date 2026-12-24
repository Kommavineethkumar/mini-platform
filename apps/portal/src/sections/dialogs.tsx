import { useId, useLayoutEffect, useRef, useState } from "preact/hooks";
import { Button, Dialog, Field } from "@mini/kit";
import { slugify } from "../util";

type TextField = "name" | "slug";

/** Name (and optional slug) dialog for creating or renaming a workspace or project. */
export function NameDialog({ title, sub, initialName = "", initialSlug = "", withSlug = true, confirmLabel, onClose, onSubmit }: {
  title: string; sub?: string; initialName?: string; initialSlug?: string; withSlug?: boolean; confirmLabel: string;
  onClose: () => void; onSubmit: (v: { name: string; slug: string }) => Promise<boolean>;
}) {
  const [name, setName] = useState(initialName);
  const [slug, setSlug] = useState(initialSlug);
  const draft = useRef({ name: initialName, slug: initialSlug, slugTouched: !!initialSlug });
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  /** The field the error is about; none when the save itself failed. */
  const [errAt, setErrAt] = useState<TextField | null>(null);
  const errId = useId();
  const submitting = useRef(false);
  const composition = useRef(new Set<TextField>());
  const [unfinished, setUnfinished] = useState(false);
  const edit = (field: TextField, value: string) => {
    if (!active.current || submitting.current) return;
    if (field === "name") {
      draft.current.name = value; setName(value);
      if (!draft.current.slugTouched) { draft.current.slug = slugify(value); setSlug(draft.current.slug); }
    } else {
      draft.current.slug = value.toLowerCase();
      draft.current.slugTouched = true;
      setSlug(draft.current.slug);
    }
    setErr("");
  };
  const entry = (field: TextField) => ({
    onInput: (value: string) => { if (!composition.current.has(field)) edit(field, value); },
    onCompositionStart: () => {
      if (!active.current || submitting.current) return;
      composition.current.add(field);
      setUnfinished(true);
    },
    onCompositionEnd: (value: string) => {
      if (!composition.current.delete(field)) return;
      edit(field, value);
      setUnfinished(composition.current.size > 0);
    },
  });
  const active = useRef(true);
  useLayoutEffect(() => { active.current = true; return () => { active.current = false; }; }, []);
  const leave = () => {
    if (!active.current) return;
    active.current = false;
    onClose();
  };
  const dismiss = () => { if (!submitting.current) leave(); };
  const submit = async () => {
    if (!active.current || submitting.current || composition.current.size > 0) return;
    const n = draft.current.name.trim();
    const sl = (draft.current.slug || slugify(n)).trim();
    if (!n) { setErr("Give it a name."); setErrAt("name"); return; }
    if (withSlug && !/^[a-z0-9][a-z0-9-]*$/.test(sl)) { setErr("The short name can use lowercase letters, numbers and dashes."); setErrAt("slug"); return; }
    submitting.current = true;
    setBusy(true);
    setErr("");
    try {
      const ok = await onSubmit({ name: n, slug: sl });
      if (ok) leave();
    } catch {
      if (active.current) { setErrAt(null); setErr("Couldn’t confirm the save. Check the list before trying again."); }
    } finally {
      submitting.current = false;
      if (active.current) setBusy(false);
    }
  };
  return (
    <Dialog title={title} sub={sub} width={460} onClose={dismiss} typed={[name, slug]} footer={<><Button disabled={busy} onClick={dismiss}>Cancel</Button><Button kind="primary" disabled={busy || unfinished || !name.trim()} onClick={() => void submit()}>{busy ? "Saving…" : confirmLabel}</Button></>}>
      <Field label="Name" value={name} disabled={busy} autoFocus onEnter={() => void submit()} required invalid={!!err && errAt === "name"} describedBy={errId} {...entry("name")} />
      {withSlug && <Field label="Short name" mono value={slug} disabled={busy} hint="Used in links. Lowercase letters, numbers and dashes." invalid={!!err && errAt === "slug"} describedBy={errId} {...entry("slug")} />}
      {err && <div id={errId} class="hint" role="alert" style={{ color: "var(--danger-ink)" }}>{err}</div>}
    </Dialog>
  );
}
