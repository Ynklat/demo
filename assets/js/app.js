/* ==========================================================================
   Interactive Demo — 画廊渲染、深浅切换与零闪烁沉浸式全屏控制器
   ========================================================================== */

(function () {
  "use strict";

  var wallpapers = window.WALLPAPERS || [];
  var demoPages = window.DEMO_PAGES || [];
  var gridEl = document.getElementById("gallery-grid");
  var countEl = document.getElementById("gallery-count");
  var topEl = document.getElementById("site-top");
  var themeBtn = document.getElementById("theme-toggle");

  var viewerEl = document.getElementById("viewer");
  var viewerTopEl = viewerEl.querySelector(".viewer-top");
  var viewerBottomEl = viewerEl.querySelector(".viewer-bottom");
  var stageCanvas = document.getElementById("stage-canvas");
  var stageCtx = null;
  try {
    stageCtx = stageCanvas.getContext("2d", { alpha: false, colorSpace: "display-p3" });
  } catch (e) {}
  if (!stageCtx) {
    stageCtx = stageCanvas.getContext("2d", { alpha: false });
  }
  var titleEl = document.getElementById("viewer-title");
  var subtitleEl = document.getElementById("viewer-subtitle");
  var closeBtn = document.getElementById("viewer-close");
  var prevBtn = document.getElementById("viewer-prev");
  var nextBtn = document.getElementById("viewer-next");
  var orbitBtn = document.getElementById("viewer-orbit");
  var panWrap = document.getElementById("viewer-pan-wrap");
  var panBtn = document.getElementById("viewer-pan-btn");
  var panPopover = document.getElementById("viewer-pan-popover");
  var panSlider = document.getElementById("viewer-pan-slider");
  var panAngleEl = document.getElementById("viewer-pan-angle");
  var dayNightBtn = document.getElementById("viewer-daynight");
  var pureBtn = document.getElementById("viewer-pure");
  var fsBtn = document.getElementById("viewer-fullscreen");

  var previewItems = [];
  var activeIndex = -1;
  var activeInstance = null;
  var stageRaf = 0;
  var previewRaf = 0;
  var hudTimer = 0;
  var pointer = { active: false, nx: 0.5, ny: 0.5 };
  var stageStartTime = performance.now();
  var pointerDownPos = null;
  var hasDragged = false;
  var panOpen = false;
  var panHoldDragging = false;
  var panSliderActive = false;
  var dismissedPanOnCanvas = false;
  var pointerDownInHudZone = false;

  /* ------------------------------------------------------------------------
     顶栏滚动状态
     ------------------------------------------------------------------------ */
  function syncScroll() {
    topEl.classList.toggle("is-scrolled", window.scrollY > 10);
  }
  window.addEventListener("scroll", syncScroll, { passive: true });
  syncScroll();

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
    document.body.appendChild(veil);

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

  /* ------------------------------------------------------------------------
     画廊方框预览渲染（仅动画化视口内可见卡片，打开全屏时自动暂停省电）
     ------------------------------------------------------------------------ */
  var visibleSet = new Set();
  var observer = "IntersectionObserver" in window
    ? new IntersectionObserver(function (entries) {
        for (var i = 0; i < entries.length; i++) {
          var entry = entries[i];
          var idx = Number(entry.target.dataset.index);
          if (entry.isIntersecting) {
            visibleSet.add(idx);
            var it = previewItems[idx];
            if (it && !it.instance) it.instance = it.wp.create();
          } else {
            visibleSet.delete(idx);
          }
        }
        if (visibleSet.size > 0 && activeIndex === -1 && !document.hidden) {
          startPreviewLoop();
        } else if (visibleSet.size === 0) {
          stopPreviewLoop();
        }
      }, { rootMargin: "40px", threshold: 0.05 })
    : null;

  function buildStickmenPreviewCard(item) {
    var card = document.createElement("a");
    card.className = "wp-card";
    card.href = item.href;
    card.setAttribute("aria-label", "进入互动体验：" + item.title);

    var thumb = document.createElement("div");
    thumb.className = "wp-thumb wp-thumb-stickmen";
    thumb.innerHTML =
      '<div class="sm-preview-stage" aria-hidden="true">' +
        '<span class="sm-preview-prop sm-prop-a">🍥</span>' +
        '<span class="sm-preview-prop sm-prop-b">💣</span>' +
        '<span class="sm-preview-prop sm-prop-c">🍥</span>' +
        '<div class="sm-preview-actors">' +
          '<img class="sm-preview-actor actor-a" src="assets/stickmen/44-dancing.svg" alt="">' +
          '<img class="sm-preview-actor actor-b" src="assets/stickmen/22-shocked.svg" alt="">' +
          '<img class="sm-preview-actor actor-c" src="assets/stickmen/42-laughing.svg" alt="">' +
        '</div>' +
      '</div>' +
      '<span class="wp-thumb-hint" aria-hidden="true">' +
        '<svg viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M6 14 14 6M8 6h6v6"/></svg>' +
      '</span>';

    var info = document.createElement("div");
    info.className = "wp-info";
    info.innerHTML =
      '<div class="wp-head">' +
        '<h2 class="wp-title">' + item.title + '</h2>' +
        '<span class="wp-tag">' + item.tag + '</span>' +
      '</div>' +
      '<p class="wp-desc">' + item.subtitle + '</p>';

    card.appendChild(thumb);
    card.appendChild(info);
    return card;
  }

  function buildGallery() {
    var frag = document.createDocumentFragment();

    wallpapers.forEach(function (wp, index) {
      var card = document.createElement("button");
      card.type = "button";
      card.className = "wp-card";
      card.dataset.index = String(index);
      card.setAttribute("aria-label", "全屏查看动态壁纸：" + wp.title);

      var thumb = document.createElement("div");
      thumb.className = "wp-thumb";
      thumb.style.background = wp.baseColor;

      var canvas = document.createElement("canvas");
      thumb.appendChild(canvas);

      var hint = document.createElement("span");
      hint.className = "wp-thumb-hint";
      hint.setAttribute("aria-hidden", "true");
      hint.innerHTML = '<svg viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M4 8V4h4M16 8V4h-4M4 12v4h4M16 12v4h-4"/></svg>';
      thumb.appendChild(hint);

      var info = document.createElement("div");
      info.className = "wp-info";
      info.innerHTML =
        '<div class="wp-head">' +
          '<h2 class="wp-title">' + wp.title + '</h2>' +
          '<span class="wp-tag">' + wp.tag + '</span>' +
        '</div>' +
        '<p class="wp-desc">' + wp.subtitle + '</p>';

      card.appendChild(thumb);
      card.appendChild(info);

      card.addEventListener("click", function () {
        openViewer(index, card);
      });

      frag.appendChild(card);

      var item = {
        index: index,
        wp: wp,
        card: card,
        thumb: thumb,
        canvas: canvas,
        ctx: canvas.getContext("2d", { alpha: false }),
        instance: observer ? null : wp.create(),
        w: 0,
        h: 0
      };
      previewItems.push(item);
      if (observer) observer.observe(card);
      else visibleSet.add(index);
    });

    demoPages.forEach(function (page) {
      frag.appendChild(buildStickmenPreviewCard(page));
    });

    gridEl.appendChild(frag);
    if (countEl) {
      countEl.textContent = "共 " + (wallpapers.length + demoPages.length) + " 个互动展示项目";
    }
    if (wallpapers.length <= 1) {
      if (prevBtn) prevBtn.hidden = true;
      if (nextBtn) nextBtn.hidden = true;
    }
    resizePreviews();
    startPreviewLoop();
  }

  function resizePreviews() {
    var dpr = window.innerWidth <= 720 ? 1 : Math.min(window.devicePixelRatio || 1, 1.25);
    for (var i = 0; i < previewItems.length; i++) {
      var item = previewItems[i];
      var rect = item.thumb.getBoundingClientRect();
      var w = Math.max(120, Math.round(rect.width * dpr));
      var h = Math.max(120, Math.round(rect.height * dpr));
      if (item.w !== w || item.h !== h) {
        item.w = w;
        item.h = h;
        item.canvas.width = w;
        item.canvas.height = h;
      }
    }
  }

  var lastPreviewDraw = 0;
  var PREVIEW_INTERVAL = 33;

  function renderPreviewFrame(now) {
    if (activeIndex !== -1 || document.hidden || visibleSet.size === 0) {
      previewRaf = 0;
      return;
    }
    if (now - lastPreviewDraw >= PREVIEW_INTERVAL) {
      lastPreviewDraw = now;
      var t = (now - stageStartTime) * 0.001;
      for (var i = 0; i < previewItems.length; i++) {
        if (!visibleSet.has(i)) continue;
        var item = previewItems[i];
        if (!item.instance) item.instance = item.wp.create();
        if (item.w > 0 && item.h > 0) {
          item.instance.draw(item.ctx, item.w, item.h, t, null);
        }
      }
    }
    previewRaf = requestAnimationFrame(renderPreviewFrame);
  }

  function startPreviewLoop() {
    if (!previewRaf && activeIndex === -1 && previewItems.length > 0) {
      previewRaf = requestAnimationFrame(renderPreviewFrame);
    }
  }

  function stopPreviewLoop() {
    if (previewRaf) {
      cancelAnimationFrame(previewRaf);
      previewRaf = 0;
    }
  }

  /* ------------------------------------------------------------------------
     沉浸式全屏视图（零闪烁展开 + 自适应全屏 + HUD 自动隐藏）
     ------------------------------------------------------------------------ */
  function resizeStage() {
    var rect = stageCanvas.getBoundingClientRect();
    var cssW = rect.width || window.innerWidth;
    var cssH = rect.height || window.innerHeight;
    var maxDpr = window.innerWidth <= 720 ? 2 : 3;
    var dpr = Math.min(window.devicePixelRatio || 1, maxDpr);
    var w = Math.max(1, Math.round(cssW * dpr));
    var h = Math.max(1, Math.round(cssH * dpr));
    if (stageCanvas.width !== w || stageCanvas.height !== h) {
      stageCanvas.width = w;
      stageCanvas.height = h;
    }
  }

  function formatPanAngle(norm) {
    var deg = Math.round(norm * 30);
    return (deg > 0 ? "+" : "") + deg + "°";
  }

  function syncCameraUi() {
    if (orbitBtn && activeInstance && typeof activeInstance.isOrbiting === "function") {
      var orbiting = Boolean(activeInstance.isOrbiting());
      orbitBtn.classList.toggle("is-paused", !orbiting);
      orbitBtn.setAttribute("aria-pressed", String(orbiting));
      orbitBtn.title = orbiting ? "关闭自动环绕" : "开启自动环绕";
    }
    if (panOpen && !panSliderActive && !panHoldDragging && panSlider && activeInstance && typeof activeInstance.getYawNormalized === "function") {
      var norm = activeInstance.getYawNormalized();
      panSlider.value = String(Math.round(norm * 100));
      if (panAngleEl) panAngleEl.textContent = formatPanAngle(norm);
    }
  }

  function openPanPopover() {
    if (!panPopover || !panBtn) return;
    panOpen = true;
    clearTimeout(hudTimer);
    viewerEl.classList.remove("hud-hidden");
    panPopover.classList.add("is-open");
    panPopover.setAttribute("aria-hidden", "false");
    panBtn.classList.add("is-active");
    panBtn.setAttribute("aria-expanded", "true");
    if (panSlider && activeInstance && typeof activeInstance.getYawNormalized === "function") {
      var norm = activeInstance.getYawNormalized();
      panSlider.value = String(Math.round(norm * 100));
      if (panAngleEl) panAngleEl.textContent = formatPanAngle(norm);
    }
  }

  function closePanPopover(keepHudVisible) {
    panHoldDragging = false;
    panSliderActive = false;
    if (!panOpen) return;
    panOpen = false;
    if (panPopover) {
      panPopover.classList.remove("is-open");
      panPopover.setAttribute("aria-hidden", "true");
    }
    if (panBtn) {
      panBtn.classList.remove("is-active");
      panBtn.setAttribute("aria-expanded", "false");
    }
    if (keepHudVisible && activeIndex !== -1) {
      scheduleHudHide();
    }
  }

  function scheduleHudHide() {
    clearTimeout(hudTimer);
    viewerEl.classList.remove("hud-hidden");
    if (panOpen) return;
    hudTimer = setTimeout(function () {
      if (activeIndex !== -1 && !panOpen) {
        viewerEl.classList.add("hud-hidden");
      }
    }, 2800);
  }

  function syncDayNightBtn() {
    if (!dayNightBtn) return;
    if (activeInstance && typeof activeInstance.isNight === "function") {
      dayNightBtn.classList.toggle("is-night", Boolean(activeInstance.isNight()));
    }
  }

  function loadWallpaperIntoStage(index) {
    var wp = wallpapers[index];
    if (!wp) return;
    activeIndex = index;
    activeInstance = wp.create();
    closePanPopover(false);
    viewerEl.style.background = wp.baseColor;
    titleEl.textContent = wp.title;
    subtitleEl.textContent = wp.subtitle;
    if (dayNightBtn) {
      dayNightBtn.hidden = !wp.supportsDayNight;
      syncDayNightBtn();
    }
    if (orbitBtn) { orbitBtn.hidden = !wp.supportsCameraControl; }
    if (panWrap) { panWrap.hidden = !wp.supportsCameraControl; }
    syncCameraUi();

    resizeStage();
    lastStageDraw = 0;
    var t = (performance.now() - stageStartTime) * 0.001;
    activeInstance.draw(stageCtx, stageCanvas.width, stageCanvas.height, t, pointer);
  }

  var lastStageDraw = 0;
  var STAGE_FRAME_INTERVAL = 1000 / 60;

  function renderStageFrame(now) {
    if (activeIndex === -1) {
      stageRaf = 0;
      return;
    }
    if (!document.hidden && activeInstance) {
      var elapsed = now - lastStageDraw;
      if (lastStageDraw === 0 || elapsed >= STAGE_FRAME_INTERVAL - 2.5) {
        if (lastStageDraw === 0 || elapsed > STAGE_FRAME_INTERVAL * 2.5) {
          lastStageDraw = now;
        } else {
          lastStageDraw += STAGE_FRAME_INTERVAL;
        }
        var t = (now - stageStartTime) * 0.001;
        activeInstance.draw(stageCtx, stageCanvas.width, stageCanvas.height, t, pointer);
        syncDayNightBtn();
        syncCameraUi();
      }
    }
    stageRaf = requestAnimationFrame(renderStageFrame);
  }

  function openViewer(index, sourceCard, skipHistory) {
    if (index < 0 || index >= wallpapers.length) return;
    stopPreviewLoop();
    pointer.active = false;

    if (sourceCard) {
      var rect = sourceCard.getBoundingClientRect();
      var ox = ((rect.left + rect.width * 0.5) / window.innerWidth) * 100;
      var oy = ((rect.top + rect.height * 0.5) / window.innerHeight) * 100;
      viewerEl.style.transformOrigin = ox.toFixed(2) + "% " + oy.toFixed(2) + "%";
    } else {
      viewerEl.style.transformOrigin = "50% 50%";
    }

    loadWallpaperIntoStage(index);

    document.body.classList.add("viewer-open");
    viewerEl.setAttribute("aria-hidden", "false");
    requestAnimationFrame(function () {
      viewerEl.classList.add("is-open");
    });

    scheduleHudHide();
    if (!stageRaf) {
      stageRaf = requestAnimationFrame(renderStageFrame);
    }

    if (!skipHistory) {
      var hash = "#w=" + encodeURIComponent(wallpapers[index].id);
      if (location.hash !== hash) {
        try {
          history.pushState({ wallpaperId: wallpapers[index].id }, "", hash);
        } catch (e) {}
      }
    }
  }

  function closeViewer(fromPopState) {
    if (activeIndex === -1) return;

    clearTimeout(hudTimer);
    closePanPopover(false);
    viewerEl.classList.remove("is-open");
    viewerEl.classList.remove("hud-hidden");
    viewerEl.setAttribute("aria-hidden", "true");
    document.body.classList.remove("viewer-open");

    if (document.fullscreenElement) {
      try { document.exitFullscreen(); } catch (e) {}
    }

    activeIndex = -1;
    activeInstance = null;
    if (stageRaf) {
      cancelAnimationFrame(stageRaf);
      stageRaf = 0;
    }

    if (!fromPopState && location.hash.indexOf("#w=") === 0) {
      try {
        history.back();
      } catch (e) {
        location.hash = "";
      }
    }

    setTimeout(startPreviewLoop, 260);
  }

  function switchWallpaper(delta) {
    if (activeIndex === -1 || wallpapers.length <= 1) return;
    var next = (activeIndex + delta + wallpapers.length) % wallpapers.length;
    loadWallpaperIntoStage(next);
    scheduleHudHide();
    try {
      history.replaceState({ wallpaperId: wallpapers[next].id }, "", "#w=" + encodeURIComponent(wallpapers[next].id));
    } catch (e) {}
  }

  /* ------------------------------------------------------------------------
     全屏画布触控 / 指针交互与 HUD 触摸分层控制
     ------------------------------------------------------------------------ */
  function isHudZonePoint(clientY) {
    var topLimit = 84;
    var bottomStart = window.innerHeight - 92;
    if (viewerTopEl) {
      var topRect = viewerTopEl.getBoundingClientRect();
      if (topRect.height > 0) topLimit = topRect.bottom + 16;
    }
    if (viewerBottomEl) {
      var bottomRect = viewerBottomEl.getBoundingClientRect();
      if (bottomRect.height > 0) bottomStart = bottomRect.top - 16;
    }
    return clientY <= topLimit || clientY >= bottomStart;
  }

  function updatePointerFromEvent(e) {
    var rect = stageCanvas.getBoundingClientRect();
    var w = rect.width || window.innerWidth || 1;
    var h = rect.height || window.innerHeight || 1;
    pointer.nx = Math.max(0, Math.min(1, (e.clientX - rect.left) / w));
    pointer.ny = Math.max(0, Math.min(1, (e.clientY - rect.top) / h));
  }

  stageCanvas.addEventListener("pointerdown", function (e) {
    if (panOpen) {
      closePanPopover(true);
      dismissedPanOnCanvas = true;
      pointerDownInHudZone = false;
      return;
    }
    dismissedPanOnCanvas = false;
    pointer.active = true;
    updatePointerFromEvent(e);
    pointerDownPos = { x: e.clientX, y: e.clientY };
    hasDragged = false;
    pointerDownInHudZone = isHudZonePoint(e.clientY);

    if (!pointerDownInHudZone && activeInstance && typeof activeInstance.onTap === "function") {
      activeInstance.onTap(pointer.nx, pointer.ny, (performance.now() - stageStartTime) * 0.001);
    }
  });

  stageCanvas.addEventListener("pointermove", function (e) {
    pointer.active = true;
    updatePointerFromEvent(e);
    if (pointerDownPos) {
      var dx = e.clientX - pointerDownPos.x;
      var dy = e.clientY - pointerDownPos.y;
      if (dx * dx + dy * dy > 100) hasDragged = true;
    }
  });

  stageCanvas.addEventListener("pointerup", function () {
    if (dismissedPanOnCanvas) {
      dismissedPanOnCanvas = false;
      pointerDownPos = null;
      pointerDownInHudZone = false;
      return;
    }
    if (!hasDragged) {
      var isHidden = viewerEl.classList.contains("hud-hidden");
      if (pointerDownInHudZone) {
        if (isHidden) {
          scheduleHudHide();
        } else {
          clearTimeout(hudTimer);
          viewerEl.classList.add("hud-hidden");
        }
      } else if (!isHidden) {
        clearTimeout(hudTimer);
        viewerEl.classList.add("hud-hidden");
      }
    }
    pointerDownPos = null;
    pointerDownInHudZone = false;
  });

  stageCanvas.addEventListener("pointerleave", function () {
    pointer.active = false;
  });

  closeBtn.addEventListener("click", function () { closeViewer(false); });
  prevBtn.addEventListener("click", function () { switchWallpaper(-1); });
  nextBtn.addEventListener("click", function () { switchWallpaper(1); });

  if (orbitBtn) {
    orbitBtn.addEventListener("click", function (e) {
      e.stopPropagation();
      if (activeInstance && typeof activeInstance.toggleOrbit === "function") {
        activeInstance.toggleOrbit();
        syncCameraUi();
        scheduleHudHide();
      }
    });
  }

  if (panBtn) {
    panBtn.addEventListener("pointerdown", function (e) { e.stopPropagation(); });
    panBtn.addEventListener("pointerup", function (e) { e.stopPropagation(); });
    panBtn.addEventListener("click", function (e) {
      e.stopPropagation();
      if (!activeInstance || typeof activeInstance.setYawNormalized !== "function") return;
      if (panOpen) {
        closePanPopover(true);
      } else {
        openPanPopover();
      }
    });
  }

  if (panPopover) {
    panPopover.addEventListener("pointerdown", function (e) { e.stopPropagation(); });
    panPopover.addEventListener("pointerup", function (e) { e.stopPropagation(); });
    panPopover.addEventListener("click", function (e) { e.stopPropagation(); });
  }

  if (panSlider) {
    panSlider.addEventListener("pointerdown", function (e) {
      e.stopPropagation();
      panSliderActive = true;
      clearTimeout(hudTimer);
    });
    panSlider.addEventListener("pointerup", function (e) {
      e.stopPropagation();
      panSliderActive = false;
    });
    panSlider.addEventListener("change", function () {
      panSliderActive = false;
    });
    panSlider.addEventListener("input", function () {
      if (!activeInstance || typeof activeInstance.setYawNormalized !== "function") return;
      var norm = Number(panSlider.value) / 100;
      activeInstance.setYawNormalized(norm);
      if (panAngleEl) panAngleEl.textContent = formatPanAngle(norm);
      syncCameraUi();
      clearTimeout(hudTimer);
    });
  }

  if (dayNightBtn) {
    dayNightBtn.addEventListener("click", function () {
      if (activeInstance && typeof activeInstance.toggleDayNight === "function") {
        activeInstance.toggleDayNight();
        syncDayNightBtn();
        scheduleHudHide();
      }
    });
  }

  pureBtn.addEventListener("click", function () {
    closePanPopover(false);
    clearTimeout(hudTimer);
    viewerEl.classList.add("hud-hidden");
  });

  if (!document.documentElement.requestFullscreen) {
    fsBtn.style.display = "none";
  } else {
    fsBtn.addEventListener("click", function () {
      if (document.fullscreenElement) {
        document.exitFullscreen().catch(function () {});
      } else {
        viewerEl.requestFullscreen().catch(function () {});
      }
      scheduleHudHide();
    });
    document.addEventListener("fullscreenchange", function () {
      viewerEl.classList.toggle("is-native-fs", Boolean(document.fullscreenElement));
      resizeStage();
    });
  }

  document.addEventListener("keydown", function (e) {
    if (activeIndex === -1) return;
    if (e.key === "Escape") {
      if (panOpen) closePanPopover(true);
      else closeViewer(false);
    }
    else if (e.key === "ArrowLeft") switchWallpaper(-1);
    else if (e.key === "ArrowRight") switchWallpaper(1);
    else if (e.key === " ") {
      e.preventDefault();
      if (viewerEl.classList.contains("hud-hidden")) scheduleHudHide();
      else viewerEl.classList.add("hud-hidden");
    }
  });

  window.addEventListener("popstate", function () {
    var m = location.hash.match(/^#w=([^&]+)/);
    if (m) {
      var id = decodeURIComponent(m[1]);
      var idx = wallpapers.findIndex(function (w) { return w.id === id; });
      if (idx !== -1) {
        if (activeIndex === -1) openViewer(idx, null, true);
        else loadWallpaperIntoStage(idx);
        return;
      }
    }
    if (activeIndex !== -1) closeViewer(true);
  });

  var resizeTimer = 0;
  function handleViewportResize() {
    clearTimeout(resizeTimer);
    resizeTimer = setTimeout(function () {
      resizePreviews();
      if (activeIndex !== -1) resizeStage();
    }, 80);
  }
  window.addEventListener("resize", handleViewportResize);
  window.addEventListener("orientationchange", handleViewportResize);
  if (window.visualViewport) {
    window.visualViewport.addEventListener("resize", handleViewportResize);
  }

  document.addEventListener("visibilitychange", function () {
    if (!document.hidden && activeIndex === -1) {
      startPreviewLoop();
    }
  });

  /* ------------------------------------------------------------------------
     初始化
     ------------------------------------------------------------------------ */
  buildGallery();

  var initialMatch = location.hash.match(/^#w=([^&]+)/);
  if (initialMatch) {
    var initId = decodeURIComponent(initialMatch[1]);
    var initIdx = wallpapers.findIndex(function (w) { return w.id === initId; });
    if (initIdx !== -1) {
      openViewer(initIdx, null, true);
    }
  }
})();
