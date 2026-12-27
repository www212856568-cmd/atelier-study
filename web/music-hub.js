/* ==========================================================================
   ATELIER · Music Hub & Multi-Platform Bridge
   - Unified Deck Queue: Built-in Studio Synth + Local Files + Direct Streams
   - Smart Platform Parser: NetEase Cloud Music, Spotify, Bilibili, YouTube, Apple Music
   - Multi-Track Ambient Soundscape Presets
   ========================================================================== */

(function (global) {
  'use strict';

  const STORAGE_STATIONS_KEY = 'atelier_saved_stations_v1';
  const STORAGE_STREAMS_KEY = 'atelier_saved_streams_v1';

  const BUILTIN_TRACKS = [
    {
      id: 'synth-rhodes',
      title: 'Midnight Rhodes · 午夜电钢',
      artist: '内置高保真合成器 · Lo-Fi 爵士和弦',
      kind: 'synth',
      tag: 'STUDIO',
    },
    {
      id: 'synth-kyoto',
      title: 'Kyoto Rain · 京都铃雨',
      artist: '内置高保真合成器 · 五声律空灵钟琴',
      kind: 'synth',
      tag: 'STUDIO',
    },
    {
      id: 'synth-nordic',
      title: 'Nordic Drone · 极光深空',
      artist: '内置高保真合成器 · 模拟合成长音',
      kind: 'synth',
      tag: 'STUDIO',
    },
    {
      id: 'synth-gamma',
      title: '40Hz Gamma Flow · 深度心流',
      artist: '内置高保真合成器 · 双耳节拍专注频率',
      kind: 'synth',
      tag: '40HZ',
    },
  ];

  const DEFAULT_STATIONS = [
    {
      id: 'st-lofi-yt',
      title: 'Lofi Girl · 学习电台',
      provider: 'YouTube',
      url: 'https://www.youtube.com/watch?v=jfKfPfyJRdk',
    },
    {
      id: 'st-netease-study',
      title: '网易云 · 专注纯音乐歌单',
      provider: '网易云音乐',
      url: 'https://music.163.com/#/playlist?id=2829883282',
    },
    {
      id: 'st-spotify-deep',
      title: 'Spotify · Deep Focus',
      provider: 'Spotify',
      url: 'https://open.spotify.com/playlist/37i9dQZF1DWZeKCadgRdKQ',
    },
  ];

  const AMBIENT_RECIPES = {
    rainStudy: { rain: 55, fire: 18, vinyl: 22, cafe: 0, wind: 15, brown: 12 },
    fireplace: { rain: 20, fire: 68, vinyl: 28, cafe: 0, wind: 0, brown: 10 },
    cafe: { rain: 18, fire: 0, vinyl: 16, cafe: 58, wind: 0, brown: 12 },
    forest: { rain: 12, fire: 0, vinyl: 0, cafe: 0, wind: 62, brown: 18 },
    clear: { rain: 0, fire: 0, vinyl: 0, cafe: 0, wind: 0, brown: 0 },
  };

  class AtelierMusicHub {
    constructor(audioEngine, toastFn) {
      this.engine = audioEngine;
      this.toast = toastFn || (() => {});
      this.audioEl = document.getElementById('nativeAudioEl');

      this.queue = [...BUILTIN_TRACKS];
      this.currentIndex = 0;
      this.isPlaying = false;
      this.shuffle = false;
      this.loop = true;
      this.rates = [0.75, 1.0, 1.25, 1.5];
      this.rateIdx = 1;

      this.savedStations = this._loadStations();
      this.activeStationId = null;

      this._loadSavedStreams();
      this._bindDOM();
      this._renderPlaylist();
      this._renderStations();
      this._updateTrackMeta();
    }

    /* ----------------------------------------------------------------------
       Smart External Platform URL Parser
       ---------------------------------------------------------------------- */
    parsePlatformInput(rawInput) {
      const text = (rawInput || '').trim();
      if (!text) return null;

      // 0. Raw iframe snippet extraction
      if (text.includes('<iframe')) {
        const srcMatch = text.match(/src=["']([^"']+)["']/i);
        if (srcMatch && /^https?:\/\//i.test(srcMatch[1])) {
          return {
            provider: '自定义嵌入',
            embedUrl: srcMatch[1],
            externalUrl: srcMatch[1],
            height: 170,
          };
        }
      }

      // Extract first URL if pasted with Chinese share text (e.g. NetEase / Bilibili share copy)
      const urlMatch = text.match(/https?:\/\/[^\s"'<>]+/i);
      const urlStr = urlMatch ? urlMatch[0] : text;

      // 1. Direct audio file stream (.mp3 / .m4a / .ogg / .wav / .flac / .aac)
      if (/\.(mp3|m4a|ogg|wav|flac|aac)(\?.*)?$/i.test(urlStr)) {
        return {
          provider: 'DIRECT_AUDIO',
          streamUrl: urlStr,
        };
      }

      // 2. NetEase Cloud Music (网易云音乐)
      if (/music\.163\.com/i.test(urlStr)) {
        const songMatch = urlStr.match(/song\?id=(\d+)/i);
        const playlistMatch = urlStr.match(/playlist\?id=(\d+)/i);
        const albumMatch = urlStr.match(/album\?id=(\d+)/i);
        const djMatch = urlStr.match(/program\?id=(\d+)/i);
        if (songMatch) {
          return {
            provider: '网易云音乐',
            embedUrl: `https://music.163.com/outchain/player?type=2&id=${songMatch[1]}&auto=0&height=66`,
            externalUrl: `https://music.163.com/#/song?id=${songMatch[1]}`,
            height: 92,
          };
        }
        if (playlistMatch) {
          return {
            provider: '网易云音乐',
            embedUrl: `https://music.163.com/outchain/player?type=0&id=${playlistMatch[1]}&auto=0&height=210`,
            externalUrl: `https://music.163.com/#/playlist?id=${playlistMatch[1]}`,
            height: 228,
          };
        }
        if (albumMatch) {
          return {
            provider: '网易云音乐',
            embedUrl: `https://music.163.com/outchain/player?type=1&id=${albumMatch[1]}&auto=0&height=210`,
            externalUrl: `https://music.163.com/#/album?id=${albumMatch[1]}`,
            height: 228,
          };
        }
        if (djMatch) {
          return {
            provider: '网易云电台',
            embedUrl: `https://music.163.com/outchain/player?type=3&id=${djMatch[1]}&auto=0&height=66`,
            externalUrl: urlStr,
            height: 92,
          };
        }
      }

      // 3. Spotify
      const spMatch = urlStr.match(/open\.spotify\.com\/(?:intl-[a-z-]+\/)?(track|album|playlist|episode|show)\/([a-zA-Z0-9]+)/i);
      if (spMatch) {
        const [, kind, id] = spMatch;
        return {
          provider: 'Spotify',
          embedUrl: `https://open.spotify.com/embed/${kind}/${id}?utm_source=generator&theme=0`,
          externalUrl: `https://open.spotify.com/${kind}/${id}`,
          height: kind === 'track' ? 152 : 210,
        };
      }

      // 4. Bilibili (B站 BV 号或完整链接)
      const bvMatch = text.match(/(BV[0-9A-Za-z]{10})/);
      if (bvMatch) {
        const bvid = bvMatch[1];
        return {
          provider: 'Bilibili',
          embedUrl: `https://player.bilibili.com/player.html?bvid=${bvid}&page=1&high_quality=1&danmaku=0&autoplay=0`,
          externalUrl: `https://www.bilibili.com/video/${bvid}`,
          height: 215,
        };
      }

      // 5. YouTube / YouTube Music
      const ytIdMatch =
        urlStr.match(/(?:youtube\.com\/watch\?.*v=|youtu\.be\/|youtube\.com\/live\/|youtube\.com\/embed\/|music\.youtube\.com\/watch\?.*v=)([a-zA-Z0-9_-]{11})/i);
      if (ytIdMatch) {
        return {
          provider: 'YouTube',
          embedUrl: `https://www.youtube.com/embed/${ytIdMatch[1]}?rel=0&modestbranding=1`,
          externalUrl: `https://www.youtube.com/watch?v=${ytIdMatch[1]}`,
          height: 215,
        };
      }
      const ytListMatch = urlStr.match(/(?:youtube\.com|music\.youtube\.com)\/playlist\?.*list=([a-zA-Z0-9_-]+)/i);
      if (ytListMatch) {
        return {
          provider: 'YouTube',
          embedUrl: `https://www.youtube.com/embed/videoseries?list=${ytListMatch[1]}`,
          externalUrl: urlStr,
          height: 215,
        };
      }

      // 6. Apple Music
      if (/music\.apple\.com/i.test(urlStr)) {
        const embedUrl = urlStr.replace('music.apple.com', 'embed.music.apple.com');
        return {
          provider: 'Apple Music',
          embedUrl,
          externalUrl: urlStr,
          height: 175,
        };
      }

      // 7. Generic HTTPS iframe fallback
      if (/^https?:\/\//i.test(urlStr)) {
        return {
          provider: '自定义网页音源',
          embedUrl: urlStr,
          externalUrl: urlStr,
          height: 200,
        };
      }

      return null;
    }

    /* ----------------------------------------------------------------------
       Deck Playback Control
       ---------------------------------------------------------------------- */
    playCurrent() {
      const track = this.queue[this.currentIndex];
      if (!track) return;

      this.engine.ensureContext();
      this.isPlaying = true;

      if (track.kind === 'synth') {
        this.audioEl.pause();
        this.engine.usingExternalNoCorsStream = false;
        this.engine.startSynthTrack(track.id);
      } else {
        this.engine.stopSynthTrack();
        const isBlob = track.url.startsWith('blob:');
        if (isBlob) {
          this.audioEl.crossOrigin = 'anonymous';
          this.engine.connectLocalAudioElement();
          this.engine.usingExternalNoCorsStream = false;
        } else {
          // For arbitrary remote radio streams, avoid CORS silence if mediaSource wasn't bound
          if (!this.engine.mediaSourceConnected) {
            this.audioEl.removeAttribute('crossorigin');
            this.engine.usingExternalNoCorsStream = true;
          }
        }
        if (this.audioEl.src !== track.url) {
          this.audioEl.src = track.url;
        }
        this.audioEl.playbackRate = this.rates[this.rateIdx];
        this.audioEl.play().catch(() => {
          this.isPlaying = false;
          this._syncPlayStateUI();
          this.toast('音频加载受限，请检查链接或切换为本地音频 / 内置合成器');
        });
      }

      this._syncPlayStateUI();
      this._updateTrackMeta();
      this._renderPlaylist();
      if (typeof this.onTrackChange === 'function') {
        this.onTrackChange(track);
      }
    }

    pauseMusic() {
      this.isPlaying = false;
      this.engine.stopSynthTrack();
      this.audioEl.pause();
      this._syncPlayStateUI();
    }

    togglePlayPause() {
      if (this.isPlaying) {
        this.pauseMusic();
      } else {
        this.playCurrent();
      }
    }

    selectTrack(index, autoPlay = true) {
      if (index < 0 || index >= this.queue.length) return;
      this.currentIndex = index;
      this._updateTrackMeta();
      this._renderPlaylist();
      if (autoPlay) {
        this.playCurrent();
      }
    }

    nextTrack() {
      if (!this.queue.length) return;
      if (this.shuffle && this.queue.length > 1) {
        let next = this.currentIndex;
        while (next === this.currentIndex) {
          next = Math.floor(Math.random() * this.queue.length);
        }
        this.selectTrack(next, true);
      } else {
        this.selectTrack((this.currentIndex + 1) % this.queue.length, true);
      }
    }

    prevTrack() {
      if (!this.queue.length) return;
      const prev = (this.currentIndex - 1 + this.queue.length) % this.queue.length;
      this.selectTrack(prev, true);
    }

    importLocalFiles(fileList) {
      const files = Array.from(fileList || []).filter((f) => f.type.startsWith('audio/') || /\.(mp3|flac|wav|ogg|m4a|aac|opus)$/i.test(f.name));
      if (!files.length) {
        this.toast('请选择音频文件（MP3 / FLAC / WAV / M4A / OGG）');
        return;
      }

      const firstNewIdx = this.queue.length;
      files.forEach((file) => {
        const cleanName = file.name.replace(/\.[^/.]+$/, '');
        const parts = cleanName.split(' - ');
        const title = parts.length > 1 ? parts.slice(1).join(' - ') : cleanName;
        const artist = parts.length > 1 ? parts[0] : '本地高清音频';
        const ext = (file.name.split('.').pop() || 'AUDIO').toUpperCase();

        this.queue.push({
          id: 'local-' + Date.now() + '-' + Math.random().toString(36).slice(2, 6),
          title,
          artist,
          kind: 'local',
          url: URL.createObjectURL(file),
          tag: ext,
        });
      });

      this._renderPlaylist();
      this.selectTrack(firstNewIdx, true);
      this.toast(`已导入 ${files.length} 首本地音乐`);
    }

    addStreamUrl(url, customTitle) {
      const trimmed = (url || '').trim();
      if (!/^https?:\/\//i.test(trimmed)) {
        this.toast('请输入以 http:// 或 https:// 开头的音频直链');
        return;
      }
      const fallbackName = decodeURIComponent(trimmed.split('/').pop().split('?')[0] || '网络音频流').replace(/\.[^/.]+$/, '');
      const track = {
        id: 'stream-' + Date.now(),
        title: customTitle || fallbackName || '在线音乐流',
        artist: '直链网络音频',
        kind: 'stream',
        url: trimmed,
        tag: 'STREAM',
      };
      this.queue.push(track);
      this._persistStreams();
      this._renderPlaylist();
      this.selectTrack(this.queue.length - 1, true);
      this.toast('已接入音频直链');
    }

    /* ----------------------------------------------------------------------
       Platform Embed Mounting
       ---------------------------------------------------------------------- */
    connectPlatform(rawUrl, customTitle, stationId = null) {
      const parsed = this.parsePlatformInput(rawUrl);
      if (!parsed) {
        this.toast('未能识别链接，请粘贴网易云 / Spotify / B站 / YouTube / 音频直链');
        return;
      }

      if (parsed.provider === 'DIRECT_AUDIO') {
        // Auto-switch to Deck tab and play direct audio stream
        this._switchMusicTab('deck');
        this.addStreamUrl(parsed.streamUrl, customTitle);
        return;
      }

      // Pause internal deck so platform audio doesn't clash (ambient mixer stays layered!)
      if (this.isPlaying) {
        this.pauseMusic();
      }

      this.activeStationId = stationId;
      const toolbar = document.getElementById('embedToolbar');
      const providerTag = document.getElementById('embedProviderTag');
      const titleEl = document.getElementById('embedTitleText');
      const extLink = document.getElementById('embedExternalLink');
      const wrap = document.getElementById('embedFrameWrap');

      toolbar.hidden = false;
      providerTag.textContent = parsed.provider;
      titleEl.textContent = customTitle || `${parsed.provider} 音源已接入`;
      extLink.href = parsed.externalUrl;

      wrap.innerHTML = '';
      const iframe = document.createElement('iframe');
      iframe.src = parsed.embedUrl;
      iframe.height = String(parsed.height || 180);
      iframe.allow = 'autoplay; clipboard-write; encrypted-media; fullscreen; picture-in-picture';
      iframe.loading = 'lazy';
      iframe.referrerPolicy = 'strict-origin-when-cross-origin';
      wrap.appendChild(iframe);

      // Update top visualizer metadata to reflect connected platform
      document.getElementById('nowPlayingTitle').textContent = customTitle || `${parsed.provider} 在线播放`;
      document.getElementById('nowPlayingSub').textContent = `外接平台播放器 · 可叠加白噪音混音`;
      document.getElementById('zenTrackLabel').textContent = customTitle || `${parsed.provider} 音乐`;
      this._updateAudioBadge();
      this._renderStations();
      this.toast(`已接入 ${parsed.provider} 播放器`);
    }

    clearEmbed() {
      this.activeStationId = null;
      document.getElementById('embedToolbar').hidden = true;
      document.getElementById('embedFrameWrap').innerHTML = `
        <div class="embed-placeholder">
          <svg width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.3" opacity="0.6">
            <path d="M9 18V5l12-2v13" />
            <circle cx="6" cy="18" r="3" />
            <circle cx="18" cy="16" r="3" />
          </svg>
          <p>粘贴网易云、Spotify、B站、YouTube 或 Apple Music 链接</p>
          <small>也可点击上方快捷音源一键加载；同时可叠加「白噪音混音」层</small>
        </div>`;
      this._updateTrackMeta();
      this._renderStations();
    }

    /* ----------------------------------------------------------------------
       DOM Binding & UI Rendering
       ---------------------------------------------------------------------- */
    _bindDOM() {
      // Music panel tab switching
      document.querySelectorAll('.music-tab').forEach((btn) => {
        btn.addEventListener('click', () => this._switchMusicTab(btn.dataset.musicTab));
      });

      // Deck transport buttons
      document.getElementById('musicPlayBtn').addEventListener('click', () => this.togglePlayPause());
      document.getElementById('zenPlayPauseMusic').addEventListener('click', () => this.togglePlayPause());
      document.getElementById('nextTrackBtn').addEventListener('click', () => this.nextTrack());
      document.getElementById('prevTrackBtn').addEventListener('click', () => this.prevTrack());

      const shuffleBtn = document.getElementById('shuffleBtn');
      shuffleBtn.addEventListener('click', () => {
        this.shuffle = !this.shuffle;
        shuffleBtn.classList.toggle('active', this.shuffle);
      });

      const loopBtn = document.getElementById('loopBtn');
      loopBtn.addEventListener('click', () => {
        this.loop = !this.loop;
        loopBtn.classList.toggle('active', this.loop);
      });

      const rateBtn = document.getElementById('playbackRateBtn');
      rateBtn.addEventListener('click', () => {
        this.rateIdx = (this.rateIdx + 1) % this.rates.length;
        const rate = this.rates[this.rateIdx];
        rateBtn.textContent = rate.toFixed(rate % 1 === 0 ? 1 : 2) + 'x';
        this.audioEl.playbackRate = rate;
      });

      // Volume slider
      const volSlider = document.getElementById('musicVolumeSlider');
      volSlider.addEventListener('input', (e) => this.engine.setMusicVolume(e.target.value));

      // Seek bar for native audio (guarded against timeupdate fighting user drag)
      const seekBar = document.getElementById('audioSeekBar');
      let deckSeeking = false;
      const applyDeckSeek = () => {
        if (this.audioEl.duration && isFinite(this.audioEl.duration)) {
          const t = (Number(seekBar.value) / 100) * this.audioEl.duration;
          this.audioEl.currentTime = t;
          document.getElementById('audioCurrentTime').textContent = this._fmtTime(t);
        }
      };
      seekBar.addEventListener('mousedown', () => { deckSeeking = true; });
      seekBar.addEventListener('touchstart', () => { deckSeeking = true; }, { passive: true });
      seekBar.addEventListener('input', applyDeckSeek);
      seekBar.addEventListener('change', () => { applyDeckSeek(); deckSeeking = false; });
      window.addEventListener('mouseup', () => { deckSeeking = false; });
      window.addEventListener('touchend', () => { deckSeeking = false; });

      this.audioEl.addEventListener('timeupdate', () => {
        if (deckSeeking) return;
        const curEl = document.getElementById('audioCurrentTime');
        const durEl = document.getElementById('audioDuration');
        if (this.audioEl.duration && isFinite(this.audioEl.duration)) {
          curEl.textContent = this._fmtTime(this.audioEl.currentTime);
          durEl.textContent = this._fmtTime(this.audioEl.duration);
          seekBar.value = String((this.audioEl.currentTime / this.audioEl.duration) * 100);
        }
      });

      this.audioEl.addEventListener('ended', () => {
        if (this.loop) this.nextTrack();
        else {
          this.isPlaying = false;
          this._syncPlayStateUI();
        }
      });

      // Local audio file input & drag-and-drop
      const fileInput = document.getElementById('localAudioInput');
      fileInput.addEventListener('change', (e) => {
        this.importLocalFiles(e.target.files);
        e.target.value = '';
      });

      const dropZone = document.getElementById('audioDropZone');
      ['dragenter', 'dragover'].forEach((ev) => {
        dropZone.addEventListener(ev, (e) => {
          e.preventDefault();
          dropZone.classList.add('drag-over');
        });
      });
      ['dragleave', 'drop'].forEach((ev) => {
        dropZone.addEventListener(ev, (e) => {
          e.preventDefault();
          dropZone.classList.remove('drag-over');
        });
      });
      dropZone.addEventListener('drop', (e) => {
        if (e.dataTransfer && e.dataTransfer.files.length) {
          this.importLocalFiles(e.dataTransfer.files);
        }
      });

      // Direct stream URL input
      const streamInput = document.getElementById('streamUrlInput');
      const addStream = () => {
        if (!streamInput.value.trim()) return;
        this.addStreamUrl(streamInput.value.trim());
        streamInput.value = '';
      };
      document.getElementById('addStreamBtn').addEventListener('click', addStream);
      streamInput.addEventListener('keydown', (e) => {
        if (e.key === 'Enter') addStream();
      });

      // Platform connect & save
      const pUrl = document.getElementById('platformUrlInput');
      const pTitle = document.getElementById('platformTitleInput');
      document.getElementById('connectPlatformBtn').addEventListener('click', () => {
        this.connectPlatform(pUrl.value, pTitle.value.trim());
      });
      pUrl.addEventListener('keydown', (e) => {
        if (e.key === 'Enter') this.connectPlatform(pUrl.value, pTitle.value.trim());
      });

      document.getElementById('savePlatformBtn').addEventListener('click', () => {
        const raw = pUrl.value.trim();
        const parsed = this.parsePlatformInput(raw);
        if (!parsed) {
          this.toast('请先粘贴有效的音乐平台链接');
          return;
        }
        const name = pTitle.value.trim() || `${parsed.provider} 收藏`;
        const station = {
          id: 'st-' + Date.now(),
          title: name,
          provider: parsed.provider,
          url: raw,
        };
        this.savedStations.unshift(station);
        this._persistStations();
        this._renderStations();
        this.connectPlatform(station.url, station.title, station.id);
        pUrl.value = '';
        pTitle.value = '';
      });

      document.getElementById('embedClearBtn').addEventListener('click', () => this.clearEmbed());

      // Ambient soundscape sliders
      document.querySelectorAll('.ambient-slider').forEach((slider) => {
        slider.addEventListener('input', (e) => {
          const key = e.target.dataset.ambientKey;
          const val = Number(e.target.value);
          this._applyAmbientSliderUI(key, val);
          this.engine.setAmbientLevel(key, val);
          this._updateAudioBadge();
        });
      });

      // Ambient preset recipes
      document.querySelectorAll('.recipe-chip').forEach((chip) => {
        chip.addEventListener('click', () => {
          const recipe = AMBIENT_RECIPES[chip.dataset.recipe];
          if (!recipe) return;
          Object.entries(recipe).forEach(([k, v]) => {
            const slider = document.querySelector(`.ambient-slider[data-ambient-key="${k}"]`);
            if (slider) slider.value = String(v);
            this._applyAmbientSliderUI(k, v);
            this.engine.setAmbientLevel(k, v);
          });
          this._updateAudioBadge();
          this.toast(chip.dataset.recipe === 'clear' ? '已关闭全部白噪音通道' : `已切换氛围声景：${chip.textContent}`);
        });
      });
    }

    _switchMusicTab(tabKey) {
      document.querySelectorAll('.music-tab').forEach((b) => {
        b.classList.toggle('active', b.dataset.musicTab === tabKey);
      });
      document.querySelectorAll('.music-pane').forEach((p) => {
        p.classList.toggle('active', p.id === `pane-${tabKey}`);
      });
    }

    _applyAmbientSliderUI(key, val) {
      const card = document.querySelector(`.ambient-channel[data-channel="${key}"]`);
      if (!card) return;
      card.classList.toggle('active', val > 0);
      const readout = card.querySelector('.ch-val');
      if (readout) readout.textContent = `${val}%`;
    }

    _syncPlayStateUI() {
      const pauseSvg = '<rect x="6" y="4" width="4" height="16" rx="1" /><rect x="14" y="4" width="4" height="16" rx="1" />';
      const playSvg = '<polygon points="7 4 20 12 7 20 7 4" />';

      document.getElementById('musicPlayIcon').innerHTML = this.isPlaying ? pauseSvg : playSvg;
      document.getElementById('zenMusicIcon').innerHTML = this.isPlaying ? pauseSvg : playSvg;
      document.getElementById('vinylDisc').classList.toggle('spinning', this.isPlaying);
      document.getElementById('zenEqBars').classList.toggle('playing', this.isPlaying);
      document.getElementById('rightHandleEq')?.classList.toggle('playing', this.isPlaying);
      this._updateAudioBadge();
    }

    _updateAudioBadge() {
      const badge = document.getElementById('audioEngineState');
      const amb = this.engine.hasActiveAmbient();
      if (this.isPlaying && amb) {
        badge.textContent = 'MUSIC + AMBIENT';
        badge.classList.add('live');
      } else if (this.isPlaying) {
        badge.textContent = 'PLAYING';
        badge.classList.add('live');
      } else if (this.activeStationId || !document.getElementById('embedToolbar').hidden) {
        badge.textContent = amb ? 'EMBED + AMBIENT' : 'EMBED READY';
        badge.classList.add('live');
      } else if (amb) {
        badge.textContent = 'AMBIENT LIVE';
        badge.classList.add('live');
      } else {
        badge.textContent = 'STANDBY';
        badge.classList.remove('live');
      }
    }

    _updateTrackMeta() {
      const track = this.queue[this.currentIndex];
      if (!track) return;
      document.getElementById('nowPlayingTitle').textContent = track.title;
      document.getElementById('nowPlayingSub').textContent = track.artist;
      document.getElementById('zenTrackLabel').textContent = track.title;
      const cap = document.getElementById('stageTrackCaption');
      if (cap) cap.textContent = track.title;

      const seekBar = document.getElementById('audioSeekBar');
      const curEl = document.getElementById('audioCurrentTime');
      const durEl = document.getElementById('audioDuration');

      if (track.kind === 'synth') {
        seekBar.disabled = true;
        seekBar.value = '100';
        curEl.textContent = 'LIVE';
        durEl.textContent = '∞ SYNTH';
      } else {
        seekBar.disabled = false;
        curEl.textContent = '00:00';
        durEl.textContent = track.kind === 'stream' ? 'STREAM' : '--:--';
      }
    }

    _renderPlaylist() {
      const container = document.getElementById('playlistContainer');
      container.innerHTML = '';

      this.queue.forEach((track, idx) => {
        const row = document.createElement('div');
        row.className = 'track-row' + (idx === this.currentIndex ? ' active' : '');
        row.innerHTML = `
          <div class="track-row-left">
            <span class="track-idx">${idx === this.currentIndex && this.isPlaying ? '▶' : String(idx + 1).padStart(2, '0')}</span>
            <div class="track-name-col">
              <div class="track-name-main"></div>
            </div>
          </div>
          <div class="track-row-right">
            <span class="track-tag">${track.tag}</span>
            ${track.kind !== 'synth' ? '<button class="track-del-btn" title="移除">✕</button>' : ''}
          </div>
        `;
        row.querySelector('.track-name-main').textContent = track.title;

        row.addEventListener('click', (e) => {
          if (e.target.closest('.track-del-btn')) return;
          if (idx === this.currentIndex) {
            this.togglePlayPause();
          } else {
            this.selectTrack(idx, true);
          }
        });

        const delBtn = row.querySelector('.track-del-btn');
        if (delBtn) {
          delBtn.addEventListener('click', (e) => {
            e.stopPropagation();
            if (track.kind === 'local' && track.url.startsWith('blob:')) {
              URL.revokeObjectURL(track.url);
            }
            this.queue.splice(idx, 1);
            if (this.currentIndex >= this.queue.length) this.currentIndex = 0;
            this._persistStreams();
            this._renderPlaylist();
            this._updateTrackMeta();
          });
        }

        container.appendChild(row);
      });
    }

    _renderStations() {
      const list = document.getElementById('savedStationsList');
      list.innerHTML = '';

      this.savedStations.forEach((st) => {
        const chip = document.createElement('button');
        chip.className = 'station-chip' + (this.activeStationId === st.id ? ' active' : '');
        chip.innerHTML = `<span class="chip-label"></span><span class="chip-del" title="删除收藏">×</span>`;
        chip.querySelector('.chip-label').textContent = st.title;

        chip.addEventListener('click', (e) => {
          if (e.target.classList.contains('chip-del')) {
            e.stopPropagation();
            this.savedStations = this.savedStations.filter((x) => x.id !== st.id);
            this._persistStations();
            this._renderStations();
            return;
          }
          this.connectPlatform(st.url, st.title, st.id);
        });
        list.appendChild(chip);
      });
    }

    _loadStations() {
      try {
        const raw = localStorage.getItem(STORAGE_STATIONS_KEY);
        if (raw) {
          const parsed = JSON.parse(raw);
          if (Array.isArray(parsed) && parsed.length) return parsed;
        }
      } catch (_) {}
      return [...DEFAULT_STATIONS];
    }

    _persistStations() {
      try {
        localStorage.setItem(STORAGE_STATIONS_KEY, JSON.stringify(this.savedStations));
      } catch (_) {}
    }

    _loadSavedStreams() {
      try {
        const raw = localStorage.getItem(STORAGE_STREAMS_KEY);
        if (raw) {
          const list = JSON.parse(raw);
          if (Array.isArray(list)) {
            list.forEach((t) => this.queue.push(t));
          }
        }
      } catch (_) {}
    }

    _persistStreams() {
      try {
        const streams = this.queue.filter((t) => t.kind === 'stream');
        localStorage.setItem(STORAGE_STREAMS_KEY, JSON.stringify(streams));
      } catch (_) {}
    }

    _fmtTime(sec) {
      const s = Math.max(0, Math.floor(sec));
      const m = Math.floor(s / 60);
      const r = s % 60;
      return `${String(m).padStart(2, '0')}:${String(r).padStart(2, '0')}`;
    }
  }

  global.AtelierMusicHub = AtelierMusicHub;
})(window);
