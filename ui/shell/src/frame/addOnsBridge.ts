// Add-ons in an app's own menu (CONTRACT § 5 "Add-ons in an app's menu"): an app asks for the rows add-ons add to one of its
// points (`addons.menu`) and has the shell run the row the person picked (`addons.run`).
//
// The shell stands between the two: the rows come from the manifests of the add-ons that are installed and on, never from the asking
// app, and a row that is not among them when it is run is refused. The app learns a row's words and the add-on's name; the add-on
// gets what the app hands over and nothing about its screen. The action behind a row is one that changes nothing
// (`sideEffect: "none"`), so it runs without a question; rules and blocks for it still apply at the host.
import type { MiniError } from "@mini/types";
import { ADD_ON_DATA_MAX } from "@mini/types/extensionPoints";
import { api, explain } from "../api/client";
import { kindOf, refreshAddOnHosts } from "../state/addOnLoad";
import { menuRowsFor, type MenuRow } from "../state/contributions";
import { appById, apps } from "../state/store";
import { handleCentrally, post, type FrameCtx } from "./bridge";

/** The rows for `point` of app `hostId` now, reading the manifest of any add-on not read yet. */
async function rowsFor(hostId: string, point: string): Promise<MenuRow[]> {
  const host = appById.value.get(hostId)?.manifest;
  if (!host?.extensionPoints) return [];
  const list = apps.value;
  await refreshAddOnHosts(list, (id) => api.app(id));
  const on = list.filter((a) => kindOf(a) === "plugin" && a.enabled !== false).map((a) => ({ id: a.id, name: a.manifest.name }));
  return menuRowsFor(host, point, on);
}

type RunResult = { ok: true; output: unknown } | { ok: false; error: MiniError };
const failed = (code: MiniError["code"], message: string): RunResult => ({ ok: false, error: { code, message } });

/** Run row `itemId` of `point` in app `hostId` with `input`. Never throws: an error says which add-on it was. */
export async function runAddOnRow(hostId: string, point: string, itemId: string, input: unknown): Promise<RunResult> {
  const row = (await rowsFor(hostId, point)).find((r) => r.item.id === itemId);
  if (!row) return failed("not_found", "That add-on is off or was removed.");
  const from = row.item.from;
  try {
    const r = await api.invoke({ action: row.action, input });
    if (r.status === "pending") return failed("request_denied", `${from} is waiting for your approval in Requests. Try again once you have answered.`);
    if (r.status === "denied") return failed(r.error.code, `${from}: ${r.error.message}`);
    if ((JSON.stringify(r.output) ?? "").length > ADD_ON_DATA_MAX) return failed("invalid_input", `${from} sent back more than Mini can hand over.`);
    return { ok: true, output: r.output };
  } catch (e) { return failed("internal", `${from}: ${explain(e)}`); }
}

const onMenu = async (ctx: FrameCtx, msg: { id: string; point: string }) =>
  post(ctx, { type: "addons.menu.result", re: msg.id, items: (await rowsFor(ctx.appId, msg.point)).map((r) => r.item) });
const onRun = async (ctx: FrameCtx, msg: { id: string; point: string; item: string; input: unknown }) =>
  post(ctx, { type: "addons.run.result", re: msg.id, ...(await runAddOnRow(ctx.appId, msg.point, msg.item, msg.input)) });

let installed = false;
export function installAddOns() {
  if (installed) return;
  installed = true;
  handleCentrally("addons.menu", (ctx, msg) => { void onMenu(ctx, msg); });
  handleCentrally("addons.run", (ctx, msg) => { void onRun(ctx, msg); });
}
