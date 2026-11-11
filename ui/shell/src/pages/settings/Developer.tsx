// Developer: install from file, link a dev app folder, host status and versions.
import { useState } from "preact/hooks";
import { Button, ErrorNote, Field, KV, Pill, Section, SettingRow, Table, Toggle, textPx } from "@mini/kit";
import type { InstalledApp } from "@mini/types";
import { api } from "../../api/client";
import { apps as appsSignal, status as statusSignal } from "../../state";
import { InstallFlow, type InstallTarget } from "../library/InstallFlow";
import { validateFolderPath, validatePackagePath } from "../library/paths";
import { PublishDialog } from "../library/PublishDialog";
import { useContexts } from "../common/data";
import { useAction, useLoad } from "../common/hooks";
import { Code, Loading } from "../common/ui";
import type { PageProps } from "../common/shell";
import { SectionHead } from "./SettingsUi";
import { readDevMode, setDevMode } from "../../state/developerMode";
import { askConfirmDevOn } from "./developerModeSection";
import { RISKS, statusLine, TURNS_ON } from "../../state/developerModeLogic";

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
    <Section title="Developer mode" sub="Inspect Element for web pages and for Mini's own app views">
      <div class="card" style={{ padding: "2px 16px" }}>
        <SettingRow first title="Developer mode" sub={info ? statusLine(info) : "Loading..."}
          control={<Toggle label="Developer mode" on={!!info?.enabled} disabled={!info || !info.allowed || act.busy} onChange={(v) => void toggle(v)} />} />
        <div style={{ padding: "10px 0 14px", fontSize: textPx(12.5), display: "flex", flexDirection: "column", gap: 8 }}>
          <div><b style={{ fontWeight: 600 }}>What it turns on</b></div>
          <ul style={{ margin: 0, paddingLeft: 18 }}>{TURNS_ON.map((t) => <li>{t}</li>)}</ul>
          <div><b style={{ fontWeight: 600 }}>What it risks.</b> <span class="muted">{RISKS}</span></div>
          <div class="muted">Turning it on restarts the Chromium engine, if it is running. Its open pages reload and its sign-ins are kept. Turning it off restarts it again, without the inspector connection. Your organization can lock this off.</div>
        </div>
      </div>
      <ErrorNote error={act.error ?? mode.error} />
    </Section>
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
  const link = useAction();
  const st = status.data ?? statusSignal.value ?? undefined;
  const apps = appsSignal.value;

  const doLink = async () => {
    const e = validateFolderPath(dir);
    setDirErr(e);
    if (e) return;
    const r = await link.run(() => api.devLink(dir.trim()));
    if (r !== undefined) { setLinked(String((r as any)?.app?.id ?? (r as any)?.id ?? dir.trim())); props.toast("Dev app linked. It reloads when its files change."); }
  };
  const doFile = () => {
    const e = validatePackagePath(file);
    setFileErr(e);
    if (e) return;
    setFlow({ source: { kind: "file", path: file.trim() }, name: file.trim().split(/[\\/]/).pop()!.replace(/\.minipkg$/i, "") });
  };

  return (
    <>
      <SectionHead title="Developer" sub="Build, link and publish your own apps" />
      <DeveloperMode toast={props.toast} />
      <Section title="Install from file" sub="A .minipkg you built. Mini shows its permissions before it installs.">
        <div style={{ display: "flex", gap: 8, alignItems: "flex-start" }}>
          <div style={{ flex: 1 }}><Field value={file} onInput={(v) => { setFile(v); setFileErr(undefined); }} placeholder="/Users/you/builds/notes-1.0.0.minipkg" mono error={fileErr} onEnter={doFile} /></div>
          <Button icon="upload" onClick={doFile}>Install</Button>
          <Button icon="send" onClick={() => setPublish(true)}>Publish...</Button>
        </div>
      </Section>
      <Section title="Link a dev app" sub="Point Mini at an app folder. It hot-reloads and shows a Dev build pill.">
        <div style={{ display: "flex", gap: 8, alignItems: "flex-start" }}>
          <div style={{ flex: 1 }}><Field value={dir} onInput={(v) => { setDir(v); setDirErr(undefined); }} placeholder="~/projects/my-app" mono error={dirErr} onEnter={doLink} /></div>
          <Button kind="primary" icon="link" onClick={doLink} disabled={link.busy}>{link.busy ? "Linking..." : "Link folder"}</Button>
        </div>
        {linked && <div style={{ fontSize: textPx(12.5) }}><Pill kind="warn">Dev build</Pill> <span class="muted">Linked {linked}.</span></div>}
        <ErrorNote error={link.error} />
        <div class="muted" style={{ fontSize: textPx(12.5) }}>From a terminal: <span class="mono">mini app new my-app</span>, then <span class="mono">mini app dev</span> inside the folder.</div>
      </Section>
      <Section title="Host" sub="The Mini process on this Mac">
        {!st ? <Loading rows={2} /> : (
          <div class="card" style={{ padding: 16 }}>
            <KV keyWidth={130} rows={[
              ["Version", <span class="num">{st.version}</span>],
              ["Role", st.role],
              ["Profile", <span class="mono" style={{ fontSize: "var(--fs-sm)" }}>{st.profile}</span>],
              ["Running for", uptime(st.uptimeMs)],
              ["Portals", st.portals.length ? st.portals.map((p) => `${p.url.replace(/^https?:\/\//, "")} (${p.status})`).join(", ") : "None connected"],
            ]} />
          </div>
        )}
      </Section>
      <Section title="Installed versions" sub="What is installed in this context">
        <Table<InstalledApp> rows={apps} compact
          empty={<div class="muted" style={{ fontSize: textPx(12.5) }}>No apps installed.</div>}
          onRowClick={(a) => props.navigate("library", { appId: a.id })}
          columns={[
            { key: "n", title: "App", render: (a) => <b style={{ fontWeight: 600 }}>{a.manifest.name}</b> },
            { key: "i", title: "Id", render: (a) => <span class="mono" style={{ fontSize: "var(--fs-sm)" }}>{a.id}</span> },
            { key: "v", title: "Version", render: (a) => <span class="num">{a.version}</span> },
            { key: "s", title: "Source", render: (a) => (a.source === "dev" ? <Pill kind="warn">Dev build</Pill> : a.source) },
            { key: "h", title: "sha256", render: (a) => <span class="mono muted" style={{ fontSize: textPx(11.5) }}>{a.sha256.slice(0, 10)}</span> },
          ]} />
      </Section>
      <Section title="Call an action from a terminal" sub="Every action has a CLI form. The same API serves people, agents and the CLI.">
        <Code copy>{"mini call notes.create.v1 '{\"text\": \"hello\"}'"}</Code>
      </Section>
      {flow && <InstallFlow target={flow} tree={tree.data} toast={props.toast} onClose={() => setFlow(undefined)} onDone={() => { setFlow(undefined); setFile(""); }} />}
      {publish && <PublishDialog tree={tree.data} initialPath={file} onClose={() => setPublish(false)} goAccounts={() => props.navigate("settings", { section: "accounts" })} />}
    </>
  );
}
