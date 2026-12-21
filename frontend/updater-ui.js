// ============================================================================
// Portable Single-File Auto-Updater UI (v3.12.0+)
// Supports GitHub Releases (`owner/repo` or URL) and static `latest.json`
// ============================================================================
const updaterStorageKey = 'xiyue_updater_v1';
const updaterDefaultCfg = {
  feedUrl: 'happy-fool/buzhunshi-reader',
  mirrorPrefix: '',
  autoCheckOnStartup: true
};

function loadUpdaterConfig() {
  try {
    const raw = JSON.parse(localStorage.getItem(updaterStorageKey) || '{}');
    const merged = { ...updaterDefaultCfg, ...(raw && typeof raw === 'object' ? raw : {}) };
    if (!String(merged.feedUrl || '').trim()) merged.feedUrl = updaterDefaultCfg.feedUrl;
    return merged;
  } catch {
    return { ...updaterDefaultCfg };
  }
}

const updaterConfig = _(loadUpdaterConfig());
const updaterAppVersion = _('');
const updaterChecking = _(false);
const updaterDownloading = _(false);
const updaterProgress = _({ stage: '', downloaded: 0, total: 0, percent: 0 });
const updaterResult = _(null);
const updaterError = _('');
let updaterListenerReady = false;

C('updater_get_version').then(vStr => { if (vStr) updaterAppVersion.value = String(vStr); }).catch(() => {});

function renderAboutUpdateBox() {
  const ver = updaterAppVersion.value || '3.13.0';
  const res = updaterResult.value;
  const err = updaterError.value;
  const checking = updaterChecking.value;
  const isDl = updaterDownloading.value;
  const prog = updaterProgress.value;
  const hasFeed = !!(updaterConfig.value.feedUrl || '').trim();

  let statusNode;
  if (err) {
    statusNode = c('p', { style: 'margin:6px 0 0;font-size:12px;color:#c93b3b' }, err);
  } else if (res) {
    statusNode = c('div', { style: 'margin-top:8px;font-size:12.5px;line-height:1.55' }, [
      c('div', { style: 'display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap' }, [
        c('strong', null, res.hasUpdate ? `🎉 发现新版本 v${res.latestVersion}` : `✅ 当前 v${res.currentVersion} 已是最新版本`),
        res.hasUpdate && res.downloadUrl ? c('button', {
          type: 'button',
          class: 'about-keys',
          disabled: isDl,
          style: 'margin:0;padding:5px 11px;font-size:12px;font-weight:600',
          onClick: () => runUpdaterApply()
        }, isDl ? (prog.stage === 'applying' ? '正在替换重启…' : `下载中 ${Math.round(prog.percent || 0)}%`) : '立即下载并重启更新') : null
      ]),
      isDl ? c('div', { style: 'margin-top:6px;height:5px;border-radius:999px;background:rgba(128,128,128,.2);overflow:hidden' }, [
        c('div', { style: `height:100%;width:${Math.min(100, Math.round(prog.percent || 0))}%;background:var(--reader-accent,#3370ff);transition:width .15s ease` })
      ]) : null,
      res.hasUpdate && res.notes ? c('pre', { style: 'margin:6px 0 0;padding:8px 10px;border-radius:7px;background:rgba(128,128,128,.08);font:12px/1.55 inherit;white-space:pre-wrap;max-height:120px;overflow:auto' }, res.notes) : null
    ]);
  } else {
    statusNode = c('p', { style: 'margin:6px 0 0;font-size:12px;opacity:.75' },
      hasFeed
        ? `已关联更新源：${updaterConfig.value.feedUrl}`
        : '尚未配置更新源，点击「配置更新源」填写 GitHub 仓库后即可一键自动更新。');
  }

  return c('div', { class: 'about-update-card', style: 'margin:12px 0 14px;padding:11px 13px;border:1px solid var(--border);border-radius:10px;background:var(--rail)' }, [
    c('div', { style: 'display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap' }, [
      c('span', { style: 'font-size:13px;font-weight:600' }, `当前版本：v${ver}`),
      c('div', { style: 'display:inline-flex;gap:6px' }, [
        c('button', {
          type: 'button',
          class: 'about-keys',
          disabled: checking || isDl,
          style: 'margin:0;padding:5px 11px;font-size:12px',
          onClick: () => {
            if (!(updaterConfig.value.feedUrl || '').trim()) {
              openUpdaterSettings();
              return;
            }
            runUpdaterCheck(false);
          }
        }, checking ? '检查中…' : '检查更新'),
        c('button', {
          type: 'button',
          class: 'about-keys',
          style: 'margin:0;padding:5px 11px;font-size:12px;opacity:.85',
          onClick: () => openUpdaterSettings()
        }, '配置更新源')
      ])
    ]),
    statusNode
  ]);
}
window.__buzhunshiRenderAboutUpdateBox = renderAboutUpdateBox;
window.__buzhunshiOpenUpdaterSettings = openUpdaterSettings;

