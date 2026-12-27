/* ==========================================================================
   ATELIER · Dynamic Scenic Backdrop & Realistic Optical Atmosphere Engine v3
   - 7 Curated 100% Real Full-Frame DSLR Landscapes (incl. 2 Real Mt. Fuji Snow Scenes + Real Snowfall Forest Lake)
   - Physically Grounded Optical Weather: Soft Blurred Motion-Streaked Snow Crystals, Coherent Wind Shear,
     Subtle Photographic Rain Streaks, Multi-Temp Stars & Gentle Volumetric Haze (Zero Artificial Polka Dots)
   - True Native DSLR Color Fidelity + Gentle Living Camera Breathing + Subtle Parallax
   ========================================================================== */

(function (global) {
  'use strict';

  const STORAGE_SCENE_KEY = 'atelier_scene_prefs_v4';

  const SCENES = [
    {
      id: 'fuji-snow',
      name: '富士暮雪',
      subtitle: '河口湖黄昏动态实景 · 远山灯火与微雪',
      video: 'assets/scenes/fuji-snow.mp4',
      image: 'assets/scenes/fuji-snow.jpg?v=3',
      position: '50% 42%',
      weather: 'none',
      weatherLabel: '暮雪动图',
      brightTone: false,
    },
    {
      id: 'fuji-pagoda',
      name: '富士晨塔',
      subtitle: '忠灵塔破晓动态实景 · 远眺富士山飞雪',
      video: 'assets/scenes/fuji-pagoda.mp4',
      image: 'assets/scenes/fuji-pagoda.jpg?v=3',
      position: '50% 46%',
      weather: 'none',
      weatherLabel: '飞雪动图',
      brightTone: true,
    },
    {
      id: 'winter-pine',
      name: '林海雪湖',
      subtitle: '针叶林雪湖动态实景 · 真实漫天飞雪',
      video: 'assets/scenes/winter-pine.mp4',
      image: 'assets/scenes/winter-pine.jpg?v=3',
      position: '50% 52%',
      weather: 'none',
      weatherLabel: '飞雪动图',
      brightTone: true,
    },
    {
      id: 'aurora-lake',
      name: '极光静湖',
      subtitle: '冰岛镜湖动态实景 · 极光流转星辉',
      video: 'assets/scenes/aurora-lake.mp4',
      image: 'assets/scenes/aurora-lake.jpg',
      position: '50% 42%',
      weather: 'none',
      weatherLabel: '极光动图',
      brightTone: false,
    },
    {
      id: 'starry-mountain',
      name: '星野雪峰',
      subtitle: '落基山雪峰镜湖动态实景 · 静谧星夜',
      video: 'assets/scenes/starry-mountain.mp4',
      image: 'assets/scenes/starry-mountain.jpg',
      position: '50% 46%',
      weather: 'none',
      weatherLabel: '星夜动图',
      brightTone: false,
    },
    {
      id: 'misty-forest',
      name: '林海落日',
      subtitle: '群山松林夕阳动态实景 · 暮色流光',
      video: 'assets/scenes/misty-forest.mp4',
      image: 'assets/scenes/misty-forest.jpg',
      position: '50% 48%',
      weather: 'none',
      weatherLabel: '落日动图',
      brightTone: false,
    },
    {
      id: 'minimal',
      name: '极简纯色',
      subtitle: '关闭风景背景 · 纯粹建筑光影',
      video: '',
      image: '',
      position: '50% 50%',
      weather: 'none',
      weatherLabel: '静谧',
      brightTone: false,
    },
  ];

  class AtelierSceneEngine {
    constructor(toastFn) {
      this.toast = toastFn || (() => {});
      this.scenes = SCENES;
      this.customMediaUrl = null;
      this.customMediaType = null;
      this.customMediaName = '';

      this.prefs = this._loadPrefs();
      this.activeLayer = 'A';
      this._videoLoadToken = 0;

      this.stageEl = document.getElementById('scenicBackdrop');
      this.layerA = document.getElementById('scenicImgA');
      this.layerB = document.getElementById('scenicImgB');
      this.videoEl = document.getElementById('scenicVideo');
      this.canvas = document.getElementById('weatherCanvas');
      this.ctx = this.canvas ? this.canvas.getContext('2d') : null;

      this.particles = [];
      this.shootingStar = null;
      this.time = 0;
      this.rafId = null;
      this.autoTimer = null;

      this.parallaxTargetX = 0;
      this.parallaxTargetY = 0;
      this.parallaxX = 0;
      this.parallaxY = 0;

      // Pre-render soft photographic optical bokeh sprites (avoids hard digital circles)
      this.snowSprites = this._createOpticalSnowSprites();

      this._bindDOM();
      this._initVideoLifecycle();
      this._initCanvas();
      this._initParallax();
      this._renderGallery();
      this.applyClarity(this.prefs.clarity);
      this.applyMotion(this.prefs.motion, true);
      this.applyScene(this.prefs.sceneId, true);
      this.applyAutoRotate(this.prefs.autoRotate, true);
    }

    _initVideoLifecycle() {
      if (!this.videoEl) return;
      this.videoEl.muted = true;
      this.videoEl.defaultMuted = true;
      this.videoEl.loop = true;
      this.videoEl.playsInline = true;
      this.videoEl.setAttribute('playsinline', '');
      this.videoEl.setAttribute('webkit-playsinline', '');

      // Pause background video when tablet/window goes hidden to save battery; resume cleanly on return
      document.addEventListener('visibilitychange', () => {
        if (!this.videoEl || !this.videoEl.src) return;
        if (document.hidden) {
          this.videoEl.pause();
        } else if (this.prefs.motion && this.videoEl.classList.contains('visible')) {
          this.videoEl.play().catch(() => {});
        }
      });

      // Fallback autoplay kick on first user gesture (for strict mobile browsers)
      const kickPlay = () => {
        if (this.videoEl && this.videoEl.src && this.prefs.motion && this.videoEl.paused) {
          this.videoEl.play().catch(() => {});
        }
      };
      window.addEventListener('pointerdown', kickPlay, { passive: true });
      window.addEventListener('touchstart', kickPlay, { passive: true });
    }

    _mountSceneVideo(videoSrc, posterSrc, position) {
      if (!this.videoEl) return;
      const token = ++this._videoLoadToken;

      if (!videoSrc || !this.prefs.motion) {
        this.videoEl.pause();
        this.videoEl.classList.remove('visible');
        return;
      }

      const reveal = () => {
        if (token !== this._videoLoadToken) return;
        this.videoEl.classList.add('visible');
      };

      this.videoEl.classList.remove('visible');
      this.videoEl.muted = true;
      this.videoEl.defaultMuted = true;
      this.videoEl.autoplay = true;
      this.videoEl.loop = true;
      this.videoEl.playsInline = true;
      this.videoEl.style.objectPosition = position || '50% 50%';
      if (posterSrc) this.videoEl.poster = posterSrc;

      this.videoEl.onplaying = reveal;
      this.videoEl.onloadeddata = () => {
        if (token !== this._videoLoadToken) return;
        this.videoEl.play().then(reveal).catch(() => {});
      };
      this.videoEl.oncanplay = () => {
        if (token !== this._videoLoadToken) return;
        this.videoEl.play().then(reveal).catch(() => {});
      };

      // Avoid double-loading if exact same video is already loading or playing
      const currentAttr = this.videoEl.getAttribute('data-scene-src') || '';
      if (currentAttr === videoSrc && !this.videoEl.error) {
        if (this.videoEl.readyState >= 2) reveal();
        this.videoEl.play().then(reveal).catch(() => {});
        return;
      }

      this.videoEl.setAttribute('data-scene-src', videoSrc);
      this.videoEl.src = videoSrc;
      this.videoEl.load();
      this.videoEl.play().then(reveal).catch(() => {});
    }

    _createOpticalSnowSprites() {
      const makeSprite = (size, innerStop, midAlpha, stretchY = 1.0) => {
        const c = document.createElement('canvas');
        c.width = size;
        c.height = Math.round(size * stretchY);
        const g = c.getContext('2d');
        const cx = c.width / 2;
        const cy = c.height / 2;
        g.save();
        g.translate(cx, cy);
        g.scale(1, stretchY);
        const r = size / 2;
        const grad = g.createRadialGradient(0, 0, 0, 0, 0, r);
        grad.addColorStop(0, `rgba(244, 247, 252, ${innerStop})`);
        grad.addColorStop(0.42, `rgba(232, 238, 248, ${midAlpha})`);
        grad.addColorStop(1, 'rgba(220, 230, 245, 0)');
        g.fillStyle = grad;
        g.beginPath();
        g.arc(0, 0, r, 0, Math.PI * 2);
        g.fill();
        g.restore();
        return c;
      };
      return {
        far: makeSprite(10, 0.55, 0.22, 1.15),      // delicate distant crystal
        mid: makeSprite(18, 0.62, 0.24, 1.38),      // natural shutter motion-streaked flake
        near: makeSprite(44, 0.22, 0.08, 1.15),     // soft out-of-focus foreground lens bokeh
      };
    }

    _loadPrefs() {
      try {
        const raw = localStorage.getItem(STORAGE_SCENE_KEY);
        if (raw) {
          const p = JSON.parse(raw);
          return {
            sceneId: p.sceneId || 'fuji-snow',
            clarity: typeof p.clarity === 'number' ? p.clarity : 82,
            motion: typeof p.motion === 'boolean' ? p.motion : true,
            autoRotate: Boolean(p.autoRotate),
          };
        }
      } catch (_) {}
      return { sceneId: 'fuji-snow', clarity: 82, motion: true, autoRotate: false };
    }

    _savePrefs() {
      try {
        localStorage.setItem(STORAGE_SCENE_KEY, JSON.stringify(this.prefs));
      } catch (_) {}
    }

    applyScene(sceneId, silent = false) {
      const scene = this.scenes.find((s) => s.id === sceneId) || this.scenes[0];
      this.prefs.sceneId = scene.id;
      this._savePrefs();

      const hasScene = Boolean(scene.image || scene.video);
      document.body.classList.toggle('has-scenic', hasScene);
      document.body.classList.toggle('scenic-bright', Boolean(scene.brightTone));

      if (hasScene && scene.image) {
        // Show exact matching first-frame poster immediately (0ms instant paint, zero black flash!)
        const nextLayer = this.activeLayer === 'A' ? this.layerB : this.layerA;
        const prevLayer = this.activeLayer === 'A' ? this.layerA : this.layerB;

        nextLayer.style.backgroundImage = `url("${scene.image}")`;
        nextLayer.style.backgroundPosition = scene.position || '50% 50%';
        nextLayer.classList.remove('kb-active');
        void nextLayer.offsetWidth;
        if (this.prefs.motion && !scene.video) nextLayer.classList.add('kb-active');

        nextLayer.classList.add('visible');
        prevLayer.classList.remove('visible');
        this.activeLayer = this.activeLayer === 'A' ? 'B' : 'A';
      } else {
        this.layerA.classList.remove('visible');
        this.layerB.classList.remove('visible');
      }

      // Mount and crossfade live MP4 wallpaper smoothly on top of its matching poster
      this._mountSceneVideo(scene.video || '', scene.image || '', scene.position || '50% 50%');

      this._rebuildParticles(scene.weather);
      this._updateSceneHeaderLabel(scene.name);
      this._renderGallery();

      if (!silent) {
        this.toast(`动态风景已切换：${scene.name} · ${scene.weatherLabel}`);
      }
    }

    cycleNextScene(skipMinimal = false) {
      const list = skipMinimal ? this.scenes.filter((s) => s.image) : this.scenes;
      const idx = list.findIndex((s) => s.id === this.prefs.sceneId);
      const next = list[(idx + 1) % list.length];
      this.applyScene(next.id);
    }

    applyCustomMedia(file) {
      if (!file) return;
      if (this.customMediaUrl) URL.revokeObjectURL(this.customMediaUrl);
      const url = URL.createObjectURL(file);
      const isVideo = file.type.startsWith('video/') || /\.(mp4|webm|mov)$/i.test(file.name);

      this.customMediaUrl = url;
      this.customMediaType = isVideo ? 'video' : 'image';
      this.customMediaName = file.name.replace(/\.[^/.]+$/, '').slice(0, 12) || '自定义风景';
      this.prefs.sceneId = 'custom';
      document.body.classList.add('has-scenic');
      document.body.classList.remove('scenic-bright');

      if (isVideo && this.videoEl) {
        this.layerA.classList.remove('visible');
        this.layerB.classList.remove('visible');
        this.videoEl.src = url;
        this.videoEl.classList.add('visible');
        this.videoEl.play().catch(() => {});
        this._rebuildParticles('none');
      } else {
        if (this.videoEl) {
          this.videoEl.pause();
          this.videoEl.classList.remove('visible');
        }
        const nextLayer = this.activeLayer === 'A' ? this.layerB : this.layerA;
        const prevLayer = this.activeLayer === 'A' ? this.layerA : this.layerB;
        nextLayer.style.backgroundImage = `url("${url}")`;
        nextLayer.style.backgroundPosition = '50% 50%';
        nextLayer.classList.toggle('kb-active', this.prefs.motion);
        nextLayer.classList.add('visible');
        prevLayer.classList.remove('visible');
        this.activeLayer = this.activeLayer === 'A' ? 'B' : 'A';
        this._rebuildParticles('none');
      }

      this._updateSceneHeaderLabel(this.customMediaName);
      this._renderGallery();
      this.toast(`已应用自定义动态风景：${this.customMediaName}`);
    }

    applyClarity(val) {
      const clarity = Math.max(15, Math.min(95, Number(val)));
      this.prefs.clarity = clarity;
      this._savePrefs();

      // Natural minimal scrim so real photography stays faithful and un-muddied
      const scrimOpacity = (0.56 - (clarity / 100) * 0.46).toFixed(3);
      const glassAlpha = (0.68 - (clarity / 100) * 0.42).toFixed(3);
      document.documentElement.style.setProperty('--scenic-scrim', scrimOpacity);
      document.documentElement.style.setProperty('--scenic-glass-alpha', glassAlpha);

      const slider = document.getElementById('scenicClaritySlider');
      const readout = document.getElementById('scenicClarityVal');
      if (slider) slider.value = String(clarity);
      if (readout) readout.textContent = `${clarity}%`;
    }

    applyMotion(enabled, isBoot = false) {
      this.prefs.motion = Boolean(enabled);
      this._savePrefs();

      const curScene = this.scenes.find((s) => s.id === this.prefs.sceneId);
      document.body.classList.toggle('scenic-motion-off', !this.prefs.motion);
      if (!isBoot) {
        if (this.prefs.motion) {
          if (curScene && curScene.video) {
            this._mountSceneVideo(curScene.video, curScene.image, curScene.position);
          } else if (this.prefs.sceneId === 'custom' && this.customMediaType === 'video' && this.videoEl) {
            this.videoEl.classList.add('visible');
            this.videoEl.play().catch(() => {});
          } else {
            if (this.layerA.classList.contains('visible')) this.layerA.classList.add('kb-active');
            if (this.layerB.classList.contains('visible')) this.layerB.classList.add('kb-active');
          }
        } else {
          if (this.videoEl) {
            this.videoEl.pause();
            if (curScene && curScene.image) {
              this.videoEl.classList.remove('visible');
            }
          }
          this.layerA.classList.remove('kb-active');
          this.layerB.classList.remove('kb-active');
          document.documentElement.style.setProperty('--px', '0px');
          document.documentElement.style.setProperty('--py', '0px');
        }
      }

      const btn = document.getElementById('toggleMotionBtn');
      if (btn) {
        btn.classList.toggle('active', this.prefs.motion);
        btn.textContent = this.prefs.motion ? '动态特效 · 开' : '动态特效 · 关';
      }
    }

    applyAutoRotate(enabled, silent = false) {
      this.prefs.autoRotate = Boolean(enabled);
      this._savePrefs();
      if (this.autoTimer) {
        clearInterval(this.autoTimer);
        this.autoTimer = null;
      }
      if (this.prefs.autoRotate) {
        this.autoTimer = setInterval(() => this.cycleNextScene(true), 10 * 60 * 1000);
      }
      const btn = document.getElementById('toggleAutoRotateBtn');
      if (btn) {
        btn.classList.toggle('active', this.prefs.autoRotate);
        btn.textContent = this.prefs.autoRotate ? '自动轮播 · 开' : '自动轮播 · 关';
      }
      if (!silent) {
        this.toast(this.prefs.autoRotate ? '已开启风景自动轮播（每 10 分钟柔光切换）' : '已关闭风景自动轮播');
      }
    }

    _updateSceneHeaderLabel(name) {
      const el = document.getElementById('currentSceneLabel');
      if (el) el.textContent = name;
      const mini = document.getElementById('handleSceneMini');
      if (mini) mini.textContent = name;
    }

    _initParallax() {
      window.addEventListener('mousemove', (e) => {
        if (!this.prefs.motion) return;
        const nx = (e.clientX / (window.innerWidth || 1) - 0.5) * 2;
        const ny = (e.clientY / (window.innerHeight || 1) - 0.5) * 2;
        this.parallaxTargetX = -nx * 7;
        this.parallaxTargetY = -ny * 4.5;
      }, { passive: true });
    }

    _bindDOM() {
      const openBtn = document.getElementById('scenicDrawerBtn');
      const popover = document.getElementById('scenicPopover');
      const closeBtn = document.getElementById('closeScenicPopover');

      if (openBtn && popover) {
        openBtn.addEventListener('click', (e) => {
          e.stopPropagation();
          const willOpen = popover.hidden;
          popover.hidden = !willOpen;
          openBtn.classList.toggle('active', willOpen);
        });

        document.addEventListener('click', (e) => {
          if (!popover.hidden && !popover.contains(e.target) && !openBtn.contains(e.target)) {
            popover.hidden = true;
            openBtn.classList.remove('active');
          }
        });
      }

      closeBtn?.addEventListener('click', () => {
        if (popover) popover.hidden = true;
        openBtn?.classList.remove('active');
      });

      document.getElementById('nextSceneQuickBtn')?.addEventListener('click', () => this.cycleNextScene());
      document.getElementById('bottomSceneNextBtn')?.addEventListener('click', () => this.cycleNextScene());
      document.getElementById('scenicClaritySlider')?.addEventListener('input', (e) => this.applyClarity(e.target.value));
      document.getElementById('toggleMotionBtn')?.addEventListener('click', () => this.applyMotion(!this.prefs.motion));
      document.getElementById('toggleAutoRotateBtn')?.addEventListener('click', () => this.applyAutoRotate(!this.prefs.autoRotate));

      document.getElementById('customScenicInput')?.addEventListener('change', (e) => {
        if (e.target.files && e.target.files[0]) {
          this.applyCustomMedia(e.target.files[0]);
          e.target.value = '';
        }
      });
    }

    _renderGallery() {
      const grid = document.getElementById('scenicGalleryGrid');
      if (!grid) return;
      grid.innerHTML = '';

      this.scenes.forEach((sc) => {
        const card = document.createElement('button');
        card.className = 'scene-thumb-card' + (this.prefs.sceneId === sc.id ? ' active' : '');
        card.title = sc.subtitle;
        card.innerHTML = `
          <div class="scene-thumb-visual ${sc.image ? '' : 'is-minimal'}" ${sc.image ? `style="background-image:url('${sc.image}');background-position:${sc.position || 'center'}"` : ''}>
            <span class="scene-weather-pill">${sc.weatherLabel}</span>
          </div>
          <div class="scene-thumb-name">${sc.name}</div>
        `;
        card.addEventListener('click', () => this.applyScene(sc.id));
        grid.appendChild(card);
      });
    }

    /* ----------------------------------------------------------------------
       Realistic Optical 60fps Atmosphere Renderer
       ---------------------------------------------------------------------- */
    _initCanvas() {
      if (!this.canvas || !this.ctx) return;
      const isTabletOrTouch = Boolean(window.AtelierAndroid) || /Android|iPad|Mobile/i.test(navigator.userAgent);
      const resize = () => {
        const maxDpr = isTabletOrTouch ? 1.5 : 2;
        const dpr = Math.min(window.devicePixelRatio || 1, maxDpr);
        const vw = window.innerWidth;
        const vh = (window.visualViewport && window.visualViewport.height) || window.innerHeight;
        this.canvas.width = Math.floor(vw * dpr);
        this.canvas.height = Math.floor(vh * dpr);
        this.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      };
      resize();
      window.addEventListener('resize', resize, { passive: true });
      if (window.visualViewport) window.visualViewport.addEventListener('resize', resize, { passive: true });

      const loop = () => {
        this.rafId = requestAnimationFrame(loop);
        if (document.hidden) return;
        if (this.prefs.motion) {
          this.parallaxX += (this.parallaxTargetX - this.parallaxX) * 0.04;
          this.parallaxY += (this.parallaxTargetY - this.parallaxY) * 0.04;
          document.documentElement.style.setProperty('--px', `${this.parallaxX.toFixed(2)}px`);
          document.documentElement.style.setProperty('--py', `${this.parallaxY.toFixed(2)}px`);
        }
        this._drawWeather();
      };
      loop();
    }

    _rebuildParticles(weatherType) {
      this.currentWeather = weatherType || 'none';
      this.particles = [];
      this.shootingStar = null;

      const w = window.innerWidth || 1360;
      const h = window.innerHeight || 840;

      if (weatherType === 'softSnow' || weatherType === 'realSnow') {
        // Physically authentic sparse depth-of-field snow (battery-friendly particle cap on tablets)
        const mobileFactor = (Boolean(window.AtelierAndroid) || /Android|Mobile/i.test(navigator.userAgent)) ? 0.68 : 1;
        const count = Math.round((weatherType === 'realSnow' ? 115 : 64) * mobileFactor);
        for (let i = 0; i < count; i++) {
          const z = Math.random(); // 0=distant mist snow, 0.5..0.9=mid camera plane, >0.92=near blurred lens bokeh
          let tier = 'far';
          let size = 3.2 + Math.random() * 2.8;
          let vy = 0.25 + Math.random() * 0.35;
          let alpha = 0.16 + Math.random() * 0.16;

          if (z > 0.91) {
            tier = 'near';
            size = 14 + Math.random() * 14;
            vy = 1.05 + Math.random() * 0.65;
            alpha = 0.14 + Math.random() * 0.14;
          } else if (z > 0.45) {
            tier = 'mid';
            size = 5.5 + Math.random() * 4.5;
            vy = 0.55 + Math.random() * 0.55;
            alpha = 0.22 + Math.random() * 0.20;
          }

          this.particles.push({
            x: Math.random() * w,
            y: Math.random() * h,
            tier,
            size,
            vy,
            vx: -0.25 - z * 0.45 + (Math.random() - 0.5) * 0.2,
            phase: Math.random() * Math.PI * 2,
            alpha,
            z,
          });
        }
      } else if (weatherType === 'rain') {
        for (let i = 0; i < 95; i++) {
          const z = Math.random();
          this.particles.push({
            x: Math.random() * w,
            y: Math.random() * h,
            len: 10 + z * 22,
            vy: 7.5 + z * 8,
            vx: -1.3 - z * 1.1,
            alpha: 0.06 + z * 0.15,
          });
        }
      } else if (weatherType === 'lightMist') {
        for (let i = 0; i < 16; i++) {
          this.particles.push({
            x: Math.random() * w,
            y: h * 0.42 + Math.random() * h * 0.45,
            r: 120 + Math.random() * 220,
            vx: 0.10 + Math.random() * 0.22,
            alpha: 0.022 + Math.random() * 0.03,
          });
        }
      } else if (weatherType === 'stars' || weatherType === 'aurora') {
        const count = weatherType === 'stars' ? 70 : 48;
        const palette = ['248, 242, 228', '214, 232, 255', '246, 224, 186'];
        for (let i = 0; i < count; i++) {
          this.particles.push({
            x: Math.random() * w,
            y: Math.random() * h * 0.62,
            r: 0.5 + Math.random() * 1.1,
            phase: Math.random() * Math.PI * 2,
            alpha: 0.14 + Math.random() * 0.42,
            rgb: palette[i % palette.length],
          });
        }
      } else if (weatherType === 'sunmotes') {
        for (let i = 0; i < 36; i++) {
          this.particles.push({
            x: Math.random() * w,
            y: Math.random() * h,
            r: 1.4 + Math.random() * 3.0,
            vy: -0.10 - Math.random() * 0.18,
            vx: (Math.random() - 0.45) * 0.2,
            phase: Math.random() * Math.PI * 2,
            alpha: 0.10 + Math.random() * 0.24,
          });
        }
      }
    }

    _drawWeather() {
      if (!this.ctx) return;
      const w = window.innerWidth;
      const h = window.innerHeight;
      const ctx = this.ctx;
      ctx.clearRect(0, 0, w, h);

      if (!this.prefs.motion || this.currentWeather === 'none') return;
      this.time += 0.016;

      if (this.currentWeather === 'softSnow' || this.currentWeather === 'realSnow') {
        // Coherent wind gust wave across screen so nearby flakes sway organically together
        const globalWind = Math.sin(this.time * 0.28) * 0.36 + Math.cos(this.time * 0.13) * 0.18;
        for (const p of this.particles) {
          const localTurbulence = Math.sin(p.y * 0.0045 + this.time * 0.75 + p.phase) * (0.18 + p.z * 0.28);
          const dx = p.vx + globalWind * (0.4 + p.z * 0.8) + localTurbulence;
          const dy = p.vy;
          p.x += dx;
          p.y += dy;

          if (p.y > h + 24) { p.y = -24; p.x = Math.random() * (w + 120); }
          if (p.x < -30) p.x = w + 24;
          if (p.x > w + 30) p.x = -24;

          const sprite = this.snowSprites[p.tier];
          const tilt = Math.atan2(dx, dy) * 0.45; // align motion blur along real fall vector
          ctx.save();
          ctx.globalAlpha = p.alpha;
          ctx.translate(p.x, p.y);
          ctx.rotate(-tilt);
          const drawH = p.size * (sprite.height / sprite.width);
          ctx.drawImage(sprite, -p.size / 2, -drawH / 2, p.size, drawH);
          ctx.restore();
        }
        ctx.globalAlpha = 1;
      } else if (this.currentWeather === 'rain') {
        ctx.lineWidth = 0.9;
        ctx.lineCap = 'round';
        for (const p of this.particles) {
          p.x += p.vx;
          p.y += p.vy;
          if (p.y > h + 26 || p.x < -26) {
            p.y = -24 - Math.random() * 80;
            p.x = Math.random() * (w + 180);
          }
          ctx.beginPath();
          ctx.moveTo(p.x, p.y);
          ctx.lineTo(p.x + p.vx * 1.4, p.y + p.len);
          ctx.strokeStyle = `rgba(224, 232, 244, ${p.alpha})`;
          ctx.stroke();
        }
      } else if (this.currentWeather === 'lightMist') {
        for (const p of this.particles) {
          p.x += p.vx;
          if (p.x - p.r > w) p.x = -p.r;
          const g = ctx.createRadialGradient(p.x, p.y, 0, p.x, p.y, p.r);
          g.addColorStop(0, `rgba(236, 240, 248, ${p.alpha})`);
          g.addColorStop(1, 'rgba(236, 240, 248, 0)');
          ctx.fillStyle = g;
          ctx.beginPath();
          ctx.arc(p.x, p.y, p.r, 0, Math.PI * 2);
          ctx.fill();
        }
      } else if (this.currentWeather === 'aurora' || this.currentWeather === 'stars') {
        if (this.currentWeather === 'aurora') {
          ctx.save();
          const grad = ctx.createLinearGradient(0, 0, w, h * 0.48);
          const shift = Math.sin(this.time * 0.3) * 0.07;
          grad.addColorStop(0, 'rgba(92, 214, 174, 0)');
          grad.addColorStop(0.35 + shift, 'rgba(116, 224, 186, 0.055)');
          grad.addColorStop(0.65 + shift, 'rgba(182, 168, 222, 0.045)');
          grad.addColorStop(1, 'rgba(92, 214, 174, 0)');
          ctx.fillStyle = grad;
          ctx.beginPath();
          ctx.moveTo(0, h * 0.36);
          for (let x = 0; x <= w; x += 60) {
            const y = h * 0.22 + Math.sin(x * 0.004 + this.time * 0.48) * 38;
            ctx.lineTo(x, y);
          }
          ctx.lineTo(w, 0);
          ctx.lineTo(0, 0);
          ctx.closePath();
          ctx.fill();
          ctx.restore();
        }

        for (const p of this.particles) {
          const tw = 0.45 + 0.55 * Math.sin(this.time * 1.8 + p.phase);
          ctx.beginPath();
          ctx.arc(p.x, p.y, p.r, 0, Math.PI * 2);
          ctx.fillStyle = `rgba(${p.rgb}, ${(p.alpha * tw).toFixed(3)})`;
          ctx.fill();
        }

        if (!this.shootingStar && Math.random() < 0.003) {
          this.shootingStar = {
            x: w * (0.28 + Math.random() * 0.6),
            y: h * (0.04 + Math.random() * 0.22),
            vx: -8.0,
            vy: 3.1,
            life: 1.0,
          };
        }
        if (this.shootingStar) {
          const s = this.shootingStar;
          const tail = ctx.createLinearGradient(s.x, s.y, s.x - s.vx * 11, s.y - s.vy * 11);
          tail.addColorStop(0, `rgba(252, 240, 210, ${(s.life * 0.65).toFixed(3)})`);
          tail.addColorStop(1, 'rgba(252, 240, 210, 0)');
          ctx.beginPath();
          ctx.moveTo(s.x, s.y);
          ctx.lineTo(s.x - s.vx * 11, s.y - s.vy * 11);
          ctx.strokeStyle = tail;
          ctx.lineWidth = 1.3;
          ctx.stroke();
          s.x += s.vx;
          s.y += s.vy;
          s.life -= 0.024;
          if (s.life <= 0) this.shootingStar = null;
        }
      } else if (this.currentWeather === 'sunmotes') {
        for (const p of this.particles) {
          p.y += p.vy;
          p.x += p.vx + Math.sin(this.time * 0.65 + p.phase) * 0.18;
          if (p.y < -12) { p.y = h + 12; p.x = Math.random() * w; }
          const glow = 0.5 + 0.5 * Math.sin(this.time * 1.4 + p.phase);
          const g = ctx.createRadialGradient(p.x, p.y, 0, p.x, p.y, p.r);
          g.addColorStop(0, `rgba(255, 224, 168, ${(p.alpha * glow).toFixed(3)})`);
          g.addColorStop(1, 'rgba(255, 224, 168, 0)');
          ctx.fillStyle = g;
          ctx.beginPath();
          ctx.arc(p.x, p.y, p.r, 0, Math.PI * 2);
          ctx.fill();
        }
      }
    }
  }

  global.AtelierSceneEngine = AtelierSceneEngine;
})(window);
