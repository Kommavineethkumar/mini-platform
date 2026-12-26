import { useId, useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";
import { Button, KV, Pill, Radio, Section, TextArea } from "@mini/kit";
import { newerValues } from "@mini/types/newerValues";
import { NewerNote, SAVED_FIRST } from "../newer";
import * as api from "../portal";
import { Async, Note, run, say, useBusy, useResource } from "../kitx";
import { Reveal } from "../moves";
import { useSession } from "../session";
import { bare, fmtTime } from "../util";
import { JOIN_MODES, accessChange, accessDirty, type AccessBody, draftFromAccess, joinModeLabel, validateAccess, type AccessDraft } from "../access";
import type { OrgAccess } from "../types";

type Loaded = { access: OrgAccess; canEdit: boolean };

const DOMAINS_HINT = "Separate with commas or new lines. Public mail providers such as gmail.com are not accepted.";

/** How people join the organisation and the single sign-on provider it has registered. Everyone can read it; owners and admins edit. */
export function AccessSettings() {
  const s = useSession();
  const org = bare(s.org.id);
  const res = useResource(() => api.orgAccess(org), [org]);
  return (
    <Async res={res} rows={3}>
      {({ access, canEdit }) => (canEdit
        ? <AccessForm key={`${access.updatedAt ?? 0}`} access={access} onSaved={(v) => res.set(v)} />
        : <ReadOnly access={access} />)}
    </Async>
  );
}

function AccessForm({ access, onSaved }: { access: OrgAccess; onSaved: (v: Loaded) => void }) {
  const s = useSession();
  const org = bare(s.org.id);
  const [d, setD] = useState<AccessDraft>(() => draftFromAccess(access));
  const [show, setShow] = useState(false);
  const [busy, wrap] = useBusy();
  const draft = useRef(d);
  const hintId = useId();
  const saving = useRef(false);
  const savedFields = JSON.stringify(draftFromAccess(access));
  const previousSavedFields = useRef(savedFields);
  useLayoutEffect(() => {
    if (previousSavedFields.current === savedFields) return;
    previousSavedFields.current = savedFields;
    draft.current = draftFromAccess(access);
    setD(draft.current);
  }, [access, savedFields]);
  const errors = useMemo(() => validateAccess(d), [d]);
  // What the edits are compared with: the settings as read, or a teammate's newer ones once they were shown.
  const [met, setMet] = useState<Partial<AccessBody>>({});
  const dirty = accessDirty(d, access);
  const set = <K extends keyof AccessDraft>(k: K, v: AccessDraft[K]) => {
    if (saving.current) return;
    draft.current = { ...draft.current, [k]: v };
    setD(draft.current);
  };

  const save = async () => {
    if (saving.current) return;
    setShow(true);
    const current = draft.current;
    const problem = validateAccess(current).domains;
    // Said here and not by the words under the field, which change with every key while they are being put right.
    if (problem) say(`Allowed email domains: ${problem}`);
    if (Object.keys(validateAccess(current)).length || !accessDirty(current, access)) return;
    saving.current = true;
    try {
      await wrap(async () => {
        let next: Loaded | undefined;
        const { body, base } = accessChange(current, { ...access, ...met });
        await run({ done: "Access settings saved", fail: e => {
          const now = newerValues(e) as Partial<AccessBody> | null;
          if (!now) return undefined;
          setMet(was => ({ ...was, ...now }));
          return SAVED_FIRST;
        } }, async () => (next = await api.putOrgAccess(org, body, base)));
        if (next) { setMet({}); onSaved(next); }
      });
    } finally { saving.current = false; }
  };

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 22 }}>
      <Section title="Joining" sub="who can become a member" right={<Button disabled={busy || !dirty} onClick={save}>Save access settings</Button>}>
        <NewerNote rows={[...(met.joinMode ? [{ label: "Joining", now: joinModeLabel(met.joinMode) }] : []), ...(met.allowedDomains ? [{ label: "Allowed email domains", now: met.allowedDomains.join(", ") || "none" }] : [])]} />
        <fieldset disabled={busy} aria-label="How people join" style={{ border: 0, padding: 0, margin: 0, minWidth: 0, display: "flex", flexDirection: "column", gap: "var(--sp-25)" }}>
          {JOIN_MODES.map((m) => <Radio key={m.value} name="join-mode" checked={d.joinMode === m.value} onChange={() => set("joinMode", m.value)} label={m.label} sub={m.sub} />)}
        </fieldset>
        <Reveal shows={d.joinMode === "invite_only" ? "invite" : "domains"}>{d.joinMode === "invite_only" ? (
          <div><Button onClick={() => s.go("members", { invite: "1" })}>Invite people</Button></div>
        ) : (
          <div style={{ maxWidth: 560 }}>
            <TextArea label="Allowed email domains" rows={2} mono value={d.domains} disabled={busy} onInput={(v) => set("domains", v)} placeholder="acme.com, eng.acme.com"
              {...(show && errors.domains ? { invalid: true, describedBy: hintId } : { hint: DOMAINS_HINT })} />
            {show && errors.domains && <div class="hint" id={hintId}><span style={{ color: "var(--danger-ink)" }}>{errors.domains}</span></div>}
            <div style={{ marginTop: "var(--sp-25)" }}>
              <Reveal shows={d.joinMode}>{d.joinMode === "domain_auto_join"
                ? <Note icon="warn">This portal does not verify email addresses. Anyone who can register with an address at these domains joins as a member straight away, so use it only for domains where only your people can sign up. People who already have an account are not added; invite them.</Note>
                : <Note>Requests to join are not collected yet. The setting is recorded, and people still join by invitation.</Note>}</Reveal>
            </div>
          </div>
        )}</Reveal>
      </Section>
      {access.updatedAt ? <div class="muted" style={{ fontSize: "var(--fs-sm)" }}>Last changed {fmtTime(access.updatedAt)}{access.updatedBy?.name ? ` by ${access.updatedBy.name}` : ""}.</div> : null}
    </div>
  );
}

function ReadOnly({ access }: { access: OrgAccess }) {
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 22 }}>
      <Section title="Joining" right={<Pill>{joinModeLabel(access.joinMode)}</Pill>}>
        <div class="muted" style={{ fontSize: "var(--pt-fs-sm)" }}>{JOIN_MODES.find((m) => m.value === access.joinMode)?.sub}</div>
        {access.joinMode !== "invite_only" && <KV keyWidth={110} rows={[["Email domains", access.allowedDomains.length ? access.allowedDomains.join(", ") : "—"]]} />}
        <Note icon="lock">Only owners and admins can change how people join.</Note>
      </Section>
    </div>
  );
}
