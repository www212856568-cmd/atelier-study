/* ==========================================================================
   ATELIER · Built-in Software Update Center Frontend Controller
   - Supports Online Manifest (latest.json), GitHub Releases (github:owner/repo),
     LAN/Local folder manifest, and Offline Local .zip Package Import
   - Silent Startup Auto-Check with Topbar Glow Dot Notification
   - Real-Time Download / SHA-256 Verification / Extraction Progress & Auto-Restart
   ========================================================================== */

(function (global) {
  'use strict';

  class AtelierUpdater {
    constructor(toastFn) {
      this.toast = toastFn || (() => {});
      this.androidBridge = window.AtelierAndroid || null;
      this.bridgeAvailable = Boolean(this.androidBridge) || (window.location.protocol.startsWith('http') && !/appassets\.androidplatform\.net/i.test(window.location.hostname));
      this.currentVersion = '2.4.0';
      this.latestInfo = null;
      this.progressTimer = null;

      this._bindDOM();
      window.__openUpdateCenter = () => this.openModal(true);

      if (this.androidBridge) {
        this._initFromAndroid();
      } else if (this.bridgeAvailable) {
        this._initFromServer();
      }
    }

    _initFromAndroid() {
      try {
        const ver = (this.androidBridge.getAppVersion && this.androidBridge.getAppVersion()) || '2.4.0';
        this.currentVersion = ver;
        this._setVersionLabels(ver);
        const urlInput = document.getElementById('updateFeedUrlInput');
        if (urlInput && !urlInput.value) {
          urlInput.value = localStorage.getItem('atelier_android_feed_v1') || 'github:www212856568-cmd/atelier-study';
        }
        const impBtn = document.getElementById('importLocalZipBtn');
        if (impBtn) impBtn.hidden = true;
      } catch (_) {}
    }

    _compareSemVer(a, b) {
      const parse = (s) => String(s || '').replace(/^v/i, '').replace(/[^0-9.].*$/, '').split('.').map((n) => parseInt(n, 10) || 0);
      const va = parse(a), vb = parse(b);
      for (let i = 0; i < 3; i++) {
        if ((va[i] || 0) !== (vb[i] || 0)) return (va[i] || 0) > (vb[i] || 0) ? 1 : -1;
      }
      return 0;
    }

    async _initFromServer() {
      try {
        const res = await fetch('/api/update/info', { cache: 'no-store' });
        if (!res.ok) return;
        const data = await res.json();
        if (!data.ok) return;

        this.currentVersion = data.currentVersion || '2.4.0';
        this._setVersionLabels(this.currentVersion);

        const urlInput = document.getElementById('updateFeedUrlInput');
        if (urlInput) urlInput.value = data.feedUrl || '';

        const autoChk = document.getElementById('updateAutoCheckBox');
        if (autoChk) autoChk.checked = Boolean(data.autoCheck);

        if (data.justUpdatedVersion) {
          setTimeout(() => {
            this.toast(`ATELIER 研习室已成功升级至 v${data.justUpdatedVersion}`);
          }, 900);
        }

        // Gentle silent auto-check 5s after startup if a feed URL is configured
        if (data.autoCheck && data.feedUrl) {
          setTimeout(() => this.checkForUpdates(true), 5000);
        }
      } catch (_) {}
    }

    _setVersionLabels(ver) {
      const topLbl = document.getElementById('topVersionLabel');
      if (topLbl) topLbl.textContent = `v${ver}`;
      const modalVer = document.getElementById('updateCurrentVer');
      if (modalVer) modalVer.textContent = `v${ver}`;
    }

    openModal(triggerCheck = false) {
      const modal = document.getElementById('updateModal');
      if (!modal) return;
      modal.hidden = false;
      if (triggerCheck) {
        const feed = document.getElementById('updateFeedUrlInput')?.value.trim();
        if (feed) this.checkForUpdates(false);
      }
    }

    closeModal() {
      const modal = document.getElementById('updateModal');
      if (modal) modal.hidden = true;
    }

    async saveConfig() {
      const feedUrl = document.getElementById('updateFeedUrlInput')?.value.trim() || '';
      const autoCheck = Boolean(document.getElementById('updateAutoCheckBox')?.checked);
      try {
        const res = await fetch('/api/update/config', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ feedUrl, autoCheck }),
        });
        const data = await res.json();
        if (data.message) this.toast(data.message);
      } catch (_) {
        this.toast('保存更新配置失败');
      }
    }

    async checkForUpdates(silent = false) {
      if (!this.bridgeAvailable) {
        if (!silent) this.toast('请在独立桌面软件中使用内置更新功能');
        return;
      }

      const feedInput = document.getElementById('updateFeedUrlInput');
      const feedUrl = feedInput ? feedInput.value.trim() : '';
      const statusEl = document.getElementById('updateStatusText');
      const checkBtn = document.getElementById('checkUpdateBtn');

      if (!silent) {
        if (statusEl) statusEl.textContent = '正在连接更新源检查新版本…';
        if (checkBtn) checkBtn.disabled = true;
      }

      try {
        if (this.androidBridge) {
          const repoFeed = feedUrl || 'github:www212856568-cmd/atelier-study';
          localStorage.setItem('atelier_android_feed_v1', repoFeed);
          const m = repoFeed.match(/(?:github:|https?:\/\/github\.com\/)([A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+)/i);
          if (!m) throw new Error('安卓端更新源请使用 github:用户名/仓库 格式');
          const ghRes = await fetch(`https://api.github.com/repos/${m[1]}/releases/latest`, { cache: 'no-store' });
          if (!ghRes.ok) throw new Error(`HTTP ${ghRes.status}`);
          const gh = await ghRes.json();
          const latestVer = String(gh.tag_name || '').replace(/^v/i, '');
          const apkAsset = (gh.assets || []).find((a) => /\.apk$/i.test(a.name || ''));
          const hasUpd = this._compareSemVer(latestVer, this.currentVersion) > 0;
          const dot = document.getElementById('updateBadgeDot');
          const card = document.getElementById('updateAvailableCard');
          if (hasUpd) {
            this.latestInfo = {
              latestVersion: latestVer,
              releaseDate: String(gh.published_at || '').slice(0, 10),
              notes: gh.body || '包含安卓平板适配优化与稳定性提升。',
              downloadUrl: (apkAsset && apkAsset.browser_download_url) || gh.html_url,
              isAndroidApk: true,
            };
            if (dot) dot.hidden = false;
            if (statusEl) statusEl.textContent = `发现安卓新版 v${latestVer}`;
            if (card) {
              card.hidden = false;
              document.getElementById('updateNewVerBadge').textContent = `v${latestVer}`;
              document.getElementById('updateReleaseDate').textContent = this.latestInfo.releaseDate;
              document.getElementById('updateReleaseNotes').textContent = this.latestInfo.notes;
              const dlBtn = document.getElementById('downloadUpdateBtn');
              if (dlBtn) { dlBtn.hidden = false; dlBtn.textContent = '下载新版 APK 安装'; }
              document.getElementById('applyUpdateBtn').hidden = true;
            }
          } else {
            if (dot) dot.hidden = true;
            if (card) card.hidden = true;
            if (statusEl) statusEl.textContent = `当前 v${this.currentVersion} 已是最新安卓版本`;
            if (!silent) this.toast('当前已是最新安卓版本');
          }
          return;
        }

        // Persist feed URL cleanly when user explicitly clicks check
        if (!silent && feedUrl) {
          await fetch('/api/update/config', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              feedUrl,
              autoCheck: Boolean(document.getElementById('updateAutoCheckBox')?.checked),
            }),
          });
        }

        const qs = feedUrl ? `?feedUrl=${encodeURIComponent(feedUrl)}` : '';
        const res = await fetch(`/api/update/check${qs}`, { cache: 'no-store' });
        const data = await res.json();

        if (data.currentVersion) this._setVersionLabels(data.currentVersion);

        const dot = document.getElementById('updateBadgeDot');
        const card = document.getElementById('updateAvailableCard');

        if (data.ok && data.hasUpdate) {
          this.latestInfo = data;
          if (dot) dot.hidden = false;
          if (statusEl) statusEl.textContent = `发现新版本 v${data.latestVersion}`;
          if (card) {
            card.hidden = false;
            document.getElementById('updateNewVerBadge').textContent = `v${data.latestVersion}`;
            document.getElementById('updateReleaseDate').textContent = data.releaseDate || '';
            document.getElementById('updateReleaseNotes').textContent = data.notes || '包含界面优化与稳定性提升。';
            document.getElementById('downloadUpdateBtn').hidden = false;
            document.getElementById('applyUpdateBtn').hidden = true;
          }
          if (silent) {
            this.toast(`发现 ATELIER 研习室新版本 v${data.latestVersion}，可在顶栏「更新」一键升级`);
          }
        } else if (data.ok) {
          this.latestInfo = null;
          if (dot) dot.hidden = true;
          if (card) card.hidden = true;
          if (statusEl) statusEl.textContent = data.message || `当前 v${this.currentVersion} 已是最新版本`;
          if (!silent) this.toast(data.message || '当前已是最新版本');
        } else {
          if (statusEl) statusEl.textContent = data.message || '未配置更新源';
          if (!silent && data.message) this.toast(data.message);
        }
      } catch (_) {
        if (statusEl) statusEl.textContent = '检查更新失败，请检查网络连接或更新源地址';
        if (!silent) this.toast('检查更新失败，请检查网络或更新源');
      } finally {
        if (checkBtn) checkBtn.disabled = false;
      }
    }

    async startDownload() {
      if (!this.latestInfo || !this.latestInfo.downloadUrl) {
        this.toast('当前版本清单未提供有效的更新包下载链接');
        return;
      }

      if (this.latestInfo.isAndroidApk && this.androidBridge && typeof this.androidBridge.openExternalUrl === 'function') {
        this.androidBridge.openExternalUrl(this.latestInfo.downloadUrl);
        this.toast('正在打开浏览器下载新版 APK 安装包…');
        return;
      }

      const dlBtn = document.getElementById('downloadUpdateBtn');
      const progBox = document.getElementById('updateProgressBox');
      if (dlBtn) dlBtn.disabled = true;
      if (progBox) progBox.hidden = false;

      try {
        const res = await fetch('/api/update/download', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            downloadUrl: this.latestInfo.downloadUrl,
            sha256: this.latestInfo.sha256 || '',
            version: this.latestInfo.latestVersion || '',
          }),
        });
        const data = await res.json();
        if (!data.ok) {
          this.toast(data.message || '无法启动下载');
          if (dlBtn) dlBtn.disabled = false;
          return;
        }
        this._startProgressPoll();
      } catch (_) {
        this.toast('下载请求失败');
        if (dlBtn) dlBtn.disabled = false;
      }
    }

    _startProgressPoll() {
      if (this.progressTimer) clearInterval(this.progressTimer);
      this.progressTimer = setInterval(async () => {
        try {
          const res = await fetch('/api/update/progress', { cache: 'no-store' });
          const st = await res.json();
          this._renderProgress(st);
          if (st.stage === 'ready' || st.stage === 'error') {
            clearInterval(this.progressTimer);
            this.progressTimer = null;
          }
        } catch (_) {}
      }, 300);
    }

    _renderProgress(st) {
      const progBox = document.getElementById('updateProgressBox');
      const fill = document.getElementById('updateProgressFill');
      const text = document.getElementById('updateProgressText');
      const dlBtn = document.getElementById('downloadUpdateBtn');
      const applyBtn = document.getElementById('applyUpdateBtn');
      const card = document.getElementById('updateAvailableCard');

      if (progBox) progBox.hidden = false;
      if (fill) fill.style.width = `${Math.max(0, Math.min(100, st.percent || 0))}%`;

      if (st.stage === 'downloading') {
        const mb = st.downloadedBytes ? (st.downloadedBytes / 1048576).toFixed(2) : '0.00';
        const tot = st.totalBytes > 0 ? ` / ${(st.totalBytes / 1048576).toFixed(2)} MB` : '';
        if (text) text.textContent = `${st.message} ${st.percent || 0}% (${mb}${tot})`;
      } else if (st.stage === 'verifying' || st.stage === 'extracting') {
        if (text) text.textContent = st.message;
      } else if (st.stage === 'ready') {
        if (text) text.textContent = st.message || '更新包已就绪，点击下方按钮立即升级重启';
        if (card) card.hidden = false;
        if (dlBtn) { dlBtn.hidden = true; dlBtn.disabled = false; }
        if (applyBtn) applyBtn.hidden = false;
        this.toast('更新包准备就绪，随时可一键安装重启');
      } else if (st.stage === 'error') {
        if (text) text.textContent = st.message || '更新过程出错';
        if (dlBtn) dlBtn.disabled = false;
        this.toast(st.message || '更新失败');
      }
    }

    async importLocalZip() {
      try {
        const res = await fetch('/api/update/import-local', { method: 'POST' });
        const data = await res.json();
        if (data.cancelled) return;
        if (data.ok && data.state) {
          const card = document.getElementById('updateAvailableCard');
          if (card) {
            card.hidden = false;
            document.getElementById('updateNewVerBadge').textContent = data.state.targetVersion ? `v${data.state.targetVersion}` : '本地更新包';
            document.getElementById('updateReleaseDate').textContent = '离线更新';
            document.getElementById('updateReleaseNotes').textContent = '已校验本地更新压缩包结构完整，升级时将自动保留你的专注任务、笔记、统计与软件配置。';
          }
          this._renderProgress(data.state);
        } else if (data.message) {
          this.toast(data.message);
        }
      } catch (_) {
        this.toast('本地更新包导入失败');
      }
    }

    async applyAndRestart() {
      const btn = document.getElementById('applyUpdateBtn');
      if (btn) {
        btn.disabled = true;
        btn.textContent = '正在重启升级…';
      }
      try {
        const res = await fetch('/api/update/apply', { method: 'POST' });
        const data = await res.json();
        if (data.message) this.toast(data.message);
        if (!data.ok && btn) {
          btn.disabled = false;
          btn.textContent = '立即安装并重启';
        }
      } catch (_) {
        this.toast('启动安装失败');
        if (btn) {
          btn.disabled = false;
          btn.textContent = '立即安装并重启';
        }
      }
    }

    _bindDOM() {
      document.getElementById('updateModalBtn')?.addEventListener('click', () => this.openModal(false));
      document.getElementById('closeUpdateModal')?.addEventListener('click', () => this.closeModal());
      document.getElementById('updateModal')?.addEventListener('click', (e) => {
        if (e.target.id === 'updateModal') this.closeModal();
      });

      document.getElementById('saveUpdateConfigBtn')?.addEventListener('click', () => this.saveConfig());
      document.getElementById('updateAutoCheckBox')?.addEventListener('change', () => this.saveConfig());
      document.getElementById('checkUpdateBtn')?.addEventListener('click', () => this.checkForUpdates(false));
      document.getElementById('importLocalZipBtn')?.addEventListener('click', () => this.importLocalZip());
      document.getElementById('downloadUpdateBtn')?.addEventListener('click', () => this.startDownload());
      document.getElementById('applyUpdateBtn')?.addEventListener('click', () => this.applyAndRestart());
    }
  }

  global.AtelierUpdater = AtelierUpdater;
})(window);
