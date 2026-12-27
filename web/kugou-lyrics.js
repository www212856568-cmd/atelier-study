/* ==========================================================================
   ATELIER · PC KuGou Music Bridge & Live Synced Lyrics Stage
   - Polls local PowerShell /api/kugou/status (WinRT SMTC + KuGou.exe + KRC cache)
   - Controls PC KuGou Music (Launch / Play-Pause / Next / Prev)
   - Auto-fetches synced lyrics (Local KuGou KRC -> KuGou Cloud API -> LRCLIB)
   - Also syncs with local audio files (.mp3/.flac) & user-imported .lrc files
   - Renders BOTH the inline Window Lyric Ribbon & Full Scrolling Lyrics Theater
   ========================================================================== */

(function (global) {
  'use strict';

  const STORAGE_LYRIC_PREFS = 'atelier_lyric_prefs_v1';
  const STORAGE_LYRIC_LAYOUT = 'atelier_lyric_layout_v1';
  const STORAGE_PC_PREFER = 'atelier_pc_client_v1';

  const PC_CLIENT_LABELS = {
    kugou: { name: '酷狗音乐 PC', short: '酷狗', badge: 'KUGOU PC' },
    qqmusic: { name: 'QQ音乐 PC', short: 'QQ音乐', badge: 'QQ MUSIC' },
    netease: { name: '网易云音乐 PC', short: '网易云', badge: 'NETEASE PC' },
  };

  class AtelierKuGouLyrics {
    constructor(musicHub, toastFn) {
      this.musicHub = musicHub;
      this.toast = toastFn || (() => {});
      this.audioEl = document.getElementById('nativeAudioEl');

      this.androidBridge = window.AtelierAndroid || null;
      this.bridgeAvailable = Boolean(this.androidBridge) || (window.location.protocol.startsWith('http') && !/appassets\.androidplatform\.net/i.test(window.location.hostname));
      this._androidLyricsCbs = {};
      if (this.androidBridge) {
        window.__onAndroidLyrics = (reqId, jsonStr) => {
          const fn = this._androidLyricsCbs[reqId];
          if (fn) {
            delete this._androidLyricsCbs[reqId];
            try { fn(JSON.parse(jsonStr)); } catch (_) { fn({ ok: false }); }
          }
        };
      }
      this.kugouStatus = null;
      this.pollTimer = null;
      this.hasCompletedFirstPoll = false;
      this.krcRetryTimers = [];
      this.currentSyncMode = 'idle';
      this.userManuallyCalibrated = false;
      this.selectedClient = localStorage.getItem(STORAGE_PC_PREFER) || 'kugou';
      this.activeDesktopApp = 'none';

      // Active lyric state
      this.activeSourceMode = 'idle'; // 'kugou' | 'local' | 'preview' | 'idle'
      this.trackKey = '';
      this.trackTitle = '';
      this.trackArtist = '';
      this.lyricSourceName = '';
      this.lines = []; // [{ timeMs, durationMs, text, words: [{o,d,t}] }]
      this.currentLineIdx = -1;

      // Timeline sync state
      this.anchorPosMs = 0;
      this.anchorWallMs = Date.now();
      this.durationMs = 0;
      this.isSyncedPlaying = false;
      this.hasExactTimeline = false;
      this.canSeekDesktop = false;
      this.isScrubbing = false;
      this.offsetMs = 0;
      this.previewPlaying = false;

      // UI preferences & draggable/resizable layout state
      this.prefs = this._loadPrefs();
      this.layout = this._loadLayout();

      this._bindDOM();
      this._initDraggableLyrics();
      this._applyLyricPrefs();
      this._startTicker();

      if (this.androidBridge) {
        this._initAndroidMediaUI();
        this._pollKuGouStatus();
        this.pollTimer = setInterval(() => this._pollKuGouStatus(), 620);
      } else if (this.bridgeAvailable) {
        this._pollKuGouStatus();
        this.pollTimer = setInterval(() => this._pollKuGouStatus(), 480);
      } else {
        this._renderKuGouOfflineNotice();
      }
    }

    _initAndroidMediaUI() {
      const tabBtn = document.querySelector('.music-tab[data-music-tab="kugou"]');
      if (tabBtn) tabBtn.innerHTML = '<span class="kg-dot" id="kgTabDot"></span>本机音乐';
      const bar = document.getElementById('androidMediaBar');
      if (bar) bar.hidden = false;
      const kgName = document.querySelector('.pc-client-card[data-pc-client="kugou"] .pc-c-name');
      if (kgName) kgName.textContent = '酷狗音乐';
      document.getElementById('androidGrantNotifBtn')?.addEventListener('click', () => {
        try { this.androidBridge.openNotificationAccessSettings(); } catch (_) {}
      });
      document.getElementById('androidUseDeckBtn')?.addEventListener('click', () => {
        document.querySelector('.music-tab[data-music-tab="deck"]')?.click();
        if (this.musicHub && !this.musicHub.isPlaying) {
          this.musicHub.playCurrent();
        }
        this.toast('已切换到内置音频台（无需后台开酷狗，也可导入本地 MP3/FLAC）');
      });
    }

    _loadPrefs() {
      try {
        const raw = localStorage.getItem(STORAGE_LYRIC_PREFS);
        if (raw) return JSON.parse(raw);
      } catch (_) {}
      return { showRibbon: true, largeFont: false };
    }

    _savePrefs() {
      try {
        localStorage.setItem(STORAGE_LYRIC_PREFS, JSON.stringify(this.prefs));
      } catch (_) {}
    }

    _loadLayout() {
      try {
        const raw = localStorage.getItem(STORAGE_LYRIC_LAYOUT);
        if (raw) {
          const l = JSON.parse(raw);
          return {
            floating: Boolean(l.floating),
            x: typeof l.x === 'number' ? l.x : null,
            y: typeof l.y === 'number' ? l.y : null,
            width: typeof l.width === 'number' ? l.width : 620,
            height: typeof l.height === 'number' ? l.height : 540,
            scale: typeof l.scale === 'number' ? l.scale : 1.0,
            align: l.align || 'center',
            orientation: l.orientation === 'vertical' ? 'vertical' : 'horizontal',
            locked: Boolean(l.locked),
          };
        }
      } catch (_) {}
      return { floating: false, x: null, y: null, width: 620, height: 540, scale: 1.0, align: 'center', orientation: 'horizontal', locked: false };
    }

    _saveLayout() {
      try {
        localStorage.setItem(STORAGE_LYRIC_LAYOUT, JSON.stringify(this.layout));
      } catch (_) {}
    }

    _applyLyricLayout() {
      const box = document.getElementById('lyricRibbon');
      if (!box) return;

      const scale = Math.max(0.7, Math.min(1.8, this.layout.scale || 1.0));
      this.layout.scale = Number(scale.toFixed(2));
      box.style.setProperty('--lyric-scale', String(this.layout.scale));

      const isVert = this.layout.orientation === 'vertical';
      box.classList.toggle('is-vertical', isVert);

      if (isVert) {
        const maxH = Math.max(280, window.innerHeight - 110);
        const h = Math.max(280, Math.min(maxH, this.layout.height || 540));
        this.layout.height = Math.round(h);
        box.style.width = `${Math.max(150, Math.round(170 * this.layout.scale))}px`;
        box.style.height = `${this.layout.height}px`;
      } else {
        const maxW = Math.max(320, window.innerWidth - 36);
        const w = Math.max(300, Math.min(maxW, this.layout.width || 620));
        this.layout.width = Math.round(w);
        box.style.width = `${this.layout.width}px`;
        box.style.height = '';
      }

      box.classList.toggle('align-left', this.layout.align === 'left');
      box.classList.toggle('align-right', this.layout.align === 'right');
      box.classList.toggle('is-locked', this.layout.locked);

      if (this.layout.floating && this.layout.x !== null && this.layout.y !== null) {
        box.classList.add('is-floating');
        const curW = isVert ? Math.max(150, Math.round(170 * this.layout.scale)) : Math.min(this.layout.width, window.innerWidth - 24);
        const curH = isVert ? this.layout.height : 120;
        const clampedX = Math.max(12, Math.min(window.innerWidth - curW - 12, this.layout.x));
        const clampedY = Math.max(46, Math.min(window.innerHeight - Math.min(curH, window.innerHeight - 90) - 24, this.layout.y));
        this.layout.x = Math.round(clampedX);
        this.layout.y = Math.round(clampedY);
        box.style.left = `${this.layout.x}px`;
        box.style.top = `${this.layout.y}px`;
      } else {
        box.classList.remove('is-floating');
        box.style.left = '';
        box.style.top = '';
      }

      const scaleEl = document.getElementById('lyricScaleReadout');
      if (scaleEl) scaleEl.textContent = `${Math.round(this.layout.scale * 100)}%`;

      const alignBtn = document.getElementById('lyricAlignBtn');
      if (alignBtn) {
        if (isVert) {
          alignBtn.textContent = this.layout.align === 'left' ? '顶齐' : this.layout.align === 'right' ? '底齐' : '居中';
        } else {
          alignBtn.textContent = this.layout.align === 'left' ? '左对齐' : this.layout.align === 'right' ? '右对齐' : '居中';
        }
      }

      const orientBtn = document.getElementById('lyricOrientBtn');
      if (orientBtn) {
        orientBtn.textContent = isVert ? '竖排' : '横排';
        orientBtn.classList.toggle('active', isVert);
      }

      const lockBtn = document.getElementById('lyricLockBtn');
      if (lockBtn) {
        lockBtn.textContent = this.layout.locked ? '已锁定' : '解锁';
        lockBtn.classList.toggle('active', this.layout.locked);
      }
    }

    _initDraggableLyrics() {
      const box = document.getElementById('lyricRibbon');
      const resizeHandle = document.getElementById('lyricResizeHandle');
      if (!box) return;

      this._applyLyricLayout();

      // Unified Pointer + Touch drag to move anywhere on screen (Mouse, Finger & Stylus)
      let dragging = false;
      let activeDragPid = null;
      let startX = 0, startY = 0, origLeft = 0, origTop = 0;

      const getXY = (e) => (e.touches && e.touches[0] ? { x: e.touches[0].clientX, y: e.touches[0].clientY } : { x: e.clientX, y: e.clientY });

      const onDragStart = (e) => {
        if (this.layout.locked) return;
        if (e.target.closest('button') || e.target === resizeHandle) return;
        if (e.type === 'pointerdown' && e.pointerType === 'mouse' && e.button !== 0) return;

        const pt = getXY(e);
        const rect = box.getBoundingClientRect();
        dragging = true;
        activeDragPid = e.pointerId ?? null;
        startX = pt.x;
        startY = pt.y;
        origLeft = rect.left;
        origTop = rect.top;
        if (e.pointerId !== undefined && box.setPointerCapture) {
          try { box.setPointerCapture(e.pointerId); } catch (_) {}
        }
      };

      const onDragMove = (e) => {
        if (!dragging) return;
        if (activeDragPid !== null && e.pointerId !== undefined && e.pointerId !== activeDragPid) return;
        const pt = getXY(e);
        const dx = pt.x - startX;
        const dy = pt.y - startY;
        if (!box.classList.contains('is-dragging') && Math.hypot(dx, dy) < 6) return;
        if (e.cancelable) e.preventDefault();

        box.classList.add('is-dragging');
        this.layout.floating = true;
        this.layout.x = origLeft + dx;
        this.layout.y = origTop + dy;
        this._applyLyricLayout();
      };

      const onDragEnd = (e) => {
        if (!dragging) return;
        if (activeDragPid !== null && e.pointerId !== undefined && e.pointerId !== activeDragPid) return;
        dragging = false;
        activeDragPid = null;
        if (box.classList.contains('is-dragging')) {
          box.classList.remove('is-dragging');
          this._saveLayout();
        } else if (document.body.classList.contains('is-touch')) {
          // Single tap on touch tablet toggles the micro layout toolbar cleanly
          box.classList.toggle('is-touch-active');
        }
      };

      if (window.PointerEvent) {
        box.addEventListener('pointerdown', onDragStart);
        window.addEventListener('pointermove', onDragMove, { passive: false });
        window.addEventListener('pointerup', onDragEnd);
        window.addEventListener('pointercancel', onDragEnd);
      } else {
        box.addEventListener('mousedown', onDragStart);
        box.addEventListener('touchstart', onDragStart, { passive: true });
        window.addEventListener('mousemove', onDragMove);
        window.addEventListener('touchmove', onDragMove, { passive: false });
        window.addEventListener('mouseup', onDragEnd);
        window.addEventListener('touchend', onDragEnd);
      }

      // Dismiss touch lyric toolbar when tapping outside
      document.addEventListener('pointerdown', (e) => {
        if (box.classList.contains('is-touch-active') && !box.contains(e.target)) {
          box.classList.remove('is-touch-active');
        }
      }, { passive: true });

      // Bottom-right corner drag to resize width (horizontal) or height (vertical) + scale (Mouse, Finger & Stylus)
      let resizing = false;
      let activeResPid = null;
      let resStartX = 0, resStartY = 0, resOrigW = 620, resOrigH = 420, resOrigScale = 1;

      const onResizeStart = (e) => {
        if (this.layout.locked) return;
        e.stopPropagation();
        if (e.cancelable) e.preventDefault();
        const pt = getXY(e);
        const rect = box.getBoundingClientRect();
        resizing = true;
        activeResPid = e.pointerId ?? null;
        resStartX = pt.x;
        resStartY = pt.y;
        resOrigW = rect.width;
        resOrigH = rect.height;
        resOrigScale = this.layout.scale || 1;
        box.classList.add('is-resizing');
        if (e.pointerId !== undefined && resizeHandle.setPointerCapture) {
          try { resizeHandle.setPointerCapture(e.pointerId); } catch (_) {}
        }
      };

      const onResizeMove = (e) => {
        if (!resizing) return;
        if (activeResPid !== null && e.pointerId !== undefined && e.pointerId !== activeResPid) return;
        if (e.cancelable) e.preventDefault();
        const pt = getXY(e);
        const dx = pt.x - resStartX;
        const dy = pt.y - resStartY;
        if (this.layout.orientation === 'vertical') {
          this.layout.height = Math.max(240, Math.min(window.innerHeight - 130, resOrigH + dy));
          if (Math.abs(dx) > 4) {
            this.layout.scale = Math.max(0.7, Math.min(1.8, resOrigScale + dx / 180));
          }
        } else {
          const factor = this.layout.floating ? 1 : 2;
          this.layout.width = Math.max(280, Math.min(window.innerWidth - 28, resOrigW + dx * factor));
          if (Math.abs(dy) > 4) {
            this.layout.scale = Math.max(0.7, Math.min(1.8, resOrigScale + dy / 160));
          }
        }
        this._applyLyricLayout();
      };

      const onResizeEnd = (e) => {
        if (!resizing) return;
        if (activeResPid !== null && e.pointerId !== undefined && e.pointerId !== activeResPid) return;
        resizing = false;
        activeResPid = null;
        box.classList.remove('is-resizing');
        this._saveLayout();
      };

      if (resizeHandle) {
        if (window.PointerEvent) {
          resizeHandle.addEventListener('pointerdown', onResizeStart);
          window.addEventListener('pointermove', onResizeMove, { passive: false });
          window.addEventListener('pointerup', onResizeEnd);
          window.addEventListener('pointercancel', onResizeEnd);
        } else {
          resizeHandle.addEventListener('mousedown', onResizeStart);
          resizeHandle.addEventListener('touchstart', onResizeStart, { passive: false });
          window.addEventListener('mousemove', onResizeMove);
          window.addEventListener('touchmove', onResizeMove, { passive: false });
          window.addEventListener('mouseup', onResizeEnd);
          window.addEventListener('touchend', onResizeEnd);
        }
      }

      // Keep inside viewport on window resize
      window.addEventListener('resize', () => this._applyLyricLayout());

      // Micro toolbar actions
      document.getElementById('lyricSizeDownBtn')?.addEventListener('click', (e) => {
        e.stopPropagation();
        this.layout.scale = Math.max(0.7, (this.layout.scale || 1) - 0.1);
        this._applyLyricLayout();
        this._saveLayout();
      });

      document.getElementById('lyricSizeUpBtn')?.addEventListener('click', (e) => {
        e.stopPropagation();
        this.layout.scale = Math.min(1.8, (this.layout.scale || 1) + 0.1);
        this._applyLyricLayout();
        this._saveLayout();
      });

      document.getElementById('lyricAlignBtn')?.addEventListener('click', (e) => {
        e.stopPropagation();
        const order = ['center', 'left', 'right'];
        const next = order[(order.indexOf(this.layout.align) + 1) % order.length];
        this.layout.align = next;
        this._applyLyricLayout();
        this._saveLayout();
      });

      document.getElementById('lyricOrientBtn')?.addEventListener('click', (e) => {
        e.stopPropagation();
        const nextVert = this.layout.orientation !== 'vertical';
        this.layout.orientation = nextVert ? 'vertical' : 'horizontal';
        if (nextVert) {
          // Place gracefully along the left scenic margin (avoiding center clock) if not already floating
          if (!this.layout.floating) {
            this.layout.floating = true;
            this.layout.x = 76;
            this.layout.y = Math.max(96, Math.round((window.innerHeight - this.layout.height) / 2));
          }
        } else {
          // Return neatly to centered horizontal dock below timepiece
          this.layout.floating = false;
          this.layout.x = null;
          this.layout.y = null;
        }
        this._applyLyricLayout();
        this._saveLayout();
        this.toast(nextVert ? '已切换为竖排古典歌词（可自由拖动与拉拽高度）' : '已切换为横排歌词');
      });

      document.getElementById('lyricLockBtn')?.addEventListener('click', (e) => {
        e.stopPropagation();
        this.layout.locked = !this.layout.locked;
        this._applyLyricLayout();
        this._saveLayout();
        this.toast(this.layout.locked ? '歌词位置与大小已锁定' : '已解锁歌词位置，可自由拖动');
      });

      document.getElementById('lyricResetLayoutBtn')?.addEventListener('click', (e) => {
        e.stopPropagation();
        this.layout = { floating: false, x: null, y: null, width: 620, height: 540, scale: 1.0, align: 'center', orientation: 'horizontal', locked: false };
        this._applyLyricLayout();
        this._saveLayout();
        this.toast('歌词已复位至默认横排居中');
      });
    }

    /* ----------------------------------------------------------------------
       Local PC Desktop / Android Native Music Bridge Polling
       ---------------------------------------------------------------------- */
    async _pollKuGouStatus() {
      try {
        let data;
        if (this.androidBridge && typeof this.androidBridge.getMediaStatus === 'function') {
          data = JSON.parse(this.androidBridge.getMediaStatus());
          const notifBtn = document.getElementById('androidGrantNotifBtn');
          const notifSub = document.getElementById('androidMediaSub');
          if (notifBtn && notifSub) {
            if (data.hasNotificationAccess) {
              notifBtn.textContent = '已授权';
              notifBtn.classList.remove('accent-btn');
              notifBtn.classList.add('ghost-btn');
              notifSub.textContent = '已自动监听安卓酷狗 / QQ音乐 / 网易云 / Spotify 播放状态与进度';
            } else {
              notifBtn.textContent = '授权读歌名';
              notifSub.textContent = '开启通知读取权限后，可自动识别本机音乐歌名、实时进度与云端歌词';
            }
          }
        } else {
          const res = await fetch(`/api/desktop/status?prefer=${encodeURIComponent(this.selectedClient || 'auto')}`, { cache: 'no-store' });
          if (!res.ok) return;
          data = await res.json();
        }
        this.kugouStatus = data;
        this.activeDesktopApp = data.activeApp || 'none';
        this._renderKuGouPanel(data);

        if (data.title) {
          const appKey = data.activeApp || 'desktop';
          const newKey = `${appKey}::${data.artist}::${data.title}`;
          const songChanged = newKey !== this.trackKey;

          const localAudioPlaying = this.audioEl && !this.audioEl.paused && this.musicHub?.isPlaying;
          if (!localAudioPlaying) {
            const wasPlaying = this.isSyncedPlaying;
            const prevMode = this.activeSourceMode;
            this.activeSourceMode = 'kugou';
            this.previewPlaying = false;
            this.hasExactTimeline = Boolean(data.hasTimeline);
            this.canSeekDesktop = Boolean(data.canSeek);
            this.currentSyncMode = data.syncMode || 'idle';

            if (this.isScrubbing) {
              this.hasCompletedFirstPoll = true;
              return;
            }

            if (songChanged) {
              this.trackKey = newKey;
              this.trackTitle = data.title;
              this.trackArtist = data.artist || data.appName || '桌面音乐端';
              this.offsetMs = 0;
              this.userManuallyCalibrated = false;
              this.durationMs = data.durationMs || 0;
              this.isSyncedPlaying = Boolean(data.playing);

              if (data.hasTimeline) {
                this.anchorPosMs = data.positionMs;
              } else if (data.estimatedPosMs > 0) {
                this.anchorPosMs = data.estimatedPosMs;
              } else {
                this.anchorPosMs = 0;
              }
              this.anchorWallMs = Date.now();
              this._updateOffsetReadout();
              this._syncHeaderAndTopMeta();
              this.fetchLyricsForTrack(data.title, data.artist, data.durationMs);
            } else if (data.hasTimeline) {
              // Exact OS SMTC playback clock: lock directly to playback source's true time!
              this.isSyncedPlaying = Boolean(data.playing);
              const estNow = this.getCurrentTimeMs() - this.offsetMs;
              if (Math.abs(estNow - data.positionMs) > 220 || !data.playing) {
                this.anchorPosMs = data.positionMs;
                this.anchorWallMs = Date.now();
              }
              if (data.durationMs > 0) this.durationMs = data.durationMs;
            } else {
              // Player doesn't report SMTC time (e.g. KuGou PC): sync with event-driven C# clock unless user manually scrubbed
              const nowPlaying = Boolean(data.playing);
              if (!this.userManuallyCalibrated && data.syncMode === 'event_locked' && data.estimatedPosMs >= 0) {
                const cur = this.getCurrentTimeMs() - this.offsetMs;
                if (Math.abs(cur - data.estimatedPosMs) > 350 || !nowPlaying) {
                  this.anchorPosMs = data.estimatedPosMs;
                  this.anchorWallMs = Date.now();
                }
              } else {
                if (prevMode === 'kugou' && wasPlaying && !nowPlaying) {
                  this.anchorPosMs = Math.max(0, this.anchorPosMs + (Date.now() - this.anchorWallMs));
                  this.anchorWallMs = Date.now();
                } else if (prevMode === 'kugou' && !wasPlaying && nowPlaying) {
                  this.anchorWallMs = Date.now();
                }
              }
              this.isSyncedPlaying = nowPlaying;
            }
          }
        }
        this.hasCompletedFirstPoll = true;
      } catch (_) {}
    }

    async sendKuGouCommand(action, targetApp, extraParams = null, silent = false) {
      if (this.androidBridge && typeof this.androidBridge.mediaControl === 'function') {
        try {
          const app = targetApp || this.selectedClient || 'kugou';
          const posMs = extraParams && typeof extraParams.posMs === 'number' ? Math.round(extraParams.posMs) : -1;
          const raw =
            action === 'launch' && typeof this.androidBridge.launchMusicApp === 'function'
              ? this.androidBridge.launchMusicApp(app)
              : this.androidBridge.mediaControl(action, posMs, app);
          const data = JSON.parse(raw || '{}');
          if (!silent && data.message) this.toast(data.message);
          setTimeout(() => this._pollKuGouStatus(), 300);
          return data;
        } catch (_) {
          return { ok: false };
        }
      }
      if (!this.bridgeAvailable) {
        if (!silent) this.toast('请在 Windows 桌面端或安卓平板 App 中使用本机音乐控制');
        return { ok: false };
      }
      const app =
        targetApp ||
        (this.activeDesktopApp && this.activeDesktopApp !== 'none'
          ? this.activeDesktopApp
          : this.selectedClient);
      try {
        const qs = new URLSearchParams({ action, app });
        if (extraParams && typeof extraParams === 'object') {
          Object.entries(extraParams).forEach(([k, v]) => {
            if (v !== undefined && v !== null) qs.set(k, String(v));
          });
        }
        const res = await fetch(`/api/desktop/control?${qs.toString()}`, { method: 'POST' });
        const data = await res.json();
        if (!silent && data.message) this.toast(data.message);
        if (data.notFound && action === 'launch') {
          // Offer immediate native path binding inside the desktop app
          if (window.chrome && window.chrome.webview) {
            await this.browseClientPath(app);
          }
        }
        setTimeout(() => this._pollKuGouStatus(), 320);
        return data;
      } catch (_) {
        if (!silent) this.toast('桌面音乐桥接请求失败，请确认软件正在运行');
        return { ok: false };
      }
    }

    async browseClientPath(appId) {
      const app = appId || this.selectedClient || 'qqmusic';
      try {
        const res = await fetch(`/api/desktop/browse?app=${encodeURIComponent(app)}`, { method: 'POST' });
        const data = await res.json();
        if (data.message) this.toast(data.message);
        if (data.ok) {
          this._pollKuGouStatus();
        }
      } catch (_) {
        this.toast('路径选择失败');
      }
    }

    selectPcClient(appId) {
      this.selectedClient = appId;
      localStorage.setItem(STORAGE_PC_PREFER, appId);
      document.querySelectorAll('.pc-client-card').forEach((card) => {
        card.classList.toggle('active', card.dataset.pcClient === appId);
      });
      if (this.kugouStatus) this._renderKuGouPanel(this.kugouStatus);
      this._pollKuGouStatus();
    }

    /* ----------------------------------------------------------------------
       Hook for Local Imported Audio Files (.mp3 / .flac / .wav)
       ---------------------------------------------------------------------- */
    onLocalDeckTrackChanged(track) {
      if (!track) return;
      if (track.kind === 'synth') {
        // Do not overwrite active KuGou lyrics if KuGou PC is playing
        if (this.activeSourceMode === 'kugou' && this.isSyncedPlaying) return;
        if (this.activeSourceMode !== 'preview') {
          this.activeSourceMode = 'idle';
          this.trackKey = `synth::${track.id}`;
          this.trackTitle = track.title;
          this.trackArtist = track.artist;
          this.lines = [];
          this._renderDefaultRibbon(track.title);
          this._renderFullLyricsList();
        }
        return;
      }

      this.activeSourceMode = 'local';
      this.previewPlaying = false;
      this.trackKey = `local::${track.id}`;
      this.trackTitle = track.title;
      this.trackArtist = track.artist === '本地高清音频' ? '' : track.artist;
      this.offsetMs = 0;
      this._updateOffsetReadout();
      if (this.bridgeAvailable) {
        this.fetchLyricsForTrack(this.trackTitle, this.trackArtist, 0);
      }
    }

    /* ----------------------------------------------------------------------
       Fetch & Parse Synced Lyrics (Client-side KRC Decompression + Cloud LRC)
       ---------------------------------------------------------------------- */
    async fetchLyricsForTrack(title, artist, durationMs = 0, localFileName = '') {
      if (!this.bridgeAvailable) return;
      const params = new URLSearchParams();
      if (title) params.set('title', title);
      if (artist) params.set('artist', artist);
      if (durationMs > 0) params.set('duration', String(Math.round(durationMs)));
      if (localFileName) params.set('file', localFileName);
      if (this.activeDesktopApp && this.activeDesktopApp !== 'none') {
        params.set('app', this.activeDesktopApp);
      } else if (this.selectedClient) {
        params.set('app', this.selectedClient);
      }

      // Clear any pending delayed local KRC upgrade timers from previous song
      this.krcRetryTimers.forEach((id) => clearTimeout(id));
      this.krcRetryTimers = [];
      const captureKey = this.trackKey;

      this._setRibbonText('正在匹配同步歌词…', `${artist ? artist + ' · ' : ''}${title}`);

      // Priority 1: Local KuGou .krc file decoded natively in browser (exact audio-hash word timing!)
      const loadedLocalKrc = await this._tryLoadLocalKrc(params);
      if (loadedLocalKrc) return;

      // If KuGou PC is playing a brand new song, KuGou often writes the exact-hash .krc file
      // 1-4 seconds AFTER playback begins -> silently upgrade to local KRC once written!
      if (this.activeDesktopApp === 'kugou') {
        [1800, 4200].forEach((delayMs) => {
          const tid = setTimeout(async () => {
            if (this.trackKey !== captureKey || this.lyricSourceName.includes('KRC')) return;
            await this._tryLoadLocalKrc(params);
          }, delayMs);
          this.krcRetryTimers.push(tid);
        });
      }

      // Priority 2 & 3: Cloud Lyrics API (Android Native Bridge OR Local Windows Proxy)
      try {
        let data;
        if (this.androidBridge && typeof this.androidBridge.fetchLyricsAsync === 'function') {
          data = await new Promise((resolve) => {
            const reqId = 'lyr_' + Date.now() + '_' + Math.random().toString(36).slice(2, 6);
            this._androidLyricsCbs[reqId] = resolve;
            setTimeout(() => {
              if (this._androidLyricsCbs[reqId]) {
                delete this._androidLyricsCbs[reqId];
                resolve({ ok: false });
              }
            }, 9000);
            try {
              this.androidBridge.fetchLyricsAsync(reqId, title || '', artist || '', Math.round(durationMs || 0));
            } catch (_) {
              delete this._androidLyricsCbs[reqId];
              resolve({ ok: false });
            }
          });
        } else {
          const res = await fetch(`/api/lyrics?${params.toString()}`, { cache: 'no-store' });
          data = await res.json();
        }
        if (data && data.ok && data.content) {
          const rawLrc =
            data.format === 'lrc_base64'
              ? this._decodeBase64Utf8(data.content)
              : String(data.content);
          const parsedLines = this._parseLrcClient(rawLrc);
          if (parsedLines.length > 0) {
            this.lines = parsedLines;
            this.lyricSourceName = data.sourceName || '同步歌词';
            if (data.title) this.trackTitle = data.title;
            if (data.artist) this.trackArtist = data.artist;
            if (data.durationMs > 0 && !this.durationMs) {
              this.durationMs = data.durationMs;
            } else if (!this.durationMs) {
              const last = parsedLines[parsedLines.length - 1];
              this.durationMs = (last.timeMs || 0) + (last.durationMs || 5000) + 5000;
            }
            if (this.durationMs > 0 && this.anchorPosMs > this.durationMs) {
              this.anchorPosMs = 0;
              this.anchorWallMs = Date.now();
            }
            this.currentLineIdx = -1;
            this._renderFullLyricsList();
            this._updateLyricDisplay(this.getCurrentTimeMs());
            return;
          }
        }
      } catch (_) {}

      this.lines = [];
      this.lyricSourceName = '';
      this._setRibbonText(`${title || '纯音乐'} · 暂无匹配歌词`, '点击右侧可手动搜索歌名或导入 .lrc / .krc 文件');
      this._renderFullLyricsList();
    }

    async _tryLoadLocalKrc(params) {
      try {
        const krcRes = await fetch(`/api/kugou/krc?${params.toString()}`, { cache: 'no-store' });
        if (!krcRes.ok) return false;
        const buf = await krcRes.arrayBuffer();
        const decodedText = await this._decodeKrcBytes(new Uint8Array(buf));
        const parsedKrc = this._parseKrcClient(decodedText);
        if (parsedKrc.lines.length > 0) {
          this.lines = parsedKrc.lines;
          this.lyricSourceName = '酷狗本地逐字歌词 (KRC)';
          if (parsedKrc.meta.title) this.trackTitle = parsedKrc.meta.title;
          if (parsedKrc.meta.artist) this.trackArtist = parsedKrc.meta.artist;
          if (parsedKrc.meta.durationMs > 0 && !this.durationMs) {
            this.durationMs = parsedKrc.meta.durationMs;
          } else if (!this.durationMs) {
            const last = parsedKrc.lines[parsedKrc.lines.length - 1];
            this.durationMs = (last.timeMs || 0) + (last.durationMs || 5000) + 5000;
          }
          if (this.durationMs > 0 && this.anchorPosMs > this.durationMs) {
            this.anchorPosMs = 0;
            this.anchorWallMs = Date.now();
          }
          this.currentLineIdx = -1;
          this._renderFullLyricsList();
          this._updateLyricDisplay(this.getCurrentTimeMs());
          return true;
        }
      } catch (_) {}
      return false;
    }

    _decodeBase64Utf8(b64) {
      const bin = atob(b64.replace(/\s+/g, ''));
      const bytes = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
      return new TextDecoder('utf-8').decode(bytes);
    }

    async _decodeKrcBytes(bytes) {
      if (!bytes || bytes.length < 10) return '';
      if (typeof DecompressionStream === 'undefined') {
        this.toast('当前系统 WebView 版本较旧，暂不支持 .krc 压缩歌词，请导入 .lrc 格式或升级系统 WebView');
        return '';
      }
      const key = [64, 71, 97, 119, 94, 50, 116, 71, 81, 54, 49, 45, 206, 210, 110, 105];
      const payload = new Uint8Array(bytes.length - 4);
      for (let i = 0; i < payload.length; i++) {
        payload[i] = bytes[i + 4] ^ key[i % 16];
      }
      // Native Chromium/Edge Web Streams zlib deflate decompression
      const ds = new DecompressionStream('deflate');
      const stream = new Blob([payload]).stream().pipeThrough(ds);
      return await new Response(stream).text();
    }

    _parseKrcClient(text) {
      const meta = { title: '', artist: '', album: '', durationMs: 0, offsetMs: 0 };
      const lines = [];
      if (!text) return { meta, lines };

      for (const raw of text.split(/\r?\n/)) {
        const line = raw.trim();
        if (!line) continue;
        let m;
        if ((m = line.match(/^\[ti:(.*)\]$/))) { meta.title = m[1].trim(); continue; }
        if ((m = line.match(/^\[ar:(.*)\]$/))) { meta.artist = m[1].trim(); continue; }
        if ((m = line.match(/^\[al:(.*)\]$/))) { meta.album = m[1].trim(); continue; }
        if ((m = line.match(/^\[total:(\d+)\]$/))) { meta.durationMs = Number(m[1]); continue; }
        if ((m = line.match(/^\[offset:(-?\d+)\]$/))) { meta.offsetMs = Number(m[1]); continue; }

        if ((m = line.match(/^\[(\d+),(\d+)\](.*)$/))) {
          const timeMs = Number(m[1]);
          const durationMs = Number(m[2]);
          const body = m[3];
          const words = [];
          let plain = '';
          const wordMatches = [...body.matchAll(/<(\d+),(\d+),\d+>([^<]*)/g)];
          if (wordMatches.length > 0) {
            for (const wm of wordMatches) {
              const t = wm[3];
              plain += t;
              words.push({ o: Number(wm[1]), d: Number(wm[2]), t });
            }
          } else {
            plain = body.replace(/<[^>]+>/g, '');
          }
          plain = plain.trim();
          if (plain) {
            lines.push({ timeMs, durationMs, text: plain, words });
          }
        }
      }
      if (meta.offsetMs) {
        for (const item of lines) {
          item.timeMs = Math.max(0, item.timeMs - meta.offsetMs);
        }
      }
      return { meta, lines };
    }

    async loadRecentKrcTrack(item) {
      this.activeSourceMode = 'preview';
      this.trackKey = `preview::${item.fileName}`;
      this.trackTitle = item.title;
      this.trackArtist = item.artist;
      this.anchorPosMs = 0;
      this.anchorWallMs = Date.now();
      this.offsetMs = 0;
      this.previewPlaying = true;
      this.isSyncedPlaying = true;
      this._updateOffsetReadout();
      await this.fetchLyricsForTrack(item.title, item.artist, 0, item.fileName);
      this._syncHeaderAndTopMeta();
      this.toast(`已载入酷狗本地歌词：${item.title}`);
    }

    importLocalLrcFile(file) {
      if (!file) return;
      if (/\.krc$/i.test(file.name)) {
        const reader = new FileReader();
        reader.onload = async () => {
          try {
            const text = await this._decodeKrcBytes(new Uint8Array(reader.result));
            const parsed = this._parseKrcClient(text);
            if (!parsed.lines.length) {
              this.toast('未能解析该 .krc 歌词文件');
              return;
            }
            this.lines = parsed.lines;
            this.lyricSourceName = `本地酷狗歌词 (${file.name})`;
            if (parsed.meta.title) this.trackTitle = parsed.meta.title;
            if (parsed.meta.artist) this.trackArtist = parsed.meta.artist;
            this.currentLineIdx = -1;
            this._renderFullLyricsList();
            this._updateLyricDisplay(this.getCurrentTimeMs());
            this.toast(`已载入酷狗逐字歌词：${parsed.lines.length} 行`);
          } catch (_) {
            this.toast('解析 .krc 文件失败');
          }
        };
        reader.readAsArrayBuffer(file);
        return;
      }
      const reader = new FileReader();
      reader.onload = () => {
        const text = String(reader.result || '');
        const parsed = this._parseLrcClient(text);
        if (!parsed.length) {
          this.toast('未能从该文件中解析出 [mm:ss] 歌词时间戳');
          return;
        }
        this.lines = parsed;
        this.lyricSourceName = `本地歌词 (${file.name})`;
        if (!this.trackTitle) this.trackTitle = file.name.replace(/\.[^/.]+$/, '');
        this.currentLineIdx = -1;
        this._renderFullLyricsList();
        this._updateLyricDisplay(this.getCurrentTimeMs());
        this.toast(`已载入歌词：${parsed.length} 行`);
      };
      reader.readAsText(file, 'utf-8');
    }

    _parseLrcClient(text) {
      const out = [];
      let globalOffset = 0;
      const lines = text.split(/\r?\n/);
      for (const raw of lines) {
        const offM = raw.match(/\[offset:(-?\d+)\]/i);
        if (offM) { globalOffset = Number(offM[1]) || 0; continue; }
        const tags = [...raw.matchAll(/\[(\d{1,3}):(\d{2})(?:\.(\d{1,3}))?\]/g)];
        if (!tags.length) continue;
        const body = raw.replace(/\[(\d{1,3}):(\d{2})(?:\.(\d{1,3}))?\]/g, '').trim();
        if (!body) continue;
        for (const m of tags) {
          const min = Number(m[1]);
          const sec = Number(m[2]);
          const frac = m[3] || '';
          let ms = 0;
          if (frac.length === 1) ms = Number(frac) * 100;
          else if (frac.length === 2) ms = Number(frac) * 10;
          else if (frac.length >= 3) ms = Number(frac.slice(0, 3));
          out.push({ timeMs: Math.max(0, (min * 60 + sec) * 1000 + ms - globalOffset), durationMs: 4000, text: body, words: [] });
        }
      }
      out.sort((a, b) => a.timeMs - b.timeMs);
      for (let i = 0; i < out.length - 1; i++) {
        out[i].durationMs = Math.max(500, out[i + 1].timeMs - out[i].timeMs);
      }
      return out;
    }

    /* ----------------------------------------------------------------------
       Live Sync Clock & 60fps Word/Line Highlight Ticker
       ---------------------------------------------------------------------- */
    getCurrentTimeMs() {
      if (this.activeSourceMode === 'local' && this.audioEl) {
        return Math.max(0, this.audioEl.currentTime * 1000 + this.offsetMs);
      }
      if (this.activeSourceMode === 'kugou' || this.activeSourceMode === 'preview') {
        const elapsed = this.isSyncedPlaying ? Date.now() - this.anchorWallMs : 0;
        let t = this.anchorPosMs + elapsed + this.offsetMs;
        if (this.durationMs > 0 && t > this.durationMs) t = this.durationMs;
        return Math.max(0, t);
      }
      return 0;
    }

    _startTicker() {
      const tick = () => {
        requestAnimationFrame(tick);
        if (this.isScrubbing) return;
        const nowMs = this.getCurrentTimeMs();
        this._updateKuGouProgressUI(nowMs);
        if (this.lines.length > 0) {
          this._updateLyricDisplay(nowMs);
        }
      };
      tick();
    }

    _updateLyricDisplay(nowMs) {
      if (!this.lines.length) return;

      // Binary / linear find active line
      let idx = -1;
      for (let i = 0; i < this.lines.length; i++) {
        if (nowMs >= this.lines[i].timeMs) idx = i;
        else break;
      }
      if (idx < 0) idx = 0;

      const line = this.lines[idx];
      const prevLine = idx > 0 ? this.lines[idx - 1] : null;
      const nextLine = this.lines[idx + 1];

      // Compute smooth line/word karaoke fill ratio (0..1)
      let fillRatio = 0;
      if (line.words && line.words.length > 0) {
        const rel = nowMs - line.timeMs;
        let passedChars = 0;
        let totalChars = 0;
        for (const w of line.words) {
          const len = Math.max(1, (w.t || '').length);
          totalChars += len;
          if (rel >= w.o + w.d) {
            passedChars += len;
          } else if (rel > w.o && w.d > 0) {
            passedChars += len * ((rel - w.o) / w.d);
          }
        }
        fillRatio = totalChars > 0 ? Math.max(0, Math.min(1, passedChars / totalChars)) : 0;
      } else if (line.durationMs > 0) {
        fillRatio = Math.max(0, Math.min(1, (nowMs - line.timeMs) / line.durationMs));
      }

      const prevEl = document.getElementById('stageLyricPrev');
      const mainEl = document.getElementById('lyricRibbonMain');
      const nextEl = document.getElementById('lyricRibbonNext');

      if (idx !== this.currentLineIdx) {
        this.currentLineIdx = idx;
        if (prevEl) prevEl.textContent = prevLine ? prevLine.text : '';
        if (mainEl) mainEl.textContent = line.text;
        if (nextEl) nextEl.textContent = nextLine ? nextLine.text : (this.trackTitle ? `♪ ${this.trackArtist ? this.trackArtist + ' - ' : ''}${this.trackTitle}` : '');

        // Highlight active line inside Full Lyrics Theater and smooth scroll
        const rows = document.querySelectorAll('#fullLyricsList .lyric-line-row');
        rows.forEach((r, i) => r.classList.toggle('active', i === idx));
        const activeRow = rows[idx];
        const scroller = document.getElementById('fullLyricsList');
        if (activeRow && scroller && !document.getElementById('lyricsModal').hidden) {
          const targetTop = activeRow.offsetTop - scroller.clientHeight * 0.42 + activeRow.clientHeight * 0.5;
          scroller.scrollTo({ top: Math.max(0, targetTop), behavior: 'smooth' });
        }
      }

      // Live karaoke gradient fill sweep on active ribbon text
      if (mainEl) {
        mainEl.style.setProperty('--karaoke-pct', `${(fillRatio * 100).toFixed(1)}%`);
      }
    }

    _updateKuGouProgressUI(nowMs) {
      const curEl = document.getElementById('kgTimeCur');
      const durEl = document.getElementById('kgTimeDur');
      const barEl = document.getElementById('kgProgressFill');
      if (!curEl || !durEl || !barEl) return;

      if (this.activeSourceMode === 'kugou' || this.activeSourceMode === 'preview') {
        curEl.textContent = this._fmtMs(nowMs);
        durEl.textContent = this.durationMs > 0 ? this._fmtMs(this.durationMs) : '--:--';
        const pct = this.durationMs > 0 ? Math.min(100, (nowMs / this.durationMs) * 100) : 0;
        barEl.style.width = `${pct.toFixed(1)}%`;
      }
    }

    /* ----------------------------------------------------------------------
       UI Rendering
       ---------------------------------------------------------------------- */
    _renderKuGouPanel(data) {
      const dot = document.getElementById('kgTabDot');
      const handleDot = document.getElementById('kgHandleDot');
      const badge = document.getElementById('kgStatusPill');
      const titleEl = document.getElementById('kgTrackTitle');
      const artistEl = document.getElementById('kgTrackArtist');
      const launchBtn = document.getElementById('kgLaunchBtn');
      const playIcon = document.getElementById('kgPlayPauseIcon');
      const recentWrap = document.getElementById('kgRecentList');

      const connected = Boolean(data.running || (data.source && data.source.startsWith('smtc_')));
      if (dot) dot.classList.toggle('online', connected);
      if (handleDot) handleDot.classList.toggle('online', connected);

      // Update the 3 PC Client Entry Cards (KuGou / QQ Music / NetEase)
      const clients = data.clients || {};
      ['kugou', 'qqmusic', 'netease'].forEach((cid) => {
        const info = clients[cid] || { installed: false, running: false };
        const cDot = document.getElementById(`dot-${cid}`);
        const cState = document.getElementById(`state-${cid}`);
        const card = document.querySelector(`.pc-client-card[data-pc-client="${cid}"]`);
        if (card) card.classList.toggle('active', this.selectedClient === cid);
        if (cDot) {
          cDot.classList.toggle('running', Boolean(info.running));
          cDot.classList.toggle('installed', !info.running && Boolean(info.installed));
        }
        if (cState) {
          if (data.activeApp === cid && data.playing) cState.textContent = '播放同步中';
          else if (info.running) cState.textContent = '运行中';
          else if (info.installed) cState.textContent = '已安装 · 点启动';
          else cState.textContent = this.androidBridge ? '未安装' : '未安装/绑路径';
        }
      });

      const selMeta = PC_CLIENT_LABELS[this.selectedClient] || PC_CLIENT_LABELS.kugou;
      const selInfo = clients[this.selectedClient] || {};

      if (badge) {
        const activeShort = (PC_CLIENT_LABELS[data.activeApp] && PC_CLIENT_LABELS[data.activeApp].short) || data.appName || '桌面端';
        if (data.source && data.source.startsWith('smtc_') && data.playing) {
          badge.textContent = `${activeShort} · 播放中`;
          badge.classList.add('live');
        } else if (data.source && data.source.startsWith('smtc_')) {
          badge.textContent = `${activeShort} · 已暂停`;
          badge.classList.add('live');
        } else if (data.source && data.source.startsWith('window_')) {
          badge.textContent = `${activeShort} · 已同步`;
          badge.classList.add('live');
        } else if (selInfo.running) {
          badge.textContent = `${selMeta.short} · 待播放`;
          badge.classList.add('live');
        } else if (selInfo.installed) {
          badge.textContent = `已检测 ${selMeta.short}`;
          badge.classList.remove('live');
        } else {
          badge.textContent = `未安装 ${selMeta.short}`;
          badge.classList.remove('live');
        }
      }

      if (launchBtn) {
        launchBtn.textContent = selInfo.running ? `${selMeta.short}运行中` : `启动${selMeta.short}`;
      }

      if (data.title) {
        if (titleEl) titleEl.textContent = data.title;
        if (artistEl) {
          const syncHint =
            data.syncMode === 'exact_smtc'
              ? (data.canSeek ? '精确同步 · 支持拖进度条控制歌曲' : '精确进度已锁定')
              : data.syncMode === 'event_locked'
                ? '切歌零延迟同步'
                : '客户端未开放进度控制·拖动仅对齐歌词';
          artistEl.textContent = `${data.artist || '未知歌手'} · ${syncHint}`;
        }
      } else if (this.activeSourceMode !== 'preview') {
        if (titleEl) titleEl.textContent = selInfo.running ? `请在 ${selMeta.name} 点击播放歌曲` : `点击「启动${selMeta.short}」连接桌面端`;
        if (artistEl) artistEl.textContent = '支持酷狗 / QQ音乐 / 网易云实时同步歌名与歌词';
      }

      const trackEl = document.getElementById('kgProgressTrack');
      if (trackEl) {
        trackEl.classList.toggle('can-seek', Boolean(data.canSeek));
        trackEl.title = data.canSeek
          ? '点击或拖动进度条，直接跳转歌曲播放位置'
          : '当前客户端未向系统开放拖进度条接口，拖动将对齐歌词进度（网页版音乐 / Spotify / 本地音频台支持直接拖歌）';
      }

      if (playIcon) {
        playIcon.innerHTML = data.playing
          ? '<rect x="6" y="4" width="4" height="16" rx="1" /><rect x="14" y="4" width="4" height="16" rx="1" />'
          : '<polygon points="7 4 20 12 7 20 7 4" />';
      }

      // Render recent local KuGou cached tracks (from D:\KuGou\Lyric)
      if (recentWrap && Array.isArray(data.recentTracks)) {
        const sig = data.recentTracks.map((x) => x.fileName).join('|');
        if (recentWrap.dataset.sig !== sig) {
          recentWrap.dataset.sig = sig;
          recentWrap.innerHTML = '';
          if (!data.recentTracks.length) {
            recentWrap.innerHTML = '<div class="kg-recent-empty">在酷狗 PC 播放歌曲后，本地歌词会自动出现在此处</div>';
          } else {
            data.recentTracks.forEach((item) => {
              const chip = document.createElement('button');
              chip.className = 'kg-recent-chip';
              chip.title = `点击在窗口载入「${item.title}」的酷狗逐字歌词`;
              chip.innerHTML = `<span class="kg-rc-title"></span><span class="kg-rc-artist"></span>`;
              chip.querySelector('.kg-rc-title').textContent = item.title;
              chip.querySelector('.kg-rc-artist').textContent = item.artist || 'KRC';
              chip.addEventListener('click', () => this.loadRecentKrcTrack(item));
              recentWrap.appendChild(chip);
            });
          }
        }
      }
    }

    _renderKuGouOfflineNotice() {
      const badge = document.getElementById('kgStatusPill');
      const isMobile = /Android|iPad|iPhone|Mobile/i.test(navigator.userAgent);
      if (badge) badge.textContent = isMobile ? '浏览器离线模式' : '需通过客户端运行';
      const artistEl = document.getElementById('kgTrackArtist');
      if (artistEl) {
        artistEl.textContent = isMobile
          ? '请切换至「音频台 / 网页端 / 白噪音」，或安装安卓平板 APK 联动本机音乐'
          : '请双击「ATELIER 研习室.exe」以连接本机音乐端';
      }
      if (isMobile) {
        // Default cleanly to playable local Audio Deck tab on mobile/tablet browsers
        const deckTab = document.querySelector('.music-tab[data-music-tab="deck"]');
        deckTab?.click();
      }
    }

    _syncHeaderAndTopMeta() {
      if (this.activeSourceMode === 'kugou' || this.activeSourceMode === 'preview') {
        const titleEl = document.getElementById('nowPlayingTitle');
        const subEl = document.getElementById('nowPlayingSub');
        const zenEl = document.getElementById('zenTrackLabel');
        const badge = document.getElementById('audioEngineState');
        const disc = document.getElementById('vinylDisc');

        const activeMeta =
          this.activeDesktopApp === 'system'
            ? { name: (this.kugouStatus && this.kugouStatus.appName) || '系统媒体播放源', badge: 'EXACT SYNC' }
            : (PC_CLIENT_LABELS[this.activeDesktopApp] || PC_CLIENT_LABELS[this.selectedClient] || PC_CLIENT_LABELS.kugou);
        if (titleEl) titleEl.textContent = `${this.trackTitle}${this.trackArtist ? ' · ' + this.trackArtist : ''}`;
        if (subEl) {
          subEl.textContent =
            this.activeSourceMode === 'kugou'
              ? `${activeMeta.name} 同步中 · 窗口歌词已联动`
              : (this.lyricSourceName || '同步歌词预览');
        }
        if (zenEl) zenEl.textContent = this.trackTitle;
        const stageCap = document.getElementById('stageTrackCaption');
        if (stageCap) stageCap.textContent = `${this.trackTitle}${this.trackArtist ? ' · ' + this.trackArtist : ''}`;
        if (badge) {
          badge.textContent = this.activeSourceMode === 'kugou' ? activeMeta.badge : 'SYNC LYRICS';
          badge.classList.add('live');
        }
        if (disc) disc.classList.toggle('spinning', this.isSyncedPlaying);
        document.getElementById('rightHandleEq')?.classList.toggle('playing', this.isSyncedPlaying);
      }
    }

    _setRibbonText(main, sub) {
      const p = document.getElementById('stageLyricPrev');
      const m = document.getElementById('lyricRibbonMain');
      const n = document.getElementById('lyricRibbonNext');
      if (p) p.textContent = '';
      if (m) {
        m.textContent = main;
        m.style.setProperty('--karaoke-pct', '100%');
      }
      if (n) n.textContent = sub || '';
    }

    _renderDefaultRibbon(trackTitle) {
      this._setRibbonText(
        `♪ ${trackTitle || '静心研习 · 声景伴读'}`,
        '连接酷狗 PC 或播放本地歌曲即可在此实时滚动歌词'
      );
    }

    _renderFullLyricsList() {
      const list = document.getElementById('fullLyricsList');
      const titleEl = document.getElementById('lyricsModalTrack');
      const metaEl = document.getElementById('lyricsModalSource');
      if (!list) return;

      if (titleEl) titleEl.textContent = this.trackTitle || '窗口实时歌词';
      if (metaEl) metaEl.textContent = this.lyricSourceName ? `${this.trackArtist ? this.trackArtist + ' · ' : ''}${this.lyricSourceName}` : '支持酷狗 PC 自动同步 / 云端搜索 / 本地 .lrc 导入';

      list.innerHTML = '';
      if (!this.lines.length) {
        list.innerHTML = `
          <div class="lyrics-empty">
            <p>当前未载入同步歌词</p>
            <small>在 PC 端酷狗音乐播放歌曲、点击「酷狗PC」近期歌单，或在上方输入歌名搜索即可显示滚动歌词</small>
          </div>`;
        return;
      }

      this.lines.forEach((line, idx) => {
        const row = document.createElement('button');
        row.className = 'lyric-line-row' + (idx === this.currentLineIdx ? ' active' : '');
        row.innerHTML = `<span class="l-ts">${this._fmtMs(line.timeMs)}</span><span class="l-txt"></span>`;
        row.querySelector('.l-txt').textContent = line.text;
        row.title = '点击立即将歌词校准同步到这一句';
        row.addEventListener('click', async () => {
          // Re-anchor timeline smoothly to this clicked lyric line (and seek real song when supported!)
          if (this.activeSourceMode === 'local' && this.audioEl && isFinite(this.audioEl.duration)) {
            this.audioEl.currentTime = line.timeMs / 1000;
            this._updateLyricDisplay(line.timeMs + 10);
            this.toast(`歌曲已跳转至 ${this._fmtMs(line.timeMs)}`);
            return;
          }
          this.anchorPosMs = line.timeMs;
          this.anchorWallMs = Date.now();
          this.offsetMs = 0;
          this.isSyncedPlaying = true;
          this._updateOffsetReadout();
          this._updateLyricDisplay(line.timeMs + 10);

          if (this.activeSourceMode === 'kugou' && this.bridgeAvailable && this.canSeekDesktop) {
            const seekRes = await this.sendKuGouCommand('seek', null, { posMs: Math.round(line.timeMs) }, true);
            if (seekRes && seekRes.ok && seekRes.seeked) {
              this.userManuallyCalibrated = false;
              this.toast(`歌曲与歌词已同步跳转至 ${this._fmtMs(line.timeMs)}`);
              return;
            }
          }
          this.userManuallyCalibrated = true;
          this.toast('歌词已校准至当前句');
        });
        list.appendChild(row);
      });
    }

    _updateOffsetReadout() {
      const el = document.getElementById('lyricOffsetVal');
      if (el) {
        const sec = (this.offsetMs / 1000).toFixed(1);
        el.textContent = `${this.offsetMs >= 0 ? '+' : ''}${sec}s`;
      }
    }

    _applyLyricPrefs() {
      const ribbon = document.getElementById('lyricRibbon');
      if (ribbon) ribbon.hidden = !this.prefs.showRibbon;

      const toggleBtn = document.getElementById('toggleRibbonBtn');
      if (toggleBtn) toggleBtn.textContent = this.prefs.showRibbon ? '主屏歌词 · 开' : '主屏歌词 · 关';

      const list = document.getElementById('fullLyricsList');
      if (list) list.classList.toggle('large-font', this.prefs.largeFont);

      const fontBtn = document.getElementById('lyricFontToggleBtn');
      if (fontBtn) fontBtn.textContent = this.prefs.largeFont ? '字号 · 大' : '字号 · 标准';
    }

    /* ----------------------------------------------------------------------
       DOM Events
       ---------------------------------------------------------------------- */
    _bindDOM() {
      // 3-Client PC Switcher Cards & Controls
      document.querySelectorAll('.pc-client-card').forEach((card) => {
        card.addEventListener('click', () => {
          const cid = card.dataset.pcClient;
          if (!cid) return;
          const alreadySelected = this.selectedClient === cid;
          this.selectPcClient(cid);
          if (alreadySelected) {
            // Second click on selected card launches it directly
            this.sendKuGouCommand('launch', cid);
          }
        });
      });

      document.getElementById('kgLaunchBtn')?.addEventListener('click', () => this.sendKuGouCommand('launch', this.selectedClient));
      document.getElementById('pcBrowseExeBtn')?.addEventListener('click', () => this.browseClientPath(this.selectedClient));
      document.getElementById('kgPrevBtn')?.addEventListener('click', () => this.sendKuGouCommand('prev'));
      document.getElementById('kgPlayPauseBtn')?.addEventListener('click', () => this.sendKuGouCommand('playpause'));
      document.getElementById('kgNextBtn')?.addEventListener('click', () => this.sendKuGouCommand('next'));

      // Interactive scrubbing on the desktop progress bar: seeks real player via SMTC when supported, plus aligns lyrics!
      const kgTrack = document.getElementById('kgProgressTrack');
      if (kgTrack) {
        let lastTargetMs = 0;
        const applyScrub = (clientX) => {
          if (this.durationMs <= 0) return false;
          const rect = kgTrack.getBoundingClientRect();
          const ratio = Math.max(0, Math.min(1, (clientX - rect.left) / Math.max(1, rect.width)));
          const targetMs = Math.round(ratio * this.durationMs);
          lastTargetMs = targetMs;
          this.anchorPosMs = targetMs;
          this.anchorWallMs = Date.now();
          this.offsetMs = 0;
          this._updateOffsetReadout();
          this._updateKuGouProgressUI(targetMs);
          if (this.lines.length) this._updateLyricDisplay(targetMs);
          return true;
        };
        const finishScrub = async () => {
          if (!this.isScrubbing) return;
          this.isScrubbing = false;
          kgTrack.classList.remove('is-scrubbing');

          if (this.activeSourceMode === 'kugou' && this.bridgeAvailable) {
            const res = await this.sendKuGouCommand('seek', null, { posMs: lastTargetMs }, true);
            if (res && res.ok && res.seeked) {
              this.userManuallyCalibrated = false;
              this.anchorPosMs = lastTargetMs;
              this.anchorWallMs = Date.now();
              this.toast(res.message || `歌曲已跳转至 ${this._fmtMs(lastTargetMs)}`);
            } else {
              this.userManuallyCalibrated = true;
              this.toast((res && res.message) || `当前客户端不支持外部拖进度，已将歌词对齐至 ${this._fmtMs(lastTargetMs)}`);
            }
          } else {
            this.userManuallyCalibrated = true;
            this.toast(`歌词进度已对齐至 ${this._fmtMs(lastTargetMs)}`);
          }
        };

        const onScrubStart = (e) => {
          if (e.type === 'pointerdown' && e.pointerType === 'mouse' && e.button !== 0) return;
          if (this.durationMs <= 0) {
            this.toast('当前歌曲暂无总时长，暂无法拖动进度');
            return;
          }
          if (e.cancelable) e.preventDefault();
          const cx = e.touches && e.touches[0] ? e.touches[0].clientX : e.clientX;
          this.isScrubbing = true;
          kgTrack.classList.add('is-scrubbing');
          if (e.pointerId !== undefined && kgTrack.setPointerCapture) {
            try { kgTrack.setPointerCapture(e.pointerId); } catch (_) {}
          }
          applyScrub(cx);
        };
        const onScrubMove = (e) => {
          if (!this.isScrubbing) return;
          if (e.cancelable) e.preventDefault();
          const cx = e.touches && e.touches[0] ? e.touches[0].clientX : e.clientX;
          applyScrub(cx);
        };
        const onScrubEnd = () => {
          if (this.isScrubbing) finishScrub();
        };

        if (window.PointerEvent) {
          kgTrack.addEventListener('pointerdown', onScrubStart);
          window.addEventListener('pointermove', onScrubMove, { passive: false });
          window.addEventListener('pointerup', onScrubEnd);
          window.addEventListener('pointercancel', onScrubEnd);
        } else {
          kgTrack.addEventListener('mousedown', onScrubStart);
          kgTrack.addEventListener('touchstart', onScrubStart, { passive: false });
          window.addEventListener('mousemove', onScrubMove);
          window.addEventListener('touchmove', onScrubMove, { passive: false });
          window.addEventListener('mouseup', onScrubEnd);
          window.addEventListener('touchend', onScrubEnd);
        }
      }

      // Quick -1s / +1s micro-sync buttons right on the floating lyrics hover bar
      document.getElementById('lyricNudgeBackBtn')?.addEventListener('click', (e) => {
        e.stopPropagation();
        this.offsetMs -= 1000;
        this._updateOffsetReadout();
        this._updateLyricDisplay(this.getCurrentTimeMs());
      });
      document.getElementById('lyricNudgeFwdBtn')?.addEventListener('click', (e) => {
        e.stopPropagation();
        this.offsetMs += 1000;
        this._updateOffsetReadout();
        this._updateLyricDisplay(this.getCurrentTimeMs());
      });

      // Modal transport mirrors
      document.getElementById('lyPrevBtn')?.addEventListener('click', () => this.sendKuGouCommand('prev'));
      document.getElementById('lyPlayBtn')?.addEventListener('click', () => {
        if (this.activeSourceMode === 'preview') {
          if (this.isSyncedPlaying) {
            this.anchorPosMs = this.getCurrentTimeMs() - this.offsetMs;
            this.isSyncedPlaying = false;
          } else {
            this.anchorWallMs = Date.now();
            this.isSyncedPlaying = true;
          }
          this._syncHeaderAndTopMeta();
        } else {
          this.sendKuGouCommand('playpause');
        }
      });
      document.getElementById('lyNextBtn')?.addEventListener('click', () => this.sendKuGouCommand('next'));

      // Open / Close Full Lyrics Theater Modal
      const modal = document.getElementById('lyricsModal');
      const openLyrics = () => {
        if (!modal) return;
        modal.hidden = false;
        this._renderFullLyricsList();
        const scroller = document.getElementById('fullLyricsList');
        const activeRow = scroller?.querySelector('.lyric-line-row.active');
        if (activeRow && scroller) {
          scroller.scrollTop = Math.max(0, activeRow.offsetTop - scroller.clientHeight * 0.42);
        }
      };

      document.getElementById('openLyricsBtn')?.addEventListener('click', openLyrics);
      document.getElementById('lyricExpandBtn')?.addEventListener('click', (e) => {
        e.stopPropagation();
        openLyrics();
      });
      document.getElementById('lyricRibbon')?.addEventListener('dblclick', (e) => {
        if (!e.target.closest('button')) openLyrics();
      });
      document.getElementById('kgOpenLyricsBtn')?.addEventListener('click', openLyrics);
      document.getElementById('closeLyricsModal')?.addEventListener('click', () => {
        if (modal) modal.hidden = true;
      });
      modal?.addEventListener('click', (e) => {
        if (e.target === modal) modal.hidden = true;
      });

      // Manual lyric search (in both KuGou panel & Lyrics modal)
      const bindSearch = (inputId, btnId) => {
        const inp = document.getElementById(inputId);
        const btn = document.getElementById(btnId);
        if (!inp || !btn) return;
        const run = async () => {
          const q = inp.value.trim();
          if (!q) return;
          let artist = '';
          let title = q;
          if (q.includes('-')) {
            const parts = q.split('-');
            artist = parts[0].trim();
            title = parts.slice(1).join('-').trim();
          }
          this.activeSourceMode = 'preview';
          this.anchorPosMs = 0;
          this.anchorWallMs = Date.now();
          this.offsetMs = 0;
          this.isSyncedPlaying = true;
          this.trackTitle = title;
          this.trackArtist = artist;
          this._updateOffsetReadout();
          await this.fetchLyricsForTrack(title, artist, 0);
          this._syncHeaderAndTopMeta();
        };
        btn.addEventListener('click', run);
        inp.addEventListener('keydown', (e) => {
          if (e.key === 'Enter') run();
        });
      };
      bindSearch('kgLyricSearchInput', 'kgLyricSearchBtn');
      bindSearch('modalLyricSearchInput', 'modalLyricSearchBtn');

      // Local .lrc import
      document.getElementById('localLrcInput')?.addEventListener('change', (e) => {
        if (e.target.files && e.target.files[0]) {
          this.importLocalLrcFile(e.target.files[0]);
          e.target.value = '';
        }
      });

      // Offset calibration controls
      document.getElementById('lyricOffsetMinus')?.addEventListener('click', () => {
        this.offsetMs -= 500;
        this._updateOffsetReadout();
      });
      document.getElementById('lyricOffsetReset')?.addEventListener('click', () => {
        this.offsetMs = 0;
        this._updateOffsetReadout();
        this.toast('歌词时间偏移已归零');
      });
      document.getElementById('lyricOffsetPlus')?.addEventListener('click', () => {
        this.offsetMs += 500;
        this._updateOffsetReadout();
      });

      // Ribbon & font toggles
      document.getElementById('toggleRibbonBtn')?.addEventListener('click', () => {
        this.prefs.showRibbon = !this.prefs.showRibbon;
        this._savePrefs();
        this._applyLyricPrefs();
      });
      document.getElementById('lyricFontToggleBtn')?.addEventListener('click', () => {
        this.prefs.largeFont = !this.prefs.largeFont;
        this._savePrefs();
        this._applyLyricPrefs();
      });
    }

    _fmtMs(ms) {
      const s = Math.max(0, Math.floor(ms / 1000));
      const m = Math.floor(s / 60);
      const r = s % 60;
      return `${String(m).padStart(2, '0')}:${String(r).padStart(2, '0')}`;
    }
  }

  global.AtelierKuGouLyrics = AtelierKuGouLyrics;
})(window);
