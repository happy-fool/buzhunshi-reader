/* ==========================================================================
   不准时阅读 v36 — Frontend Motion & Micro-Interaction Controller
   ========================================================================== */

function uiReducedMotion() {
  return matchMedia('(prefers-reduced-motion: reduce)').matches;
}

function uiSyncSliderFill(input) {
  if (!input || input.type !== 'range') return;
  const min = Number(input.min || 0);
  const max = Number(input.max || 100);
  const value = Number(input.value || 0);
  const pct = max > min ? Math.max(0, Math.min(100, ((value - min) / (max - min)) * 100)) : 0;
  input.style.setProperty('--slider-pct', pct.toFixed(2) + '%');
}

function uiSyncAllSliders(root = document) {
  for (const input of root.querySelectorAll('input[type="range"].slider, input[type="range"].as-slider')) {
    uiSyncSliderFill(input);
  }
}

function uiSyncHomeStagger() {
  const cards = document.querySelectorAll('.home-books .home-book');
  let index = 0;
  for (const card of cards) {
    if (card.style.getPropertyValue('--stagger') !== String(index)) {
      card.style.setProperty('--stagger', String(index));
    }
    index++;
  }
}

function uiSyncReadingHairline() {
  const area = document.querySelector('.content-area');
  if (!area) return;
  const reading = !!s.value && t.value.topProgressBar !== false;
  area.dataset.reading = reading ? 'true' : 'false';
  if (reading) {
    const pct = Math.max(0, Math.min(100, Number(U.value) || 0));
    area.style.setProperty('--read-progress', pct.toFixed(2) + '%');
  }
}

function uiScrollActiveToc(smooth = false) {
  if (!o.value || a.value !== 'toc' || !s.value) return;
  const run = () => {
    const sidebar = document.querySelector('.sidebar');
    if (!sidebar) return;
    const active = sidebar.querySelector('.chapter-item.active');
    if (!active) return;
    // If active chapter is hidden inside a collapsed volume, unfold its parent volume first.
    if (active.style.display === 'none') {
      let prev = active.previousElementSibling;
      while (prev) {
        if (prev.querySelector('.v10-fold')) {
          prev.dataset.fold = 'no';
          if (typeof v10Tree === 'function') v10Tree();
          break;
        }
        prev = prev.previousElementSibling;
      }
    }
    const container = sidebar.querySelector('.sidebar-content');
    if (!container) return;
    const itemRect = active.getBoundingClientRect();
    const boxRect = container.getBoundingClientRect();
    const targetTop = container.scrollTop + (itemRect.top - boxRect.top) - (container.clientHeight - itemRect.height) / 2;
    const clamped = Math.max(0, Math.min(targetTop, Math.max(0, container.scrollHeight - container.clientHeight)));
    container.scrollTo({
      top: clamped,
      behavior: smooth && !uiReducedMotion() ? 'smooth' : 'auto'
    });
  };
  Pt(() => requestAnimationFrame(() => requestAnimationFrame(run)));
}

function uiSpawnClickRipple(event) {
  if (uiReducedMotion() || !event || typeof event.clientX !== 'number') return;
  const app = document.querySelector('.app');
  if (!app) return;
  const ripple = document.createElement('span');
  ripple.className = 'click-zone-ripple';
  ripple.setAttribute('aria-hidden', 'true');
  ripple.style.left = event.clientX + 'px';
  ripple.style.top = event.clientY + 'px';
  app.append(ripple);
  setTimeout(() => ripple.remove(), 360);
}

function uiAnimateChapterSettle() {
  if (uiReducedMotion() || v11Overlay) return;
  const content = b.value?.querySelector('.reader-content');
  if (!content) return;
  try {
    content.animate(
      [
        { opacity: 0.72, transform: 'translateY(4px)' },
        { opacity: 1, transform: 'translateY(0)' }
      ],
      { duration: 190, easing: 'cubic-bezier(0.22, 1, 0.36, 1)' }
    );
  } catch {}
}

document.addEventListener('input', event => {
  const target = event.target;
  if (target instanceof HTMLInputElement && target.type === 'range') {
    uiSyncSliderFill(target);
  }
}, true);

