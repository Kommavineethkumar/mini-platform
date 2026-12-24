import { useLayoutEffect, useRef, useState } from "preact/hooks";
import { Button, Disclosure, Field, IconButton, KV, Section, TextArea } from "@mini/kit";
import * as api from "../portal";
import { Note, Page, run, useBusy, PageHead } from "../kitx";
import { ROLE_LABEL, can, type OrgRole } from "../perms";
import { useSession } from "../session";
import { AccessSettings } from "./AccessSettings";
import { BotSharing } from "./BotSharing";
import { FederationSettings } from "./FederationSettings";
import { bare, fmtDate, logoProblem } from "../util";
import { LOGO_TYPES, readLogo } from "../logo";
import { SsoSection, WebhooksSection } from "./Governance";
import { IdentityGroupsSection } from "./IdentityGroups";
import { Rows, answered } from "../moves";

const SWATCHES: Record<string, string> = { "#1f4fd1": "blue", "#2c9f6b": "green", "#d9822b": "orange", "#c2477d": "pink", "#8a5cd6": "purple", "#2b8fbd": "light blue", "#141416": "black", "#6d7a86": "grey" };
const HEX = /^#[0-9a-fA-F]{6}$/;
export function Organisation() {
  const s = useSession();
  return <ScopedOrganisation key={JSON.stringify([s.account, s.me.user.id, s.org.id, s.role])} s={s} />;
}

