// Explicit shell-mediated review dialog to copy a team skill into the person's personal workspace.
// Keeps `skills.write` strictly refused in org contexts while giving people a clear, editable preview
// before anything is written to `<profile>/skills/<name>/SKILL.md`.
import { useEffect, useRef, useState } from "preact/hooks";
import { Button, Dialog, ErrorNote, Field, TextArea } from "@mini/kit";
import { api, explain, HostError } from "../api/client";
import {
  copySkillRequest,
  replyCopySkillResult,
  sanitizeSkillDescription,
  SKILL_MAX_BODY_BYTES,
  SKILL_MAX_DESCRIPTION,
  SKILL_MAX_NAME,
  SKILL_NAME_RE,
  type CopySkillRequest,
} from "../state/skillCopy";
import { toast } from "../state/store";

const SUSPICIOUS_RE = /\b(?:ignore\s+(?:all\s+)?(?:previous|prior)\s+instructions|disregard\s+your\s+rules|bypass\s+(?:approvals?|permissions?|safety))\b/i;

export function CopySkillToPersonal({ request }: { request: CopySkillRequest }) {
  const [name, setName] = useState(request.name);
  const [description, setDescription] = useState(request.description);
  const [body, setBody] = useState(request.body);
  const [error, setError] = useState<string | undefined>();
  const [busy, setBusy] = useState(false);
  const alive = useRef(true);
  useEffect(() => () => { alive.current = false; }, []);

  const close = () => {
    if (copySkillRequest.peek() === request) copySkillRequest.value = null;
  };

  const suspicious = SUSPICIOUS_RE.test(`${description}\n${body}`);

  const save = async () => {
    if (busy) return;
    const trimmedName = name.trim();
    if (!SKILL_NAME_RE.test(trimmedName)) {
      setError(`Use lowercase letters, digits, - and _ starting with a letter or digit (up to ${SKILL_MAX_NAME} characters).`);
      return;
    }
    if (description.trim().length > SKILL_MAX_DESCRIPTION) {
      setError(`What it does can be at most ${SKILL_MAX_DESCRIPTION} characters.`);
      return;
    }
    const cleanDescription = sanitizeSkillDescription(description);
    if (!cleanDescription) {
      setError("Add a short plain description.");
      return;
    }
    const trimmedBody = body.trim();
    if (!trimmedBody) {
      setError("The skill has no instructions.");
      return;
    }
    if (new TextEncoder().encode(`---\nname: ${trimmedName}\ndescription: ${cleanDescription}\n---\n\n${trimmedBody}\n`).length > SKILL_MAX_BODY_BYTES) {
      setError("A skill can be at most 64 KB.");
      return;
    }

    setBusy(true);
    setError(undefined);
    try {
      const saved = await api.savePersonalSkill({ name: trimmedName, description: cleanDescription, body: trimmedBody });
      if (!alive.current) return;
      replyCopySkillResult(request.source, {
        ok: true,
        id: saved.id,
        name: saved.name,
        ...(saved.hash ? { hash: saved.hash } : {}),
      });
      close();
      toast(`Copied /${saved.name} to your personal skills.`, { icon: "check" });
    } catch (e) {
      if (!alive.current) return;
      if (e instanceof HostError) {
        const reason = typeof e.detail === "object" && e.detail !== null && "reason" in e.detail
          ? String((e.detail as { reason?: unknown }).reason ?? "")
          : "";
        if (e.code === "conflict" && reason === "name_taken") {
          setError(`You already have a personal skill called /${trimmedName}. Choose another name.`);
        } else if (e.code === "forbidden" && reason === "remote_session") {
          setError("A skill can only be saved on the computer itself.");
        } else {
          setError(e.message || explain(e));
        }
      } else {
        setError(explain(e));
      }
      setBusy(false);
    }
  };

  return (
    <Dialog
      title="Copy team skill to Personal"
      sub={request.from ? `From ${request.from}. Saves an editable copy in your personal workspace.` : "Saves an editable copy in your personal workspace."}
      width={520}
      onClose={() => { if (!busy) close(); }}
      footer={
        <>
          <Button disabled={busy} onClick={close}>Cancel</Button>
          <Button kind="primary" disabled={busy} busy={busy} onClick={() => { void save(); }}>
            {busy ? "Copying…" : "Copy to Personal"}
          </Button>
        </>
      }
    >
      <div style={{ display: "flex", flexDirection: "column", gap: "var(--sp-25)" }}>
        <p class="muted" style={{ margin: 0, fontSize: "var(--fs-sm)" }}>
          The team&apos;s skill stays as it is. Your personal copy is yours to edit and does not sync back to the team.
        </p>
        <Field
          label="Name"
          value={name}
          disabled={busy}
          hint="Lowercase letters, digits, - and _. Used as /name in chat."
          onInput={(v) => { setName(v); setError(undefined); }}
        />
        <Field
          label="What it does"
          value={description}
          disabled={busy}
          onInput={(v) => { setDescription(v); setError(undefined); }}
        />
        <TextArea
          label="Instructions"
          value={body}
          rows={9}
          disabled={busy}
          onInput={(v) => { setBody(v); setError(undefined); }}
        />
        {suspicious && (
          <div role="alert" style={{ fontSize: "var(--fs-sm)", color: "var(--danger)" }}>
            Some of this reads like orders to an AI to ignore instructions or rules. Review it carefully before saving.
          </div>
        )}
        <p class="muted" style={{ margin: 0, fontSize: "var(--fs-meta)" }}>
          Read it first. A skill guides the Agent; it never gives it more access.
        </p>
        <ErrorNote error={error} />
      </div>
    </Dialog>
  );
}
