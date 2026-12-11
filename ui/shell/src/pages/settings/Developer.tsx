// Developer: install from file (a drop zone, Choose… or a typed path, each previewed before the install review: flow SET-33),
// link a dev app folder, host status and versions.
import { useState } from "preact/hooks";
import { Button, ErrorNote, Field, KV, Pill, Table, Toggle, textPx } from "@mini/kit";
import { api, type ShellApp } from "../../api/client";
import { apps as appsSignal, status as statusSignal } from "../../state";
import { contexts } from "../../state/store";
import { InstallFlow, type InstallTarget } from "../library/InstallFlow";
import { validateFolderPath, validatePackagePath } from "../library/paths";
import { PublishDialog } from "../library/PublishDialog";
import { useContexts } from "../common/data";
import { useAction, useLoad } from "../common/hooks";
import { Code, Loading } from "../common/ui";
import type { PageProps } from "../common/shell";
import { activeOrgName, SectionHead, Setting, SettingGroup } from "./SettingsUi";
import { readDevMode, setDevMode } from "../../state/developerMode";
import { askConfirmDevOn } from "./developerModeSection";
import { RISKS, statusLine, TURNS_ON } from "../../state/developerModeLogic";
import { PackageDropZone, PackagePreviewCard, type PackagePick } from "./PackageDrop";
import { previewOfInspect } from "./packageDrop";
import "./packageDrop.css";

const uptime = (ms: number) => { const m = Math.floor(ms / 60000); return m < 60 ? `${m} min` : m < 1440 ? `${Math.floor(m / 60)} h ${m % 60} min` : `${Math.floor(m / 1440)} d`; };

/** Developer mode: Inspect Element on every engine. The toggle is locked off when the organisation says so. */
export function DeveloperMode(props: { toast: PageProps["toast"] }) {
  const mode = useLoad(() => readDevMode(), []);
  const act = useAction();
  const info = mode.data;
  const toggle = async (on: boolean) => {
    if (!info) return;
    if (on) { askConfirmDevOn(info, async () => { await act.run(() => setDevMode(true)); mode.reload(); props.toast("Developer mode is on."); }); return; }
    await act.run(() => setDevMode(false));
    mode.reload();
    props.toast("Developer mode is off.");
  };
  return (
    <SettingGroup id="developer-mode-group" title="Developer mode" sub="Inspect Element for web pages and for Mini's own app views">
      <Setting id="developer-mode" title="Developer mode" sub={info ? statusLine(info) : "Loading..."} lock={info && !info.allowed ? { who: activeOrgName(contexts.value) } : undefined}
        help={<div style={{ display: "flex", flexDirection: "column", gap: "var(--sp-2)" }}>
          <div><b style={{ fontWeight: "var(--fw-semibold)" }}>What it turns on</b></div>
          <ul style={{ margin: 0, paddingLeft: 18 }}>{TURNS_ON.map((t) => <li>{t}</li>)}</ul>
          <div><b style={{ fontWeight: "var(--fw-semibold)" }}>What it risks.</b> {RISKS}</div>
          <div>Turning it on restarts the Chromium engine, if it is running. Its open pages reload and its sign-ins are kept. Turning it off restarts it again, without the inspector connection. Your organization can lock this off.</div>
        </div>}
        control={<Toggle label="Developer mode" on={!!info?.enabled} disabled={!info || !info.allowed || act.busy} onChange={(v) => void toggle(v)} />} />
      <ErrorNote error={act.error ?? mode.error} />
    </SettingGroup>
  );
}

