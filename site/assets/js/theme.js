/* OpenWarnings theme switcher: syncs html[data-theme], localStorage ("ow-theme"), and [data-theme-toggle] controls. */
(function () {
  "use strict";

  var STORAGE_KEY = "ow-theme";
  var root = document.documentElement;
  var mediaQuery = window.matchMedia
    ? window.matchMedia("(prefers-color-scheme: dark)")
    : null;

  function readStoredTheme() {
    try {
      var value = window.localStorage.getItem(STORAGE_KEY);
      return value === "light" || value === "dark" ? value : null;
    } catch (err) {
      return null;
    }
  }

  function writeStoredTheme(theme) {
    try {
      window.localStorage.setItem(STORAGE_KEY, theme);
    } catch (err) {
      // Restricted or private browsing: keep theme for this page load only.
    }
  }

  function getSystemTheme() {
    return mediaQuery && mediaQuery.matches ? "dark" : "light";
  }

  function getEffectiveTheme() {
    var attr = root.getAttribute("data-theme");
    if (attr === "light" || attr === "dark") {
      return attr;
    }
    return readStoredTheme() || getSystemTheme();
  }

  function syncToggleButtons(theme) {
    var isDark = theme === "dark";
    var buttons = document.querySelectorAll("[data-theme-toggle]");
    var nextLabel = isDark ? "Switch to light theme" : "Switch to dark theme";
    var shortLabel = isDark ? "Light" : "Dark";

    for (var i = 0; i < buttons.length; i += 1) {
      var btn = buttons[i];
      btn.setAttribute("aria-pressed", String(isDark));
      btn.setAttribute("aria-label", nextLabel);
      var textTarget = btn.querySelector("[data-theme-label]");
      if (textTarget) {
        textTarget.textContent = shortLabel;
      }
    }
  }

  function applyTheme(theme, persist) {
    root.setAttribute("data-theme", theme);
    if (persist) {
      writeStoredTheme(theme);
    }
    syncToggleButtons(theme);
  }

  function init() {
    var stored = readStoredTheme();
    if (stored) {
      applyTheme(stored, false);
    } else {
      syncToggleButtons(getSystemTheme());
    }

    var buttons = document.querySelectorAll("[data-theme-toggle]");
    for (var i = 0; i < buttons.length; i += 1) {
      buttons[i].addEventListener("click", function () {
        var next = getEffectiveTheme() === "dark" ? "light" : "dark";
        applyTheme(next, true);
      });
    }

    if (mediaQuery) {
      var onSystemChange = function () {
        if (!readStoredTheme()) {
          root.removeAttribute("data-theme");
          syncToggleButtons(getSystemTheme());
        }
      };
      if (mediaQuery.addEventListener) {
        mediaQuery.addEventListener("change", onSystemChange);
      } else if (mediaQuery.addListener) {
        mediaQuery.addListener(onSystemChange);
      }
    }
  }

  init();
})();
