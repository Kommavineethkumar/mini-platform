// Mini themes with a class on <html> (.dark); this page follows the system, like the shell's default. Runs before first paint.
(function () {
  var q = matchMedia("(prefers-color-scheme: dark)");
  function apply() {
    document.documentElement.classList.toggle("dark", q.matches);
    var m = document.querySelector('meta[name="theme-color"]');
    if (!m) { m = document.createElement("meta"); m.name = "theme-color"; document.head.appendChild(m); }
    m.content = q.matches ? "#141417" : "#f2f2f3";
  }
  apply();
  if (q.addEventListener) q.addEventListener("change", apply);
})();