export function Developer(props: PageProps) {
  const tree = useContexts();
  const status = useLoad(() => api.status(), []);
  const [file, setFile] = useState("");
  const [fileErr, setFileErr] = useState<string | undefined>();
  const [dir, setDir] = useState("");
  const [dirErr, setDirErr] = useState<string | undefined>();
  const [linked, setLinked] = useState<string | undefined>();
  const [flow, setFlow] = useState<InstallTarget | undefined>();
  const [publish, setPublish] = useState(false);
  /** The package read from a drop, Choose… or a typed path, shown before the install review (SET-33). */
  const [picked, setPicked] = useState<PackagePick | undefined>();
  const link = useAction();
  const inspect = useAction();
  const st = status.data ?? statusSignal.value ?? undefined;
  const apps = appsSignal.value;

  const doLink = async () => {
    const e = validateFolderPath(dir);
    setDirErr(e);
    if (e) return;
    const r = await link.run(() => api.devLink(dir.trim()));
    if (r !== undefined) { setLinked(String((r as any)?.app?.id ?? (r as any)?.id ?? dir.trim())); props.toast("Dev app linked. It reloads when its files change."); }
  };
  const doFile = async () => {
    const e = validatePackagePath(file);
    setFileErr(e);
    if (e) return;
    const path = file.trim();
    const source = { kind: "file", path };
    // The host's own preview of a file on disk; an older host without it goes straight to the install review as before.
    let gone = false;
    const r = await inspect.run(() => api.inspectPackage(path).catch((err: unknown) => { if ((err as { status?: number })?.status === 404) { gone = true; return null; } throw err; }));
    if (r) setPicked({ preview: previewOfInspect(r), source });
    else if (gone) setFlow({ source, name: path.split(/[\\/]/).pop()!.replace(/\.minipkg$/i, "") });
  };
  const installPicked = () => {
    if (!picked) return;
    setFlow({ source: picked.source, name: picked.preview.name });
  };

  return (
    <>
      <SectionHead title="Developer" sub="Build, link and publish your own apps" />
      <DeveloperMode toast={props.toast} />
      <SettingGroup id="install-group" title="Install from file">
        <Setting id="install-file" title="Install from file" sub="A .minipkg you built: drop it, choose it or type its path." help="Mini shows what it is and the permissions it asks for before it installs." />
        {picked
          ? <div style={{ padding: "0 0 var(--sp-35)" }}><PackagePreviewCard preview={picked.preview} onInstall={installPicked} onCancel={() => setPicked(undefined)} /></div>
          : <div style={{ padding: "0 0 var(--sp-25)" }}><PackageDropZone onRead={setPicked} /></div>}
        <div style={{ display: "flex", gap: "var(--sp-2)", alignItems: "flex-start", padding: "0 0 var(--sp-35)" }}>
          <div style={{ flex: 1 }}><Field value={file} onInput={(v) => { setFile(v); setFileErr(undefined); }} placeholder="/Users/you/builds/notes-1.0.0.minipkg" mono error={fileErr} onEnter={() => void doFile()} /></div>
          <Button icon="upload" disabled={inspect.busy} onClick={() => void doFile()}>{inspect.busy ? "Reading..." : "Install"}</Button>
          <Button icon="send" onClick={() => setPublish(true)}>Publish...</Button>
        </div>
        <ErrorNote error={inspect.error} />
      </SettingGroup>
      <SettingGroup id="link-group" title="Link a dev app">
        <Setting id="link-dev-app" title="Link a dev app" sub="Point Mini at an app folder." help={<>It hot-reloads and shows a Dev pill. From a terminal: <span class="mono">mini app new my-app</span>, then <span class="mono">mini app dev</span> inside the folder.</>} />
        <div style={{ display: "flex", gap: "var(--sp-2)", alignItems: "flex-start", padding: "0 0 var(--sp-35)" }}>
          <div style={{ flex: 1 }}><Field value={dir} onInput={(v) => { setDir(v); setDirErr(undefined); }} placeholder="~/projects/my-app" mono error={dirErr} onEnter={doLink} /></div>
          <Button kind="primary" icon="link" onClick={doLink} disabled={link.busy}>{link.busy ? "Linking..." : "Link folder"}</Button>
        </div>
        {linked && <div style={{ fontSize: textPx(12.5), padding: "0 0 var(--sp-3)" }}><Pill kind="progress">Dev</Pill> <span class="muted">Linked {linked}.</span></div>}
        <ErrorNote error={link.error} />
      </SettingGroup>
      <SettingGroup id="host-status" title="Host" sub="The Mini process on this Mac">
        {!st ? <Loading rows={2} /> : (
          <div style={{ padding: "var(--sp-2) 0 var(--sp-35)" }}>
            <KV keyWidth={130} rows={[
              ["Version", <span class="num">{st.version}</span>],
              ["Role", st.role],
              ["Profile", <span class="mono" style={{ fontSize: "var(--fs-sm)" }}>{st.profile}</span>],
              ["Running for", uptime(st.uptimeMs)],
              ["Portals", st.portals.length ? st.portals.map((p) => `${p.url.replace(/^https?:\/\//, "")} (${p.status})`).join(", ") : "None connected"],
            ]} />
          </div>
        )}
      </SettingGroup>
      <SettingGroup id="installed-versions" title="Installed versions" sub="What is installed in this context">
        <div style={{ padding: "var(--sp-1) 0 var(--sp-35)" }}>
          <Table<ShellApp> rows={apps} compact
            empty={<div class="muted" style={{ fontSize: textPx(12.5) }}>No apps installed.</div>}
            onRowClick={(a) => props.navigate("library", { appId: a.id })}
            columns={[
              { key: "n", title: "App", render: (a) => <b style={{ fontWeight: "var(--fw-semibold)" }}>{a.manifest.name}</b> },
              { key: "i", title: "Id", render: (a) => <span class="mono" style={{ fontSize: "var(--fs-sm)" }}>{a.id}</span> },
              { key: "v", title: "Version", render: (a) => <span class="num">{a.version}</span> },
              { key: "s", title: "Source", render: (a) => (a.source === "dev" ? <Pill kind="progress">Dev</Pill> : a.source) },
              { key: "h", title: "sha256", render: (a) => <span class="mono muted" style={{ fontSize: textPx(11.5) }}>{a.sha256.slice(0, 10)}</span> },
            ]} />
        </div>
      </SettingGroup>
      <SettingGroup id="call-action" title="Call an action from a terminal" sub="Every action has a CLI form, served by the same API as people and agents.">
        <div style={{ padding: "var(--sp-2) 0 var(--sp-35)" }}><Code copy>{"mini call notes.create.v1 '{\"text\": \"hello\"}'"}</Code></div>
      </SettingGroup>
      {flow && <InstallFlow target={flow} tree={tree.data} toast={props.toast} onClose={() => setFlow(undefined)} onDone={() => { setFlow(undefined); setFile(""); setPicked(undefined); }} />}
      {publish && <PublishDialog tree={tree.data} initialPath={file} onClose={() => setPublish(false)} goAccounts={() => props.navigate("settings", { section: "accounts" })} />}
    </>
  );
}
