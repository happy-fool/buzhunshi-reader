// ============================================================================
// Portable Single-File Auto-Updater UI (v3.13.2+)
// Fixed repository: happy-fool/buzhunshi-reader (zero manual repo config!)
// ============================================================================
const UPDATER_FIXED_REPO = 'happy-fool/buzhunshi-reader';
const updaterStorageKey = 'xiyue_updater_v1';
const updaterDefaultCfg = {
  mirrorPrefix: '',
  autoCheckOnStartup: true
};

function loadUpdaterConfig() {
  try {
    const raw = JSON.parse(localStorage.getItem(updaterStorageKey) || '{}');
    return {
      mirrorPrefix: typeof raw?.mirrorPrefix === 'string' ? raw.mirrorPrefix : '',
      autoCheckOnStartup: raw?.autoCheckOnStartup !== false
    };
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
  updaterChecking.value = true;
  updaterError.value = '';
  try {
    const res = await C('updater_check', {
      feedUrl: UPDATER_FIXED_REPO,
      mirrorPrefix: (updaterConfig.value.mirrorPrefix || '').trim() || null
    });
    updaterResult.value = res;
    if (silent && res?.hasUpdate) {
      F(`发现新版本 v${res.latestVersion}，可在「关于」或「设置 → 检查更新」一键升级`);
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

function renderAboutUpdateBox() {
  const ver = updaterAppVersion.value || '3.13.2';
  const res = updaterResult.value;
  const err = updaterError.value;
  const checking = updaterChecking.value;
  const isDl = updaterDownloading.value;
  const prog = updaterProgress.value;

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
    statusNode = c('p', { style: 'margin:6px 0 0;font-size:12px;opacity:.72' }, '点击右侧按钮检查官方最新版本，支持原地一键自动升级。');
  }

  return c('div', { class: 'about-update-card', style: 'margin:12px 0 14px;padding:11px 13px;border:1px solid var(--border);border-radius:10px;background:var(--rail)' }, [
    c('div', { style: 'display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap' }, [
      c('span', { style: 'font-size:13px;font-weight:600' }, `当前版本：v${ver}`),
      c('button', {
        type: 'button',
        class: 'about-keys',
        disabled: checking || isDl,
        style: 'margin:0;padding:5px 12px;font-size:12px',
        onClick: () => runUpdaterCheck(false)
      }, checking ? '检查中…' : '检查更新')
    ]),
    statusNode
  ]);
}
window.__buzhunshiRenderAboutUpdateBox = renderAboutUpdateBox;
window.__buzhunshiOpenUpdaterSettings = openUpdaterSettings;

function showUpdaterSettings(host) {
  updaterEnsureProgressListener();
  host.innerHTML = `<div class="updater-panel" style="display:flex;flex-direction:column;gap:14px;max-width:720px">
    <div style="display:flex;align-items:center;justify-content:space-between;flex-wrap:wrap;gap:10px;padding:12px 14px;border:1px solid var(--border);border-radius:10px;background:var(--rail)">
      <div>
        <div style="font-weight:700;font-size:15px">不准时阅读 · 自动更新</div>
        <div style="font-size:12.5px;opacity:.78;margin-top:3px" data-ver-line>当前版本：读取中…</div>
      </div>
      <button type="button" data-check-now style="font-weight:600;padding:8px 16px">立即检查更新</button>
    </div>

    <div style="display:flex;flex-direction:column;gap:10px;padding:14px;border:1px solid var(--border);border-radius:10px">
      <label class="interaction-toggle" style="margin:2px 0">
        <input type="checkbox" data-auto-check> 启动阅读器时静默检查更新（有新版时底部提示）
      </label>
      <label style="display:flex;flex-direction:column;gap:6px;font-size:13px;font-weight:600">
        下载加速镜像前缀（可选，国内直连下载慢时填写）
        <input type="text" data-mirror-url placeholder="留空直连；示例：https://gh-proxy.com/" style="padding:8px 10px;border:1px solid var(--border);border-radius:7px;background:transparent;color:inherit;font-weight:400">
      </label>
      <p style="margin:0;font-size:12px;opacity:.74;line-height:1.6">
        更新时会校验 SHA-256 与可执行文件头并自动原地替换重启，所有书架记录、阅读进度、书源与批注均完整保留。
      </p>
    </div>

    <div data-result-box style="display:none;padding:14px;border:1px solid var(--border);border-radius:10px"></div>
    <p data-error-box style="display:none;margin:0;color:#c93b3b;font-size:13px"></p>
  </div>`;

  const verLine = host.querySelector('[data-ver-line]');
  const mirrorInput = host.querySelector('[data-mirror-url]');
  const autoCheck = host.querySelector('[data-auto-check]');
  const checkBtn = host.querySelector('[data-check-now]');
  const resultBox = host.querySelector('[data-result-box]');
  const errorBox = host.querySelector('[data-error-box]');

  mirrorInput.value = updaterConfig.value.mirrorPrefix || '';
  autoCheck.checked = updaterConfig.value.autoCheckOnStartup !== false;

  C('updater_get_version').then(vStr => {
    verLine.textContent = `当前版本：v${vStr}（${typeof readerVersion === 'string' ? readerVersion : ''}）`;
  }).catch(() => {
    verLine.textContent = `当前版本：${typeof readerVersion === 'string' ? readerVersion : 'v3.13.2'}`;
  });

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
            最新：v${res.latestVersion} · 文件：${res.assetName || '不准时阅读.exe'}${res.fileSize ? ' · ' + updaterFormatBytes(res.fileSize) : ''}${res.sha256 ? ' · SHA-256 校验' : ''}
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
    saveUpdaterConfig({ mirrorPrefix: mirrorInput.value });
    await runUpdaterCheck(false);
    renderState();
  };

  const stopWatch = xn(() => [updaterChecking.value, updaterDownloading.value, updaterProgress.value, updaterResult.value, updaterError.value], renderState);
  const mo = new MutationObserver(() => {
    if (!host.querySelector('.updater-panel')) {
      try { stopWatch(); } catch {}
      mo.disconnect();
    }
  });
  mo.observe(host, { childList: true });
  renderState();
}

// Delayed silent update check on startup
setTimeout(() => {
  if (updaterConfig.value.autoCheckOnStartup !== false) {
    runUpdaterCheck(true);
  }
}, 4500);
