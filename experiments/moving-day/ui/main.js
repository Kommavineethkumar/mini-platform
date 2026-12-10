// A dependency-free Mini v1 pane. The host supplies this app's own short-lived
// credentials and dispatches every Browser action through its ordinary review.
const byId = id => document.getElementById(id);
const file = byId("file");
const preview = byId("preview");
const confirmImport = byId("import");
const undo = byId("undo");
const reset = byId("reset");
const choices = byId("choices");
const folders = byId("folders");
let session;
let job;
let approvedPreview;
let batch;
let groups = [];

function status(text, tone = "info") {
  byId("status").dataset.tone = tone;
  byId("status").textContent = text;
}

function update() {
  file.disabled = !session || !!job || !!batch;
  folders.disabled = file.disabled;
  preview.hidden = !!approvedPreview || !!batch;
  preview.disabled = !!job || !groups.some(g => g.box.checked);
  confirmImport.hidden = !approvedPreview;
  confirmImport.disabled = !!job;
  undo.hidden = !batch;
  undo.disabled = !!job;
  reset.hidden = !file.files.length && !batch;
  reset.disabled = !!job;
}

function clear() {
  job?.abort();
  job = null;
  approvedPreview = null;
  batch = null;
  groups = [];
  choices.replaceChildren();
  folders.hidden = true;
  file.value = "";
  status("Choose an export to see its folders.");
  update();
}

async function run(label, operation) {
  if (job || !session) return;
  const active = new AbortController();
  job = active;
  update();
  status(label);
  const timer = setTimeout(() => active.abort(), 180000);
  try {
    await operation(active.signal);
  } catch (error) {
    if (active === job) status(error instanceof Notice ? error.message
      : "Mini could not confirm the result. Check Browser before trying again.", "error");
  } finally {
    clearTimeout(timer);
    if (active === job) {
      job = null;
      update();
    }
  }
}

class Notice extends Error {}

async function request(path, body, signal) {
  const response = await fetch(`${session.hostUrl}/api/v1/${path}`, {
    method: body ? "POST" : "GET",
    headers: {
      Authorization: `Bearer ${session.token}`,
      "X-Mini-Instance": session.view.instance,
      ...(body && { "Content-Type": "application/json" }),
    },
    body: body && JSON.stringify(body),
    redirect: "error",
    signal,
  });
  const result = await response.json();
  if (!response.ok) {
    if (response.status === 403) throw new Notice("Mini declined this action. Check Requests or your app permissions.");
    if (response.status === 404) throw new Notice("Install or enable a Browser version with bookmark import.");
    throw new Notice("Browser could not complete the request. Check your export and try again.");
  }
  return result;
}

// Mirror the SDK's pending decision protocol. A granted request authorizes
// the same action, input and context. Never automatically retry network errors.
async function call(action, input, signal) {
  const body = { action, input, context: session.context, waitMs: 0 };
  const invoke = () => request("actions/invoke", body, signal);
  let result = await invoke();
  if (result.status === "pending") {
    status("Review the bookmark request in Mini to continue.");
    const path = `requests/${encodeURIComponent(result.request)}/wait?timeoutMs=25000`;
    let decision;
    do { decision = await request(path, undefined, signal); } while (decision.status === "pending");
    if (decision.status !== "allowed") {
      throw new Notice("Mini did not approve the request. The action was cancelled.");
    }
    body.context = decision.detail?.context ?? body.context;
    result = await invoke();
  }
  if (result.status !== "ok") throw new Notice("Mini did not approve the action. Check Requests before trying again.");
  return result.output;
}

const escapeText = text => text.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll('"', "&quot;");

// Parse in inert template content. No imported nodes are attached to the view.
// Group by the first named folder beneath the browser's built-in containers,
// matching Browser's flat bookmark folder model.
const containers = new Set(["bookmarks", "bookmarks bar", "bookmarks toolbar", "bookmarksbar", "bookmarks menu",
  "other bookmarks", "mobile bookmarks", "favorites", "favourites", "favorites bar", "favourites bar",
  "unsorted bookmarks", "imported", "menu"]);

function readGroups(html) {
  const template = document.createElement("template");
  template.innerHTML = html;
  const grouped = new Map();
  for (const link of template.content.querySelectorAll("a[href]")) {
    let name = "";
    for (let dl = link.closest("dl"); dl; dl = dl.parentElement?.closest("dl")) {
      const heading = dl.previousElementSibling;
      if (heading?.tagName !== "H3" || heading.hasAttribute("personal_toolbar_folder") || heading.hasAttribute("unfiled_bookmarks_folder")) continue;
      const title = heading.textContent.trim().replace(/\s+/g, " ").slice(0, 80);
      if (title && !containers.has(title.toLowerCase())) name = title;
    }
    const key = name.toLowerCase();
    if (!grouped.has(key)) grouped.set(key, { name, links: [] });
    const href = escapeText(link.getAttribute("href"));
    const date = link.getAttribute("add_date");
    const added = date && /^\d+$/.test(date) ? ` ADD_DATE="${date}"` : "";
    grouped.get(key).links.push(`<DT><A HREF="${href}"${added}>${escapeText(link.textContent.trim())}</A>`);
  }
  if (!grouped.size) throw new Notice("No bookmark links were found. Choose a browser bookmarks export.");
  return Array.from(grouped.values(), group => {
    const row = document.createElement("label");
    row.className = "choice";
    const box = document.createElement("input");
    box.type = "checkbox";
    box.checked = true;
    const label = document.createElement("span");
    label.textContent = group.name || "Unfiled bookmarks";
    const total = document.createElement("small");
    total.textContent = String(group.links.length);
    row.append(box, label, total);
    choices.append(row);
    return { ...group, box };
  });
}

