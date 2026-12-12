// Small progressive enhancements. The page works without this file: every link is a plain anchor and the
// mega-nav groups are <details> elements.
(() => {
  const nav = document.getElementById("site-nav");
  const menu = document.querySelector(".menu-btn");
  const groups = [...document.querySelectorAll(".mega")];
  const narrow = window.matchMedia("(max-width: 900px)");

  const bar = document.querySelector(".top");

  const closeGroups = (except) => groups.forEach((g) => { if (g !== except) g.open = false; });
  const setMenu = (open) => {
    nav.classList.toggle("open", open);
    menu.setAttribute("aria-expanded", String(open));
    if (!open) closeGroups();
    // The panel hangs from the sticky bar and is sized to the space below it. While the release strip still sits above
    // the bar, that space starts lower on the page and the panel's end falls off the screen: bring the bar to the top.
    else if (narrow.matches && bar) {
      const gap = Math.round(bar.getBoundingClientRect().top);
      if (gap > 0) window.scrollBy({ top: gap, behavior: "instant" });
    }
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
  // Demo clips play only while they are on screen, and never start by themselves for people who ask for less motion
  // (they start it with its controls, and a clip they start is still paused when it scrolls away).
  // The markup's `controls` stay on for everyone: a loop of about 10 s needs a pause control (WCAG 2.2.2), so this
  // loader never turns them off. Without script or without IntersectionObserver a clip stays a poster with controls.
  const clips = [...document.querySelectorAll("video[data-clip]")];
  if (clips.length && "IntersectionObserver" in window) {
    const stillOnly = window.matchMedia("(prefers-reduced-motion: reduce)");
    const watcher = new IntersectionObserver((entries) => {
      for (const { target, isIntersecting } of entries) {
        if (!isIntersecting) target.pause();
        else if (!stillOnly.matches) {
          // A blocked or interrupted play() (autoplay policy, or scrolling away) leaves the poster and the controls.
          target.play().catch(() => {});
        }
      }
    }, { threshold: 0.25 });
    const apply = () => {
      for (const clip of clips) {
        if (stillOnly.matches) clip.pause();
        // Observing again reports the clip's current visibility, so it starts if it is on screen and motion is allowed.
        watcher.unobserve(clip);
        watcher.observe(clip);
      }
    };
    stillOnly.addEventListener("change", apply);
    apply();
  }
})();
