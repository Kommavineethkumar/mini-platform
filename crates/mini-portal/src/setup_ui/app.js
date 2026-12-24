// The portal's setup page (setup_page.rs). It keeps the setup code, the password and the sign-in only in this page's memory.
"use strict";
(() => {
  const byId = (id) => document.getElementById(id);
  const SCREENS = ["loading", "account", "signin", "team", "ready"];
  let session = "";
  let code = "";
  let org = null;
  let workspace = null;

  byId("host").textContent = location.host;
  // The printed link carries the code after "#". Take it, then take it out of the address bar and the history.
  const given = /^#code=([A-Za-z0-9-]{1,64})$/.exec(location.hash);
  if (given) code = given[1];
  if (location.hash) history.replaceState(null, "", location.pathname);

  function show(id) {
    for (const s of SCREENS) byId(s).hidden = s !== id;
    const heading = byId(id).querySelector("h1");
    const first = byId(id).querySelector("form input:not([type=radio])");
    const field = [...byId(id).querySelectorAll("form input:not([type=radio])")].find((i) => !i.value && i.offsetParent !== null);
    (id === "ready" ? heading : field || first || heading)?.focus();
  }

  /** One call to the portal. Throws an Error whose message is for the person; `reason` says which refusal it was. */
  async function call(method, path, body) {
    let response;
    try {
      response = await fetch(`/portal/v1/${path}`, {
        method, cache: "no-store", redirect: "error",
        headers: { ...(body ? { "Content-Type": "application/json" } : {}), ...(session ? { Authorization: `Bearer ${session}` } : {}) },
        ...(body ? { body: JSON.stringify(body) } : {}),
      });
    } catch {
      throw new Error("The portal did not answer. Check that it is running, then try again.");
    }
    const data = await response.json().catch(() => ({}));
    if (response.ok) return data;
    const e = new Error(response.status === 429 ? "Too many tries. Wait a minute, then try again." : data.error?.message || "That did not work. Try again.");
    e.reason = data.error?.detail?.reason;
    throw e;
  }

  /** Runs a form's work once at a time, with its button waiting and its problem shown beside the fields. */
  function onSubmit(form, work) {
    const button = form.querySelector("button[type=submit]"), problem = form.querySelector(".problem");
    form.addEventListener("submit", async (event) => {
      event.preventDefault();
      if (button.disabled) return;
      button.disabled = true;
      problem.textContent = "";
      try {
        await work();
      } catch (e) {
        problem.textContent = e.message;
        problem.focus();
      } finally {
        button.disabled = false;
      }
    });
  }

  const formOf = (id) => byId(id).querySelector("form");

  /** After signing in: finish what is missing, or show the portal as it stands. */
  async function carryOn() {
    const me = await call("GET", "me");
    if (!me.user?.isOperator) {
      session = "";
      throw new Error("That account does not run this portal. Sign in with the one that does, or connect to the portal from Mini.");
    }
    org = (me.orgs || []).find((o) => o.workspaces?.length) || (me.orgs || [])[0] || null;
    workspace = org?.workspaces?.[0] || null;
    if (!org || !workspace) {
      if (org) byId("team-name").value = org.name;
      byId("team-name").readOnly = !!org;
      const settings = (await call("GET", "admin/settings")).settings;
      byId("join-choice").hidden = settings.signUp.fixed;
      return show("team");
    }
    return ready();
  }

  onSubmit(formOf("account"), async () => {
    const typed = byId("code").value.trim();
    const password = byId("password");
    try {
      const made = await call("POST", "auth/register", { email: byId("email").value, name: byId("name").value, password: password.value, setupCode: code || typed });
      session = made.token;
    } catch (e) {
      // A code from an old link: ask for the one that is shown now.
      if (/^setup_code_/.test(e.reason || "")) { code = ""; byId("code-row").hidden = false; byId("code").required = true; }
      throw e;
    }
    password.value = "";
    code = "";
    await carryOn();
  });

  onSubmit(formOf("signin"), async () => {
    const password = byId("in-password");
    session = "";
    session = (await call("POST", "auth/login", { email: byId("in-email").value, password: password.value })).token;
    password.value = "";
    await carryOn();
  });

  /** The address this page was opened at, when other computers can use it too. */
  function sharedAddress() {
    const local = /^(localhost|127(\.\d+){3}|\[::1\])$/.test(location.hostname);
    return local ? null : location.origin;
  }

  onSubmit(formOf("team"), async () => {
    const settings = (await call("GET", "admin/settings")).settings;
    const patch = {};
    const join = document.querySelector('input[name="join"]:checked')?.value;
    if (!settings.signUp.fixed && join) patch.signUp = join;
    if (!settings.publicUrl.fixed && !settings.publicUrl.value && sharedAddress()) patch.publicUrl = sharedAddress();
    if (Object.keys(patch).length) await call("PATCH", "admin/settings", patch);
    // Kept as each is made, so trying again after a failure never makes a second team.
    org ||= (await call("POST", "orgs", { name: byId("team-name").value.trim() })).org;
    byId("team-name").readOnly = true;
    workspace ||= (await call("POST", `orgs/${encodeURIComponent(org.id)}/workspaces`, { name: byId("workspace").value.trim() })).workspace;
    await ready();
  });

  function fill(settings) {
    byId("set-join").value = settings.signUp.value;
    byId("set-join").disabled = settings.signUp.fixed;
    byId("set-join-fixed").hidden = !settings.signUp.fixed;
    byId("set-url").value = settings.publicUrl.value || "";
    byId("set-url").disabled = settings.publicUrl.fixed;
    byId("set-url-fixed").hidden = !settings.publicUrl.fixed;
    byId("settings-form").querySelector("button").hidden = settings.signUp.fixed && settings.publicUrl.fixed;
    byId("address").value = settings.publicUrl.value || location.origin;
  }

  async function ready() {
    byId("ready-title").textContent = `${org.name} is ready`;
    fill((await call("GET", "admin/settings")).settings);
    show("ready");
  }

  onSubmit(byId("settings-form"), async () => {
    const patch = {};
    byId("settings-saved").textContent = "";
    if (!byId("set-join").disabled) patch.signUp = byId("set-join").value;
    if (!byId("set-url").disabled) patch.publicUrl = byId("set-url").value.trim() || null;
    fill((await call("PATCH", "admin/settings", patch)).settings);
    byId("settings-saved").textContent = "Saved.";
  });

  function copyInto(button, input) {
    button.addEventListener("click", async () => {
      input.select();
      // Without a clipboard (a page opened over plain http), the text stays selected to be copied by hand.
      const done = await navigator.clipboard?.writeText(input.value).then(() => true, () => false);
      button.textContent = done ? "Copied" : "Selected";
      setTimeout(() => { button.textContent = "Copy"; }, 2000);
    });
  }
  copyInto(byId("copy-address"), byId("address"));

  function invited(email, made) {
    const li = document.createElement("li"), who = document.createElement("strong"), row = document.createElement("p");
    const text = document.createElement("input"), copy = document.createElement("button");
    who.textContent = email;
    row.className = "copy";
    text.readOnly = true;
    text.value = made.url || made.token;
    text.setAttribute("aria-label", `${made.url ? "Invitation link" : "Invitation code"} for ${email}`);
    copy.type = "button";
    copy.textContent = "Copy";
    copyInto(copy, text);
    row.append(text, copy);
    li.append(who, row);
    byId("invites").prepend(li);
  }

  onSubmit(byId("invite-form"), async () => {
    const box = byId("people");
    const people = [...new Set(box.value.split(/[\s,;]+/).map((p) => p.trim()).filter(Boolean))];
    const failed = [];
    let why = "";
    for (const email of people) {
      try {
        invited(email, await call("POST", `orgs/${encodeURIComponent(org.id)}/invites`, { email, role: "member", workspaceIds: [workspace.id] }));
      } catch (e) {
        failed.push(email);
        why = e.message;
      }
    }
    // Only who is still to be invited stays in the box.
    box.value = failed.join("\n");
    if (failed.length) throw new Error(failed.length === 1 ? `${failed[0]}: ${why}` : `${failed.length} people were not invited. ${why}`);
  });

  (async () => {
    try {
      const { needsOperator } = await call("GET", "setup");
      if (!needsOperator) return show("signin");
      byId("code-row").hidden = !!code;
      byId("code").required = !code;
      show("account");
    } catch (e) {
      byId("loading").firstElementChild.textContent = e.message;
    }
  })();
})();
