// Open links together (Labs, core setting `labs.openlinks`, off by default; docs/design/open-links.md): one switch every app that offers
// its links shares, and the Browser that opens them. No app can read a core setting, so the shell says it
// (ui/shell/src/frame/openLinksApps.ts): until an app hears that the lab is on, it offers nothing.
//
//   watchOpenLinks(mini);                       // in main.tsx, before the first render
//   const on = openLinksLab.use();              // in a component; `openLinksLab.on` elsewhere
import { createLabSwitch, type LabCommandSource } from "./labSwitch";

/** The command the shell sends (the same name as `OPEN_LINKS_COMMAND` in the shell). */
export const OPEN_LINKS_COMMAND = "labs.openlinks";

/** Whether the shell said the lab is on. */
export const openLinksLab = createLabSwitch(OPEN_LINKS_COMMAND);

/** Follow the shell's word on the lab; returns a function that stops it. Safe to call before the handshake. */
export const watchOpenLinks = (m: LabCommandSource): (() => void) => openLinksLab.watch(m);
