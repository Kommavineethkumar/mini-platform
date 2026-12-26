// Shared Pre-mended lab state & hook for apps receiving `labs.premended` from the shell.
import { createLabSwitch } from "./labSwitch";

/** The command the shell sends (`PREMENDED_COMMAND` in the shell). */
export const PREMENDED_COMMAND = "labs.premended";

const premended = createLabSwitch(PREMENDED_COMMAND);

/** Whether the shell said Pre-mended is on. */
export const premendedOn = premended.isOn;
/** Set the state (the shell's word; tests). */
export const setPremended = premended.set;
/** Listen for the shell's word on the lab. Returns the unsubscribe. Safe to call before the handshake. */
export const watchPremended = premended.watch;
/** The lab's state, kept current in a component. */
export const usePremended = premended.use;
