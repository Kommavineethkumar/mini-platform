// About: one card with the version (and Copy details for a report: SET-31), updates (check, download, Install and restart: UPD-03) and the data folder; then how updates install, this build and the data by hand; then Licences (docs/LICENSING.md "About > Licences", PL-36, PL-37).
// The notices are embedded in the host binary and served at /licenses/*, so this works in the desktop window and in `mini serve`.
import { useEffect, useRef, useState } from "preact/hooks";
import { Button, Chip, ChipGroup, EmptyPanel, ErrorNote, Field, Kbd, Toggle, useAutoChunk, useUnfold } from "@mini/kit";
import { api, hostUrl, normalizeEngines, type EngineInfo } from "../../api/client";
import { status as statusSignal } from "../../state";
import { useAction, useLoad } from "../common/hooks";
import { STOPS_FROM, useRowStops } from "../common/rowStops";
import { Loading } from "../common/ui";
import { MoreOptions, Room, SectionHead, Setting, SettingGroup } from "./SettingsUi";
import { useSlashFind } from "./slashFind";
import { useCoreSettings } from "./core";
import { APP_UPDATE_SETTING, appUpdate, appUpdateLine, checkAppUpdate, downloadAction, downloadAppUpdate, installAction, installAppUpdate, installing, refreshAppUpdate } from "../../state/appUpdate";
import { DataDetails, DataFolder, realDeps as dataDeps } from "./AboutData";
import { diagnosticsInput } from "./DiagnosticsSummary";
import { diagnosticsSummary } from "./diagnosticsReport";
import { MiniMark } from "./MiniMark";
import { NO_RELEASE_PAGE, UPDATES_MANUAL, buildLine, engineLine, hostLine, releasePage, reportText, versionLine } from "./aboutModel";
import "./settingsPages.css";
import type { ShellOs } from "./dataLocationModel";

export interface LicenseComponent {
  kind: string; name: string; version: string; declaredLicense: string; licenseRelied?: string[]; repository?: string; homepage?: string;
  copyright?: string[]; texts?: string[]; copyleft?: string[]; noLicenseFile?: boolean; platforms?: string[];
}
export interface NotBundled { name: string; where: string; license: string; how: string; ifBundled?: string }
export interface Licenses {
  components: LicenseComponent[];
  texts: Record<string, { license: string; text: string }>;
  notBundled: NotBundled[];
}

/** Shown under Engine packs and kept word for word in `mini --licenses` (crates/mini/src/main.rs). */
export const CHROMIUM_NOTICE =
  "Chrome for Testing, the Chromium engine pack, is downloaded by you from Google. Mini never ships or hosts it. It is Google software under Google's terms, built from Chromium and many third-party components; its open-source notices open at chrome://credits in this engine.";
export const SYSTEM_NOTE =
  "Mini uses the web view of your operating system (WebKitGTK on Linux, WebView2 on Windows, WKWebView on macOS). It is part of your system, not of Mini, and is not included in the list above.";

const url = (p: string) => `${hostUrl()}/licenses/${p}`;
async function get(p: string, as: "text" | "json") {
  const r = await fetch(url(p));
  if (!r.ok) throw new Error(`Could not load the licence file (${r.status}).`);
  return as === "json" ? r.json() : r.text();
}

/** Case-insensitive match on name, licence, kind and version; a blank query keeps everything. */
export function filterComponents(list: LicenseComponent[], q: string): LicenseComponent[] {
  const terms = q.toLowerCase().split(/\s+/).filter(Boolean);
  if (!terms.length) return list;
  return list.filter((c) => {
    const hay = `${c.name} ${c.version} ${c.declaredLicense} ${licenceWords(c.declaredLicense)} ${c.kind}`.toLowerCase();
    return terms.every((t) => hay.includes(t));
  });
}

/**
 * One licence line in one spelling: "Apache-2.0 OR MIT" and "MIT OR Apache-2.0" are the same choice, written both ways by
 * different packages, so the list and its chips say "Apache-2.0 or MIT" for both. An expression with AND, WITH or brackets keeps
 * its own words.
 */
