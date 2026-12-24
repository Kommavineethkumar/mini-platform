// What the buttons of these pages do, in place of a consent tool's own code. `data-do` is a list of steps:
//   said:<word>  writes the answer in the page · hide:<css> · show:<css> · back:<css> shows it again a moment later · go:<address>
(() => {
  const roots = [document];
  const find = (css) => roots.map((r) => r.querySelector(css)).find(Boolean);
  const out = document.getElementById("said");
  window.answers = [];
  const does = {
    said: (w) => { const on = roots.flatMap((r) => [...r.querySelectorAll("input[type=checkbox]")]).filter((c) => c.checked && !c.disabled).length; const a = w === "save" ? `save, ${on} optional on` : w; window.answers.push(a); if (out) out.textContent = `The site heard: ${window.answers.join(" · ")}`; },
    hide: (css) => { const e = find(css); if (e) e.hidden = true; if (document.body.dataset.lock) document.body.style.overflow = ""; },
    show: (css) => { const e = find(css); if (e) e.hidden = false; },
    back: (css) => setTimeout(() => does.show(css), 300),
    go: (to) => { location.href = to; },
  };
  const bind = (root) => { for (const b of root.querySelectorAll("[data-do]")) b.addEventListener("click", (e) => { if (b.tagName !== "BUTTON" || b.type !== "submit") e.preventDefault(); for (const step of b.dataset.do.split(" ")) { const i = step.indexOf(":"); does[step.slice(0, i)]?.(step.slice(i + 1)); } }); };
  for (const t of document.querySelectorAll("template[data-shadow]")) {
    const host = document.createElement("div");
    host.id = t.dataset.shadow;
    const root = host.attachShadow({ mode: "open" });
    const css = document.createElement("link");
    css.rel = "stylesheet"; css.href = "page.css";
    root.append(css, t.content.cloneNode(true));
    document.body.append(host); roots.push(root); bind(root);
  }
  if (document.body.dataset.lock) document.body.style.overflow = "hidden";
  bind(document);
})();
