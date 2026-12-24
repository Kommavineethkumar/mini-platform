// Settings › General › Changed from default: every setting that is not how Mini came, where it is, and Put back for one or for all.
import * as MINI from "@mini/types/appIds";
import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import { Button, Dialog, useMakesRoom } from "@mini/kit";
import { eventTaps } from "../../state/store";
import { useRowMotion } from "../common/hooks";
import type { PageProps } from "../common/shell";
import { Loading } from "../common/ui";
import { NOT_LISTED, changedSettings, loadChangedFacts, putSetting, type AppFacts, type ChangedSetting } from "./changedModel";
import { sectionPath } from "./nav";
import { Setting, SettingGroup } from "./SettingsUi";
import "./changedSettings.css";

export function ChangedDialog({ navigate, onClose }: { navigate: PageProps["navigate"]; /** `touched`: something was put back, so what is shown behind should be read again. */ onClose: (touched: boolean) => void }) {
  const [facts, setFacts] = useState<AppFacts>();
  const [busy, setBusy] = useState(false);
  const [said, setSaid] = useState<{ text: string; undo?: readonly ChangedSetting[] }>();
  const touched = useRef(false);
  const box = useRef<HTMLDivElement>(null);
  const focusAt = useRef<number>();
  useEffect(() => { let live = true; void loadChangedFacts().then((f) => { if (live) setFacts(f); }); return () => { live = false; }; }, []);
  const rows = facts ? changedSettings(facts) : [];
  // What was put back goes from the list, or comes back with Undo, and the line that says so makes its room.
  const list = useRef<HTMLUListElement>(null), line = useRef<HTMLDivElement>(null);
  useRowMotion(list, facts ? rows.map((c) => c.id) : undefined);
  useMakesRoom(line, said?.text ?? "");
  /** Sets each of `list` and says how it went; what did not move stays in the list, and its own setter has said why. */
  const turn = async (list: readonly ChangedSetting[], to: "back" | "value", at?: number) => {
    if (busy || !facts) return;
    setBusy(true);
    touched.current = true;
    const done: ChangedSetting[] = [];
    // One at a time: several of them are written to the same place.
    for (const c of list) if (await putSetting(c.id, c[to], facts).catch(() => false)) done.push(c);
    setFacts(await loadChangedFacts());
    setBusy(false);
    focusAt.current = at ?? 0;
    const not = list.length - done.length, left = not ? ` ${not === 1 ? "1 setting" : `${not} settings`} could not be changed.` : "";
    const [one] = done;
    if (!one) setSaid({ text: left.trim() });
    else if (to === "value") setSaid({ text: `${done.length === 1 ? `${one.title} is ${one.now} again.` : "Your settings are as you had them."}${left}` });
    else setSaid({ text: `${done.length === 1 ? `${one.title} is back to ${one.dflt}.` : `${done.length} settings are back to how Mini came.`}${left}`, undo: done });
  };
  // The pressed button has gone with its row: the keyboard goes to the next Put back, or to Undo once none is left.
  useLayoutEffect(() => {
    const at = focusAt.current;
    if (at === undefined || busy) return;
    focusAt.current = undefined;
    const backs = box.current?.querySelectorAll<HTMLElement>(".chg-back") ?? [];
    (backs[Math.min(at, backs.length - 1)] ?? box.current?.querySelector<HTMLElement>(".chg-undo"))?.focus({ preventScroll: true });
  });
  const close = () => onClose(touched.current);
  const show = (c: ChangedSetting) => { close(); navigate("settings", { section: c.section, row: c.row, rowAt: Date.now() }); };
  return (
    <Dialog title="Changed from default" sub={!facts ? undefined : rows.length ? `${rows.length === 1 ? "1 setting is" : `${rows.length} settings are`} not how Mini came.` : undefined} width={620} onClose={close}
      footer={<>{rows.length > 1 && <Button disabled={busy} onClick={() => void turn(rows, "back")}>Put all back</Button>}<Button kind="primary" onClick={close}>Done</Button></>}>
      <div ref={box} class="chg">
        <div ref={line} class="chg-said" role="status">{said && <span>{said.text}</span>}{said?.undo && <Button size="sm" class="chg-undo" disabled={busy} onClick={() => void turn(said.undo ?? [], "value")}>Undo</Button>}</div>
        {!facts ? <Loading rows={3} /> : rows.length ? (
          <ul ref={list} class="chg-list">
            {rows.map((c, i) => (
              <li key={c.id} data-flip-key={c.id} class="chg-row">
                <span class="chg-tx">
                  <span class="chg-t">{c.title}</span>
                  <span class="chg-v"><span class="sr-only">Now </span>{c.now}<span class="muted"> · was {c.dflt}</span></span>
                  <button type="button" class="chg-at" aria-label={`Show ${c.title} in ${sectionPath(c.section)}`} onClick={() => show(c)}>{sectionPath(c.section)}</button>
                </span>
                <Button size="sm" class="chg-back" label={`Put back ${c.title}`} disabled={busy} onClick={() => void turn([c], "back", i)}>Put back</Button>
              </li>
            ))}
          </ul>
        ) : <p class="chg-none">Every setting looked at here is how Mini came.</p>}
        <p class="chg-not">{NOT_LISTED}</p>
      </div>
    </Dialog>
  );
}

export function ChangedSettings({ navigate, onChanged }: Pick<PageProps, "navigate"> & { /** Something was put back while it was open. */ onChanged: () => void }) {
  const [open, setOpen] = useState(false);
  const [facts, setFacts] = useState<AppFacts>();
  // How many there are, kept right while a setting is changed here, in another window or by the agent; nothing until it is known.
  useEffect(() => {
    let live = true;
    const read = () => { void loadChangedFacts().then((f) => { if (live) setFacts(f); }, () => {}); };
    read();
    const tap = (ev: { type?: string; appId?: unknown }) => {
      if (ev.type === "settings.changed") { read(); return; }
      if (ev.type === "app.settings") {
        const appId = typeof ev.appId === "string" ? ev.appId : "";
        if (appId && appId !== MINI.browser && appId !== MINI.voice) return;
        read();
      }
    };
    eventTaps.add(tap);
    return () => { live = false; eventTaps.delete(tap); };
  }, []);
  const count = facts ? changedSettings(facts).length : 0;
  return (
    <SettingGroup>
      <Setting id="changed-settings" title={<>Changed from default{count > 0 && <span class="chg-count num"><span class="sr-only">, </span>{count}<span class="sr-only">{count === 1 ? " setting" : " settings"}</span></span>}</>} sub="See what you changed in Settings, and put any of it back."
        control={<Button onClick={() => setOpen(true)}>See changes</Button>} />
      {open && <ChangedDialog navigate={navigate} onClose={(touched) => { setOpen(false); if (touched) onChanged(); }} />}
    </SettingGroup>
  );
}
