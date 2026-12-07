// Small progressive enhancements. The page works without this file: every link is a plain anchor and the
// mega-nav groups are <details> elements.
(() => {
  const nav = document.getElementById("site-nav");
  const menu = document.querySelector(".menu-btn");
  const groups = [...document.querySelectorAll(".mega")];
  const narrow = window.matchMedia("(max-width: 900px)");

  const closeGroups = (except) => groups.forEach((g) => { if (g !== except) g.open = false; });
  const setMenu = (open) => {
    nav.classList.toggle("open", open);
    menu.setAttribute("aria-expanded", String(open));
    if (!open) closeGroups();
  };

  // One open group at a time on wide screens.
  groups.forEach((g) => {
    g.addEventListener("toggle", () => { if (g.open && !narrow.matches) closeGroups(g); });
  });
  menu.addEventListener("click", () => setMenu(!nav.classList.contains("open")));

  // Following a link closes the menu and any open group.
  nav.addEventListener("click", (e) => { if (e.target.closest("a")) { closeGroups(); if (narrow.matches) setMenu(false); } });

  // Escape and outside clicks close whatever is open.
  document.addEventListener("keydown", (e) => {
    if (e.key !== "Escape") return;
    const open = groups.find((g) => g.open);
    if (open) { open.open = false; open.querySelector("summary").focus(); }
    else if (nav.classList.contains("open")) { setMenu(false); menu.focus(); }
  });
  document.addEventListener("click", (e) => {
    if (!e.target.closest(".top")) { closeGroups(); if (narrow.matches) setMenu(false); }
  });
  narrow.addEventListener("change", () => setMenu(false));

  // Linking to an app's description opens the catalog reference it lives in.
  const ref = document.getElementById("catalog");
  const openTarget = () => {
    const id = decodeURIComponent(location.hash.slice(1));
    const el = id && document.getElementById(id);
    if (el && ref?.contains(el) && !ref.open) { ref.open = true; el.scrollIntoView(); }
  };
  window.addEventListener("hashchange", openTarget);
  openTarget();
})();
