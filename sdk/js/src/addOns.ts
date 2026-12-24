// `mini.addOns`: the rows add-ons add to a menu of this app (CONTRACT § 5 "Add-ons in an app's menu").
//
// The app says in its manifest where add-ons may add something (`extensionPoints`), asks for the rows when it opens that menu,
// and runs the one the person picks:
//
//   const rows = await mini.addOns.menu("editor.command");
//   const r = await mini.addOns.run("editor.command", rows[0].id, { text, name });
//   if (r.ok) useAnswer(r.output); else mini.ui.toastError(r.error.message);
//
// A row runs a worker action of the add-on that changes nothing itself, so what happens with the answer is the app's to decide. The
// answer comes from somebody else's code: check it before using it. With no add-ons, or in a shell older than this, the menu is empty.
import type { MiniError } from "@mini/types";
import type { AddOnMenuItem } from "@mini/types/extensionPoints";
import { MiniApiError } from "./errors";
import { isRecord } from "./protocol";

export type AddOnRunResult = { ok: true; output: unknown } | { ok: false; error: MiniError };

export interface MiniAddOns {
  /** The rows add-ons add to `point`, one of this app's own `extensionPoints`. Never rejects for want of an answer: no answer is no rows. */
  menu(point: string): Promise<AddOnMenuItem[]>;
  /** Run a row from `menu` with what this app hands over. Resolves with the add-on's answer, or with an error to show as it is. */
  run(point: string, item: string, input: unknown): Promise<AddOnRunResult>;
}

/** A menu that is about to open does not wait longer than this for its rows. */
export const ADD_ON_MENU_TIMEOUT_MS = 3_000;
/** How long the SDK waits for a row to finish; the host stops the add-on's worker well before. */
export const ADD_ON_RUN_TIMEOUT_MS = 10 * 60_000;

type Requester = (type: string, payload: Record<string, unknown>, timeoutMs: number) => Promise<Record<string, unknown>>;

function itemOf(v: unknown): AddOnMenuItem | null {
  if (!isRecord(v) || typeof v.id !== "string" || typeof v.title !== "string" || typeof v.from !== "string") return null;
  return { id: v.id, title: v.title, from: v.from, ...(typeof v.description === "string" ? { description: v.description } : {}), ...(v.needs === "selection" ? { needs: "selection" as const } : {}) };
}

export function makeAddOns(request: Requester): MiniAddOns {
  return {
    async menu(point) {
      if (typeof point !== "string" || !point) throw new MiniApiError("invalid_input", "point must be the id of one of this app's extensionPoints");
      let m: Record<string, unknown>;
      try { m = await request("addons.menu", { point }, ADD_ON_MENU_TIMEOUT_MS); }
      catch { return []; }
      return Array.isArray(m.items) ? m.items.map(itemOf).filter((x) => x !== null) : [];
    },
    async run(point, item, input) {
      if (typeof point !== "string" || !point || typeof item !== "string" || !item) throw new MiniApiError("invalid_input", "run needs the point and the id of a row from menu");
      const m = await request("addons.run", { point, item, input }, ADD_ON_RUN_TIMEOUT_MS);
      if (m.ok === true) return { ok: true, output: m.output };
      return { ok: false, error: isRecord(m.error) && typeof m.error.message === "string" ? (m.error as unknown as MiniError) : { code: "internal", message: "The add-on did not answer." } };
    },
  };
}
