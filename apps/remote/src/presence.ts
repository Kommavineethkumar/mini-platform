// Face ID or a fingerprint before a phone says yes (TRUST-SPEC.md 5.11). Don't allow never comes here.
//
// The Companion app gives the page a bridge, `miniCompanion.authenticate(reason)`, that shows the phone's own sheet (Face ID,
// Touch ID or BiometricPrompt). In a plain phone browser there is no such sheet, so the page asks once more in words instead.

/** Resolves true only when the person confirmed it is them. */
export type PresenceCheck = (reason: string) => Promise<boolean>;

interface CompanionBridge { authenticate(reason: string): Promise<unknown> }

/** The check for this page: the Companion's sheet when there is one, else a plain confirm. Anything else is a no. */
export function presenceCheck(g: typeof globalThis = globalThis): PresenceCheck {
  return async (reason) => {
    const bridge = (g as { miniCompanion?: Partial<CompanionBridge> }).miniCompanion;
    try {
      if (bridge && typeof bridge.authenticate === "function") return (await bridge.authenticate(reason)) === true;
      const confirm = (g as { confirm?: (message: string) => boolean }).confirm;
      return typeof confirm === "function" ? confirm(`${reason}\n\nAllow this one time?`) === true : false;
    } catch {
      return false;
    }
  };
}
