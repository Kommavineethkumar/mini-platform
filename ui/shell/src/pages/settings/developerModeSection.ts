// The confirm before the Settings toggle turns developer mode on: same words as when an app asks (state/developerMode.ts).
import { askConfirm } from "../../state/store";
import { confirmBody, type DevModeInfo } from "../../state/developerModeLogic";

export function askConfirmDevOn(info: DevModeInfo, run: () => void | Promise<void>) {
  askConfirm({ title: "Turn on developer mode?", body: confirmBody(info), confirm: "Turn on", run });
}
