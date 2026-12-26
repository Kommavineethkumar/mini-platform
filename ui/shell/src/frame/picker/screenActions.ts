// What a press on an action of a screen's row does (CONTRACT § 5 "Launcher screens"), the same for a row on the app's own
// screen (Place.tsx) and for one of its things among the launcher's results (foundApp.ts). Every action is looked up in the
// app's own manifest again when it is pressed (`launcherActionAllowed`): an app reaches only itself. An action runs through
// the same path as its own row, as the person, and asks first where that row would (SRC-06).
import type { ActionInfo } from "@mini/types";
import { launcherActionAllowed, launcherItemLink, type LauncherAction, type LauncherAfter } from "@mini/types/launcher";
import { itemLinkWords, parseItemLink } from "@mini/types/itemLink";
import { explain } from "../../api/client";
import { initialValues, schemaToFields, type Field, type FormValues } from "../../state/schema";
import { isRisky, riskSentence } from "../palette/barRows";
import type { RowAction } from "./Actions";
import type { Place, PlaceHost } from "./Place";
import { plain } from "./rows";

export interface ScreenActionDeps {
  appId: string;
  host: PlaceHost;
  push: (p: Place) => void;
  pop: () => void;
  /** What asked is still on screen. */
  live: () => boolean;
  /** Say why something could not be done. */
  fail: (text: string) => void;
  /** `after` of an action that ran: ask for the rows again, or go back one step. */
  refresh: () => void;
  back: () => void;
  /** Actions being looked up or running, each once at a time: a second press would do it twice. */
  pressing: { current: Set<string> };
}

const ICON: Record<LauncherAction["do"], string> = { run: "zap", form: "edit", screen: "list", open: "grid", copy: "copy", insert: "edit", link: "link" };
/** Where an address goes, as a browser reads it: the host of a web address, the address of a mail. */
const siteOf = (url: string): string => { try { const u = new URL(url); return plain(u.host || u.pathname); } catch { return plain(url); } };
const asValues = (fields: readonly Field[], input: Record<string, unknown> | undefined): FormValues =>
  Object.fromEntries(fields.flatMap((f) => (input?.[f.key] === undefined ? [] : [[f.key, f.type === "boolean" ? input[f.key] === true : f.type === "json" ? JSON.stringify(input[f.key]) : String(input[f.key])]])));

export function screenActions({ appId, host, push, pop, live, fail, refresh, back, pressing }: ScreenActionDeps) {
  /** A link to a shared item, in words: what it opens is an app here, not an address. */
  const itemOf = (url: string): string | null => {
    const l = parseItemLink(url), m = l && (host.manifest(l.app) as { name?: string } | undefined);
    if (!l) return null;
    const { words } = itemLinkWords(null, m?.name ? plain(m.name) : l.app, l.key);
    return words.charAt(0).toLowerCase() + words.slice(1);
  };
  const appName = (): string => { const m = host.manifest(appId) as { name?: string } | undefined; return m?.name ? plain(m.name) : "This app"; };
  const done = async (a: ActionInfo, input: Record<string, unknown>, after: LauncherAfter | undefined, asked: boolean, what?: string) => {
    if (!host.stays || !after || after === "close") { host.close(); void host.run(a, input, asked, what); return; }
    const ok = await host.run(a, input, asked, what);
    if (!live() || !ok) return;
    if (after === "back") back();
    else if (after === "refresh") refresh();
  };
  /** Run it, or ask first: the same rule as the action's own row. `inForm`: the form it came from is left once it has run. */
  const run = (a: ActionInfo, input: Record<string, unknown>, after: LauncherAfter | undefined, inForm: boolean, what?: string): Promise<void> | void => {
    if (!isRisky(a)) { if (inForm) pop(); return done(a, input, after, false, what); }
    push({ kind: "ask", title: a.title, icon: "zap", appId, sentence: `${riskSentence(a)} Run it?`, submit: `Run ${a.title}`, danger: a.sideEffect === "destructive",
      done: () => { pop(); if (inForm) pop(); void done(a, input, after, true, what); } });
  };
  const act = async (x: LauncherAction, about?: string): Promise<void> => {
    if (!launcherActionAllowed(host.manifest(appId), x)) { fail(`“${x.title}” is not something this app may do.`); return; }
    switch (x.do) {
      case "open": host.close(); host.open(appId, x.view, x.params); return;
      case "copy": host.close(); host.copy(x.text); return;
      case "insert": host.insert(x.text); return;
      case "link": {
        const go = () => { host.close(); host.link(x.url); };
        // An address can carry what the app knows, so where it goes is read first (CONTRACT § 5 "Launcher screens", Reach).
        if (host.ours(appId)) go();
        else push({ kind: "ask", title: x.title, icon: x.icon ?? "link", appId, sentence: `${appName()} wants to open ${itemOf(x.url) ?? plain(x.url)}`, submit: "Open it", done: go });
        return;
      }
      case "screen": push({ kind: "screen", title: x.title, icon: x.icon, appId, action: x.action, input: x.input ?? {} }); return;
      case "run": case "form": {
        let a: ActionInfo | null;
        try { a = await host.action(appId, x.action); } catch (e) { fail(explain(e)); return; }
        if (!live()) return;
        if (!a) { fail("The app no longer offers that."); return; }
        const found = a, what = about ? `${plain(x.title).replace(/(?:…|\.{3})$/, "")}: ${plain(about)}` : undefined;
        const fields = schemaToFields(found.input);
        if (x.do === "run") { await run(found, x.input ?? {}, x.after, false, what); return; }
        push({ kind: "form", title: x.title, icon: x.icon, appId, note: found.description, fields, values: { ...initialValues(fields), ...asValues(fields, x.input) }, submit: x.title, done: (input) => { void run(found, input, x.after, true, what); } });
      }
    }
  };
  /** `about`: the title of the thing whose action it is, so what is said afterwards names it. */
  const press = async (x: LauncherAction, about?: string) => {
    const what = JSON.stringify([appId, x]);
    if (pressing.current.has(what)) return;
    pressing.current.add(what);
    try { await act(x, about); } finally { pressing.current.delete(what); }
  };
  /** The actions as rows of the Actions menu; the first is what Return does. */
  const rows = (of: readonly LauncherAction[], about?: string): RowAction[] => of.map((x, i) => ({ id: String(i), title: x.do === "link" && !launcherItemLink(x.url) ? `${x.title} · ${siteOf(x.url)}` : x.title, icon: x.icon ?? ICON[x.do], key: x.key, danger: x.tone === "danger", section: x.section, run: () => void press(x, about) }));
  return { press, rows };
}
