// This device's name until the host lists itself, as the host gives it (environments/manager.rs `local_name`).
const PLATFORM = typeof window === "undefined" ? undefined : (window as unknown as { __MINI__?: { platform?: string } }).__MINI__?.platform;
/** "This Mac", "This PC" or "This computer". */
export const THIS_DEVICE = PLATFORM === "macos" ? "This Mac" : PLATFORM === "windows" ? "This PC" : "This computer";
