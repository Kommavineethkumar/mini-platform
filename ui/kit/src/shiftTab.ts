// Shift+Tab is called "Tab" in every window that loads the kit: the shell and the app frames (see the types file for why).
// Imported first by index.ts, because the first capture listener on a window runs first (popup.ts adds some as it loads).
import { nameShiftTab } from "@mini/types/shiftTab";

nameShiftTab();
