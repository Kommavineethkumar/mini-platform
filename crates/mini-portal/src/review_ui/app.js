// Mini review (Prompt 36): read a request and its evidence on a phone, then comment or answer it.
// Plain script, no build step, no third-party code. Everything shown is set with textContent, never as markup.
(function () {
  "use strict";

  var API = "/portal/v1";
  var TOKEN_KEY = "mini.review.token";
  var LAST_USER_KEY = "mini.review.user";
  var DRAFT_PREFIX = "mini.review.draft.";
  var DRAFT_DAYS = 7;
  var NOTE_MAX = 1000; // the server's limit for a decision note
  var COMMENT_MAX = 4000;
  var TIMEOUT_MS = 20000;

  var main = document.getElementById("main");
  var live = document.getElementById("live");
  var net = document.getElementById("net");
  var who = document.getElementById("who");
  var signoutBtn = document.getElementById("signout");

  var state = { me: null, org: null, view: null, busy: false, token: null };

  // ---------------------------------------------------------------- storage (each call survives a blocked store)
  function sget(store, key) { try { return store.getItem(key); } catch (e) { return null; } }
  function sset(store, key, value) { try { store.setItem(key, value); return true; } catch (e) { return false; } }
  function sdel(store, key) { try { store.removeItem(key); } catch (e) { /* ignore */ } }

  state.token = sget(window.sessionStorage, TOKEN_KEY);

  // ---------------------------------------------------------------- drafts
  // A draft lives only in this browser's local storage under the account and task. It is never put in the page title,
  // a notification, a badge or a URL, and it is cleared when the person signs out.
  function draftKey(taskId) { return DRAFT_PREFIX + (state.me ? state.me.id : sget(window.localStorage, LAST_USER_KEY) || "") + "." + taskId; }
  function loadDraft(taskId) {
    var raw = sget(window.localStorage, draftKey(taskId));
    if (!raw) return "";
    try {
      var d = JSON.parse(raw);
      if (!d || typeof d.text !== "string" || Date.now() - d.at > DRAFT_DAYS * 86400000) { sdel(window.localStorage, draftKey(taskId)); return ""; }
      return d.text;
    } catch (e) { return ""; }
  }
  function saveDraft(taskId, text) {
    if (!text) { sdel(window.localStorage, draftKey(taskId)); return true; }
    return sset(window.localStorage, draftKey(taskId), JSON.stringify({ text: text, at: Date.now() }));
  }
  function clearDrafts() {
    var prefix = DRAFT_PREFIX + (state.me ? state.me.id : sget(window.localStorage, LAST_USER_KEY) || "") + ".";
    try {
      var doomed = [];
      for (var i = 0; i < window.localStorage.length; i++) { var k = window.localStorage.key(i); if (k && k.indexOf(prefix) === 0) doomed.push(k); }
      doomed.forEach(function (k) { window.localStorage.removeItem(k); });
    } catch (e) { /* ignore */ }
  }

  // ---------------------------------------------------------------- small helpers
  function h(tag, attrs) {
    var el = document.createElement(tag);
    if (attrs) Object.keys(attrs).forEach(function (k) {
      var v = attrs[k];
      if (v === false || v == null) return;
      if (k === "text") el.textContent = v;
      else if (k.slice(0, 2) === "on") el.addEventListener(k.slice(2), v);
      else el.setAttribute(k, v === true ? "" : v);
    });
    var add = function (c) {
      if (c == null || c === false) return;
      if (Array.isArray(c)) { c.forEach(add); return; }
      el.appendChild(typeof c === "string" ? document.createTextNode(c) : c);
    };
    for (var i = 2; i < arguments.length; i++) add(arguments[i]);
    return el;
  }
  function bare(id) { id = String(id || ""); var i = id.lastIndexOf("/"); return i >= 0 ? id.slice(i + 1) : id; }
  function say(msg) { live.textContent = ""; setTimeout(function () { live.textContent = msg; }, 30); }
  function when(ms) { try { return new Date(ms).toLocaleString([], { dateStyle: "medium", timeStyle: "short" }); } catch (e) { return ""; } }
  function show(nodes, focusHeading) {
    main.replaceChildren.apply(main, nodes.filter(Boolean));
    var head = main.querySelector("h1");
    if (focusHeading !== false && head) { head.setAttribute("tabindex", "-1"); head.focus({ preventScroll: false }); }
  }
  function notice(kind, text, extra) {
    return h("div", { class: "notice " + kind, role: kind === "error" ? "alert" : "status" }, h("p", { text: text }), extra || null);
  }

  // ---------------------------------------------------------------- API
  function ApiErr(status, code, message, body) { this.status = status; this.code = code; this.message = message; this.body = body; }
  function NetErr(message) { this.network = true; this.message = message; }

  function api(method, path, body) {
    var ctl = typeof AbortController === "function" ? new AbortController() : null;
    var timer = ctl ? setTimeout(function () { ctl.abort(); }, TIMEOUT_MS) : null;
    var headers = { "Accept": "application/json" };
    if (body !== undefined) headers["Content-Type"] = "application/json";
    if (state.token) headers["Authorization"] = "Bearer " + state.token;
    return fetch(API + path, {
      method: method, headers: headers, cache: "no-store", credentials: "omit", referrerPolicy: "no-referrer",
      body: body === undefined ? undefined : JSON.stringify(body), signal: ctl ? ctl.signal : undefined
    }).then(function (res) {
      return res.text().then(function (text) {
        var json = null;
        try { json = text ? JSON.parse(text) : null; } catch (e) { /* not JSON */ }
        if (res.ok) return json;
        var e = json && json.error ? json.error : {};
        throw new ApiErr(res.status, e.code || "", e.message || "That did not work.", json);
      });
    }, function () {
      throw new NetErr("No connection to the portal.");
    }).then(function (v) { if (timer) clearTimeout(timer); return v; }, function (e) {
      if (timer) clearTimeout(timer);
      if (e instanceof ApiErr && e.status === 401 && state.token) { expireSession(); }
      throw e;
    });
  }

  function why(e) {
    if (e && e.network) return "You are offline or the portal cannot be reached.";
    if (e instanceof ApiErr) {
      if (e.status === 403) return e.message || "You do not have permission for that.";
      if (e.status === 404) return "That request is gone, or you can no longer see it.";
      if (e.status === 429) return "Too many tries. Wait a moment, then try again.";
      return e.message;
    }
    return "Something went wrong. Try again.";
  }

  // ---------------------------------------------------------------- connection banner
  function syncNet() {
    var off = navigator.onLine === false;
    net.hidden = !off;
    net.textContent = off ? "You are offline. You can keep reading and typing; your draft is saved on this phone. Sending waits until you are back online." : "";
    if (!off && state.view && state.view.refresh) state.view.refresh(true);
  }
  window.addEventListener("online", syncNet);
  window.addEventListener("offline", syncNet);
  document.addEventListener("visibilitychange", function () {
    if (document.visibilityState === "visible" && state.view && state.view.refresh) state.view.refresh(true);
  });

  // ---------------------------------------------------------------- session
  function setSession(token) {
    state.token = token;
    if (token) sset(window.sessionStorage, TOKEN_KEY, token); else sdel(window.sessionStorage, TOKEN_KEY);
  }
  function expireSession() {
    setSession(null);
    state.view = null;
    signIn("Your session ended. Sign in again to carry on. Anything you typed is still saved on this phone.");
  }
  function signOut() {
    var done = function () {
      clearDrafts();
      setSession(null);
      state.me = null; state.org = null; state.view = null;
      sdel(window.localStorage, LAST_USER_KEY);
      who.hidden = true; signoutBtn.hidden = true;
      signIn("You are signed out. Drafts on this phone were cleared.");
    };
    api("POST", "/auth/logout").then(done, done);
  }
  signoutBtn.addEventListener("click", signOut);
  document.getElementById("home-link").addEventListener("click", function () { if (state.me) setTimeout(route, 0); });

  function signIn(message) {
    who.hidden = true; signoutBtn.hidden = true;
    var email = h("input", { id: "email", type: "email", name: "email", autocomplete: "username", autocapitalize: "none", spellcheck: "false", inputmode: "email", required: true });
    var pw = h("input", { id: "pw", type: "password", name: "password", autocomplete: "current-password", required: true });
    var status = h("div", { id: "signin-status" });
    var btn = h("button", { type: "submit", class: "primary", text: "Sign in" });
    var form = h("form", { novalidate: true, onsubmit: function (ev) {
      ev.preventDefault();
      if (state.busy) return;
      if (!email.value.trim() || !pw.value) { status.replaceChildren(notice("error", "Enter your email and password.")); (email.value.trim() ? pw : email).focus(); return; }
      state.busy = true; btn.setAttribute("aria-disabled", "true");
      api("POST", "/auth/login", { email: email.value.trim(), password: pw.value }).then(function (res) {
        setSession(res.token);
        pw.value = "";
        return start();
      }).catch(function (e) {
        status.replaceChildren(notice("error", e instanceof ApiErr && e.status === 401 ? "Email or password is incorrect." : why(e)));
        pw.value = ""; pw.focus();
      }).then(function () { state.busy = false; btn.removeAttribute("aria-disabled"); });
    } },
      h("label", { for: "email", text: "Email" }), email,
      h("label", { for: "pw", text: "Password" }), pw,
      h("div", { class: "actions" }, btn), status);
    show([h("h1", { text: "Sign in to review" }), message ? notice("warn", message) : null, form,
      h("p", { class: "muted", text: "This page works on its own in your browser. You do not need your computer or the Mini app." })]);
  }

  // ---------------------------------------------------------------- start and routing
  function start() {
    return api("GET", "/me").then(function (me) {
      state.me = me.user;
      sset(window.localStorage, LAST_USER_KEY, me.user.id);
      var orgs = (me.orgs || []);
      var pick = sget(window.sessionStorage, "mini.review.org");
      state.org = orgs.filter(function (o) { return o.id === pick; })[0] || orgs[0] || null;
      state.orgs = orgs;
      who.textContent = me.user.name; who.hidden = false; signoutBtn.hidden = false;
      route();
    });
  }

  function route() {
    state.view = null;
    var m = /^#\/t\/([^/?#]+)/.exec(location.hash);
    if (m) detail(decodeURIComponent(m[1])); else list();
  }
  window.addEventListener("hashchange", function () { if (state.me) route(); });

  // ---------------------------------------------------------------- the list
  function list() {
    if (!state.org) { show([h("h1", { text: "Nothing to review" }), h("p", { text: "You are not a member of an organisation on this portal yet." })]); return; }
    var org = bare(state.org.id);
    var body = h("div", null, h("p", { class: "muted", text: "Loading…" }));
    var picker = state.orgs.length > 1 ? h("div", null, h("label", { for: "orgpick", text: "Organisation" }),
      h("select", { id: "orgpick", onchange: function (ev) { state.org = state.orgs.filter(function (o) { return o.id === ev.target.value; })[0]; sset(window.sessionStorage, "mini.review.org", ev.target.value); list(); } },
        state.orgs.map(function (o) { return h("option", { value: o.id, selected: o.id === state.org.id, text: o.name }); }))) : null;
    show([h("h1", { text: "Waiting for your review" }), picker, body]);
    var load = function (quiet) {
      return api("GET", "/orgs/" + encodeURIComponent(org) + "/tasks").then(function (res) {
        var high = (res.tasks || []).filter(function (t) { return t.risk === "high" && t.approvalStatus && t.approvalStatus !== "none"; });
        var pending = high.filter(function (t) { return t.approvalStatus === "pending"; });
        var decided = high.filter(function (t) { return t.approvalStatus !== "pending"; }).sort(function (a, b) { return b.updatedAt - a.updatedAt; }).slice(0, 10);
        body.replaceChildren.apply(body, [
          pending.length ? rows(pending) : h("p", { text: "Nothing is waiting for a review right now." }),
          decided.length ? h("h2", { text: "Recently decided" }) : null, decided.length ? rows(decided) : null,
          h("p", { class: "muted", text: "Only requests that need approval appear here. Other tasks are on the board, which needs the desktop." })].filter(Boolean));
        if (!quiet) say(pending.length + " waiting for review");
      }, function (e) {
        if (quiet) return;
        body.replaceChildren(notice("error", why(e), h("div", { class: "actions" }, h("button", { type: "button", text: "Try again", onclick: function () { load(); } }))));
      });
    };
    state.view = { refresh: function (quiet) { return load(quiet); } };
    load();
  }
  function rows(tasks) {
    return h("ul", { class: "list" }, tasks.map(function (t) {
      var where = [t.scope && t.scope.workspace && t.scope.workspace.name, t.scope && t.scope.project && t.scope.project.name].filter(Boolean).join(" · ");
      return h("li", null, h("a", { class: "row", href: "#/t/" + encodeURIComponent(t.id) },
        h("strong", { text: t.title }),
        h("span", { class: "muted", text: statusWord(t.approvalStatus) + (where ? " · " + where : "") + (t.commentCount ? " · " + t.commentCount + (t.commentCount === 1 ? " comment" : " comments") : "") })));
    }));
  }
  function statusWord(s) { return s === "pending" ? "Needs review" : s === "approved" ? "Approved" : s === "rejected" ? "Changes requested" : s; }

  // ---------------------------------------------------------------- one request
  function detail(taskId) {
    var task = null, comments = [], seenAt = null;
    var live_ = h("div"), evidence = h("div"), compose = h("div");
    var area = null; // the textarea survives refreshes so a reload never touches what is being typed
    var pendingNotice = null;
    var back = h("a", { href: "#/", class: "btn", text: "← All reviews" });
    show([back, h("h1", { id: "title", text: "Loading…" }), live_, evidence, compose]);

    function snapshotIds() { var o = {}; comments.forEach(function (c) { o[c.id] = true; }); return o; }
    function mine(c) { return c.author && state.me && c.author.id === state.me.id; }

    function load(quiet) {
      return api("GET", "/tasks/" + encodeURIComponent(taskId)).then(function (res) {
        var changed = task && seenAt != null && res.task.updatedAt !== seenAt;
        var newComments = res.comments.length - comments.length;
        task = res.task; comments = res.comments;
        if (seenAt == null) seenAt = task.updatedAt;
        // The decision always uses the version the person last read. A quiet refresh updates the page only when they
        // have not typed anything; otherwise it says what changed and lets them choose to read it.
        if (changed && quiet && area && area.value.trim()) {
          pendingNotice = true;
          renderChanged(newComments);
          return;
        }
        seenAt = task.updatedAt;
        renderTask();
      }, function (e) {
        if (quiet) return;
        if (e instanceof ApiErr && e.status === 401) return;
        evidence.replaceChildren(notice("error", why(e), h("div", { class: "actions" }, h("button", { type: "button", text: "Try again", onclick: function () { load(); } }))));
      });
    }

    function renderChanged(newComments) {
      var bits = [];
      if (task.approvalStatus !== "pending") bits.push("It is now marked “" + statusWord(task.approvalStatus) + "”.");
      if (newComments > 0) bits.push(newComments + (newComments === 1 ? " new comment." : " new comments."));
      if (!bits.length) bits.push("It was edited.");
      live_.replaceChildren(notice("warn", "This request changed while you were away. " + bits.join(" ") + " Your draft is untouched.",
        h("div", { class: "actions" }, h("button", { type: "button", text: "Read the latest", onclick: function () { seenAt = task.updatedAt; pendingNotice = null; live_.replaceChildren(); renderTask(); head().focus(); } }))));
      say("This request changed while you were away.");
    }
    function head() { var t = document.getElementById("title"); t.setAttribute("tabindex", "-1"); return t; }

    function renderTask() {
      document.title = "Mini review"; // never the task or the draft: titles show in app switchers and notification surfaces
      var t = task;
      var titleEl = document.getElementById("title"); if (titleEl) titleEl.textContent = t.title;
      var where = [t.scope && t.scope.workspace && t.scope.workspace.name, t.scope && t.scope.project && t.scope.project.name].filter(Boolean).join(" · ");
      var chips = h("div", { class: "chips" },
        h("span", { class: "chip " + (t.approvalStatus === "pending" ? "pending" : ""), text: statusWord(t.approvalStatus) }),
        t.columnName ? h("span", { class: "chip", text: t.columnName }) : null,
        t.due ? h("span", { class: "chip", text: "Due " + t.due }) : null,
        t.assigneeLabel ? h("span", { class: "chip", text: "For " + t.assigneeLabel }) : null,
        t.blocked ? h("span", { class: "chip", text: "Blocked" }) : null);
      var parts = [where ? h("p", { class: "muted", text: where }) : null, chips,
        h("h2", { text: "The proposal" }), t.notes ? h("p", { class: "notes", text: t.notes }) : h("p", { class: "muted", text: "No description was written." })];
      var proof = [];
      if (t.work && t.work.state) proof.push(h("li", { text: "Agent work: " + t.work.state + (t.work.error ? " — " + t.work.error : "") }));
      (t.blockedBy || []).forEach(function (b) { proof.push(h("li", { text: "Waits for: " + (b.title || b.id) })); });
      if (t.approvedAt && t.approvalStatus !== "pending") proof.push(h("li", { text: statusWord(t.approvalStatus) + " " + when(t.approvedAt) }));
      parts.push(h("h2", { text: "Evidence" }));
      parts.push(proof.length ? h("ul", null, proof) : h("p", { class: "muted", text: "Nothing is attached beyond the description and the discussion below." }));
      parts.push(h("h2", { text: "Discussion (" + comments.length + ")" }));
      if (!comments.length) parts.push(h("p", { class: "muted", text: "No comments yet." }));
      comments.forEach(function (c) {
        var by = (c.fromName || (c.author && c.author.name) || "Someone");
        parts.push(h("div", { class: "comment" + (/^Changes requested:/.test(c.body) ? " changes" : "") }, h("div", { class: "meta", text: by + " · " + when(c.createdAt) }), h("p", { class: "notes", text: c.body })));
      });
      parts.push(h("h2", { text: "Needs the desktop" }));
      parts.push(h("ul", { class: "desk" },
        h("li", { text: "Opening the board, editing the task or moving it." }),
        h("li", { text: "Reading file changes or a diff an agent made." }),
        h("li", { text: "Running or re-running agent work." })));
      evidence.replaceChildren.apply(evidence, parts.filter(Boolean));
      renderCompose();
    }

    function renderCompose() {
      var t = task;
      var existing = area ? area.value : loadDraft(taskId);
      var pending = t.approvalStatus === "pending";
      var counter = h("div", { class: "count", "aria-hidden": "true" });
      var status = h("div", { id: "send-status" });
      area = h("textarea", { id: "reply", name: "reply", rows: "6", autocomplete: "off", autocorrect: "on", spellcheck: "true", maxlength: String(COMMENT_MAX),
        "aria-describedby": "reply-help" });
      area.value = existing;
      var update = function () { counter.textContent = area.value.length + " / " + (pending ? NOTE_MAX + " for a decision" : COMMENT_MAX); };
      area.addEventListener("input", function () {
        update();
        if (!saveDraft(taskId, area.value)) status.replaceChildren(notice("warn", "This browser would not save your draft. Copy it before you leave."));
      });
      update();

      var buttons = [];
      var send = h("button", { type: "button", class: pending ? "" : "primary", text: "Send comment" });
      send.addEventListener("click", function () { submit("comment", send, status); });
      buttons.push(send);
      if (pending) {
        var ok = h("button", { type: "button", class: "primary", text: "Approve" });
        ok.addEventListener("click", function () { submit("approve", ok, status); });
        var ch = h("button", { type: "button", text: "Request changes" });
        ch.addEventListener("click", function () { submit("reject", ch, status); });
        buttons.unshift(ch); buttons.unshift(ok);
      }
      compose.replaceChildren(
        h("h2", { id: "reply-h", text: pending ? "Your answer" : "Add a comment" }),
        h("label", { for: "reply", text: pending ? "Comment or reason" : "Comment" }), area, counter,
        h("p", { id: "reply-help", class: "muted", text: pending
          ? "A comment can be sent by anyone on the project. Approve and Request changes are for approvers; if you are not one, the portal will say so and nothing is lost. Request changes needs a reason."
          : "This request is decided. You can still add a comment." }),
        h("div", { class: "actions" }, buttons), status);
    }

    // The three actions are written so that running one again after an unclear failure never repeats it: each step first
    // looks at the portal to see whether it already happened.
    function submit(kind, btn, status) {
      if (state.busy) return; // repeated taps while one is on its way do nothing
      var text = area.value.trim();
      if (kind === "comment" && !text) { status.replaceChildren(notice("error", "Write a comment first.")); area.focus(); return; }
      if (kind === "reject" && !text) { status.replaceChildren(notice("error", "Say what needs to change, then send Request changes.")); area.focus(); return; }
      if (text.length > (kind === "comment" ? COMMENT_MAX : NOTE_MAX - 20)) { status.replaceChildren(notice("error", "That is too long to send" + (kind === "comment" ? "." : " with a decision. Shorten it, or send it as a comment."))); area.focus(); return; }
      if (navigator.onLine === false) { status.replaceChildren(notice("warn", "You are offline. Your draft is saved on this phone. Send it when you are back online.")); return; }
      state.busy = true;
      var all = compose.querySelectorAll("button"); Array.prototype.forEach.call(all, function (b) { b.setAttribute("aria-disabled", "true"); });
      live_.replaceChildren();
      status.replaceChildren(notice("ok", "Sending…"));
      say("Sending");
      var known = snapshotIds();
      var expected = seenAt;
      var steps = Promise.resolve();
      if (kind !== "comment") steps = steps.then(function () { return decide(kind, text, expected); });
      steps.then(function () {
        var body = kind === "approve" ? "Approved: " + text : kind === "reject" ? "Changes requested: " + text : text;
        if (kind === "approve" && !text) return null;
        return postComment(body, known);
      }).then(function () {
        saveDraft(taskId, ""); area.value = ""; seenAt = null; state.busy = false;
        return load(false).then(function () {
          var done = notice("ok", kind === "comment" ? "Comment sent." : kind === "approve" ? "Approved." : "Changes requested.");
          live_.replaceChildren(done); say(done.textContent); head().focus();
        });
      }).catch(function (e) {
        state.busy = false;
        status = document.getElementById("send-status") || status; // the form may have been redrawn while the request was away
        Array.prototype.forEach.call(compose.querySelectorAll("button"), function (b) { b.removeAttribute("aria-disabled"); });
        if (e && e.stale) {
          seenAt = task.updatedAt; // the next decision is made on what is now on screen
          renderTask();
          var again = document.getElementById("send-status");
          if (again) again.replaceChildren(notice("warn", e.message));
          say(e.message); head().focus();
          return;
        }
        if (e instanceof ApiErr && e.status === 401) return; // the sign-in page is already up and the draft is saved
        if (e instanceof ApiErr && e.status === 403 && kind !== "comment") {
          // Not an approver: say so plainly and offer the same words as a comment; the draft stays where it is.
          var asComment = h("button", { type: "button", class: "primary", text: "Send as a comment instead" });
          asComment.addEventListener("click", function () { submit("comment", asComment, document.getElementById("send-status") || status); });
          status.replaceChildren(notice("warn", "Only an approver can approve or request changes on this request. Your text is saved; you can send it as a comment instead."), asComment);
          say("You can't decide this request. You can send your text as a comment instead.");
          return;
        }
        var retry = e && (e.network || (e instanceof ApiErr && e.status >= 500));
        status.replaceChildren(notice("error", why(e) + (retry ? " Your draft is saved. Tap the button again to retry; it will not send twice." : ""), null));
      });
    }

    function decide(kind, note, expected) {
      var target = kind === "approve" ? "approved" : "rejected";
      var path = "/tasks/" + encodeURIComponent(taskId) + "/" + (kind === "approve" ? "approve" : "reject");
      var body = { note: note.slice(0, NOTE_MAX), expectedUpdatedAt: expected };
      var reconcile = function () {
        return load(true).then(function () { return task; }, function () { return null; });
      };
      return load(true).then(function () {
        if (task.approvalStatus === target && task.approvedBy === state.me.id) return; // an earlier try already went through
        if (task.approvalStatus !== "pending") {
          var s = new Error("This request was already decided by someone else (" + statusWord(task.approvalStatus) + "). Your text is saved; you can send it as a comment.");
          s.stale = true; throw s;
        }
        if (expected != null && task.updatedAt !== expected) {
          var c = new Error("This request changed after you opened it, so nothing was decided. Read the latest, then answer again. Your draft is untouched.");
          c.stale = true; throw c;
        }
        return api("POST", path, body).catch(function (e) {
          if (e instanceof ApiErr && e.status === 409) {
            return reconcile().then(function () { var s = new Error("This request changed after you opened it, so nothing was decided. Read the latest, then answer again. Your draft is untouched."); s.stale = true; throw s; });
          }
          if (e && (e.network || (e instanceof ApiErr && e.status >= 500))) {
            // The reply may have been lost after the portal acted: look before telling the person to retry.
            return reconcile().then(function (t) { if (t && t.approvalStatus === target && t.approvedBy === state.me.id) return; throw e; });
          }
          throw e;
        });
      });
    }

    function postComment(body, known) {
      var path = "/tasks/" + encodeURIComponent(taskId) + "/comments";
      var already = function () {
        return api("GET", path).then(function (res) {
          return (res.comments || []).some(function (c) { return !known[c.id] && mine(c) && c.body.trim() === body.trim(); });
        });
      };
      return already().catch(function () { return false; }).then(function (exists) {
        if (exists) return;
        return api("POST", path, { body: body }).catch(function (e) {
          if (e && (e.network || (e instanceof ApiErr && e.status >= 500))) {
            return already().then(function (ok) { if (!ok) throw e; }, function () { throw e; });
          }
          throw e;
        });
      });
    }

    state.view = { refresh: function (quiet) { if (!state.busy) return load(quiet); } };
    load(false);
  }

  // ---------------------------------------------------------------- boot
  syncNet();
  if (state.token) {
    start().catch(function (e) {
      if (e instanceof ApiErr && e.status === 401) return; // expireSession has shown the sign-in page
      signIn(e && e.network ? "The portal cannot be reached. Check your connection and try again." : null);
    });
  } else {
    signIn(null);
  }
})();
