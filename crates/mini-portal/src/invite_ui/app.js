const byId = id => document.getElementById(id);
byId("host").textContent = location.host;
// The organisation's colour on the main button, with whichever of black and white reads better on it (always over 4.5:1).
const colour = document.querySelector('meta[name="org-colour"]')?.content;
if (colour && /^#[0-9a-f]{6}$/i.test(colour)) {
  const [r, g, b] = [1, 3, 5].map(i => parseInt(colour.slice(i, i + 2), 16) / 255)
    .map(c => c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
  const light = 0.2126 * r + 0.7152 * g + 0.0722 * b;
  document.documentElement.style.setProperty("--accent", colour);
  document.documentElement.style.setProperty("--accent-ink", light > 0.179 ? "#000" : "#fff");
}
if (byId("form")) {
  const token = decodeURIComponent(location.pathname.split("/").pop());
  // The same invite, opened in Mini on this computer. Mini shows it and joins only when the person says so.
  for (const link of document.querySelectorAll("[data-open-mini]")) link.href = `mini://join?portal=${encodeURIComponent(location.origin)}&token=${encodeURIComponent(token)}`;
  const password = byId("password");
  const switchButton = byId("switch");
  let signingIn = !switchButton;
  function mode(signIn) {
    signingIn = signIn;
    byId("name-row").hidden = signIn;
    byId("name").required = !signIn;
    password.value = "";
    password.autocomplete = signIn ? "current-password" : "new-password";
    byId("submit").textContent = signIn ? "Sign in and join" : "Create account and join";
    byId("switch").textContent = signIn ? "Create a new account" : "I already have an account";
    byId("error").textContent = "";
    (signIn ? password : byId("name")).focus();
  }
  if (switchButton) switchButton.onclick = () => mode(!signingIn);
  async function post(path, body, session) {
    const headers = { "Content-Type": "application/json" };
    if (session) headers.Authorization = `Bearer ${session}`;
    const response = await fetch(`../portal/v1/${path}`, {
      method: "POST", headers, body: JSON.stringify(body), redirect: "error", cache: "no-store",
    });
    const data = await response.json();
    if (!response.ok) {
      if (!signingIn && response.status === 409) mode(true);
      throw new Error(data.error?.message || "Unable to join. Try again.");
    }
    return data;
  }
  byId("form").onsubmit = async event => {
    event.preventDefault();
    if (byId("submit").disabled) return;
    byId("submit").disabled = true;
    if (switchButton) switchButton.disabled = true;
    byId("error").textContent = "";
    const credentials = { email: byId("email").value, password: password.value };
    try {
      let joined;
      if (signingIn) {
        const session = await post("auth/login", credentials);
        joined = await post("invites/accept", { token }, session.token);
      } else {
        const result = await post("auth/register", { ...credentials, name: byId("name").value, inviteToken: token });
        joined = result.invite;
      }
      byId("joined").textContent = `You joined ${joined.org.name} as ${joined.membership.role}`;
      const address = byId("portal-address");
      if (address) {
        // The address of this browser session, never the invitation URL or its token.
        address.value = location.origin;
        byId("portal-address-row").hidden = false;
      }
      byId("enroll").hidden = true;
      byId("success").hidden = false;
      byId("joined").focus();
    } catch (err) {
      byId("error").textContent = err instanceof TypeError ? "Could not complete enrollment. Check your connection and try again." : err.message;
      byId("error").focus();
    } finally {
      password.value = "";
      byId("submit").disabled = false;
      if (switchButton) switchButton.disabled = false;
    }
  };
}
