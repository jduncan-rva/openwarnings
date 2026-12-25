/* OpenWarnings landing page Warning Card tabs, accessible rotation,
 * inspectable provenance disclosure, and live taxonomy counts.
 */
(function () {
  "use strict";

  var ROTATION_MS = 9000;

  function queryStageElements(stage) {
    var tabs = Array.prototype.slice.call(stage.querySelectorAll('[role="tab"]'));
    var panels = tabs.map(function (tab) {
      var id = tab.getAttribute("aria-controls");
      return id ? document.getElementById(id) : null;
    });
    var toggleBtn = stage.querySelector("[data-wc-autoplay-toggle]");
    return {
      stage: stage,
      tabs: tabs,
      panels: panels,
      toggleBtn: toggleBtn,
      toggleLabel: toggleBtn ? toggleBtn.querySelector("[data-wc-autoplay-label]") : null,
      pauseIcon: toggleBtn ? toggleBtn.querySelector("[data-wc-icon-pause]") : null,
      playIcon: toggleBtn ? toggleBtn.querySelector("[data-wc-icon-play]") : null,
      provenanceItems: Array.prototype.slice.call(stage.querySelectorAll(".ow-wc-provenance")),
    };
  }

  function findInitialIndex(tabs) {
    for (var i = 0; i < tabs.length; i += 1) {
      if (tabs[i].getAttribute("aria-selected") === "true") {
        return i;
      }
    }
    return 0;
  }

  function isReducedMotion(state) {
    return Boolean(state.motionQuery && state.motionQuery.matches);
  }

  function hasOpenProvenance(items) {
    return items.some(function (item) {
      return item.open;
    });
  }

  function closeProvenance(items, restoreFocus) {
    items.forEach(function (item) {
      if (!item.open) {
        return;
      }
      item.open = false;
      if (!restoreFocus) {
        return;
      }
      var summary = item.querySelector("summary");
      if (summary) {
        summary.focus();
      }
    });
  }

  function closeOutsideProvenance(items, target) {
    items.forEach(function (item) {
      if (item.open && !item.contains(target)) {
        item.open = false;
      }
    });
  }

  function applyTabSelection(state, index, moveFocus) {
    var count = state.els.tabs.length;
    var next = (index + count) % count;
    if (next !== state.activeIndex) {
      closeProvenance(state.els.provenanceItems, false);
    }
    state.activeIndex = next;

    state.els.tabs.forEach(function (tab, idx) {
      var selected = idx === next;
      tab.setAttribute("aria-selected", String(selected));
      tab.setAttribute("tabindex", selected ? "0" : "-1");
      if (state.els.panels[idx]) {
        state.els.panels[idx].hidden = !selected;
      }
    });

    if (moveFocus && state.els.tabs[next]) {
      state.els.tabs[next].focus();
    }
  }

  function syncRotationIcons(els, running) {
    if (els.pauseIcon) {
      els.pauseIcon.style.display = running ? "" : "none";
    }
    if (els.playIcon) {
      els.playIcon.style.display = running ? "none" : "";
    }
  }

  function syncRotationControl(state) {
    var btn = state.els.toggleBtn;
    if (!btn) {
      return;
    }
    var reduced = isReducedMotion(state);
    var running = !state.userPaused && !reduced;

    btn.disabled = reduced;
    btn.setAttribute("aria-pressed", String(!running));
    if (reduced) {
      btn.setAttribute("aria-label", "Rotation disabled for reduced motion");
    } else {
      btn.setAttribute("aria-label", running ? "Pause card rotation" : "Resume card rotation");
    }
    if (state.els.toggleLabel) {
      if (reduced) {
        state.els.toggleLabel.textContent = "Rotation off (reduced motion)";
      } else {
        state.els.toggleLabel.textContent = running ? "Pause" : "Rotate";
      }
    }
    syncRotationIcons(state.els, running);
  }

  function updateTimer(state) {
    if (state.timerId !== null) {
      window.clearInterval(state.timerId);
      state.timerId = null;
    }

    var shouldRun =
      !state.userPaused &&
      !isReducedMotion(state) &&
      !state.hoverPaused &&
      !state.focusPaused &&
      !hasOpenProvenance(state.els.provenanceItems) &&
      !document.hidden;

    if (shouldRun) {
      state.timerId = window.setInterval(function () {
        applyTabSelection(state, state.activeIndex + 1, false);
      }, ROTATION_MS);
    }
    syncRotationControl(state);
  }

  function getTabKeyTarget(key, currentIndex, count) {
    if (key === "ArrowRight") return currentIndex + 1;
    if (key === "ArrowLeft") return currentIndex - 1;
    if (key === "Home") return 0;
    if (key === "End") return count - 1;
    return null;
  }

  function bindTabEvents(state) {
    var tabs = state.els.tabs;
    tabs.forEach(function (tab, index) {
      tab.addEventListener("click", function () {
        applyTabSelection(state, index, false);
        state.userPaused = true;
        updateTimer(state);
      });

      tab.addEventListener("keydown", function (event) {
        var target = getTabKeyTarget(event.key, state.activeIndex, tabs.length);
        if (target === null) {
          return;
        }
        event.preventDefault();
        applyTabSelection(state, target, true);
        state.userPaused = true;
        updateTimer(state);
      });
    });
  }

  function bindPointerAndFocusEvents(state) {
    var stage = state.els.stage;
    stage.addEventListener("mouseenter", function () {
      state.hoverPaused = true;
      updateTimer(state);
    });
    stage.addEventListener("mouseleave", function () {
      state.hoverPaused = false;
      updateTimer(state);
    });
    stage.addEventListener("focusin", function () {
      state.focusPaused = true;
      updateTimer(state);
    });
    stage.addEventListener("focusout", function (event) {
      if (!stage.contains(event.relatedTarget)) {
        state.focusPaused = false;
        updateTimer(state);
      }
    });
  }

  function bindProvenanceEvents(state) {
    var items = state.els.provenanceItems;
    items.forEach(function (item) {
      item.addEventListener("toggle", function () {
        updateTimer(state);
      });
    });

    document.addEventListener("keydown", function (event) {
      if (event.key !== "Escape" || !hasOpenProvenance(items)) {
        return;
      }
      event.preventDefault();
      closeProvenance(items, true);
      updateTimer(state);
    });

    document.addEventListener("click", function (event) {
      if (!hasOpenProvenance(items)) {
        return;
      }
      closeOutsideProvenance(items, event.target);
      updateTimer(state);
    });
  }

  function bindRotationEvents(state) {
    if (state.els.toggleBtn) {
      state.els.toggleBtn.addEventListener("click", function () {
        if (isReducedMotion(state)) {
          return;
        }
        state.userPaused = !state.userPaused;
        updateTimer(state);
      });
    }

    document.addEventListener("visibilitychange", function () {
      updateTimer(state);
    });

    if (!state.motionQuery) {
      return;
    }
    var onMotionChange = function () {
      if (state.motionQuery.matches) {
        state.userPaused = true;
      }
      updateTimer(state);
    };
    if (state.motionQuery.addEventListener) {
      state.motionQuery.addEventListener("change", onMotionChange);
    } else if (state.motionQuery.addListener) {
      state.motionQuery.addListener(onMotionChange);
    }
  }

  function initStage(stage) {
    var els = queryStageElements(stage);
    if (els.tabs.length === 0) {
      return;
    }
    var motionQuery = window.matchMedia
      ? window.matchMedia("(prefers-reduced-motion: reduce)")
      : null;

    var state = {
      els: els,
      motionQuery: motionQuery,
      activeIndex: findInitialIndex(els.tabs),
      timerId: null,
      userPaused: Boolean(motionQuery && motionQuery.matches),
      hoverPaused: false,
      focusPaused: false,
    };

    bindTabEvents(state);
    bindPointerAndFocusEvents(state);
    bindProvenanceEvents(state);
    bindRotationEvents(state);
    applyTabSelection(state, state.activeIndex, false);
    updateTimer(state);
  }

  function applyTaxonomyCounts(nodes, value) {
    for (var i = 0; i < nodes.length; i += 1) {
      nodes[i].textContent = value;
    }
  }

  function syncTaxonomyCounts() {
    var domainNodes = document.querySelectorAll("[data-taxonomy-domain-count]");
    var warningNodes = document.querySelectorAll("[data-taxonomy-warning-count]");
    if ((domainNodes.length === 0 && warningNodes.length === 0) || typeof fetch !== "function") {
      return;
    }

    fetch("/data/taxonomy.json", { credentials: "same-origin" })
      .then(function (response) {
        if (!response.ok) {
          throw new Error("HTTP " + response.status);
        }
        return response.json();
      })
      .then(function (data) {
        if (!data || !Array.isArray(data.domains) || !Array.isArray(data.warnings)) {
          return;
        }
        applyTaxonomyCounts(domainNodes, String(data.domains.length));
        applyTaxonomyCounts(warningNodes, String(data.warnings.length));
      })
      .catch(function () {
        // Leave repo-grounded static HTML counts intact if unavailable.
      });
  }

  function init() {
    var stages = document.querySelectorAll("[data-wc-stage]");
    for (var i = 0; i < stages.length; i += 1) {
      initStage(stages[i]);
    }
    syncTaxonomyCounts();
  }

  init();
})();
