// Pick how to reach the microphone: directly with getUserMedia when this frame may, else through the shell (see shellmic.ts).
import type { Meter, Recording, InputDevice } from "./recorder";
import { canRecordDirect, listInputs as listDirect, startMeterOnly as meterDirect, startPartsDirect, startRecording as recordDirect } from "./recorder";
import { type PartsOptions, type PartsRecording, listShellInputs, noShellInput, startShellParts, startShellRecording } from "./shellmic";

type Opts = { deviceId: string; onLevel: (v: number) => void; onRaw?: (v: number) => void; maxMs: number; onAutoStop: () => void };

/** A sandboxed app frame has an opaque origin (`window.origin === "null"`), where getUserMedia always fails. */
export const sandboxed = () => typeof window !== "undefined" && window.origin === "null";
const framed = () => typeof window !== "undefined" && window.parent !== window;

export const canRecord = () => (sandboxed() ? framed() : canRecordDirect());
export const startRecording = (o: Opts): Promise<Recording> => (sandboxed() ? startShellRecording(o) : recordDirect(o));
/** A long recording that is handed over part by part, for the recordings library. */
export const startParts = (o: PartsOptions): Promise<PartsRecording> => (sandboxed() ? startShellParts(o) : startPartsDirect(o));
export const listInputs = (): Promise<InputDevice[]> => (sandboxed() ? listShellInputs() : listDirect());
/** Whether this computer is known to have no microphone. Asked for the Web Speech engine alone: where this frame opens the microphone itself, opening it says so. */
export const noMicrophone = (): Promise<boolean> => (sandboxed() ? noShellInput() : Promise.resolve(false));
/** Level meter for the Web Speech engine. Only possible where the frame can open the microphone itself. */
export const startMeterOnly = (deviceId: string, onLevel: (v: number) => void, onRaw?: (v: number) => void): Promise<Meter | null> => (sandboxed() ? Promise.resolve(null) : meterDirect(deviceId, onLevel, onRaw));