function saveUpdaterConfig(patch) {
  updaterConfig.value = { ...updaterConfig.value, ...patch };
  try { localStorage.setItem(updaterStorageKey, JSON.stringify(updaterConfig.value)); } catch {}
}

function updaterFormatBytes(bytes) {
  const n = Number(bytes) || 0;
  if (n <= 0) return '未知大小';
  if (n < 1024) return n + ' B';
  if (n < 1024 * 1024) return (n / 1024).toFixed(1) + ' KB';
  return (n / (1024 * 1024)).toFixed(2) + ' MB';
}

function updaterEnsureProgressListener() {
  if (updaterListenerReady) return;
  updaterListenerReady = true;
  try {
    if (typeof window.__TAURI__?.event?.listen === 'function') {
      window.__TAURI__.event.listen('app-update-progress', ev => {
        if (ev?.payload) updaterProgress.value = ev.payload;
      });
    } else if (typeof Te === 'function') {
      Te('app-update-progress', ev => {
        if (ev?.payload) updaterProgress.value = ev.payload;
      });
    }
  } catch {}
}

async function runUpdaterCheck(silent = false) {
  const feedUrl = (updaterConfig.value.feedUrl || '').trim();
  if (!feedUrl) {
    if (!silent) updaterError.value = '请先填写更新源地址（例如 GitHub 仓库 用户名/仓库名 或 latest.json 链接）';
    return null;
  }
  updaterChecking.value = true;
  updaterError.value = '';
  try {
    const res = await C('updater_check', {
      feedUrl,
      mirrorPrefix: (updaterConfig.value.mirrorPrefix || '').trim() || null
    });
    updaterResult.value = res;
    if (silent && res?.hasUpdate) {
      F(`发现新版本 v${res.latestVersion}，可前往「设置 → 检查更新」一键升级`);
    } else if (!silent) {
      F(res?.hasUpdate ? `发现新版本 v${res.latestVersion}` : `当前已是最新版本 v${res?.currentVersion || ''}`);
    }
    return res;
  } catch (err) {
    const msg = String(err?.message || err || '检查更新失败');
    if (!silent) updaterError.value = msg;
    return null;
  } finally {
    updaterChecking.value = false;
  }
}

async function runUpdaterApply() {
  const res = updaterResult.value;
  if (!res?.downloadUrl || updaterDownloading.value) return;
  updaterEnsureProgressListener();
  updaterDownloading.value = true;
  updaterError.value = '';
  updaterProgress.value = { stage: 'downloading', downloaded: 0, total: res.fileSize || 0, percent: 0 };
  try {
    await C('updater_download_and_apply', {
      downloadUrl: res.downloadUrl,
      expectedSha256: res.sha256 || null,
      mirrorPrefix: (updaterConfig.value.mirrorPrefix || '').trim() || null
    });
    updaterProgress.value = { stage: 'applying', downloaded: res.fileSize || 0, total: res.fileSize || 0, percent: 100 };
    F('新版本校验通过，正在自动替换并重启阅读器…');
  } catch (err) {
    updaterError.value = String(err?.message || err || '下载或替换失败');
    updaterDownloading.value = false;
  }
}

function openUpdaterSettings() {
  v.value = false;
  dn('read');
  Pt(() => suitePanel?.querySelector('[data-suite-tab=updates]')?.click());
}

