/* ==========================================================================
   Mobile Platform Detection, Touch Swipe Gestures & Comic Pinch/Double-Tap Zoom
   Works seamlessly on touch screens, narrow desktop viewports & Android WebView
   ========================================================================== */

(function initMobileTouchSupport() {
  // Ensure viewport-fit=cover for Android edge-to-edge safe areas
  let vp = document.querySelector('meta[name="viewport"]');
  if (vp && !vp.content.includes('viewport-fit=cover')) {
    vp.content = 'width=device-width, initial-scale=1.0, maximum-scale=5.0, viewport-fit=cover';
  }

  const ua = navigator.userAgent || '';
  const isAndroid = /Android/i.test(ua);
  const isTouch = 'ontouchstart' in window || navigator.maxTouchPoints > 0;
  if (isTouch) document.documentElement.classList.add('is-touch');
  if (isAndroid) document.documentElement.classList.add('is-android-mobile');

  window.__buzhunshiIsAndroid = isAndroid;
  window.__buzhunshiIsMobileViewport = () => isAndroid || window.innerWidth <= 720;

  /* ------------------------------------------------------------------------
     1. Horizontal Touch Swipe: Home Right Deck, Book Page Mode, Paged Comics
     ------------------------------------------------------------------------ */
  let touchStartX = 0;
  let touchStartY = 0;
  let touchStartTime = 0;
  let touchStartTarget = null;
  let multiTouchSeen = false;

  /* ------------------------------------------------------------------------
     2. Comic Pinch-to-Zoom & Double-Tap Zoom (1x <-> 1.8x)
     ------------------------------------------------------------------------ */
  let comicPinchStartDist = 0;
  let comicPinchBaseScale = 1;
  let comicLiveScale = 1;
  let comicLastTapTime = 0;
  let comicLastTapX = 0;
  let comicLastTapY = 0;

  function applyComicPinchScale(scale, originX = 50, originY = 50) {
    const clamped = Math.max(1, Math.min(3, Math.round(scale * 100) / 100));
    comicLiveScale = clamped;
    const imgs = document.querySelectorAll('.media-comic-root .media-comic-img, .media-comic-root .media-comic-img-fit');
    for (const img of imgs) {
      if (clamped <= 1.02) {
        img.classList.remove('is-pinch-zoomed');
        img.style.transformOrigin = '';
        if (img.dataset.pinchScale) {
          delete img.dataset.pinchScale;
          const rot = mediaState.value?.rotate || 0;
          img.style.transform = rot ? `rotate(${rot}deg)` : '';
        }
      } else {
        img.classList.add('is-pinch-zoomed');
        img.dataset.pinchScale = String(clamped);
        img.style.transformOrigin = `${originX}% ${originY}%`;
        const rot = mediaState.value?.rotate || 0;
        img.style.transform = `${rot ? `rotate(${rot}deg) ` : ''}scale(${clamped})`;
      }
    }
  }

  window.__buzhunshiResetComicPinch = () => applyComicPinchScale(1);

  document.addEventListener('touchstart', event => {
    if (event.touches.length >= 2) {
      multiTouchSeen = true;
      const inComic = event.target instanceof Element && event.target.closest('.media-comic-root');
      if (inComic) {
        const [a, b] = event.touches;
        comicPinchStartDist = Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY);
        comicPinchBaseScale = comicLiveScale || 1;
      }
      return;
    }
    if (event.touches.length === 1) {
      multiTouchSeen = false;
      const t0 = event.touches[0];
      touchStartX = t0.clientX;
      touchStartY = t0.clientY;
      touchStartTime = Date.now();
      touchStartTarget = event.target instanceof Element ? event.target : null;
    }
  }, { passive: true });

  document.addEventListener('touchmove', event => {
    if (event.touches.length === 2 && comicPinchStartDist > 10) {
      const inComic = event.target instanceof Element && event.target.closest('.media-comic-root');
      if (!inComic) return;
      const [a, b] = event.touches;
      const dist = Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY);
      const ratio = dist / comicPinchStartDist;
      const nextScale = comicPinchBaseScale * ratio;
      applyComicPinchScale(nextScale);
    }
  }, { passive: true });

  document.addEventListener('touchend', event => {
    if (event.touches.length < 2) {
      comicPinchStartDist = 0;
    }
    if (multiTouchSeen || event.changedTouches.length !== 1 || !touchStartTarget) return;
    if (touchStartTarget.closest('input,textarea,select,button,a')) return;

    const t0 = event.changedTouches[0];
    const dx = t0.clientX - touchStartX;
    const dy = t0.clientY - touchStartY;
    const dt = Date.now() - touchStartTime;

    // Double-tap zoom toggle inside Comic Reader
    const comicRoot = touchStartTarget.closest('.media-comic-root');
    if (comicRoot && Math.abs(dx) < 14 && Math.abs(dy) < 14 && dt < 260) {
      const now = Date.now();
      if (now - comicLastTapTime < 300 && Math.hypot(t0.clientX - comicLastTapX, t0.clientY - comicLastTapY) < 40) {
        comicLastTapTime = 0;
        if (comicLiveScale > 1.15) {
          applyComicPinchScale(1);
        } else {
          const rect = comicRoot.getBoundingClientRect();
          const ox = Math.max(10, Math.min(90, Math.round(((t0.clientX - rect.left) / Math.max(1, rect.width)) * 100)));
          const oy = Math.max(10, Math.min(90, Math.round(((t0.clientY - rect.top) / Math.max(1, rect.height)) * 100)));
          applyComicPinchScale(1.85, ox, oy);
        }
        return;
      }
      comicLastTapTime = now;
      comicLastTapX = t0.clientX;
      comicLastTapY = t0.clientY;
    }

    // Horizontal swipe gesture (fast intentional swipe)
    if (dt > 550 || Math.abs(dx) < 46 || Math.abs(dx) < Math.abs(dy) * 1.25) return;

    // A) Home Right Deck (History / Showcase slider)
    const deck = touchStartTarget.closest('.home-resume-deck');
    if (deck) {
      const btns = deck.querySelectorAll('.home-deck-arrow');
      if (btns.length >= 2) {
        (dx < 0 ? btns[1] : btns[0]).click();
      }
      return;
    }

    // B) Mihon Comic Paged Modes (LTR / RTL / Double)
    if (comicRoot && typeof mediaState !== 'undefined' && mediaState.value && comicLiveScale <= 1.05) {
      const st = mediaState.value;
      if (typeof mediaIsStripMode === 'function' && !mediaIsStripMode(st.mode) && typeof mediaComicStep === 'function') {
        const isRtl = typeof mediaIsRtlMode === 'function' && mediaIsRtlMode(st.mode);
        const swipeLeft = dx < 0;
        mediaComicStep(swipeLeft ? (isRtl ? -1 : 1) : (isRtl ? 1 : -1));
        return;
      }
    }

    // C) Book Page Mode (实体书精排分页)
    if (typeof bookPageMode !== 'undefined' && bookPageMode.value && touchStartTarget.closest('.reader-container')) {
      if (typeof bookPageStep === 'function') {
        bookPageStep(dx < 0 ? 1 : -1);
      }
    }
  }, { passive: true });

  // Reset pinch zoom automatically when comic page or chapter changes
  if (typeof xn === 'function' && typeof mediaState !== 'undefined') {
    xn(() => [mediaState.value?.currentPage, mediaState.value?.chapterIndex, mediaState.value?.mode], () => {
      if (comicLiveScale > 1.02) applyComicPinchScale(1);
    });
  }

  /* ------------------------------------------------------------------------
     3. Mobile Native File Picker Fallback (<input type="file">)
     Used on Android WebView where desktop rfd file dialogs are unavailable
     ------------------------------------------------------------------------ */
  window.mobilePickFile = function mobilePickFile(accept = '*/*', asText = false) {
    return new Promise((resolve, reject) => {
      const input = document.createElement('input');
      input.type = 'file';
      input.accept = accept || '*/*';
      input.style.cssText = 'position:fixed;left:-9999px;top:-9999px;opacity:0';
      let settled = false;
      const cleanup = () => {
        try { input.remove(); } catch {}
      };
      input.addEventListener('change', async () => {
        if (settled) return;
        settled = true;
        const file = input.files && input.files[0];
        cleanup();
        if (!file) { resolve(null); return; }
        try {
          if (asText) {
            const text = await file.text();
            resolve({ name: file.name, text });
          } else {
            const buf = await file.arrayBuffer();
            resolve({ name: file.name, bytes: Array.from(new Uint8Array(buf)) });
          }
        } catch (err) {
          reject(err);
        }
      });
      input.addEventListener('cancel', () => {
        if (settled) return;
        settled = true;
        cleanup();
        resolve(null);
      });
      document.body.appendChild(input);
      input.click();
    });
  };
})();
