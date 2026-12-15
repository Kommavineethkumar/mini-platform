import { useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";
import { Button, KV, Pill, Radio, Section, TextArea } from "@mini/kit";
import * as api from "../portal";
import { Async, Note, toast, useBusy, useResource } from "../kitx";
import { useSession } from "../session";
import { toPortalError } from "../host";
import { bare, fmtTime } from "../util";
import { JOIN_MODES, accessBody, accessDirty, draftFromAccess, joinModeLabel, validateAccess, type AccessDraft } from "../access";
import type { OrgAccess } from "../types";

type Loaded = { access: OrgAccess; canEdit: boolean };

/** How people join the organisation and the single sign-on provider it has registered. Everyone can read it; owners and admins edit. */
export function AccessSettings() {
  const s = useSession();
  const org = bare(s.org.id);
  const scope = JSON.stringify([s.account, s.me.user.id, org, s.portalOrigin ?? s.portalHost]);
  return <ScopedAccessSettings key={scope} org={org} account={s.account} />;
}

function ScopedAccessSettings({ org, account }: { org: string; account: string }) {
  const res = useResource(() => api.orgAccess(org), [org]);
  return (
    <Async res={res} rows={3}>
      {({ access, canEdit }) => (canEdit
        ? <AccessForm key={`${access.updatedAt ?? 0}`} access={access} org={org} account={account} onSaved={(v) => res.set(v)} />
        : <ReadOnly access={access} />)}
    </Async>
  );
}

const Problem = ({ text }: { text?: string }) => (text ? <span role="alert" style={{ color: "var(--danger-ink)" }}>{text}</span> : undefined);

function AccessForm({ access, org, account, onSaved }: { access: OrgAccess; org: string; account: string; onSaved: (v: Loaded) => void }) {
  const s = useSession();
  const [d, setD] = useState<AccessDraft>(() => draftFromAccess(access));
  const [show, setShow] = useState(false);
  const [busy, wrap] = useBusy();
  const draft = useRef(d);
  const saving = useRef(false);
  const live = useRef(false);
  const [unconfirmed, setUnconfirmed] = useState(false);
  useLayoutEffect(() => {
    live.current = true;
    return () => { live.current = false; };
  }, []);
  const currentForm = () => live.current && !!account && api.getAccount() === account;
  const savedFields = JSON.stringify(draftFromAccess(access));
  const previousSavedFields = useRef(savedFields);
  useLayoutEffect(() => {
    if (previousSavedFields.current === savedFields) return;
    previousSavedFields.current = savedFields;
    setUnconfirmed(false);
    draft.current = draftFromAccess(access);
    setD(draft.current);
  }, [access, savedFields]);
  const errors = useMemo(() => validateAccess(d), [d]);
  const dirty = accessDirty(d, access);
  const set = <K extends keyof AccessDraft>(k: K, v: AccessDraft[K]) => {
    if (saving.current) return;
    setUnconfirmed(false);
    draft.current = { ...draft.current, [k]: v };
    setD(draft.current);
  };

  const save = async () => {
    if (saving.current || !currentForm()) return;
    setShow(true);
    const current = draft.current;
    if (Object.keys(validateAccess(current)).length || !accessDirty(current, access)) return;
    saving.current = true;
    setUnconfirmed(false);
    try {
      await wrap(async () => {
        try {
          const next = await api.putOrgAccess(org, accessBody(current), account);
          if (!currentForm()) return;
          if (!next) { setUnconfirmed(true); return; }
          toast("Access settings saved", "ok");
          onSaved(next);
        } catch (error) {
          if (!currentForm()) return;
          const failure = toPortalError(error);
          if (failure.status === 0 || failure.status === 408 || failure.status >= 500) setUnconfirmed(true);
          else toast(failure.message, "error");
        }
      });
    } finally { saving.current = false; }
  };

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 22 }}>
      {unconfirmed && <p role="status">Portal couldn’t confirm these access settings were saved. Your draft is still here.</p>}
      <Section title="Joining" sub="who can become a member" right={<Button kind="primary" disabled={busy || !dirty} onClick={save}>Save access settings</Button>}>
        <fieldset disabled={busy} aria-label="How people join" style={{ border: 0, padding: 0, margin: 0, minWidth: 0, display: "flex", flexDirection: "column", gap: "var(--sp-25)" }}>
          {JOIN_MODES.map((m) => <Radio key={m.value} name="join-mode" checked={d.joinMode === m.value} onChange={() => set("joinMode", m.value)} label={m.label} sub={m.sub} />)}
        </fieldset>
        {d.joinMode === "invite_only" ? (
          <div><Button onClick={() => s.go("members", { invite: "1" })}>Invite people</Button></div>
        ) : (
          <div style={{ maxWidth: 560 }}>
            <TextArea label="Allowed email domains" rows={2} mono value={d.domains} disabled={busy} onInput={(v) => set("domains", v)} placeholder="acme.com, eng.acme.com" />
            {show && errors.domains ? <div class="hint"><Problem text={errors.domains} /></div> : <div class="hint">Separate with commas or new lines. Public mail providers such as gmail.com are not accepted.</div>}
            <div style={{ marginTop: "var(--sp-25)" }}>
              {d.joinMode === "domain_auto_join"
                ? <Note icon="warn">This portal does not verify email addresses. Anyone who can register with an address at these domains joins as a member straight away, so use it only for domains where only your people can sign up. People who already have an account are not added; invite them.</Note>
                : <Note>Requests to join are not collected yet. The setting is recorded, and people still join by invitation.</Note>}
            </div>
          </div>
        )}
      </Section>
      {access.updatedAt ? <div class="muted" style={{ fontSize: "var(--fs-sm)" }}>Last changed {fmtTime(access.updatedAt)}{access.updatedBy?.name ? ` by ${access.updatedBy.name}` : ""}.</div> : null}
    </div>
  );
}

function ReadOnly({ access }: { access: OrgAccess }) {
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 22 }}>
      <Section title="Joining" right={<Pill>{joinModeLabel(access.joinMode)}</Pill>}>
        <div class="muted" style={{ fontSize: 12.5 }}>{JOIN_MODES.find((m) => m.value === access.joinMode)?.sub}</div>
        {access.joinMode !== "invite_only" && <KV keyWidth={110} rows={[["Email domains", access.allowedDomains.length ? access.allowedDomains.join(", ") : "—"]]} />}
        <Note icon="lock">Only owners and admins can change how people join.</Note>
      </Section>
    </div>
  );
}