function ScopedOrganisation({ s }: { s: ReturnType<typeof useSession> }) {
  const [scope] = useState(() => new AbortController());
  useLayoutEffect(() => () => scope.abort(), [scope]);
  const org = bare(s.org.id);
  const info = s.orgInfo;
  const editable = can(s.role, "members.manage");
  const savedName = info?.name ?? s.org.name, savedColor = info?.color ?? "", savedLogo = info?.logoSvg ?? "";
  const [draft, paintDraft] = useState({ name: savedName, color: savedColor, logo: savedLogo });
  const currentDraft = useRef(draft);
  const writing = useRef(false);
  const composingName = useRef(false);
  const [busy, wrap] = useBusy();
  // Advanced holds the four set-up-once sections. It opens by itself when any of them is in use, and the person's own choice wins after that.
  const [inUse, setInUse] = useState<Record<string, boolean>>({});
  const [advanced, setAdvanced] = useState<boolean>();
  const mark = (key: string) => (on: boolean) => setInUse((x) => (!!x[key] === on ? x : { ...x, [key]: on }));
  const anyInUse = Object.values(inUse).some(Boolean);
  const picker = useRef<HTMLInputElement>(null);
  const picking = useRef(0);
  const [pickProblem, setPickProblem] = useState("");
  const [pasting, setPasting] = useState(false);
  const setDraft = (next: typeof draft) => { currentDraft.current = next; paintDraft(next); };
  const edit = (next: Partial<typeof draft>) => {
    if (!writing.current) setDraft({ ...currentDraft.current, ...next });
  };
  const baseline = useRef({ account: s.account, org, name: savedName, color: savedColor, logo: savedLogo });
  useLayoutEffect(() => {
    const previous = baseline.current;
    const sameOrg = previous.account === s.account && previous.org === org;
    const local = currentDraft.current;
    baseline.current = { account: s.account, org, name: savedName, color: savedColor, logo: savedLogo };
    // A refresh of one branding field must not erase another field's unsaved edit.
    // If the same field was edited elsewhere, use the latest saved value.
    setDraft({
      name: sameOrg && previous.name === savedName ? local.name : savedName,
      color: sameOrg && previous.color === savedColor ? local.color : savedColor,
      logo: sameOrg && previous.logo === savedLogo ? local.logo : savedLogo,
    });
    if (!sameOrg) composingName.current = false;
  }, [s.account, org, savedName, savedColor, savedLogo]);

  /** A picture chosen for the logo. A later choice, or another edit of the logo, wins over a slow one. */
  const pick = async (file: File | undefined) => {
    if (!file || writing.current) return;
    const turn = ++picking.current, before = currentDraft.current.logo;
    setPickProblem("");
    const got = await readLogo(file);
    if (scope.signal.aborted || turn !== picking.current || currentDraft.current.logo !== before) return;
    answered();
    if ("logo" in got) edit({ logo: got.logo }); else setPickProblem(got.problem);
  };

  const { name, color, logo } = draft;
  const badColor = (color: string) => color !== "" && !HEX.test(color);
  const brandingChanges = (d: typeof draft) => {
    const name = d.name.trim(), logo = d.logo.trim();
    return {
      ...(name !== savedName.trim() ? { name } : {}),
      ...(d.color !== savedColor ? { color: d.color || null } : {}),
      ...(logo !== savedLogo.trim() ? { logoSvg: logo || null } : {}),
    };
  };
  const dirty = Object.keys(brandingChanges(draft)).length > 0;
  const colorBad = badColor(color);
  const logoBad = logoProblem(logo);
  const shownLogo = logoBad ? "" : logo.trim();
  const save = async () => {
    const next = currentDraft.current;
    const changes = brandingChanges(next);
    if (scope.signal.aborted || !editable || writing.current || composingName.current || !Object.keys(changes).length || !next.name.trim() || badColor(next.color) || logoProblem(next.logo)) return;
    writing.current = true;
    try {
      await wrap(() => run({ done: "Organisation saved", signal: scope.signal }, () => api.patchOrg(org, changes), async () => { await s.reloadOrg(); if (!scope.signal.aborted) await s.reloadMe(); }));
    } finally { writing.current = false; }
  };

  return (
    <Page>
      <PageHead title="Organisation" sub="Your name, colour and logo appear on invitations, in Mini's workspace menu and on exported slides." right={editable ? <Button kind="primary" disabled={busy || !dirty || !name.trim() || colorBad || !!logoBad} onClick={save}>Save changes</Button> : undefined} />
      {!editable && <Note icon="lock">Only owners and admins can change the organisation.</Note>}
      <div class="portal-orggrid">
        <div style={{ display: "flex", flexDirection: "column", gap: 18, maxWidth: 560 }}>
          <Field label="Name" value={name} disabled={!editable || busy} onInput={name => edit({ name })}
            onCompositionStart={() => { composingName.current = true; }}
            onCompositionEnd={name => { composingName.current = false; edit({ name }); }} error={!name.trim() ? "An organisation needs a name." : undefined} />
          <div>
            <div class="lbl">Colour</div>
            <div style={{ display: "flex", gap: "var(--sp-2)", alignItems: "center", flexWrap: "wrap" }}>
              {Object.entries(SWATCHES).map(([c, colour]) => <button key={c} type="button" disabled={!editable || busy} aria-label={`Use ${colour}`} aria-pressed={color.toLowerCase() === c} onClick={() => edit({ color: c })} style={{ width: 24, height: 24, borderRadius: "var(--r-round)", border: 0, background: c, boxShadow: color.toLowerCase() === c ? "0 0 0 2px var(--ground), 0 0 0 4px var(--ink)" : "inset 0 0 0 1px var(--hair2)" }} />)}
              {/* The clear button sits in the field, so that choosing a colour never pushes anything to another line. */}
              <span style={{ position: "relative", display: "inline-flex", alignItems: "center" }}>
                <input class="inp mono" aria-label="Colour as hex" aria-invalid={colorBad || undefined} aria-describedby={colorBad ? "org-colour-e" : undefined} placeholder="No colour" disabled={!editable || busy} value={color} onInput={(e) => edit({ color: e.currentTarget.value.trim() })} style={{ width: 118, paddingRight: "var(--sp-8)", fontSize: "var(--fs-sm)", boxShadow: colorBad ? "0 0 0 var(--bw-md) var(--danger)" : undefined }} />
                {color && editable && <span style={{ position: "absolute", right: 2, display: "inline-flex" }}><IconButton icon="x" size={12} label="Clear the colour" disabled={busy} onClick={() => edit({ color: "" })} /></span>}
              </span>
            </div>
            {colorBad && <div id="org-colour-e" class="hint" role="alert" style={{ color: "var(--danger-ink)" }}>Use a hex colour such as #1f4fd1.</div>}
          </div>
          <div>
            <div class="lbl">Logo</div>
            <Rows as="div" rows=":scope > :not(input)" keys={[...(shownLogo ? [shownLogo] : []), ...(editable ? ["choose", ...(logo.trim() ? ["remove"] : [])] : [])]} style={{ display: "flex", alignItems: "center", gap: "var(--sp-25)", flexWrap: "wrap" }}>
              {shownLogo && <img key={shownLogo} alt="Logo preview" width={40} height={40} src={`data:image/svg+xml;utf8,${encodeURIComponent(shownLogo)}`} style={{ borderRadius: 9, background: "var(--raised)", boxShadow: "var(--pill-shadow)", objectFit: "contain" }} />}
              {editable && <Button size="sm" disabled={busy} describedBy={pickProblem ? "org-logo-e" : undefined} onClick={() => picker.current?.click()}>{logo.trim() ? "Choose another picture" : "Choose a picture"}</Button>}
              {logo.trim() && editable && <Button size="sm" kind="ghost" disabled={busy} onClick={() => { setPickProblem(""); edit({ logo: "" }); }}>Remove logo</Button>}
              <input ref={picker} hidden type="file" accept={LOGO_TYPES} aria-label="Logo picture" tabIndex={-1} onChange={(e) => { const f = e.currentTarget.files?.[0]; e.currentTarget.value = ""; void pick(f); }} />
            </Rows>
            {logoBad || pickProblem ? <div id="org-logo-e" class="hint" role="alert" style={{ color: "var(--danger-ink)" }}>{logoBad || pickProblem}</div> : <div class="hint">Optional. A square picture works best.</div>}
            {/* Text that is not a usable logo opens the box, so what is wrong can be put right; it then stays as the person leaves it. */}
            {editable && <details open={pasting || !!logoBad} onToggle={(e) => setPasting(e.currentTarget.open)} style={{ marginTop: "var(--sp-2)" }}>
              <summary>Paste SVG code instead</summary>
              <TextArea ariaLabel="Logo as SVG code" rows={5} mono value={logo} disabled={busy} invalid={!!logoBad} describedBy="org-logo-e" onInput={logo => { setPickProblem(""); edit({ logo }); }} placeholder='<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32">…</svg>' />
            </details>}
          </div>
        </div>

        <div style={{ display: "flex", flexDirection: "column", gap: 22 }}>
          <Section title="About">
            <KV keyWidth={100} rows={[["Name in links", <span class="mono" title="Short name used in links">{info?.slug ?? "—"}</span>], ["Created", info?.createdAt ? fmtDate(info.createdAt) : "—"], ["Portal", s.portalHost || "—"], ["Your role", ROLE_LABEL[s.role as OrgRole] ?? s.role]]} />
          </Section>
        </div>
      </div>
      <div style={{ display: "flex", flexDirection: "column", gap: 26, maxWidth: 760, borderTop: "1px solid var(--hair)", paddingTop: "var(--sp-5)" }}>
        <AccessSettings />
        <BotSharing editable={editable} />
        <Disclosure class="pt-flush-disc" id="org-advanced" title="Advanced" sub="Mail with other organisations, company sign-in, directory groups and security tools" open={advanced ?? anyInUse} onToggle={setAdvanced}>
          <div class="portal-fold-stack">
            <FederationSettings onInUse={mark("mail")} />
            <SsoSection editable={editable} onInUse={mark("sso")} />
            <IdentityGroupsSection editable={editable} onInUse={mark("groups")} />
            <WebhooksSection editable={editable} onInUse={mark("webhooks")} />
          </div>
        </Disclosure>
      </div>
    </Page>
  );
}