let uiTrayIconTicket = 0;
async function uiSyncTrayIcon(accent, pageFill) {
  const ticket = ++uiTrayIconTicket;
  if (typeof __TAURI_INTERNALS__ === 'undefined') return;
  try {
    const size = 32;
    const canvas = document.createElement('canvas');
    canvas.width = size;
    canvas.height = size;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    const s = size / 64;
    ctx.scale(s, s);
    // Rounded book cover background
    ctx.beginPath();
    ctx.roundRect(2, 2, 60, 60, 14);
    ctx.fillStyle = accent;
    ctx.fill();
    // Subtle top sheen
    ctx.beginPath();
    ctx.roundRect(2, 2, 60, 30, 14);
    ctx.fillStyle = 'rgba(255,255,255,0.16)';
    ctx.fill();
    // Open pages
    ctx.fillStyle = pageFill;
    ctx.fill(new Path2D('M13 19c8-2 14 0 18 4v25c-5-4-11-5-18-3z'));
    ctx.fill(new Path2D('M51 19c-8-2-14 0-18 4v25c5-4 11-5 18-3z'));
    // Ribbon bookmark
    ctx.fillStyle = accent;
    ctx.fill(new Path2D('M39 18c2-1 5-1.4 7-1.3v16l-3.5-2.3-3.5 3z'));
    ctx.fillStyle = 'rgba(0,0,0,0.32)';
    ctx.fill(new Path2D('M39 18c2-1 5-1.4 7-1.3v16l-3.5-2.3-3.5 3z'));

    const rgba = Array.from(ctx.getImageData(0, 0, size, size).data);
    const imgRid = await __TAURI_INTERNALS__.invoke('plugin:image|new', { rgba, width: size, height: size });
    if (ticket === uiTrayIconTicket) {
      await __TAURI_INTERNALS__.invoke('plugin:window|set_icon', { label: 'main', value: imgRid }).catch(() => {});
      const rid = await __TAURI_INTERNALS__.invoke('plugin:tray|get_by_id', { id: 'xiyue-tray' }).catch(() => null);
      if (rid) await __TAURI_INTERNALS__.invoke('plugin:tray|set_icon', { rid, icon: imgRid }).catch(() => {});
    }
    await __TAURI_INTERNALS__.invoke('plugin:resources|close', { rid: imgRid }).catch(() => {});
  } catch {}
}

function uiSyncThemeFavicon() {
  const app = document.querySelector('.app');
  if (!app) return;
  const style = getComputedStyle(app);
  const accent = style.getPropertyValue('--reader-accent').trim() || '#8b7355';
  const panel = style.getPropertyValue('--panel-bg').trim() || '#fff7ea';
  const isTerminal = t.value.theme === 'greenterm' || t.value.theme === 'blueterm';
  const pageFill = isTerminal ? '#0b1114' : (panel.startsWith('#') && parseInt(panel.slice(1,3),16) < 60 ? '#f3efe6' : '#fff8ec');
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><rect x="2" y="2" width="60" height="60" rx="14" fill="${accent}"/><path d="M13 19c8-2 14 0 18 4v25c-5-4-11-5-18-3z" fill="${pageFill}"/><path d="M51 19c-8-2-14 0-18 4v25c5-4 11-5 18-3z" fill="${pageFill}"/><path d="M39 18c2-1 5-1.4 7-1.3v16l-3.5-2.3-3.5 3z" fill="${accent}" opacity="0.72"/></svg>`;
  let link = document.querySelector('link[rel="icon"]');
  if (!link) {
    link = document.createElement('link');
    link.rel = 'icon';
    document.head.append(link);
  }
  link.href = 'data:image/svg+xml,' + encodeURIComponent(svg);
  uiSyncTrayIcon(accent, pageFill);
}

// Sync reactive reading hairline, slider tracks, TOC auto-locate, themed icon, and modal hygiene
xn(() => [t.value.theme, t.value.customTheme], () => Pt(() => requestAnimationFrame(uiSyncThemeFavicon)), { immediate: true });
xn(() => [s.value, U.value, t.value.topProgressBar], () => Pt(uiSyncReadingHairline), { immediate: true });
xn(() => [o.value, a.value, s.value?.filepath], ([open, tab]) => {
  if (open && tab === 'toc') uiScrollActiveToc(false);
});
xn(() => [l.value, ebookTocActive.value], () => {
  if (o.value && a.value === 'toc') uiScrollActiveToc(true);
});
xn(() => [p.value, v.value, w.value], ([settingsOpen, aboutOpen, confirmOpen]) => {
  if (settingsOpen || aboutOpen || confirmOpen) {
    if (typeof annPopupClose === 'function') annPopupClose();
  }
  if (settingsOpen) Pt(() => uiSyncAllSliders(document));
});

let uiMutationPending = false;
const uiPolishObserver = new MutationObserver(() => {
  if (uiMutationPending) return;
  uiMutationPending = true;
  requestAnimationFrame(() => {
    uiMutationPending = false;
    uiSyncHomeStagger();
    uiSyncAllSliders();
    uiSyncReadingHairline();
  });
});
uiPolishObserver.observe(document.body, { childList: true, subtree: true });
setTimeout(() => {
  uiSyncHomeStagger();
  uiSyncAllSliders();
  uiSyncReadingHairline();
}, 120);
