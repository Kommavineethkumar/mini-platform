// What the menu bar popover shows: what is placed there (widgets, quick actions) and which apps may show activities and status items
// there. Its home is Settings › Menu bar in the main window (pages/settings/MenuBar.tsx, flow VOI-13), where the popover's "Customize…"
// leads; the same controls also make up this dialog. The saved choices live in state/menubarPrefs.ts. Changes apply at once.
import { useEffect, useRef } from "preact/hooks";
import { Button, Checkbox, Dialog, Icon } from "@mini/kit";
import { mayShow } from "../state/inProgress";
import { GLANCE_ACTIONS_MAX, GLANCE_WIDGETS_MAX } from "../state/glanceModel";
import {
  addMenubarWidget, customizeRows, isMenubarDefault, menubarActionsFull, menubarPrefs, menubarChoices, menubarWidgetsFull, pinMenubarAction,
  removeMenubarWidget, resetMenubar, saveMenubar, setMenubarAppShown, unpinMenubarAction, wireMenubarPrefs,
} from "../state/menubarPrefs";
import { menubarNote, readForNotes } from "../state/menubarNote";
import { appById, apps } from "../state/store";
import { canChoose, choiceLine, menubarId, openChoices, titleWithChoice } from "../state/widgetOptions";
import { instanceKey } from "../state/widgetsModel";
import { AppIcon } from "../pages/common/ui";
import { LongList } from "../pages/settings/LongList";
import "./topbarActions.css";
import "./menubarCustomize.css";

/** What the row says now, or that it waits until there is something to say; and that what the person chose is not there any more. */
function WidgetNote({ w }: { w: { app: string; widget: string; input?: Record<string, unknown> } }) {
  const note = choiceLine(w)?.text ?? menubarNote(w);
  return note ? <p class="mbc-note">{note}</p> : null;
}