function showUpdaterSettings(host) {
  updaterEnsureProgressListener();
  host.innerHTML = `<div class="updater-panel" style="display:flex;flex-direction:column;gap:14px;max-width:760px">
    <div style="display:flex;align-items:center;justify-content:space-between;flex-wrap:wrap;gap:10px;padding:12px 14px;border:1px solid var(--border);border-radius:10px;background:var(--rail)">
      <div>
        <div style="font-weight:700;font-size:15px">不准时阅读 · 便携单文件自动更新</div>
        <div style="font-size:12.5px;opacity:.78;margin-top:3px" data-ver-line>当前版本：读取中…</div>
      </div>
      <button type="button" data-check-now style="font-weight:600;padding:8px 16px">立即检查更新</button>
    </div>

    <div style="display:flex;flex-direction:column;gap:10px;padding:14px;border:1px solid var(--border);border-radius:10px">
      <label style="display:flex;flex-direction:column;gap:6px;font-size:13px;font-weight:600">
        更新源地址（支持 GitHub 仓库或自建 latest.json）
        <input type="text" data-feed-url placeholder="例如：你的用户名/buzhunshi-reader 或 https://你的域名/latest.json" style="padding:8px 10px;border:1px solid var(--border);border-radius:7px;background:transparent;color:inherit;font-weight:400">
      </label>
      <label style="display:flex;flex-direction:column;gap:6px;font-size:13px;font-weight:600">
        下载加速镜像前缀（可选，国内访问 GitHub Releases 时可填）
        <input type="text" data-mirror-url placeholder="留空直连；示例：https://gh-proxy.com/" style="padding:8px 10px;border:1px solid var(--border);border-radius:7px;background:transparent;color:inherit;font-weight:400">
      </label>
      <label class="interaction-toggle" style="margin:2px 0">
        <input type="checkbox" data-auto-check> 启动阅读器时静默检查更新（有新版时底部提示）
      </label>
      <p style="margin:0;font-size:12px;opacity:.76;line-height:1.6">
        给朋友分享自动更新只需一次配置：你把打包好的 <code>.exe</code> 上传到公开 GitHub Release（或任意静态空间 + <code>latest.json</code>），朋友在上方填一次你的更新源地址后，以后每次你发新版，他点「立即检查更新 → 下载并重启更新」即可原地自动替换，阅读进度和书源全部保留。
      </p>
    </div>

    <div data-result-box style="display:none;padding:14px;border:1px solid var(--border);border-radius:10px"></div>
    <p data-error-box style="display:none;margin:0;color:#c93b3b;font-size:13px"></p>

    <details style="padding:12px 14px;border:1px solid var(--border);border-radius:10px">
      <summary style="cursor:pointer;font-weight:600;font-size:13px">作者发版助手：生成当前程序的 latest.json 清单（自建/Gitee/OSS 用）</summary>
      <div style="display:flex;flex-direction:column;gap:8px;margin-top:10px">
        <input type="text" data-gen-url placeholder="新版 .exe 下载直链（如 https://cdn.example.com/不准时阅读.exe）" style="padding:7px 10px;border:1px solid var(--border);border-radius:7px;background:transparent;color:inherit">
        <input type="text" data-gen-notes placeholder="本次更新说明（如：修复图源、新增飞书伪装皮肤）" style="padding:7px 10px;border:1px solid var(--border);border-radius:7px;background:transparent;color:inherit">
        <div style="display:flex;gap:8px">
          <button type="button" data-gen-btn>计算 SHA-256 并生成 latest.json</button>
          <button type="button" data-copy-manifest style="display:none">复制 JSON</button>
        </div>
        <pre data-manifest-out style="display:none;margin:0;padding:10px;border-radius:7px;background:rgba(128,128,128,.1);font-size:12px;overflow:auto;white-space:pre-wrap"></pre>
      </div>
    </details>
  </div>`;

  const verLine = host.querySelector('[data-ver-line]');
  const feedInput = host.querySelector('[data-feed-url]');
  const mirrorInput = host.querySelector('[data-mirror-url]');
  const autoCheck = host.querySelector('[data-auto-check]');
  const checkBtn = host.querySelector('[data-check-now]');
  const resultBox = host.querySelector('[data-result-box]');
  const errorBox = host.querySelector('[data-error-box]');

  feedInput.value = updaterConfig.value.feedUrl || '';
  mirrorInput.value = updaterConfig.value.mirrorPrefix || '';
  autoCheck.checked = updaterConfig.value.autoCheckOnStartup !== false;

  C('updater_get_version').then(vStr => {
    verLine.textContent = `当前版本：v${vStr}（${typeof readerVersion === 'string' ? readerVersion : ''}）`;
  }).catch(() => {
    verLine.textContent = `当前版本：${typeof readerVersion === 'string' ? readerVersion : 'v3.12.0'}`;
  });

  feedInput.oninput = () => saveUpdaterConfig({ feedUrl: feedInput.value });
  mirrorInput.oninput = () => saveUpdaterConfig({ mirrorPrefix: mirrorInput.value });
  autoCheck.onchange = () => saveUpdaterConfig({ autoCheckOnStartup: autoCheck.checked });

  function renderState() {
    if (!host.isConnected) return;
    checkBtn.disabled = updaterChecking.value || updaterDownloading.value;
    checkBtn.textContent = updaterChecking.value ? '正在检查…' : '立即检查更新';

    if (updaterError.value) {
      errorBox.style.display = 'block';
      errorBox.textContent = updaterError.value;
    } else {
      errorBox.style.display = 'none';
    }

    const res = updaterResult.value;
    if (!res) {
      resultBox.style.display = 'none';
      return;
    }
    resultBox.style.display = 'block';
    const prog = updaterProgress.value;
    const isDl = updaterDownloading.value;
    resultBox.innerHTML = `<div style="display:flex;align-items:center;justify-content:space-between;flex-wrap:wrap;gap:8px">
        <div>
          <strong style="font-size:14.5px">${res.hasUpdate ? `🎉 发现新版本 v${res.latestVersion}` : `✅ 当前 v${res.currentVersion} 已是最新`}</strong>
          <div style="font-size:12px;opacity:.75;margin-top:2px">
            最新：v${res.latestVersion} · 文件：${res.assetName || '未找到 .exe 附件'}${res.fileSize ? ' · ' + updaterFormatBytes(res.fileSize) : ''}${res.sha256 ? ' · SHA-256 校验' : ''}
          </div>
        </div>
        ${res.hasUpdate && res.downloadUrl ? `<button type="button" data-apply-update ${isDl ? 'disabled' : ''} style="font-weight:600;padding:8px 14px">${isDl ? (prog.stage === 'applying' ? '正在替换重启…' : `下载中 ${Math.round(prog.percent || 0)}%`) : '立即下载并重启更新'}</button>` : ''}
      </div>
      ${isDl ? `<div style="margin-top:10px">
        <div style="height:6px;border-radius:999px;background:rgba(128,128,128,.2);overflow:hidden">
          <div style="height:100%;width:${Math.min(100, Math.round(prog.percent || 0))}%;background:var(--reader-accent,#3370ff);transition:width .15s ease"></div>
        </div>
        <div style="font-size:11.5px;opacity:.75;margin-top:4px">${prog.stage === 'applying' ? '校验通过，正在原地替换 exe 并重新启动…' : `已下载 ${updaterFormatBytes(prog.downloaded)}${prog.total ? ' / ' + updaterFormatBytes(prog.total) : ''}`}</div>
      </div>` : ''}
      ${res.notes ? `<div style="margin-top:10px;padding:10px 12px;border-radius:8px;background:rgba(128,128,128,.08);font-size:12.5px;white-space:pre-wrap;line-height:1.65" data-notes></div>` : ''}`;
    const notesEl = resultBox.querySelector('[data-notes]');
    if (notesEl) notesEl.textContent = res.notes;
    const applyBtn = resultBox.querySelector('[data-apply-update]');
    if (applyBtn) applyBtn.onclick = () => runUpdaterApply();
  }

  checkBtn.onclick = async () => {
    saveUpdaterConfig({ feedUrl: feedInput.value, mirrorPrefix: mirrorInput.value });
    await runUpdaterCheck(false);
    renderState();
  };

  const genBtn = host.querySelector('[data-gen-btn]');
  const copyBtn = host.querySelector('[data-copy-manifest]');
  const manifestOut = host.querySelector('[data-manifest-out]');
  genBtn.onclick = async () => {
    genBtn.disabled = true;
    genBtn.textContent = '计算中…';
    try {
      const jsonText = await C('updater_generate_manifest', {
        notes: host.querySelector('[data-gen-notes]').value || '',
        downloadUrl: host.querySelector('[data-gen-url]').value || ''
      });
      manifestOut.style.display = 'block';
      manifestOut.textContent = jsonText;
      copyBtn.style.display = 'inline-block';
      F('已生成当前版本的 latest.json');
    } catch (err) {
      F('生成失败：' + (err?.message || err));
    } finally {
      genBtn.disabled = false;
      genBtn.textContent = '计算 SHA-256 并生成 latest.json';
    }
  };
  copyBtn.onclick = () => {
    if (navigator.clipboard?.writeText) {
      navigator.clipboard.writeText(manifestOut.textContent || '').then(() => F('已复制 latest.json')).catch(() => {});
    }
  };

  const stopWatch = xn(() => [updaterChecking.value, updaterDownloading.value, updaterProgress.value, updaterResult.value, updaterError.value], renderState);
  // Stop watcher when host is cleared
  const mo = new MutationObserver(() => {
    if (!host.querySelector('.updater-panel')) {
      try { stopWatch(); } catch {}
      mo.disconnect();
    }
  });
  mo.observe(host, { childList: true });
  renderState();
}

// Delayed silent update check on startup if configured
setTimeout(() => {
  if (updaterConfig.value.autoCheckOnStartup !== false && (updaterConfig.value.feedUrl || '').trim()) {
    runUpdaterCheck(true);
  }
}, 4500);