export function licenceWords(declared: string | undefined): string {
  const l = declared?.trim() ?? "";
  if (!/ OR |\//.test(l) || /[()]| AND | WITH /.test(l)) return l;
  return l.split(/ OR |\//).map((x) => x.trim()).filter(Boolean).sort((a, b) => a.localeCompare(b)).join(" or ");
}

/** The licences most packages use, most used first: the chips above the list. At most `max`, and only licences more than one
 *  package uses, so the row stays short and every chip narrows the list to something. */
export function topLicences(list: LicenseComponent[], max = 4): [string, number][] {
  const n = new Map<string, number>();
  for (const c of list) { const l = licenceWords(c.declaredLicense); if (l) n.set(l, (n.get(l) ?? 0) + 1); }
  return [...n].filter(([, k]) => k > 1).sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).slice(0, max);
}

const releaseRepo = import.meta.env.VITE_MINI_RELEASE_REPO;
const PAGE = 60;

function Row({ c, texts }: { c: LicenseComponent; texts: Licenses["texts"] }) {
  const [open, setOpen] = useState(false);
  const row = useRef<HTMLDivElement>(null);
  const unfold = useUnfold(row, open);
  const link = c.repository ?? c.homepage;
  return (
    <div ref={row} class="lic-row" data-name={c.name}>
      <button type="button" class="lic-hit" aria-expanded={open} onClick={() => { unfold(); setOpen(!open); }}>
        <span style={{ flex: 1, minWidth: 0, overflowWrap: "anywhere", fontWeight: "var(--fw-semibold)", fontSize: "var(--fs-body)" }}>{c.name} <span class="muted num" style={{ fontWeight: "var(--fw-regular)" }}>{c.version}</span></span>
        {c.copyleft?.length ? <span class="muted" style={{ fontSize: "var(--fs-meta)" }}>source available</span> : null}
        <span class="muted" style={{ fontSize: "var(--fs-sm)" }}>{licenceWords(c.declaredLicense)}</span>
      </button>
      {open && (
        <div style={{ padding: "0 0 var(--sp-3)", display: "grid", gap: "var(--sp-2)", fontSize: "var(--fs-sm)" }}>
          {c.copyright?.length ? <div>{c.copyright.map((l) => <div>{l}</div>)}</div> : <div class="muted">No copyright line is published for this package.</div>}
          {c.copyleft?.length && link ? <div>{c.copyleft.join(", ")} applies to this package's own files. Unmodified; its source is at <span class="mono">{link}</span>.</div> : link ? <div class="muted mono">{link}</div> : null}
          {(c.texts ?? []).map((id) => texts[id] && (
            <details>
              <summary>{texts[id].license} text</summary>
              {/* biome-ignore lint/a11y/useSemanticElements: words to read, not a set of form fields */}
              {/* biome-ignore lint/a11y/noNoninteractiveTabindex: a scrolling block must take focus so the keyboard can scroll it. */}
              <pre role="group" tabIndex={0} aria-label={`${texts[id].license} text`} style={{ whiteSpace: "pre-wrap", fontSize: "var(--fs-sm)", margin: "var(--sp-15) 0 0", maxHeight: 280, overflow: "auto" }}>{texts[id].text}</pre>
            </details>
          ))}
        </div>
      )}
    </div>
  );
}

export function Licences({ data }: { data: Licenses }) {
  const [q, setQ] = useState("");
  const [lic, setLic] = useState<string | null>(null);
  const findBox = useRef<HTMLDivElement>(null);
  useSlashFind(findBox);
  const rowsBox = useRef<HTMLDivElement>(null);
  const found = filterComponents(data.components, q);
  const hits = lic ? found.filter((c) => licenceWords(c.declaredLicense) === lic) : found;
  const chips = topLicences(data.components);
  const chunk = useAutoChunk(hits.length, { initial: PAGE, step: PAGE, resetKey: `${q}\u0000${lic ?? ""}` });
  const visible = chunk.shown < hits.length ? hits.slice(0, chunk.shown) : hits;
  useRowStops(() => rowsBox.current, ".lic-row", visible.length > STOPS_FROM);
  return (
    <>
      <SettingGroup id="third-party" title="Third-party software" sub={`${data.components.length} packages ship inside Mini. Select one for its copyright and licence text.`}>
        <div style={{ display: "flex", flexDirection: "column", gap: "var(--sp-2)", padding: "var(--sp-2) 0 var(--sp-35)" }}>
          <div ref={findBox} role="search" class="lic-find" onKeyDown={(e) => { if (e.key === "Escape" && q && (e.target as HTMLElement).tagName === "INPUT") { e.preventDefault(); e.stopPropagation(); setQ(""); } }}>
            <Field value={q} onInput={(v) => setQ(v)} placeholder="Search by name or licence" icon="search" name="licence-search"
              trailing={q ? undefined : <span class="muted" title="Press / to search" aria-hidden="true" style={{ display: "inline-flex", pointerEvents: "none" }}><Kbd>/</Kbd></span>} />
          </div>
          {chips.length > 1 && (
            <ChipGroup label="Licence" class="lic-chips">
              <Chip pressed={!lic} onClick={() => setLic(null)}>All</Chip>
              {chips.map(([l]) => {
                const k = found.filter((c) => licenceWords(c.declaredLicense) === l).length;
                return (k > 0 || lic === l) && <Chip key={l} pressed={lic === l} count={k} onClick={() => setLic(lic === l ? null : l)}>{l}</Chip>;
              })}
            </ChipGroup>
          )}
          <div class="muted" style={{ fontSize: "var(--fs-sm)" }} role="status">{hits.length === data.components.length ? `${hits.length} packages` : `${hits.length} of ${data.components.length} packages`}</div>
          <div ref={rowsBox}>{visible.map((c) => <Row key={`${c.kind}:${c.name}@${c.version}`} c={c} texts={data.texts} />)}</div>
          {chunk.hasMore && (
            <>
              <div ref={chunk.sentinelRef} aria-hidden="true" data-auto-chunk-sentinel="" style={{ height: 1, width: "100%", pointerEvents: "none" }} />
              {typeof IntersectionObserver !== "function" && <div><Button onClick={() => void chunk.loadMore()}>Show more</Button></div>}
            </>
          )}
          {!hits.length && <EmptyPanel size="compact" icon={null} title={q.trim() ? <>No package matches "{q.trim()}"{lic ? ` under ${lic}` : ""}.</> : <>No package uses {lic}.</>}
            secondary={{ label: "Clear search", onClick: () => { setQ(""); setLic(null); } }} />}
        </div>
      </SettingGroup>
      <SettingGroup id="engine-packs" title="Engine packs">
        <div style={{ padding: "var(--sp-2) 0 var(--sp-35)", display: "flex", flexDirection: "column", gap: "var(--sp-15)" }}>
          <div style={{ fontSize: "var(--fs-body)" }}>{CHROMIUM_NOTICE}</div>
          <div class="muted" style={{ fontSize: "var(--fs-sm)" }}>H.264 and AAC in Chrome for Testing are covered by Google's personal-use notice, which Mini cannot pass on.</div>
        </div>
      </SettingGroup>
      <SettingGroup id="system-components" title="System components">
        <div style={{ padding: "var(--sp-2) 0 var(--sp-35)", display: "flex", flexDirection: "column", gap: "var(--sp-2)" }}>
          <div style={{ fontSize: "var(--fs-body)" }}>{SYSTEM_NOTE}</div>
          {data.notBundled.map((n) => (
            <div style={{ fontSize: "var(--fs-sm)" }}><b style={{ fontWeight: "var(--fw-semibold)" }}>{n.name}</b> <span class="muted">({n.license}, {n.where})</span><div class="muted">{n.how}</div></div>
          ))}
        </div>
      </SettingGroup>
    </>
  );
}

export interface BuildDeps {
  /** The rows of `GET /api/v1/engines`, or [] when the host has none to give. */
  engines: () => Promise<EngineInfo[]>;
  copy: (text: string) => Promise<void>;
  shellOs: () => ShellOs;
}
export const realBuildDeps: BuildDeps = {
  engines: async () => normalizeEngines(await api.enginesRaw()),
  copy: (text) => navigator.clipboard.writeText(text),
  shellOs: dataDeps.shellOs,
};

const NOTHING_PERSONAL = "Versions and counts only: no names, folders, addresses or anything you wrote.";

/** SET-31: the version, and Copy details for a report. The copy goes to the clipboard only. */
export function VersionRow({ deps = realBuildDeps }: { deps?: BuildDeps }) {
  const { facts, os, engine } = useBuild(deps);
  const [said, setSaid] = useState("");
  const copy = async () => {
    const { shell } = diagnosticsSummary(diagnosticsInput(statusSignal.peek()));
    // The engine's line is above already, with its version.
    try { await deps.copy(reportText(facts, os, engine, shell.filter((l) => l.label !== "Engine"))); setSaid(`Copied. ${NOTHING_PERSONAL}`); } catch { setSaid("Mini could not copy to the clipboard."); }
  };
  return (
    <Setting id="about-version" title="Version" sub={<>{versionLine(facts)}{/* There before it has words, or they are not read out. */}<span role="status" style={{ display: "block" }}>{said}</span></>}
      control={<Button icon="copy" onClick={() => void copy()}>Copy details for a report</Button>} />
  );
}

function useBuild(deps: BuildDeps) {
  const st = statusSignal.value;
  const [engines, setEngines] = useState<EngineInfo[] | undefined>();
  useEffect(() => {
    let live = true;
    deps.engines().then((l) => { if (live) setEngines(l); }, () => { if (live) setEngines([]); });
    return () => { live = false; };
  }, [deps]);
  return { facts: { version: st?.version, api: st?.api, shellBuild: st?.shellBuild, role: st?.role, dev: st?.dev }, os: deps.shellOs(), engine: engineLine(engines) };
}

/** SET-31: Build, Host and Engine, from what the shell already knows. For someone who was asked for them. */
export function BuildRows({ deps = realBuildDeps }: { deps?: BuildDeps }) {
  const { facts, os, engine } = useBuild(deps);
  return (
    <SettingGroup id="build-group" title="This build">
      <Setting id="about-build" title="Build" sub={buildLine(facts, os)} />
      <Setting id="about-host" title="Host" sub={hostLine(facts)} />
      {engine && <Setting id="about-engine" title="Engine" sub={engine} />}
    </SettingGroup>
  );
}

/** Mini's own updates: the newer version if the host found one, a link to its release page, and Check now. */
export function Updates() {
  const [checking, setChecking] = useState(false);
  const s = appUpdate.value;
  const dl = downloadAction(s);
  const inst = installAction(s, installing.value);
  useEffect(() => { void refreshAppUpdate(); }, []);
  const check = async () => { setChecking(true); try { await checkAppUpdate(); } finally { setChecking(false); } };
  return (
    <Setting id="app-update" title="Updates" sub={appUpdateLine(s) || "Looks at the release page for a newer Mini."}
      help="Mini tells you about a new version and links to its release page. It downloads one only when you ask, and keeps it only if it matches the checksum the project signed. It installs one only when you choose Install and restart: it checks the download against the project's release key again, and keeps the Mini you have until the new one has started."
      control={
        <span style={{ display: "inline-flex", flexWrap: "wrap", gap: "var(--sp-2)", alignItems: "center" }}>
          {s?.available && <a class="btn" href={s.available.url} target="_blank" rel="noopener noreferrer">See Mini {s.available.version}</a>}
          {dl && <Button kind="primary" disabled={dl.disabled} onClick={() => void downloadAppUpdate()}>{dl.label}</Button>}
          {inst && <Button kind="primary" disabled={inst.disabled} onClick={() => void installAppUpdate()}>{inst.label}</Button>}
          {s?.configured !== false && <Button disabled={checking} onClick={() => void check()}>{checking ? "Checking…" : "Check now"}</Button>}
        </span>} />
  );
}

/** How updates are looked for and installed: the off switch, and the release page. */
export function UpdateOptions() {
  const cs = useCoreSettings();
  const act = useAction();
  const s = appUpdate.value;
  return (
    <SettingGroup id="updates-group" title="Updates">
      {s?.configured !== false && (
        <Setting id="app-update-auto" title="Check automatically" sub="About once a day, and quietly when you are offline."
          control={<Toggle label="Check for Mini updates automatically" on={cs.get<boolean>(APP_UPDATE_SETTING, true) !== false} disabled={act.busy}
            onChange={(on) => void act.run(async () => { await cs.save(APP_UPDATE_SETTING, on); await refreshAppUpdate(); })} />} />
      )}
      <ManualUpdates available={s?.available} />
      <ErrorNote error={act.error} />
    </SettingGroup>
  );
}

/** UPD-03: how an update gets installed (by Install and restart where Mini can replace itself, by hand elsewhere); Open release page uses the link About already has (or the newer version's page). */
export function ManualUpdates({ available, repo = releaseRepo }: { available?: { url: string } | null; repo?: string }) {
  const page = releasePage(repo, available);
  return (
    <Setting id="app-update-manual" title="How updates install" sub={page ? UPDATES_MANUAL : NO_RELEASE_PAGE}
      control={page ? <a class="btn" href={page} target="_blank" rel="noopener noreferrer">Open release page</a> : undefined} />
  );
}

export function About() {
  const st = statusSignal.value;
  const notices = useLoad(async () => {
    const [license, notice, third] = await Promise.all([get("LICENSE", "text"), get("NOTICE", "text"), get("third-party-licenses.json", "json")]);
    return { license: license as string, notice: notice as string, third: third as Licenses };
  }, []);
  const [show, setShow] = useState<"license" | "notice" | undefined>();
  const d = notices.data;
  return (
    <>
      <SectionHead title="About" sub={st?.version ? `Mini ${st.version}` : "Mini"} right={<span class="about-mark"><MiniMark /></span>} />
      {/* What most people come for: which Mini this is, whether there is a newer one, and where their data is. The rest waits below. */}
      <SettingGroup id="about-group">
        <VersionRow />
        <Updates />
        <DataFolder />
      </SettingGroup>
      <MoreOptions groups name="about-more" summary="More about this Mini · how updates install, this build, uninstalling, deleting your data">
        <UpdateOptions />
        <BuildRows />
        <DataDetails />
      </MoreOptions>
      <MoreOptions groups name="about-notices" summary="Licences and notices">
        <SettingGroup id="licence-group" title="Licence">
          <Setting id="licence" title="Mini licence" sub="Mini is open software under the Apache License 2.0."
            control={<Button onClick={() => setShow(show === "license" ? undefined : "license")}>{show === "license" ? "Hide licence" : "Show licence"}</Button>} />
          <Setting id="notice" title="Notice" sub="Credits and attributions that ship with Mini."
            control={<Button onClick={() => setShow(show === "notice" ? undefined : "notice")}>{show === "notice" ? "Hide notice" : "Show notice"}</Button>} />
          {/* biome-ignore lint/a11y/useSemanticElements: words to read, not a set of form fields */}
          {/* biome-ignore lint/a11y/noNoninteractiveTabindex: a scrolling block must take focus so the keyboard can scroll it. */}
          <Room shows={d && show ? show : ""}>{d && show && <pre key={show} role="group" tabIndex={0} aria-label={show === "license" ? "Mini licence" : "Notice"} style={{ whiteSpace: "pre-wrap", fontSize: "var(--fs-sm)", margin: "0 0 var(--sp-35)", maxHeight: 360, overflow: "auto" }} data-name={show}>{show === "license" ? d.license : d.notice}</pre>}</Room>
        </SettingGroup>
        {notices.loading && !d ? <Loading rows={4} /> : null}
        <ErrorNote error={notices.error} />
        {d && <Licences data={d.third} />}
      </MoreOptions>
    </>
  );
}
