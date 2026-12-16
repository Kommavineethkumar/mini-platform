const byId = id => document.getElementById(id);
byId("host").textContent = location.host;
if (byId("form")) {
  const token = decodeURIComponent(location.pathname.split("/").pop());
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
