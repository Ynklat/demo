(function () {
  "use strict";
  var themeBtn = document.getElementById("theme-toggle");
  /* ------------------------------------------------------------------------
     深色 / 浅色模式切换（380ms GPU opacity 柔光过渡）
     ------------------------------------------------------------------------ */
  function currentTheme() {
    return document.documentElement.getAttribute("data-theme") === "dark" ? "dark" : "light";
  }

  function applyTheme(next) {
    var sys = matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light";
    var veil = document.createElement("div");
    veil.className = "theme-veil";
    veil.style.background = currentTheme() === "dark" ? "#14111f" : "#fbf9fe";
    veil.style.opacity = "1";
    if (!matchMedia("(prefers-reduced-motion: reduce)").matches) document.body.appendChild(veil);

    if (next === "dark") {
      document.documentElement.setAttribute("data-theme", "dark");
    } else {
      document.documentElement.removeAttribute("data-theme");
    }

    var metaTheme = document.querySelector('meta[name="theme-color"]');
    if (metaTheme) {
      metaTheme.content = next === "dark" ? "#14111f" : "#fbf9fe";
    }

    try {
      if (next === sys) {
        localStorage.removeItem("demo-theme");
        localStorage.removeItem("demo-theme-sys");
      } else {
        localStorage.setItem("demo-theme", next);
        localStorage.setItem("demo-theme-sys", sys);
      }
    } catch (e) {}

    if (!veil.isConnected) return;
    requestAnimationFrame(function () {
      veil.style.transition = "opacity 380ms cubic-bezier(.22, 1, .36, 1)";
      veil.style.opacity = "0";
      setTimeout(function () {
        if (veil.parentNode) veil.parentNode.removeChild(veil);
      }, 420);
    });
  }

  if (themeBtn) {
    themeBtn.addEventListener("click", function () {
      applyTheme(currentTheme() === "dark" ? "light" : "dark");
    });
  }
})();
