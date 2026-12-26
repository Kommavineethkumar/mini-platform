// The start page (Labs): its keys, written once for where they are heard and where they are listed.
import { isApplePlatform } from "@mini/kit";

const mac = isApplePlatform();
export const GO_TO = "Mod+Shift+G";
export const BACK = mac ? "Mod+[" : "Alt+ArrowLeft", FORWARD = mac ? "Mod+]" : "Alt+ArrowRight";
