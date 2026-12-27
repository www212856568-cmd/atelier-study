/* ==========================================================================
   ATELIER · 研习室 — Main Application Controller
   - Drift-Free Precision Focus Chronograph (Focus / Short / Long / Stopwatch)
   - Task Manager + Active Pinned Focus Target
   - 7-Day Study Telemetry & Local Persistence
   - Markdown Scratchpad Notes with Export
   - 4 Architectural Luxury Themes, Zen Focus Mode, Box Breathing & Shortcuts
   ========================================================================== */

(function () {
  'use strict';

  const STORAGE_KEYS = {
    theme: 'atelier_theme_v1',
    tasks: 'atelier_tasks_v1',
    notes: 'atelier_notes_v1',
    stats: 'atelier_stats_v1',
    prefs: 'atelier_prefs_v1',
    autoHide: 'atelier_autohide_v1',
  };

  const RING_CIRCUMFERENCE = 2 * Math.PI * 126; // r = 126 -> ~791.68

  const MODE_META = {
    focus: {
      label: '深度专注',
      eyebrow: 'DEEP WORK',
      subtext: '专注当下，屏蔽干扰',
      presets: [25, 45, 60, 90],
      defaultMin: 25,
    },
    shortBreak: {
      label: '短休片刻',
      eyebrow: 'SHORT BREAK',
      subtext: '远眺片刻，放松双目',
      presets: [5, 10, 15],
      defaultMin: 5,
    },
    longBreak: {
      label: '长休复原',
      eyebrow: 'LONG REST',
      subtext: '起身活动，补充水分',
      presets: [15, 20, 30],
      defaultMin: 15,
    },
    stopwatch: {
      label: '心流计时',
      eyebrow: 'FLOW STATE',
      subtext: '无拘束深潜，随时记录本轮时长',
      presets: [],
      defaultMin: 0,
    },
  };

  /* ------------------------------------------------------------------------
     Utility Helpers
     ------------------------------------------------------------------------ */
  function todayKey() {
    const d = new Date();
    const y = d.getFullYear();
    const m = String(d.getMonth() + 1).padStart(2, '0');
    const day = String(d.getDate()).padStart(2, '0');
    return `${y}-${m}-${day}`;
  }

  function formatMMSS(totalSeconds) {
    const s = Math.max(0, Math.round(totalSeconds));
    const hours = Math.floor(s / 3600);
    const mins = Math.floor((s % 3600) / 60);
    const secs = s % 60;
    if (hours > 0) {
      return `${hours}:${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
    }
    return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
  }

  const notifState = {
    visible: localStorage.getItem('atelier_notif_visible_v1') !== 'false',
    collapsed: localStorage.getItem('atelier_notif_collapsed_v1') === 'true',
    dnd: localStorage.getItem('atelier_notif_dnd_v1') === 'true',
    pos: (() => {
      try { return JSON.parse(localStorage.getItem('atelier_notif_pos_v1') || 'null'); } catch (_) { return null; }
    })(),
    appItems: [],
    sysItems: [],
    hasSysAccess: false,
  };

  function pushAppNotification(title, text) {
    const clean = String(text || '').trim();
    if (!clean) return;
    const now = Date.now();
    // Deduplicate rapid identical notices within 4 seconds
    if (notifState.appItems.length && notifState.appItems[0].text === clean && now - notifState.appItems[0].timeMs < 4000) {
      return;
    }
    notifState.appItems.unshift({
      key: 'app_' + now + '_' + Math.random().toString(36).slice(2, 6),
      source: 'app',
      appName: title || 'ATELIER',
      title: title || '系统提示',
      text: clean,
      timeMs: now,
      canOpen: false,
    });
    if (notifState.appItems.length > 16) notifState.appItems.length = 16;
    if (typeof renderNotificationBox === 'function') renderNotificationBox();
  }

  function showToast(msg, opts = {}) {
    const text = String(msg || '').trim();
    if (!text) return;

    // Archive meaningful system/study/update messages into the Notification Box
    if (!opts.skipBox) {
      pushAppNotification(opts.title || 'ATELIER 通知', text);
    }

    // In Do-Not-Disturb mode, silently collect into the Notification Box without popping a toast
    if (notifState.dnd && !opts.force) return;

    const container = document.getElementById('toastContainer');
    if (!container) return;
    const el = document.createElement('div');
    const levelClass = /失败|错误|未找到|未开放|暂不支持|超时/.test(text)
      ? ' toast-warn'
      : /完成|成功|已升级|已锁定|已跳转|已授权|已保存/.test(text)
        ? ' toast-success'
        : '';
    el.className = 'toast' + levelClass;
    el.textContent = text;
    container.appendChild(el);
    while (container.children.length > 3) {
      container.firstElementChild.remove();
    }
    setTimeout(() => {
      el.style.opacity = '0';
      el.style.transform = 'translateY(8px)';
      el.style.transition = 'all 0.3s ease';
      setTimeout(() => el.remove(), 320);
    }, 3200);
  }

  /* ------------------------------------------------------------------------
     State Initialization
     ------------------------------------------------------------------------ */
  const audioEl = document.getElementById('nativeAudioEl');
  const visualizerCanvas = document.getElementById('audioVisualizer');
  const audioEngine = new window.AtelierAudioEngine(audioEl, visualizerCanvas);
  const musicHub = new window.AtelierMusicHub(audioEngine, showToast);
  const sceneEngine = new window.AtelierSceneEngine(showToast);
  const kugouLyrics = new window.AtelierKuGouLyrics(musicHub, showToast);
  const appUpdater = new window.AtelierUpdater(showToast);
  musicHub.onTrackChange = (track) => kugouLyrics.onLocalDeckTrackChanged(track);

  const state = {
    theme: localStorage.getItem(STORAGE_KEYS.theme) || 'obsidian',
    zenMode: false,
    autoHideDocks: localStorage.getItem(STORAGE_KEYS.autoHide) !== 'false',
    pinnedDocks: { left: false, right: false },
    chimeEnabled: true,

    mode: 'focus',
    durationSec: 25 * 60,
    remainingSec: 25 * 60,
    elapsedSec: 0,
    running: false,
    lastTickMs: null,
    timerInterval: null,
    sessionCounter: 1,

    tasks: loadTasks(),
    activeTaskId: null,
    stats: loadStats(),
  };

  // Auto-pin the first incomplete task if available
  const firstOpen = state.tasks.find((t) => !t.done);
  if (firstOpen) state.activeTaskId = firstOpen.id;

  /* ------------------------------------------------------------------------
     1. Horological Engraved 60-Tick SVG Dial
     ------------------------------------------------------------------------ */
  function buildChronoTicks() {
    const g = document.getElementById('chronoTicks');
    if (!g) return;
    const ns = 'http://www.w3.org/2000/svg';
    for (let i = 0; i < 60; i++) {
      const angle = (i * 6 - 90) * (Math.PI / 180);
      const isMajor = i % 5 === 0;
      const rOuter = 144;
      const rInner = isMajor ? 136 : 140;
      const line = document.createElementNS(ns, 'line');
      line.setAttribute('x1', (160 + Math.cos(angle) * rInner).toFixed(2));
      line.setAttribute('y1', (160 + Math.sin(angle) * rInner).toFixed(2));
      line.setAttribute('x2', (160 + Math.cos(angle) * rOuter).toFixed(2));
      line.setAttribute('y2', (160 + Math.sin(angle) * rOuter).toFixed(2));
      line.setAttribute('stroke', isMajor ? 'var(--accent)' : 'var(--line-soft)');
      line.setAttribute('stroke-width', isMajor ? '1.4' : '1');
      line.setAttribute('opacity', isMajor ? '0.68' : '0.45');
      g.appendChild(line);
    }
  }

  /* ------------------------------------------------------------------------
     2. Live Clock & Solar Greeting
     ------------------------------------------------------------------------ */
  function updateLiveClock() {
    const now = new Date();
    const hh = String(now.getHours()).padStart(2, '0');
    const mm = String(now.getMinutes()).padStart(2, '0');
    const txt = `${hh}:${mm}`;
    const cEl = document.getElementById('clockText');
    if (cEl) cEl.textContent = txt;
    const miniEl = document.getElementById('handleClockMini');
    if (miniEl) miniEl.textContent = txt;

    const h = now.getHours();
    let greet = '静心研习';
    if (h >= 5 && h < 9) greet = '晨曦清读';
    else if (h >= 9 && h < 12) greet = '上午深研';
    else if (h >= 12 && h < 14) greet = '午间小憩';
    else if (h >= 14 && h < 18) greet = '午后研习';
    else if (h >= 18 && h < 22) greet = '暮色沉浸';
    else greet = '深夜独行';

    const gEl = document.getElementById('greetingText');
    if (gEl) gEl.textContent = greet;
  }

  /* ------------------------------------------------------------------------
     3. Theme & Zen Focus Mode
     ------------------------------------------------------------------------ */
  function applyTheme(themeName, silent = false) {
    state.theme = themeName;
    document.documentElement.setAttribute('data-theme', themeName);
    localStorage.setItem(STORAGE_KEYS.theme, themeName);

    document.querySelectorAll('[data-theme-btn]').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.themeBtn === themeName);
    });

    // Repaint canvas visualizer with updated CSS custom properties
    requestAnimationFrame(() => audioEngine.refreshThemeColors());

    if (!silent) {
      const names = {
        obsidian: '暗夜曜石',
        cedar: '京都雪松',
        alabaster: '晨光宣纸',
        indigo: '静谧靛蓝',
      };
      showToast(`场景已切换：${names[themeName] || themeName}`);
    }
  }

  function toggleZenMode(force) {
    state.zenMode = typeof force === 'boolean' ? force : !state.zenMode;
    document.body.classList.toggle('zen-mode', state.zenMode);
    document.getElementById('zenToggleBtn')?.classList.toggle('active', state.zenMode);
    const lbl = document.getElementById('zenBtnLabel');
    if (lbl) lbl.textContent = state.zenMode ? '退出纯净' : '纯净';
    const exitBtn = document.getElementById('zenExitBtn');
    if (exitBtn) exitBtn.hidden = !state.zenMode;
  }

  /* ------------------------------------------------------------------------
     3b. Perimeter Hover-Reveal, Touch Tap/Swipe & Pin Dock Controller
     ------------------------------------------------------------------------ */
  const dockTimers = { top: null, left: null, right: null };
  const dockOpenedAt = { top: 0, left: 0, right: 0 };
  const isAndroidNative = Boolean(window.AtelierAndroid);
  const isTouchDevice =
    isAndroidNative ||
    (window.matchMedia && window.matchMedia('(pointer: coarse)').matches) ||
    'ontouchstart' in window ||
    (navigator.maxTouchPoints || 0) > 0;

  if (isTouchDevice) document.body.classList.add('is-touch');
  if (isAndroidNative || /[?&]android=1/.test(window.location.search)) {
    document.body.classList.add('is-android-app');
    document.body.classList.add('is-touch');
  }
  if (document.body.classList.contains('is-touch')) {
    const rLbl = document.querySelector('#rightEdgeHandle .v-label');
    if (rLbl) rLbl.textContent = '音乐 · 声景';
    const nextLyric = document.getElementById('lyricRibbonNext');
    if (nextLyric && nextLyric.textContent.includes('鼠标划向右侧')) {
      nextLyric.textContent = '轻触或右滑边缘接入本机音乐 / 音频台 / 白噪音，歌词实时滚动';
    }
  }

  function updateTouchScrim() {
    const scrim = document.getElementById('dockTouchScrim');
    if (!scrim) return;
    if (!document.body.classList.contains('is-touch')) {
      scrim.classList.remove('visible');
      return;
    }
    const anyOpen = ['top', 'left', 'right'].some((s) => {
      const z = document.getElementById(`${s}DockZone`);
      return z && z.classList.contains('dock-open') && !z.classList.contains('dock-pinned');
    });
    scrim.classList.toggle('visible', anyOpen);
  }

  function closeAllTemporaryDocks() {
    ['top', 'left', 'right'].forEach((s) => {
      const z = document.getElementById(`${s}DockZone`);
      if (z && !z.classList.contains('dock-pinned')) {
        z.classList.remove('dock-open');
      }
    });
    updateTouchScrim();
  }

  function applyAutoHideMode(enabled, silent = false) {
    state.autoHideDocks = Boolean(enabled);
    localStorage.setItem(STORAGE_KEYS.autoHide, String(state.autoHideDocks));
    document.body.classList.toggle('autohide-docks', state.autoHideDocks);

    const topBtn = document.getElementById('autoHideToggleBtn');
    const topLbl = document.getElementById('autoHideLabel');
    const btmBtn = document.getElementById('bottomAutoHideBtn');

    const touchMode = document.body.classList.contains('is-touch');
    topBtn?.classList.toggle('active', state.autoHideDocks);
    if (topLbl) topLbl.textContent = state.autoHideDocks ? (touchMode ? '轻触弹出 · 开' : '划过弹出 · 开') : '常驻展开';
    btmBtn?.classList.toggle('active', state.autoHideDocks);
    if (btmBtn) btmBtn.textContent = state.autoHideDocks ? (touchMode ? '轻触弹出' : '划过弹出') : '常驻侧栏';

    if (!silent) {
      showToast(state.autoHideDocks ? (touchMode ? '周边栏：轻触边缘或侧滑展开' : '周边操控台已切换：鼠标划过边缘弹出') : '周边操控台已切换：轻透明常驻显示');
    }
  }

  function openDockTemporarily(side) {
    const zone = document.getElementById(`${side}DockZone`);
    if (!zone) return;
    clearTimeout(dockTimers[side]);
    if (!zone.classList.contains('dock-open')) {
      dockOpenedAt[side] = Date.now();
    }
    // On narrow portrait / split-screen tablets, close the opposite unpinned side drawer so they never overlap
    if (window.innerWidth < 960 && (side === 'left' || side === 'right')) {
      const other = side === 'left' ? 'right' : 'left';
      const oz = document.getElementById(`${other}DockZone`);
      if (oz && !oz.classList.contains('dock-pinned')) {
        oz.classList.remove('dock-open');
      }
    }
    zone.classList.add('dock-open');
    updateTouchScrim();
  }

  function scheduleCloseDock(side, customDelayMs) {
    // On touch tablets, never auto-close on synthetic mouseleave; users dismiss by tapping scrim, swiping, or tapping handle
    if (document.body.classList.contains('is-touch')) return;
    const zone = document.getElementById(`${side}DockZone`);
    const panel = document.getElementById(`${side}DockPanel`);
    if (!zone) return;
    clearTimeout(dockTimers[side]);
    const justOpened = Date.now() - (dockOpenedAt[side] || 0) < 550;
    const delay = typeof customDelayMs === 'number' ? customDelayMs : (justOpened ? 720 : 520);
    dockTimers[side] = setTimeout(() => {
      // Keep open if mouse is still over zone or drawer panel
      if (zone.matches(':hover') || panel?.matches(':hover')) {
        return;
      }
      // Keep open if an input/textarea inside this dock currently has keyboard focus
      const activeEl = document.activeElement;
      if (activeEl && zone.contains(activeEl) && ['INPUT', 'TEXTAREA', 'SELECT'].includes(activeEl.tagName)) {
        return;
      }
      // Keep top dock open while scenic popover is open
      if (side === 'top' && !document.getElementById('scenicPopover')?.hidden) {
        return;
      }
      zone.classList.remove('dock-open');
      updateTouchScrim();
    }, delay);
  }

  function initPerimeterDocks() {
    applyAutoHideMode(state.autoHideDocks, true);

    ['top', 'left', 'right'].forEach((side) => {
      const zone = document.getElementById(`${side}DockZone`);
      const handle = document.getElementById(`${side}EdgeHandle`);
      const panel = document.getElementById(`${side}DockPanel`);
      if (!zone) return;

      [zone, handle, panel].forEach((el) => {
        if (!el) return;
        el.addEventListener('mouseenter', () => {
          if (!document.body.classList.contains('is-touch')) openDockTemporarily(side);
        });
        el.addEventListener('mousemove', () => clearTimeout(dockTimers[side]));
        el.addEventListener('mousedown', () => openDockTemporarily(side));
        el.addEventListener('mouseleave', () => scheduleCloseDock(side));
      });

      panel?.addEventListener('focusin', () => openDockTemporarily(side));

      // Clicking/tapping the edge handle opens cleanly; avoid closing immediately if hover just opened it
      handle?.addEventListener('click', (e) => {
        e.stopPropagation();
        const touchMode = document.body.classList.contains('is-touch');
        const elapsed = Date.now() - (dockOpenedAt[side] || 0);
        if (zone.classList.contains('dock-open') && (touchMode || elapsed > 450)) {
          zone.classList.remove('dock-open');
          updateTouchScrim();
        } else {
          openDockTemporarily(side);
        }
      });

      // When user finishes typing inside a dock and blurs outside, allow auto-close on desktop
      panel?.addEventListener('focusout', () => {
        setTimeout(() => {
          if (!zone.matches(':hover') && !panel.matches(':hover')) {
            scheduleCloseDock(side);
          }
        }, 160);
      });
    });

    // Touch tap-outside scrim dismisses any open temporary dock
    document.getElementById('dockTouchScrim')?.addEventListener('click', () => {
      closeAllTemporaryDocks();
      const scPop = document.getElementById('scenicPopover');
      if (scPop && !scPop.hidden) {
        scPop.hidden = true;
        document.getElementById('scenicDrawerBtn')?.classList.remove('active');
      }
    });

    // Edge-swipe gestures for Android tablets (swipe inward from left/right edge to open, swipe outward to close)
    let swipeStartX = 0, swipeStartY = 0, swipeEdge = null, swipeDrawer = null;
    window.addEventListener('touchstart', (e) => {
      if (!e.touches || e.touches.length !== 1) return;
      const t = e.touches[0];
      swipeStartX = t.clientX;
      swipeStartY = t.clientY;
      swipeEdge = null;
      swipeDrawer = null;

      if (t.target && t.target.closest('input, textarea, .hero-lyrics-stage, .kg-progress-track')) return;

      const w = window.innerWidth || 1024;
      if (swipeStartX <= 30) swipeEdge = 'left';
      else if (swipeStartX >= w - 30) swipeEdge = 'right';
      else if (t.target && t.target.closest('#leftDockPanel')) swipeDrawer = 'left';
      else if (t.target && t.target.closest('#rightDockPanel')) swipeDrawer = 'right';
    }, { passive: true });

    window.addEventListener('touchend', (e) => {
      if (!swipeEdge && !swipeDrawer) return;
      const t = e.changedTouches && e.changedTouches[0];
      if (!t) return;
      const dx = t.clientX - swipeStartX;
      const dy = t.clientY - swipeStartY;
      if (Math.abs(dx) < 44 || Math.abs(dx) < Math.abs(dy) * 1.25) return;

      if (swipeEdge === 'left' && dx > 44) openDockTemporarily('left');
      else if (swipeEdge === 'right' && dx < -44) openDockTemporarily('right');
      else if (swipeDrawer === 'left' && dx < -54) {
        const z = document.getElementById('leftDockZone');
        if (z && !z.classList.contains('dock-pinned')) { z.classList.remove('dock-open'); updateTouchScrim(); }
      } else if (swipeDrawer === 'right' && dx > 54) {
        const z = document.getElementById('rightDockZone');
        if (z && !z.classList.contains('dock-pinned')) { z.classList.remove('dock-open'); updateTouchScrim(); }
      }
      swipeEdge = null;
      swipeDrawer = null;
    }, { passive: true });

    // Pin buttons on Left & Right drawers
    ['left', 'right'].forEach((side) => {
      const pinBtn = document.getElementById(`pin${side[0].toUpperCase() + side.slice(1)}DockBtn`);
      const zone = document.getElementById(`${side}DockZone`);
      pinBtn?.addEventListener('click', () => {
        state.pinnedDocks[side] = !state.pinnedDocks[side];
        zone?.classList.toggle('dock-pinned', state.pinnedDocks[side]);
        pinBtn.classList.toggle('pinned', state.pinnedDocks[side]);
        updateTouchScrim();
        showToast(state.pinnedDocks[side] ? `${side === 'left' ? '左侧任务栏' : '右侧音乐栏'}已固定` : '已恢复边缘弹出');
      });
    });

    // Master auto-hide toggle buttons (Topbar + Bottom whisper bar)
    document.getElementById('autoHideToggleBtn')?.addEventListener('click', () => applyAutoHideMode(!state.autoHideDocks));
    document.getElementById('bottomAutoHideBtn')?.addEventListener('click', () => applyAutoHideMode(!state.autoHideDocks));

    // Clicking active task name peeks the left dock for quick editing
    document.getElementById('activeTaskDisplay')?.addEventListener('click', () => openDockTemporarily('left'));
  }

  /* ------------------------------------------------------------------------
     3c. Android Tablet Viewport Height, Safe-Area Insets, WakeLock & PWA
     ------------------------------------------------------------------------ */
  let wakeLockSentinel = null;
  let wakeLockWanted = localStorage.getItem('atelier_wakelock_v1') === 'true' || isAndroidNative;

  function syncDynamicViewport() {
    const h = (window.visualViewport && window.visualViewport.height) || window.innerHeight;
    if (h > 200) {
      document.documentElement.style.setProperty('--app-h', `${Math.round(h)}px`);
    }
  }

  window.__onAndroidInsets = (top, bottom, left, right) => {
    const r = document.documentElement.style;
    r.setProperty('--sat', `${Math.max(0, Math.round(top || 0))}px`);
    r.setProperty('--sab', `${Math.max(0, Math.round(bottom || 0))}px`);
    r.setProperty('--sal', `${Math.max(0, Math.round(left || 0))}px`);
    r.setProperty('--sar', `${Math.max(0, Math.round(right || 0))}px`);
    syncDynamicViewport();
  };

  async function applyWakeLock(enabled, silent = false) {
    wakeLockWanted = Boolean(enabled);
    localStorage.setItem('atelier_wakelock_v1', String(wakeLockWanted));
    const btn = document.getElementById('wakeLockBtn');
    const lbl = document.getElementById('wakeLockLabel');

    let active = false;
    if (window.AtelierAndroid && typeof window.AtelierAndroid.setKeepScreenOn === 'function') {
      try {
        window.AtelierAndroid.setKeepScreenOn(wakeLockWanted);
        active = wakeLockWanted;
      } catch (_) {}
    } else if ('wakeLock' in navigator) {
      try {
        if (wakeLockWanted) {
          wakeLockSentinel = await navigator.wakeLock.request('screen');
          wakeLockSentinel.addEventListener('release', () => {
            wakeLockSentinel = null;
          });
          active = true;
        } else if (wakeLockSentinel) {
          await wakeLockSentinel.release();
          wakeLockSentinel = null;
        }
      } catch (_) {
        active = false;
      }
    }

    btn?.classList.toggle('active', active);
    if (lbl) lbl.textContent = active ? '常亮 · 开' : '常亮';
    if (!silent) {
      if (wakeLockWanted && !active && !window.AtelierAndroid) {
        showToast('当前浏览器未开放防息屏接口，建议使用安卓平板客户端或 Chrome');
      } else {
        showToast(active ? '已开启屏幕常亮（专注期间不自动息屏）' : '已关闭屏幕常亮');
      }
    }
  }

  function initMobileAndTabletCompatibility() {
    syncDynamicViewport();
    window.addEventListener('resize', syncDynamicViewport, { passive: true });
    window.addEventListener('orientationchange', () => setTimeout(syncDynamicViewport, 180), { passive: true });
    if (window.visualViewport) {
      window.visualViewport.addEventListener('resize', syncDynamicViewport, { passive: true });
    }

    // First-touch Web Audio unlock for Android WebView & mobile browsers
    const unlockAudioOnce = () => {
      try {
        if (audioEngine && audioEngine.actx && audioEngine.actx.state === 'suspended') {
          audioEngine.actx.resume();
        }
      } catch (_) {}
    };
    window.addEventListener('touchstart', unlockAudioOnce, { passive: true });
    window.addEventListener('pointerdown', unlockAudioOnce, { passive: true });

    // WakeLock button + visibility re-acquire
    document.getElementById('wakeLockBtn')?.addEventListener('click', () => applyWakeLock(!wakeLockWanted, false));
    document.addEventListener('visibilitychange', () => {
      if (!document.hidden && wakeLockWanted) applyWakeLock(true, true);
    });
    if (wakeLockWanted) applyWakeLock(true, true);

    // Register offline PWA Service Worker on HTTPS/localhost browser sessions
    if (
      'serviceWorker' in navigator &&
      !isAndroidNative &&
      (window.location.protocol === 'https:' || window.location.hostname === 'localhost' || window.location.hostname === '127.0.0.1')
    ) {
      navigator.serviceWorker.register('./sw.js').catch(() => {});
    }

    // Android hardware Back button hook (closes modals / drawers before exiting)
    window.__onAndroidBackPress = () => {
      const modals = ['updateModal', 'lyricsModal', 'breathModal', 'shortcutModal', 'scenicPopover'];
      for (const id of modals) {
        const el = document.getElementById(id);
        if (el && !el.hidden) {
          el.hidden = true;
          if (id === 'breathModal') stopBreathing();
          if (id === 'scenicPopover') document.getElementById('scenicDrawerBtn')?.classList.remove('active');
          return 'consumed';
        }
      }
      const openDock = ['top', 'left', 'right'].some((s) => document.getElementById(`${s}DockZone`)?.classList.contains('dock-open'));
      if (openDock) {
        closeAllTemporaryDocks();
        return 'consumed';
      }
      if (state.zenMode) {
        toggleZenMode(false);
        return 'consumed';
      }
      return 'exit';
    };
  }

  /* ------------------------------------------------------------------------
     3d. Floating System Notification Box (Android System + ATELIER Notices)
     ------------------------------------------------------------------------ */
  function fmtNotifTime(ms) {
    const d = new Date(ms || Date.now());
    return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
  }

  function applyNotificationBoxLayout() {
    const box = document.getElementById('notifBox');
    if (!box) return;
    box.hidden = !notifState.visible;
    box.classList.toggle('is-collapsed', notifState.collapsed);

    const toggleBtn = document.getElementById('notifToggleBtn');
    toggleBtn?.classList.toggle('active', notifState.visible);
    const collapseBtn = document.getElementById('notifCollapseBtn');
    if (collapseBtn) collapseBtn.textContent = notifState.collapsed ? '展开' : '收起';
    const dndBtn = document.getElementById('notifDndBtn');
    if (dndBtn) {
      dndBtn.classList.toggle('active', notifState.dnd);
      dndBtn.textContent = notifState.dnd ? '免打扰·开' : '免打扰';
    }

    if (notifState.pos && typeof notifState.pos.x === 'number' && typeof notifState.pos.y === 'number') {
      const bw = box.offsetWidth || 290;
      const bh = box.offsetHeight || 60;
      const cx = Math.max(10, Math.min(window.innerWidth - bw - 10, notifState.pos.x));
      const cy = Math.max(12, Math.min(window.innerHeight - Math.min(bh, 120) - 12, notifState.pos.y));
      box.style.left = `${Math.round(cx)}px`;
      box.style.top = `${Math.round(cy)}px`;
      box.style.right = 'auto';
    }
  }

  function renderNotificationBox() {
    const box = document.getElementById('notifBox');
    const listEl = document.getElementById('notifList');
    const counterEl = document.getElementById('notifBoxCounter');
    const badgeEl = document.getElementById('notifBadgeCount');
    const permBanner = document.getElementById('notifPermBanner');
    if (!box || !listEl) return;

    const merged = [
      ...notifState.sysItems.map((x) => ({ ...x, source: 'system' })),
      ...notifState.appItems.map((x) => ({ ...x, source: 'app' })),
    ].sort((a, b) => (b.timeMs || 0) - (a.timeMs || 0));

    const total = merged.length;
    box.classList.toggle('has-unread', total > 0);
    if (counterEl) counterEl.textContent = String(total);
    if (badgeEl) {
      badgeEl.textContent = total > 99 ? '99+' : String(total);
      badgeEl.hidden = total === 0;
    }

    if (permBanner) {
      permBanner.hidden = !(isAndroidNative && !notifState.hasSysAccess);
    }

    listEl.innerHTML = '';
    if (!merged.length) {
      listEl.innerHTML = '<div class="sys-notif-empty">暂无新通知 · 专注学习中</div>';
      return;
    }

    merged.slice(0, 20).forEach((item) => {
      const card = document.createElement('div');
      card.className = `sys-notif-item source-${item.source}` + (item.canOpen ? ' is-clickable' : '');
      card.innerHTML = `
        <div class="sn-item-meta">
          <span class="sn-app-tag"></span>
          <span class="sn-item-time">${fmtNotifTime(item.timeMs)}</span>
        </div>
        <div class="sn-item-title"></div>
        <div class="sn-item-text"></div>
        <button class="sn-item-dismiss" title="清除此通知">×</button>
      `;
      card.querySelector('.sn-app-tag').textContent = item.appName || '系统通知';
      card.querySelector('.sn-item-title').textContent = item.title || item.appName || '通知';
      card.querySelector('.sn-item-text').textContent = item.text || '';

      if (item.canOpen && item.source === 'system') {
        card.addEventListener('click', (e) => {
          if (e.target.closest('.sn-item-dismiss')) return;
          try { window.AtelierAndroid?.openSystemNotification(item.key); } catch (_) {}
        });
      }

      card.querySelector('.sn-item-dismiss').addEventListener('click', (e) => {
        e.stopPropagation();
        if (item.source === 'system') {
          try { window.AtelierAndroid?.dismissSystemNotification(item.key); } catch (_) {}
          notifState.sysItems = notifState.sysItems.filter((x) => x.key !== item.key);
        } else {
          notifState.appItems = notifState.appItems.filter((x) => x.key !== item.key);
        }
        renderNotificationBox();
      });

      listEl.appendChild(card);
    });
  }

  function pollAndroidSystemNotifications() {
    if (!window.AtelierAndroid || typeof window.AtelierAndroid.getSystemNotifications !== 'function') return;
    try {
      const data = JSON.parse(window.AtelierAndroid.getSystemNotifications());
      notifState.hasSysAccess = Boolean(data.hasAccess);
      const nextItems = Array.isArray(data.items) ? data.items : [];
      const prevSig = notifState.sysItems.map((x) => `${x.key}:${x.timeMs}`).join('|');
      const nextSig = nextItems.map((x) => `${x.key}:${x.timeMs}`).join('|');
      if (prevSig !== nextSig || notifState._lastAccess !== notifState.hasSysAccess) {
        const prevKeys = new Set(notifState.sysItems.map((x) => x.key));
        const newlyArrived = nextItems.filter((x) => !prevKeys.has(x.key));
        notifState._lastAccess = notifState.hasSysAccess;
        notifState.sysItems = nextItems;
        renderNotificationBox();
        // Gently expand notification box if a brand-new real Android message arrived and DND is off
        if (notifState._hasPolledOnce && newlyArrived.length && !notifState.dnd && notifState.visible && notifState.collapsed) {
          notifState.collapsed = false;
          applyNotificationBoxLayout();
        }
      }
      notifState._hasPolledOnce = true;
    } catch (_) {}
  }

  function initNotificationBox() {
    const box = document.getElementById('notifBox');
    const handle = document.getElementById('notifDragHandle');
    if (!box) return;

    // Default to compact collapsed pill on small split-screen windows so scenery stays open
    if (localStorage.getItem('atelier_notif_collapsed_v1') === null && window.innerWidth < 700) {
      notifState.collapsed = true;
    }

    applyNotificationBoxLayout();
    renderNotificationBox();

    document.getElementById('notifToggleBtn')?.addEventListener('click', () => {
      notifState.visible = !notifState.visible;
      localStorage.setItem('atelier_notif_visible_v1', String(notifState.visible));
      applyNotificationBoxLayout();
    });

    document.getElementById('notifHideBtn')?.addEventListener('click', (e) => {
      e.stopPropagation();
      notifState.visible = false;
      localStorage.setItem('atelier_notif_visible_v1', 'false');
      applyNotificationBoxLayout();
    });

    document.getElementById('notifCollapseBtn')?.addEventListener('click', (e) => {
      e.stopPropagation();
      notifState.collapsed = !notifState.collapsed;
      localStorage.setItem('atelier_notif_collapsed_v1', String(notifState.collapsed));
      applyNotificationBoxLayout();
    });

    document.getElementById('notifDndBtn')?.addEventListener('click', (e) => {
      e.stopPropagation();
      notifState.dnd = !notifState.dnd;
      localStorage.setItem('atelier_notif_dnd_v1', String(notifState.dnd));
      applyNotificationBoxLayout();
      showToast(notifState.dnd ? '已开启通知免打扰（静默收纳进通知框）' : '已关闭通知免打扰', { force: true, skipBox: true });
    });

    document.getElementById('notifClearBtn')?.addEventListener('click', (e) => {
      e.stopPropagation();
      notifState.appItems = [];
      notifState.sysItems = [];
      try { window.AtelierAndroid?.clearAllSystemNotifications?.(); } catch (_) {}
      renderNotificationBox();
    });

    document.getElementById('notifGrantPermBtn')?.addEventListener('click', (e) => {
      e.stopPropagation();
      try { window.AtelierAndroid?.openNotificationAccessSettings?.(); } catch (_) {}
    });

    // Free dragging of Notification Box (Mouse, Finger & Stylus)
    if (handle) {
      let dragging = false, startX = 0, startY = 0, origL = 0, origT = 0;
      const getPt = (e) => (e.touches && e.touches[0] ? { x: e.touches[0].clientX, y: e.touches[0].clientY } : { x: e.clientX, y: e.clientY });

      const onDown = (e) => {
        if (e.target.closest('button')) return;
        if (e.type === 'pointerdown' && e.pointerType === 'mouse' && e.button !== 0) return;
        const pt = getPt(e);
        const r = box.getBoundingClientRect();
        dragging = true;
        startX = pt.x; startY = pt.y; origL = r.left; origT = r.top;
        if (e.pointerId !== undefined && handle.setPointerCapture) {
          try { handle.setPointerCapture(e.pointerId); } catch (_) {}
        }
      };
      const onMove = (e) => {
        if (!dragging) return;
        const pt = getPt(e);
        const dx = pt.x - startX, dy = pt.y - startY;
        if (!box.classList.contains('is-dragging') && Math.hypot(dx, dy) < 5) return;
        if (e.cancelable) e.preventDefault();
        box.classList.add('is-dragging');
        notifState.pos = { x: origL + dx, y: origT + dy };
        applyNotificationBoxLayout();
      };
      const onUp = () => {
        if (!dragging) return;
        dragging = false;
        if (box.classList.contains('is-dragging')) {
          box.classList.remove('is-dragging');
          localStorage.setItem('atelier_notif_pos_v1', JSON.stringify(notifState.pos));
        }
      };

      if (window.PointerEvent) {
        handle.addEventListener('pointerdown', onDown);
        window.addEventListener('pointermove', onMove, { passive: false });
        window.addEventListener('pointerup', onUp);
        window.addEventListener('pointercancel', onUp);
      } else {
        handle.addEventListener('mousedown', onDown);
        handle.addEventListener('touchstart', onDown, { passive: true });
        window.addEventListener('mousemove', onMove);
        window.addEventListener('touchmove', onMove, { passive: false });
        window.addEventListener('mouseup', onUp);
        window.addEventListener('touchend', onUp);
      }
    }

    window.addEventListener('resize', applyNotificationBoxLayout, { passive: true });

    if (isAndroidNative) {
      pollAndroidSystemNotifications();
      setInterval(pollAndroidSystemNotifications, 1500);
    }
  }

  /* ------------------------------------------------------------------------
     4. Precision Chronograph Timer Engine
     ------------------------------------------------------------------------ */
  function switchTimerMode(modeKey) {
    pauseTimer();
    state.mode = modeKey;
    const meta = MODE_META[modeKey];

    document.querySelectorAll('.mode-tab').forEach((btn) => {
      const active = btn.dataset.mode === modeKey;
      btn.classList.toggle('active', active);
      btn.setAttribute('aria-selected', String(active));
    });

    const presetRow = document.getElementById('durationPresets');
    if (modeKey === 'stopwatch') {
      presetRow.style.display = 'none';
      state.durationSec = 3600;
      state.elapsedSec = 0;
      state.remainingSec = 0;
    } else {
      presetRow.style.display = 'flex';
      renderDurationPresets(meta.presets, meta.defaultMin);
      setCountdownMinutes(meta.defaultMin);
    }

    renderChronoUI();
  }

  function renderDurationPresets(presets, activeMin) {
    const row = document.getElementById('durationPresets');
    row.querySelectorAll('.preset-chip').forEach((el) => el.remove());

    const customWrap = row.querySelector('.custom-min-wrap');
    presets.forEach((m) => {
      const chip = document.createElement('button');
      chip.type = 'button';
      chip.className = 'preset-chip' + (m === activeMin ? ' active' : '');
      chip.dataset.minutes = String(m);
      chip.textContent = `${m}m`;
      row.insertBefore(chip, customWrap);
    });

    document.getElementById('customMinutesInput').value = String(activeMin);
  }

  function setCountdownMinutes(mins, opts = {}) {
    const clamped = Math.max(1, Math.min(180, Math.round(Number(mins) || 25)));
    pauseTimer();
    state.durationSec = clamped * 60;
    state.remainingSec = clamped * 60;
    state.elapsedSec = 0;
    if (!opts.keepInputRaw) {
      document.getElementById('customMinutesInput').value = String(clamped);
    }
    document.querySelectorAll('#durationPresets .preset-chip').forEach((c) => {
      c.classList.toggle('active', Number(c.dataset.minutes) === clamped);
    });
    renderChronoUI();
    return clamped;
  }

  function startTimer() {
    if (state.running) return;
    state.running = true;
    state.lastTickMs = Date.now();
    document.getElementById('dialWrapper').classList.add('is-running');
    document.getElementById('sessionPulseDot').classList.add('running');

    state.timerInterval = setInterval(() => {
      const now = Date.now();
      const delta = (now - state.lastTickMs) / 1000;
      state.lastTickMs = now;

      if (state.mode === 'stopwatch') {
        state.elapsedSec += delta;
        renderChronoUI();
      } else {
        state.remainingSec -= delta;
        state.elapsedSec += delta;
        if (state.remainingSec <= 0) {
          state.remainingSec = 0;
          finishCurrentSession(true);
          return;
        }
        renderChronoUI();
      }
    }, 250);

    renderChronoUI();
  }

  function pauseTimer() {
    state.running = false;
    if (state.timerInterval) {
      clearInterval(state.timerInterval);
      state.timerInterval = null;
    }
    document.getElementById('dialWrapper').classList.remove('is-running');
    document.getElementById('sessionPulseDot').classList.remove('running');
    renderChronoUI();
  }

  function toggleTimer() {
    if (state.running) pauseTimer();
    else startTimer();
  }

  function resetTimer() {
    pauseTimer();
    if (state.mode === 'stopwatch') {
      state.elapsedSec = 0;
    } else {
      state.remainingSec = state.durationSec;
      state.elapsedSec = 0;
    }
    renderChronoUI();
  }

  function finishCurrentSession(completedNaturally) {
    pauseTimer();

    if (state.chimeEnabled) {
      audioEngine.playSingingBowl();
    }

    const workedMinutes =
      state.mode === 'stopwatch'
        ? Math.max(1, Math.round(state.elapsedSec / 60))
        : completedNaturally
          ? Math.round(state.durationSec / 60)
          : Math.max(1, Math.round(state.elapsedSec / 60));

    if (state.mode === 'focus' || state.mode === 'stopwatch') {
      if (state.elapsedSec >= 30 || completedNaturally) {
        recordStudySession(workedMinutes);
        state.sessionCounter++;

        // Increment completed pomodoro on active pinned task
        if (state.activeTaskId) {
          const task = state.tasks.find((t) => t.id === state.activeTaskId);
          if (task) {
            task.donePomos = (task.donePomos || 0) + 1;
            saveTasks();
            renderTasks();
          }
        }
        showToast(`本轮完成 · 已计入 ${workedMinutes} 分钟专注时长`);
      } else {
        showToast('本轮时间不足 30 秒，未计入统计');
      }
    } else {
      showToast('休息结束，准备好开启下一轮深度专注');
    }

    // Reset dial cleanly for next round
    if (state.mode === 'stopwatch') {
      state.elapsedSec = 0;
    } else {
      state.remainingSec = state.durationSec;
      state.elapsedSec = 0;
    }
    renderChronoUI();
  }

  function renderChronoUI() {
    const meta = MODE_META[state.mode];
    const displaySeconds = state.mode === 'stopwatch' ? state.elapsedSec : state.remainingSec;
    const formatted = formatMMSS(displaySeconds);

    document.getElementById('timerDisplay').textContent = formatted;
    document.getElementById('dialEyebrow').textContent = meta.label;
    document.getElementById('dialSubtext').textContent = state.running
      ? state.mode === 'focus' || state.mode === 'stopwatch'
        ? '心无旁骛 · 正在深度研习'
        : '放松呼吸 · 恢复能量中'
      : meta.subtext;

    // Update SVG progress ring & pointer
    let progress = 0;
    if (state.mode === 'stopwatch') {
      progress = (state.elapsedSec % 3600) / 3600;
    } else {
      progress = state.durationSec > 0 ? 1 - state.remainingSec / state.durationSec : 0;
    }
    progress = Math.max(0, Math.min(1, progress));

    const offset = RING_CIRCUMFERENCE * (1 - progress);
    const arc = document.getElementById('chronoProgress');
    arc.setAttribute('stroke-dasharray', RING_CIRCUMFERENCE.toFixed(2));
    arc.setAttribute('stroke-dashoffset', offset.toFixed(2));

    const deg = progress * 360;
    document.getElementById('chronoPointer').setAttribute('transform', `rotate(${deg.toFixed(2)} 160 160)`);

    // Primary button icon & label
    const iconEl = document.getElementById('startPauseIcon');
    const labelEl = document.getElementById('startPauseLabel');
    if (state.running) {
      iconEl.innerHTML = '<svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor"><rect x="6" y="4" width="4" height="16" rx="1" /><rect x="14" y="4" width="4" height="16" rx="1" /></svg>';
      labelEl.textContent = '暂停计时';
    } else {
      iconEl.innerHTML = '<svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor"><polygon points="7 4 20 12 7 20 7 4" /></svg>';
      labelEl.textContent = state.elapsedSec > 1 ? '继续专注' : state.mode === 'focus' || state.mode === 'stopwatch' ? '开始专注' : '开始休息';
    }

    // Dynamic window / tab title
    document.title = state.running ? `${formatted} · ${meta.label} — ATELIER 研习室` : 'ATELIER · 研习室';
  }

  /* ------------------------------------------------------------------------
     5. Telemetry & 7-Day Study Sparkline
     ------------------------------------------------------------------------ */
  function loadStats() {
    try {
      const raw = localStorage.getItem(STORAGE_KEYS.stats);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (parsed && typeof parsed === 'object') return parsed;
      }
    } catch (_) {}
    return { days: {}, totalSessions: 0 };
  }

  function saveStats() {
    try {
      localStorage.setItem(STORAGE_KEYS.stats, JSON.stringify(state.stats));
    } catch (_) {}
  }

  function recordStudySession(minutes) {
    const key = todayKey();
    if (!state.stats.days[key]) {
      state.stats.days[key] = { minutes: 0, sessions: 0 };
    }
    state.stats.days[key].minutes += minutes;
    state.stats.days[key].sessions += 1;
    state.stats.totalSessions = (state.stats.totalSessions || 0) + 1;
    saveStats();
    renderStats();
  }

  function calculateStreak() {
    let streak = 0;
    const d = new Date();
    for (let i = 0; i < 365; i++) {
      const copy = new Date(d);
      copy.setDate(d.getDate() - i);
      const k = `${copy.getFullYear()}-${String(copy.getMonth() + 1).padStart(2, '0')}-${String(copy.getDate()).padStart(2, '0')}`;
      const rec = state.stats.days[k];
      if (rec && rec.minutes > 0) {
        streak++;
      } else if (i === 0) {
        // Today hasn't logged yet; check yesterday for active streak
        continue;
      } else {
        break;
      }
    }
    return Math.max(streak, 1);
  }

  function renderStats() {
    const todayRec = state.stats.days[todayKey()] || { minutes: 0, sessions: 0 };
    document.getElementById('statTodayMinutes').textContent = String(todayRec.minutes);
    document.getElementById('statSessions').textContent = String(todayRec.sessions);
    document.getElementById('statStreak').textContent = String(calculateStreak());

    // Render 7-day sparkline
    const spark = document.getElementById('weekSparkline');
    spark.innerHTML = '';
    const last7 = [];
    const now = new Date();
    for (let i = 6; i >= 0; i--) {
      const d = new Date(now);
      d.setDate(now.getDate() - i);
      const k = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
      last7.push({
        key: k,
        mins: (state.stats.days[k] && state.stats.days[k].minutes) || 0,
        isToday: i === 0,
      });
    }
    const maxMins = Math.max(60, ...last7.map((x) => x.mins));
    last7.forEach((item) => {
      const col = document.createElement('div');
      col.className = 'spark-col' + (item.isToday ? ' today' : '');
      col.title = `${item.key}：${item.mins} 分钟`;
      const bar = document.createElement('div');
      bar.className = 'spark-bar';
      const pct = Math.max(14, Math.round((item.mins / maxMins) * 100));
      bar.style.height = item.mins > 0 ? `${pct}%` : '14%';
      col.appendChild(bar);
      spark.appendChild(col);
    });
  }

  /* ------------------------------------------------------------------------
     6. Tasks & Active Focus Target
     ------------------------------------------------------------------------ */
  function loadTasks() {
    try {
      const raw = localStorage.getItem(STORAGE_KEYS.tasks);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed)) return parsed;
      }
    } catch (_) {}
    return [
      { id: 't-1', title: '精读专业论文核心章节并整理批注', estPomos: 2, donePomos: 0, done: false },
      { id: 't-2', title: '完成今日习题复盘与错题归纳', estPomos: 2, donePomos: 0, done: false },
      { id: 't-3', title: '整理学习笔记并输出知识框架图', estPomos: 1, donePomos: 0, done: false },
    ];
  }

  function saveTasks() {
    try {
      localStorage.setItem(STORAGE_KEYS.tasks, JSON.stringify(state.tasks));
    } catch (_) {}
  }

  function renderTasks() {
    const list = document.getElementById('taskList');
    const openCount = state.tasks.filter((t) => !t.done).length;
    document.getElementById('taskCountBadge').textContent = String(openCount);

    // Sync active pinned target banner
    const activeTask = state.tasks.find((t) => t.id === state.activeTaskId && !t.done);
    const bar = document.getElementById('focusTargetBar');
    const display = document.getElementById('activeTaskDisplay');
    const doneBtn = document.getElementById('completeActiveTaskBtn');

    if (activeTask) {
      bar.classList.add('has-task');
      display.textContent = activeTask.title;
      doneBtn.hidden = false;
    } else {
      bar.classList.remove('has-task');
      display.textContent = '点击右侧任务清单，锁定本轮学习目标';
      doneBtn.hidden = true;
    }

    list.innerHTML = '';
    if (!state.tasks.length) {
      list.innerHTML = '<li class="empty-state">暂无学习目标，在上方添加一项开启专注</li>';
      return;
    }

    state.tasks.forEach((task) => {
      const li = document.createElement('li');
      const isPinned = task.id === state.activeTaskId && !task.done;
      li.className = 'task-item' + (task.done ? ' done' : '') + (isPinned ? ' pinned' : '');
      li.innerHTML = `
        <div class="task-left">
          <button class="task-check" title="标记完成" aria-label="标记完成">✓</button>
          <span class="task-text" title="点击设为当前专注目标"></span>
        </div>
        <div class="task-right">
          <span class="task-pomo">${task.donePomos || 0}/${task.estPomos || 1}</span>
          ${!task.done ? `<button class="task-pin-btn">${isPinned ? '聚焦中' : '聚焦'}</button>` : ''}
          <button class="task-del-btn" title="删除任务">✕</button>
        </div>
      `;
      li.querySelector('.task-text').textContent = task.title;

      li.querySelector('.task-check').addEventListener('click', () => {
        task.done = !task.done;
        if (task.done && state.activeTaskId === task.id) {
          const nextOpen = state.tasks.find((t) => !t.done);
          state.activeTaskId = nextOpen ? nextOpen.id : null;
        }
        saveTasks();
        renderTasks();
      });

      const pinTarget = () => {
        if (task.done) return;
        state.activeTaskId = task.id;
        renderTasks();
        showToast(`已锁定专注目标：${task.title}`);
      };
      li.querySelector('.task-text').addEventListener('click', pinTarget);
      const pinBtn = li.querySelector('.task-pin-btn');
      if (pinBtn) pinBtn.addEventListener('click', pinTarget);

      li.querySelector('.task-del-btn').addEventListener('click', () => {
        state.tasks = state.tasks.filter((t) => t.id !== task.id);
        if (state.activeTaskId === task.id) state.activeTaskId = null;
        saveTasks();
        renderTasks();
      });

      list.appendChild(li);
    });
  }

  /* ------------------------------------------------------------------------
     7. Study Notes / Scratchpad
     ------------------------------------------------------------------------ */
  function initNotes() {
    const area = document.getElementById('studyNotesArea');
    const countEl = document.getElementById('notesCharCount');
    const statusEl = document.getElementById('notesSavedStatus');
    area.value = localStorage.getItem(STORAGE_KEYS.notes) || '';
    countEl.textContent = `${area.value.length} 字`;

    let saveTimer = null;
    area.addEventListener('input', () => {
      countEl.textContent = `${area.value.length} 字`;
      statusEl.textContent = '保存中…';
      clearTimeout(saveTimer);
      saveTimer = setTimeout(() => {
        localStorage.setItem(STORAGE_KEYS.notes, area.value);
        statusEl.textContent = '已自动保存';
      }, 320);
    });

    document.getElementById('insertTimestampBtn').addEventListener('click', () => {
      const now = new Date();
      const stamp = `\n[${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}] `;
      const start = area.selectionStart;
      area.value = area.value.slice(0, start) + stamp + area.value.slice(area.selectionEnd);
      area.focus();
      area.selectionStart = area.selectionEnd = start + stamp.length;
      area.dispatchEvent(new Event('input'));
    });

    document.getElementById('exportNotesBtn').addEventListener('click', () => {
      const content = area.value.trim();
      if (!content) {
        showToast('便签内容为空，先写点笔记再导出吧');
        return;
      }
      const blob = new Blob([`# ATELIER 研习笔记 (${todayKey()})\n\n${content}\n`], { type: 'text/markdown;charset=utf-8' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `atelier-notes-${todayKey()}.md`;
      a.click();
      URL.revokeObjectURL(url);
      showToast('已导出 Markdown 研习笔记');
    });
  }

  /* ------------------------------------------------------------------------
     8. Box Breathing Relaxation Modal (4-4-4-4)
     ------------------------------------------------------------------------ */
  let breathInterval = null;
  let breathRunning = false;

  function stopBreathing() {
    breathRunning = false;
    if (breathInterval) clearInterval(breathInterval);
    breathInterval = null;
    const ring = document.getElementById('breathRing');
    ring.className = 'breath-ring';
    document.getElementById('breathPhaseText').textContent = '准备';
    document.getElementById('breathCountText').textContent = '4';
    document.getElementById('toggleBreathBtn').textContent = '开始调息';
  }

  function startBreathing() {
    breathRunning = true;
    document.getElementById('toggleBreathBtn').textContent = '停止调息';
    const phases = [
      { label: '吸气', cls: 'inhale' },
      { label: '屏息', cls: 'hold' },
      { label: '呼气', cls: 'exhale' },
      { label: '屏息', cls: 'exhale' },
    ];
    let pIdx = 0;
    let sec = 4;

    const ring = document.getElementById('breathRing');
    const phaseEl = document.getElementById('breathPhaseText');
    const countEl = document.getElementById('breathCountText');

    const applyPhase = () => {
      const p = phases[pIdx];
      ring.className = `breath-ring ${p.cls}`;
      phaseEl.textContent = p.label;
      countEl.textContent = String(sec);
    };

    applyPhase();
    breathInterval = setInterval(() => {
      sec--;
      if (sec <= 0) {
        pIdx = (pIdx + 1) % phases.length;
        sec = 4;
      }
      applyPhase();
    }, 1000);
  }

  /* ------------------------------------------------------------------------
     9. Bind All Events & Keyboard Shortcuts
     ------------------------------------------------------------------------ */
  function bindEvents() {
    // Theme pills
    document.querySelectorAll('[data-theme-btn]').forEach((btn) => {
      btn.addEventListener('click', () => applyTheme(btn.dataset.themeBtn));
    });

    // Mode tabs
    document.querySelectorAll('.mode-tab').forEach((btn) => {
      btn.addEventListener('click', () => switchTimerMode(btn.dataset.mode));
    });

    // Duration presets (event delegation: works immediately on launch AND after switching modes!)
    const durationPresetsEl = document.getElementById('durationPresets');
    const customInput = document.getElementById('customMinutesInput');

    durationPresetsEl.addEventListener('click', (e) => {
      const chip = e.target.closest('.preset-chip');
      if (chip) {
        const mins = Number(chip.dataset.minutes);
        if (mins > 0) {
          const applied = setCountdownMinutes(mins);
          showToast(`已设定时长：${applied} 分钟`);
        }
        return;
      }
      if (e.target.closest('.custom-min-wrap') && e.target !== customInput) {
        customInput.focus();
        customInput.select();
      }
    });

    // Custom minutes input (instant live update + Enter commit + blur clamp)
    customInput.addEventListener('input', () => {
      const raw = customInput.value.trim();
      if (!raw) return;
      const num = Number(raw);
      if (Number.isFinite(num) && num >= 1 && num <= 180) {
        setCountdownMinutes(num, { keepInputRaw: true });
      }
    });
    customInput.addEventListener('change', () => {
      setCountdownMinutes(customInput.value);
    });
    customInput.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        const applied = setCountdownMinutes(customInput.value);
        customInput.blur();
        showToast(`已设定时长：${applied} 分钟`);
      }
    });

    // Click timer digits to open left drawer & focus custom input
    document.getElementById('timerDisplay').addEventListener('click', () => {
      openDockTemporarily('left');
      if (state.mode !== 'stopwatch') {
        setTimeout(() => {
          customInput.focus();
          customInput.select();
        }, 120);
      }
    });

    // Chronograph primary controls
    document.getElementById('startPauseBtn').addEventListener('click', toggleTimer);
    document.getElementById('resetTimerBtn').addEventListener('click', () => {
      resetTimer();
      showToast('计时器已重置');
    });
    document.getElementById('completeSessionBtn').addEventListener('click', () => finishCurrentSession(false));

    // Singing bowl chime toggle & preview
    document.getElementById('chimeTestBtn').addEventListener('click', () => {
      state.chimeEnabled = !state.chimeEnabled;
      document.getElementById('chimeToggleLabel').textContent = state.chimeEnabled ? '颂钵提示 · 开' : '颂钵提示 · 关';
      if (state.chimeEnabled) {
        audioEngine.playSingingBowl();
        showToast('颂钵提示音已开启');
      } else {
        showToast('颂钵提示音已静音');
      }
    });

    // Complete active pinned task directly from dial
    document.getElementById('completeActiveTaskBtn').addEventListener('click', () => {
      const task = state.tasks.find((t) => t.id === state.activeTaskId);
      if (!task) return;
      task.done = true;
      const nextOpen = state.tasks.find((t) => !t.done);
      state.activeTaskId = nextOpen ? nextOpen.id : null;
      saveTasks();
      renderTasks();
      if (state.chimeEnabled) audioEngine.playSingingBowl();
      showToast(`目标达成：${task.title}`);
    });

    // Companion tabs (Tasks / Notes)
    document.querySelectorAll('.comp-tab').forEach((btn) => {
      btn.addEventListener('click', () => {
        const key = btn.dataset.compTab;
        document.querySelectorAll('.comp-tab').forEach((b) => b.classList.toggle('active', b === btn));
        document.querySelectorAll('.comp-pane').forEach((p) => p.classList.toggle('active', p.id === `comp-${key}`));
        document.getElementById('taskHeadActions').hidden = key !== 'tasks';
        document.getElementById('notesHeadActions').hidden = key !== 'notes';
      });
    });

    // Add task form
    document.getElementById('taskForm').addEventListener('submit', (e) => {
      e.preventDefault();
      const input = document.getElementById('taskInput');
      const text = input.value.trim();
      if (!text) return;
      const est = Number(document.getElementById('taskEstSelect').value) || 2;
      const newTask = {
        id: 't-' + Date.now(),
        title: text,
        estPomos: est,
        donePomos: 0,
        done: false,
      };
      state.tasks.unshift(newTask);
      if (!state.activeTaskId) state.activeTaskId = newTask.id;
      saveTasks();
      renderTasks();
      input.value = '';
    });

    document.getElementById('clearDoneTasksBtn').addEventListener('click', () => {
      const before = state.tasks.length;
      state.tasks = state.tasks.filter((t) => !t.done);
      if (state.tasks.length < before) {
        saveTasks();
        renderTasks();
        showToast('已清理完成项');
      }
    });

    // Zen mode & Fullscreen
    document.getElementById('zenToggleBtn').addEventListener('click', () => toggleZenMode());
    document.getElementById('zenExitBtn').addEventListener('click', () => toggleZenMode(false));

    document.getElementById('fullscreenBtn').addEventListener('click', () => {
      if (!document.fullscreenElement) {
        document.documentElement.requestFullscreen?.().catch(() => {});
      } else {
        document.exitFullscreen?.().catch(() => {});
      }
    });

    // Breathing modal
    const breathModal = document.getElementById('breathModal');
    document.getElementById('breathModalBtn').addEventListener('click', () => {
      breathModal.hidden = false;
    });
    document.getElementById('closeBreathModal').addEventListener('click', () => {
      stopBreathing();
      breathModal.hidden = true;
    });
    breathModal.addEventListener('click', (e) => {
      if (e.target === breathModal) {
        stopBreathing();
        breathModal.hidden = true;
      }
    });
    document.getElementById('toggleBreathBtn').addEventListener('click', () => {
      if (breathRunning) stopBreathing();
      else startBreathing();
    });

    // Shortcut modal
    const scModal = document.getElementById('shortcutModal');
    document.getElementById('shortcutHelpBtn').addEventListener('click', () => {
      scModal.hidden = false;
    });
    document.getElementById('closeShortcutModal').addEventListener('click', () => {
      scModal.hidden = true;
    });
    scModal.addEventListener('click', (e) => {
      if (e.target === scModal) scModal.hidden = true;
    });

    // Global Keyboard Shortcuts (ignored while typing in inputs/textareas)
    window.addEventListener('keydown', (e) => {
      const tag = (e.target.tagName || '').toLowerCase();
      if (tag === 'input' || tag === 'textarea' || tag === 'select' || e.target.isContentEditable) {
        return;
      }
      if (e.key === 'Escape') {
        stopBreathing();
        breathModal.hidden = true;
        scModal.hidden = true;
        const lyrModal = document.getElementById('lyricsModal');
        if (lyrModal) lyrModal.hidden = true;
        const updModal = document.getElementById('updateModal');
        if (updModal) updModal.hidden = true;
        const scPop = document.getElementById('scenicPopover');
        if (scPop) scPop.hidden = true;
        document.getElementById('scenicDrawerBtn')?.classList.remove('active');
        if (state.zenMode) toggleZenMode(false);
        return;
      }
      if (e.code === 'Space') {
        e.preventDefault();
        toggleTimer();
      } else if (e.key.toLowerCase() === 'm') {
        musicHub.togglePlayPause();
      } else if (e.key.toLowerCase() === 'f') {
        toggleZenMode();
      } else if (e.key.toLowerCase() === 'h') {
        applyAutoHideMode(!state.autoHideDocks);
      } else if (e.key.toLowerCase() === 'r') {
        resetTimer();
        showToast('计时器已重置');
      } else if (e.key.toLowerCase() === 'b') {
        sceneEngine.cycleNextScene();
      } else if (e.key.toLowerCase() === 'l') {
        const lyrModal = document.getElementById('lyricsModal');
        if (lyrModal) {
          lyrModal.hidden = !lyrModal.hidden;
          if (!lyrModal.hidden) kugouLyrics._renderFullLyricsList();
        }
      } else if (e.key === '1') {
        applyTheme('obsidian');
      } else if (e.key === '2') {
        applyTheme('cedar');
      } else if (e.key === '3') {
        applyTheme('alabaster');
      } else if (e.key === '4') {
        applyTheme('indigo');
      } else if (e.key === '?' || (e.shiftKey && e.key === '/')) {
        scModal.hidden = !scModal.hidden;
      }
    });
  }

  /* ------------------------------------------------------------------------
     9b. Native Frameless Desktop Window Bridge (WebView2 postMessage)
     ------------------------------------------------------------------------ */
  function initNativeWindowChrome() {
    const webview = window.chrome && window.chrome.webview;
    if (!webview) return;

    document.body.classList.add('is-native-app');

    const post = (msg) => {
      try { webview.postMessage(msg); } catch (_) {}
    };

    window.__onNativeWinState = (info) => {
      if (!info) return;
      document.getElementById('winPinBtn')?.classList.toggle('active', Boolean(info.topMost));
      document.getElementById('winMaxBtn')?.classList.toggle('active', Boolean(info.maximized));
    };

    document.getElementById('winPinBtn')?.addEventListener('click', () => post('win:pin'));
    document.getElementById('winMinBtn')?.addEventListener('click', () => post('win:minimize'));
    document.getElementById('winMaxBtn')?.addEventListener('click', () => post('win:maximize'));
    document.getElementById('winCloseBtn')?.addEventListener('click', () => post('win:close'));

    // Drag window from top invisible strip OR empty space on topbar/handle
    const bindDrag = (el) => {
      if (!el) return;
      el.addEventListener('mousedown', (e) => {
        if (e.button !== 0) return;
        if (e.target.closest('button, input, select, a, label')) return;
        post('win:drag');
      });
      el.addEventListener('dblclick', (e) => {
        if (e.target.closest('button, input, select, a, label')) return;
        post('win:maximize');
      });
    };

    bindDrag(document.getElementById('winDragStrip'));
    bindDrag(document.getElementById('topDockZone'));
    bindDrag(document.getElementById('topEdgeHandle'));
    bindDrag(document.getElementById('topDockPanel'));

    // Edge & corner native resizing
    document.querySelectorAll('.win-resize-grip').forEach((grip) => {
      grip.addEventListener('mousedown', (e) => {
        if (e.button !== 0) return;
        e.preventDefault();
        const dir = grip.dataset.resize;
        if (dir) post(`win:resize:${dir}`);
      });
    });
  }

  /* ------------------------------------------------------------------------
     Boot Sequence
     ------------------------------------------------------------------------ */
  buildChronoTicks();
  applyTheme(state.theme, true);
  updateLiveClock();
  setInterval(updateLiveClock, 15000);
  renderDurationPresets(MODE_META.focus.presets, MODE_META.focus.defaultMin);
  renderChronoUI();
  renderStats();
  renderTasks();
  initNotes();
  initPerimeterDocks();
  initMobileAndTabletCompatibility();
  initNotificationBox();
  initNativeWindowChrome();
  bindEvents();
})();
