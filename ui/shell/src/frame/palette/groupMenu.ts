// The picked things' rows in the launcher's Actions menu and their keys (groupActions.ts says which). While something is picked,
// Return, ⌘K and every action's key are about what is picked, never about the row the selection happens to be on. The floating
// palette asks and copies by itself and hands the rest to the main window by name (groupRun.ts), as one thing's menu does.
import type { ActionInfo } from "@mini/types";
import type { CrossHit } from "../../state/crossSearch";
import type { RowAction } from "../picker/Actions";
import { keyIs } from "../picker/keys";
import type { Place } from "../picker/Place";
import { plain } from "../picker/rows";
import { holdFloating } from "./floating";
import { isRisky, riskSentence } from "./barRows";
import { groupVerbs, namesOf, type GroupVerb } from "./groupActions";
import { elsewhere, hitForPayload } from "./hitRun";
import { SEND_TO_KEY } from "./sendTo";

export interface GroupMenuDeps {
  standalone: boolean;
  actions: readonly ActionInfo[];
  installed: (appId: string) => boolean;
  panes: number;
  agent: boolean;
  push: (p: Place) => void;
  menu: (m: { title: string; find?: string; actions: RowAction[] }) => void;
  close: () => void;
  /** Hand a message to the main window; false when it is too big to be sent, which the launcher then says. */
  send: (payload: Record<string, unknown>) => boolean;
  copied: (text: string) => void;
  notice: (text: string) => void;
  /** Let one go. */
  drop: (h: CrossHit) => void;
  fail: (e: unknown) => void;
  /** Put them into the question in the field. False when they cannot stand there: then the question is asked in a form, with their names. */
  mention?: (hits: readonly CrossHit[]) => boolean;
}

/** One thing's own keys: with several picked they do what fits all, or nothing. */
const ROW_KEYS = ["Mod+Shift+C", "Mod+Shift+D", "Mod+Shift+B", "Mod+Shift+P", "Mod+Shift+R", "Mod+Enter", SEND_TO_KEY];
const pickedWords = (n: number): string => `${n} picked`;

export function groupMenu(d: GroupMenuDeps, hits: readonly CrossHit[]) {
  const verbs = groupVerbs(hits, { actions: d.actions, installed: d.installed, now: Date.now(), panes: d.panes, agent: d.agent });

  const act = (v: GroupVerb): void => {
    const x = v.does, no = hits.map(elsewhere).find(Boolean);
    if (no) { d.notice(no); return; }
    if (x.do === "copy") { void holdFloating(navigator.clipboard.writeText(x.text).then(() => d.copied(x.said), () => d.notice("Mini could not copy that."))); d.close(); return; }
    if (x.do === "ask" && d.mention?.(hits)) return;
    const a = v.action ? d.actions.find((i) => i.id === v.action) : undefined;
    const go = (asked: boolean, text?: string) => {
      const more = { ...(text !== undefined ? { text } : {}) };
      if (d.standalone && !d.send({ kind: "hits", hits: hits.map(hitForPayload), verb: v.id, ...more, ...(asked ? { asked: true } : {}) })) return;
      d.close();
      if (!d.standalone) void import("./groupRun").then((m) => m.runGroup(hits, v.id, { actions: d.actions, asked, ...more })).catch(d.fail);
    };
    const ask = (text?: string) => {
      const risky = a && isRisky(a) ? a : undefined;
      if (!risky && !v.asks) { go(false, text); return; }
      d.push({
        kind: "ask", title: v.title, icon: v.icon, ...(risky ? { appId: risky.appId } : {}), submit: v.title, danger: risky?.sideEffect === "destructive",
        sentence: `${risky ? `${riskSentence(risky)} ` : ""}${plain(`${v.question ?? `${v.title}?`}\n\n${namesOf(hits)}`)}`, done: () => go(true, text),
      });
    };
    if (!v.form) { ask(); return; }
    d.push({ kind: "form", title: v.title.replace(/…$/, ""), icon: v.icon, fields: [{ key: "text", label: v.form.label, type: "string", required: true }], values: { text: v.form.value }, submit: v.form.submit, done: (given) => { ask(String(given.text)); } });
  };

  /** What is picked, one row each: Return lets that one go. */
  const see = (list: readonly CrossHit[]): void => d.menu({
    title: pickedWords(list.length), find: "Find one to let go",
    actions: list.map((h) => ({ id: h.id.replace(/[^\w:.-]/g, "_"), title: `Let go of “${h.title}”`, icon: "x", run: () => { d.drop(h); const left = list.filter((x) => x.id !== h.id); if (left.length) see(left); } })),
  });
  const rows = (): RowAction[] => [
    ...verbs.filter((v) => !v.danger).map((v): RowAction => ({ id: v.id, title: v.title, icon: v.icon, ...(v.key ? { key: v.key } : {}), run: () => act(v) })),
    { id: "see", title: "See what is picked", icon: "layers", run: () => see(hits) },
    ...verbs.filter((v) => v.danger).map((v): RowAction => ({ id: v.id, title: v.title, icon: v.icon, danger: true, section: "away", run: () => act(v) })),
  ];
  const open = () => d.menu({ title: pickedWords(hits.length), actions: rows() });
  const main = verbs[0];
  return {
    /** What Return does, by name. */
    word: main?.title ?? "Actions",
    main: () => { if (main) act(main); else open(); },
    open,
    see: () => see(hits),
    /** A press that is about what is picked. True when it was one, whether or not it did something. */
    key: (e: KeyboardEvent): boolean => {
      const own = verbs.find((v) => v.key && keyIs(v.key, e));
      const enter = e.key === "Enter" && !e.metaKey && !e.ctrlKey && !e.altKey;
      const menu = keyIs("Mod+K", e);
      if (!own && !enter && !menu && !ROW_KEYS.some((k) => keyIs(k, e))) return false;
      e.preventDefault(); e.stopPropagation();
      if (e.repeat) return true;
      if (menu) open(); else if (own) act(own); else if (enter && main) act(main);
      else d.notice(`That does not fit ${hits.length === 1 ? "what is" : `all ${hits.length} things`} picked.`);
      return true;
    },
  };
}
export type GroupMenu = ReturnType<typeof groupMenu>;
