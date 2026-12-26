// "Ask your notes" (labs): why the model did not answer, in one plain sentence that says what to do. `sent`: whether the model
// was reached, so that the page never says that nothing was sent when it may have been.
export function modelTrouble(e: unknown, online = typeof navigator === "undefined" || navigator.onLine !== false): { why: string; sent: boolean } {
  const code = (e as { code?: string })?.code ?? "", msg = String((e as { message?: string })?.message ?? "").trim();
  switch (code) {
    case "capability_not_granted":
    case "capability_not_declared": return { why: "Notes is not allowed to use your model, so nothing was sent. You can allow it in the Library.", sent: false };
    // Written for people by the host: which rule it was, and what else can be used.
    case "denied_by_rule": return { why: /^[A-Z].{10,300}[.!]$/.test(msg) ? `${msg} Nothing was sent.` : "A rule of your organisation does not allow this, so nothing was sent.", sent: false };
    case "not_found": return { why: "No model is set up yet, so nothing was sent. Add one in Settings › Agent › Models, then ask again.", sent: false };
    case "network_error":
    case "not_in_mini": return { why: "Mini could not be reached, so nothing was sent. Is it still running?", sent: false };
    case "timeout": return { why: "Your model took too long to answer. Ask again in a moment.", sent: true };
    default:
      if (!online) return { why: "You are offline, so your model could not be reached. Ask again once you are connected.", sent: false };
      if (/could not reach/i.test(msg)) return { why: "Your model could not be reached. Check that it is running or that you are connected, then ask again.", sent: false };
      return { why: "Your model could not answer. Ask again in a moment, or check it in Settings › Agent › Models.", sent: true };
  }
}
