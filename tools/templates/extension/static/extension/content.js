// Runs on every https page, inside the page's world of the browser engine (not in Mini's runtime).
const badge = document.createElement("div");
badge.textContent = "__TITLE__";
badge.style.cssText = "position:fixed;right:8px;bottom:8px;z-index:2147483647;padding:2px 8px;border-radius:8px;background:#222;color:#fff;font:12px system-ui";
document.documentElement.append(badge);
