import { useEffect, useState } from "preact/hooks";
import { Button, Field, KV, PageHead, Pill, Section, SettingRow, TextArea } from "@mini/kit";
import * as api from "../portal";
import { Note, Page, run, useBusy } from "../kitx";
import { can } from "../perms";
import { useSession } from "../session";
import { bare, fmtDate, logoProblem } from "../util";

const SWATCHES = ["#1f4fd1", "#2c9f6b", "#d9822b", "#c2477d", "#8a5cd6", "#2b8fbd", "#141416", "#6d7a86"];
const HEX = /^#[0-9a-fA-F]{6}$/;
export function Organisation() {
  const s = useSession();
  const org = bare(s.org.id);
  const info = s.orgInfo;
  const editable = can(s.role, "members.manage");
  const [name, setName] = useState(s.org.name);
  const [color, setColor] = useState(info?.color ?? "");
  const [logo, setLogo] = useState(info?.logoSvg ?? "");
  const [busy, wrap] = useBusy();
  useEffect(() => { setName(info?.name ?? s.org.name); setColor(info?.color ?? ""); setLogo(info?.logoSvg ?? ""); }, [info?.name, info?.color, info?.logoSvg, s.org.name]);

  const colorBad = color !== "" && !HEX.test(color);
  const logoBad = logoProblem(logo);
  const dirty = name.trim() !== (info?.name ?? s.org.name) || color !== (info?.color ?? "") || logo.trim() !== (info?.logoSvg ?? "");
  const save = () => wrap(() => run({ done: "Organisation saved" }, () => api.patchOrg(org, { name: name.trim(), color: color || null, logoSvg: logo.trim() || null }), async () => { await s.reloadOrg(); await s.reloadMe(); }));

  return (
    <Page>
      <PageHead title="Organisation" sub="Name, colour and logo appear on invitations and in the Portal header." right={editable ? <Button kind="primary" disabled={busy || !dirty || !name.trim() || colorBad || !!logoBad} onClick={save}>Save changes</Button> : undefined} />
      {!editable && <Note icon="lock">Only owners and admins can change the organisation.</Note>}
      <div style={{ display: "grid", gridTemplateColumns: "minmax(0,1fr) 300px", gap: 30, alignItems: "start" }}>
        <div style={{ display: "flex", flexDirection: "column", gap: 18, maxWidth: 560 }}>
          <Field label="Name" value={name} disabled={!editable} onInput={setName} error={!name.trim() ? "An organisation needs a name." : undefined} />
          <div>
            <div class="lbl">Colour</div>
            <div style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
              {SWATCHES.map((c) => <button key={c} type="button" disabled={!editable} aria-label={`Use ${c}`} aria-pressed={color.toLowerCase() === c} onClick={() => setColor(c)} style={{ width: 24, height: 24, borderRadius: "50%", border: 0, background: c, boxShadow: color.toLowerCase() === c ? "0 0 0 2px var(--ground), 0 0 0 4px var(--ink)" : "inset 0 0 0 1px var(--hair2)" }} />)}
              <input class="inp mono" aria-label="Colour as hex" placeholder="#1f4fd1" disabled={!editable} value={color} onInput={(e) => setColor((e.target as HTMLInputElement).value.trim())} style={{ width: 110, fontSize: 12, boxShadow: colorBad ? "0 0 0 1.5px var(--danger)" : undefined }} />
              {color && editable && <Button size="sm" kind="ghost" onClick={() => setColor("")}>Clear</Button>}
            </div>
            {colorBad && <div class="hint" role="alert" style={{ color: "var(--danger-ink)" }}>Use a hex colour such as #1f4fd1.</div>}
          </div>
          <div>
            <TextArea label="Logo (SVG)" rows={5} mono value={logo} onInput={setLogo} placeholder='<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32">…</svg>' />
            {logoBad ? <div class="hint" role="alert" style={{ color: "var(--danger-ink)" }}>{logoBad}</div> : <div class="hint">Optional. Square works best. Scripts are not allowed.</div>}
            {logo.trim() && !logoBad && <div style={{ marginTop: 10, display: "flex", alignItems: "center", gap: 10 }}><img alt="Logo preview" width={40} height={40} src={`data:image/svg+xml;utf8,${encodeURIComponent(logo.trim())}`} style={{ borderRadius: 9, background: "var(--raised)", boxShadow: "var(--pill-shadow)", objectFit: "contain" }} /><span class="muted" style={{ fontSize: 12 }}>Preview</span>{editable && <Button size="sm" kind="ghost" onClick={() => setLogo("")}>Remove logo</Button>}</div>}
          </div>
        </div>

        <div style={{ display: "flex", flexDirection: "column", gap: 22 }}>
          <Section title="About">
            <KV keyWidth={90} rows={[["Short name", <span class="mono">{info?.slug ?? "—"}</span>], ["Created", info?.createdAt ? fmtDate(info.createdAt) : "—"], ["Portal", s.portalHost || "—"], ["Your role", s.role]]} />
          </Section>
          <Section title="Joining">
            <div style={{ fontSize: 12.5 }} class="muted">People join by invitation. Create invitations under Members; each one has its own code and expiry, and can be revoked until it is used.</div>
            <Button onClick={() => s.go("members", { invite: "1" })}>Invite people</Button>
          </Section>
          <Section title="Single sign-on" right={<Pill>Not configured</Pill>}>
            <div style={{ fontSize: 12.5 }} class="muted">This portal signs people in with an email address and password. SAML, OIDC and SCIM provisioning are not part of this portal version, so there is nothing to set up here yet.</div>
          </Section>
        </div>
      </div>
    </Page>
  );
}
