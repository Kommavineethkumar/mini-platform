// "Make an app from this…" in a thing's More menu (Labs: Make an app from this, core setting `labs.makeapp`). The shell tells an app
// whether to offer it (ui/shell/src/frame/makeApp.ts): only while the lab is on and Builder is here. What is handed over is
// `@mini/sdk`'s `makeAppRequest`; this is only the switch, so a menu row is
//
//   watchMakeApp(mini);                                              // once, before the handshake
//   const makeApp = useMakeApp();                                    // in the view
//   {makeApp && <MenuItem icon="app" onClick={() => void mini.intents.send(makeAppRequest({ … }))}>{MAKE_APP_LABEL}</MenuItem>}
import { createLabSwitch, type LabCommandSource } from "./labSwitch";

/** Whether to offer it here. Tests set it with `makeAppSwitch.set`. */
export const makeAppSwitch = createLabSwitch("labs.makeapp");
/** Listen for the shell. Call before the handshake, so nothing said right after it is missed. */
export const watchMakeApp = (m: LabCommandSource): (() => void) => makeAppSwitch.watch(m);
export const useMakeApp = (): boolean => makeAppSwitch.use();