function selectedHtml() {
  const content = groups.filter(group => group.box.checked).map(group => {
    const html = group.links.join("\n");
    return group.name ? `<DT><H3>${escapeText(group.name)}</H3>\n<DL>\n${html}\n</DL>` : html;
  });
  return `<!DOCTYPE NETSCAPE-Bookmark-file-1>\n<DL>\n${content.join("\n")}\n</DL>`;
}

function invalidate() {
  approvedPreview = null;
  status(groups.some(g => g.box.checked) ? "Preview the selection before importing." : "Select at least one folder.");
  update();
}

file.onchange = () => {
  const selected = file.files[0];
  if (!selected) return clear();
  void run("Reading the export…", async signal => {
    approvedPreview = null;
    groups = [];
    choices.replaceChildren();
    folders.hidden = true;
    if (selected.size > 8 * 1024 * 1024) throw new Notice("Choose a bookmarks export up to 8 MB.");
    const html = await selected.text();
    if (signal.aborted) return;
    groups = readGroups(html);
    folders.hidden = false;
    invalidate();
  });
};
choices.onchange = invalidate;
reset.onclick = () => { clear(); file.focus(); };

const importAction = "browser.bookmarks.import.v1";
preview.onclick = () => run("Checking for duplicates…", async signal => {
  const html = selectedHtml();
  const result = await call(importAction, { html, dryRun: true, source: "Moving Day" }, signal);
  if (signal.aborted) return;
  if (!result?.recognized || !Number.isInteger(result.added)) throw new Notice("Browser could not read this export.");
  const skipped = result.found - result.added;
  status(result.added + " new bookmark" + (result.added === 1 ? "" : "s") + ". " +
    result.duplicates + " duplicates and " + (skipped - result.duplicates) + " other skipped links. Nothing has changed yet.");
  if (result.added > 0) approvedPreview = html;
});

confirmImport.onclick = () => run("Importing bookmarks…", async signal => {
  if (!approvedPreview || approvedPreview !== selectedHtml()) return invalidate();
  const result = await call(importAction, { html: approvedPreview, dryRun: false, source: "Moving Day" }, signal);
  if (signal.aborted) return;
  approvedPreview = null;
  if (!Number.isInteger(result?.added) || (result.added > 0 && !result.batch)) {
    throw new Notice("The import could not be confirmed. Check Browser before trying again.");
  }
  batch = result.batch;
  status(`Imported ${result.added} bookmark${result.added === 1 ? "" : "s"} into Browser.`);
});

undo.onclick = () => run("Undoing the import…", async signal => {
  const result = await call("browser.bookmarks.import.undo.v1", { batch }, signal);
  if (signal.aborted) return;
  if (typeof result?.found !== "boolean") throw new Notice("Check Browser to confirm whether the import was undone.");
  batch = null;
  status(result.found ? `Removed ${result.removed} imported bookmark${result.removed === 1 ? "" : "s"}.`
    : "That import is no longer available to undo. Check Browser.");
});

window.addEventListener("message", event => {
  const msg = event.data;
  if (event.source !== parent || parent === window || msg?.mini !== 1) return;
  if (!session) {
    if (msg.type !== "init" || msg.app?.id !== "com.example.moving-day" || !msg.view?.instance || !msg.token) return;
    const host = new URL(msg.hostUrl);
    if (host.origin !== location.origin) return;
    session = { ...msg, hostUrl: msg.hostUrl.replace(/\/+$/, "") };
    clear();
  }
  if (msg.type === "init" || msg.type === "theme") document.documentElement.dataset.theme = msg.theme;
  if (msg.type === "token" && msg.token) session.token = msg.token;
  if (msg.type === "context" && msg.context && JSON.stringify(msg.context) !== JSON.stringify(session.context)) {
    session.context = msg.context;
    clear();
  }
});

const hello = { mini: 1, type: "hello", doc: crypto.randomUUID().replaceAll("-", "") };
for (const delay of [0, 250, 750, 1750, 3750]) {
  setTimeout(() => { if (!session && parent !== window) parent.postMessage(hello, "*"); }, delay);
}
setTimeout(() => { if (!session) status("Open Moving Day inside Mini to connect to Browser.", "error"); }, 4000);