/** The three parts, shared by Settings › Menu bar and the dialog. Each part carries a `data-setting` id so search can land on it. */
export function MenubarCustomizeBody() {
  const p = menubarChoices.value;
  const rows = customizeRows(p, apps.value);
  const wFull = menubarWidgetsFull(p);
  const aFull = menubarActionsFull(p);
  // In a browser nothing else has read them: without this a change here would be saved over the choices made in the app.
  useEffect(wireMenubarPrefs, []);
  const offered = rows.widgets.map((w) => instanceKey(w.app, w.widget, w.input)).join();
  useEffect(() => { let gone = false; void readForNotes(rows.widgets, () => gone); return () => { gone = true; }; }, [offered]);
  // What is on is always in sight, and one turned off here stays where it was pressed.
  const seen = useRef(new Set<string>());
  const stays = (id: string, on: boolean) => { if (on) seen.current.add(id); return seen.current.has(id); };
  return (
    <>
      <section class="mbc-sec" aria-label="Widgets" data-setting="menubar-widgets">
        <h3 class="mbc-h">Widgets <span class="mbc-n num">{p.widgets.length} of {GLANCE_WIDGETS_MAX}</span></h3>
        {rows.widgets.length === 0 ? <p class="mbc-none">No installed app offers a menu bar widget yet.</p> : (
          <div class="tb-cust">
            <LongList rows={rows.widgets} idOf={(w) => `${w.app}/${w.widget}`} words={(w) => `${w.title} ${w.appName}`} noun={["widget", "widgets"]} stays={(w) => stays(`w:${w.app}/${w.widget}`, w.on)}>{(w) => (
              <div class="tb-cust-row">
                {/* Its app's picture, where the quick actions below have their icon: the checkboxes stand in one line. */}
                <span class="mbc-ico" aria-hidden="true"><AppIcon appId={w.app} name={w.appName} size={15} /></span>
                <span class="tb-cust-t">
                  <Checkbox checked={w.on} disabled={!w.on && wFull} label={<>{w.on ? titleWithChoice(w, w.title) : w.title}<span class="mbc-from"> {w.appName}</span></>}
                    onChange={(on) => void saveMenubar(on ? addMenubarWidget(menubarPrefs.peek(), w) : removeMenubarWidget(menubarPrefs.peek(), w, appById.peek()))} />
                  <WidgetNote w={w} />
                </span>
                {w.on && canChoose(w) && <Button size="sm" kind="ghost" label={`Choose what ${w.title} shows`} onClick={() => openChoices("menubar", menubarId(w))}>Choose what it shows…</Button>}
              </div>
            )}</LongList>
          </div>
        )}
        {wFull && <p class="mbc-none">The menu bar holds at most {GLANCE_WIDGETS_MAX} widgets.</p>}
      </section>
      <section class="mbc-sec" aria-label="Quick actions" data-setting="menubar-actions">
        <h3 class="mbc-h">Quick actions <span class="mbc-n num">{p.actions.length} of {GLANCE_ACTIONS_MAX}</span></h3>
        {rows.actions.length === 0 ? <p class="mbc-none">No installed app declares actions yet.</p> : (
          <div class="tb-cust">
            <LongList rows={rows.actions} idOf={(a) => `${a.appId}/${a.id}`} words={(a) => `${a.title} ${a.appName}`} noun={["action", "actions"]} stays={(a) => stays(`a:${a.appId}/${a.id}`, a.on)}>{(a) => (
              <div class="tb-cust-row">
                <Icon name={a.icon ?? "zap"} size={15} />
                <span class="tb-cust-t">
                  <Checkbox checked={a.on} disabled={!a.on && aFull} label={<>{a.title}<span class="mbc-from"> {a.appName}</span></>}
                    onChange={(on) => void saveMenubar(on ? pinMenubarAction(menubarPrefs.peek(), a) : unpinMenubarAction(menubarPrefs.peek(), a))} />
                </span>
              </div>
            )}</LongList>
          </div>
        )}
        {aFull && <p class="mbc-none">The menu bar holds at most {GLANCE_ACTIONS_MAX} quick actions.</p>}
      </section>
      <section class="mbc-sec" aria-label="Apps" data-setting="menubar-apps">
        <h3 class="mbc-h">Activities and status</h3>
        {rows.apps.length === 0 ? <p class="mbc-none">No installed app posts activities or status items.</p> : (
          <div class="tb-cust">
            <LongList rows={rows.apps} idOf={(a) => a.appId} words={(a) => a.name} noun={["app", "apps"]} stays={(a) => stays(`p:${a.appId}`, !a.activities || !a.status)}>{(a) => (
              <div class="tb-cust-row mbc-app">
                <span class="tb-cust-t">{a.name}</span>
                <Checkbox checked={a.activities && mayShow(a.appId)} disabled={!mayShow(a.appId)} label={<>Activities<span class="sr-only"> for {a.name}{mayShow(a.appId) ? "" : ", turned off on the In progress page"}</span></>} onChange={(on) => void saveMenubar(setMenubarAppShown(menubarPrefs.peek(), a.appId, "activities", on))} />
                <Checkbox checked={a.status} label={<>Status<span class="sr-only"> for {a.name}</span></>} onChange={(on) => void saveMenubar(setMenubarAppShown(menubarPrefs.peek(), a.appId, "status", on))} />
              </div>
            )}</LongList>
          </div>
        )}
      </section>
    </>
  );
}

/** Reset to default: back to the default widgets, nothing else placed and every app shown. Off while nothing differs from the default. */
export function MenubarReset() {
  return <Button kind="ghost" disabled={isMenubarDefault(menubarPrefs.value)} onClick={() => void resetMenubar()}>Reset to default</Button>;
}

export function MenubarCustomize({ onClose }: { onClose: () => void }) {
  return (
    <Dialog title="Customise menu bar" sub="Choose what the menu bar shows while Mini runs. The notch island shows the same activities." width={480} onClose={onClose}
      footer={<><MenubarReset /><span style={{ flex: 1 }} /><Button kind="primary" onClick={onClose}>Done</Button></>}>
      <MenubarCustomizeBody />
    </Dialog>
  );
}
