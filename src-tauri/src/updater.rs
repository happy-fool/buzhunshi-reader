use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::fs::File;
use std::io::{Read, Write};
use std::path::{Path, PathBuf};
use std::time::{Duration, Instant};
use tauri::{AppHandle, Emitter};

/* ============================================================================
   Zero-dependency FIPS 180-4 SHA-256 (keeps Cargo.lock untouched & offline)
   ============================================================================ */

const SHA256_K: [u32; 64] = [
    0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
    0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
    0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
    0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
    0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
    0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
    0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
    0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
];

struct Sha256 {
    state: [u32; 8],
    buf: [u8; 64],
    buf_len: usize,
    total_bits: u64,
}

impl Sha256 {
    fn new() -> Self {
        Self {
            state: [
                0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a,
                0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19,
            ],
            buf: [0u8; 64],
            buf_len: 0,
            total_bits: 0,
        }
    }

    fn compress(state: &mut [u32; 8], block: &[u8; 64]) {
        let mut w = [0u32; 64];
        for i in 0..16 {
            w[i] = u32::from_be_bytes([
                block[i * 4],
                block[i * 4 + 1],
                block[i * 4 + 2],
                block[i * 4 + 3],
            ]);
        }
        for i in 16..64 {
            let s0 = w[i - 15].rotate_right(7) ^ w[i - 15].rotate_right(18) ^ (w[i - 15] >> 3);
            let s1 = w[i - 2].rotate_right(17) ^ w[i - 2].rotate_right(19) ^ (w[i - 2] >> 10);
            w[i] = w[i - 16]
                .wrapping_add(s0)
                .wrapping_add(w[i - 7])
                .wrapping_add(s1);
        }
        let [mut a, mut b, mut c, mut d, mut e, mut f, mut g, mut h] = *state;
        for i in 0..64 {
            let s1 = e.rotate_right(6) ^ e.rotate_right(11) ^ e.rotate_right(25);
            let ch = (e & f) ^ ((!e) & g);
            let temp1 = h
                .wrapping_add(s1)
                .wrapping_add(ch)
                .wrapping_add(SHA256_K[i])
                .wrapping_add(w[i]);
            let s0 = a.rotate_right(2) ^ a.rotate_right(13) ^ a.rotate_right(22);
            let maj = (a & b) ^ (a & c) ^ (b & c);
            let temp2 = s0.wrapping_add(maj);

            h = g;
            g = f;
            f = e;
            e = d.wrapping_add(temp1);
            d = c;
            c = b;
            b = a;
            a = temp1.wrapping_add(temp2);
        }
        state[0] = state[0].wrapping_add(a);
        state[1] = state[1].wrapping_add(b);
        state[2] = state[2].wrapping_add(c);
        state[3] = state[3].wrapping_add(d);
        state[4] = state[4].wrapping_add(e);
        state[5] = state[5].wrapping_add(f);
        state[6] = state[6].wrapping_add(g);
        state[7] = state[7].wrapping_add(h);
    }

    fn update(&mut self, mut data: &[u8]) {
        self.total_bits = self.total_bits.wrapping_add((data.len() as u64) * 8);
        if self.buf_len > 0 {
            let need = 64 - self.buf_len;
            if data.len() < need {
                self.buf[self.buf_len..self.buf_len + data.len()].copy_from_slice(data);
                self.buf_len += data.len();
                return;
            }
            self.buf[self.buf_len..64].copy_from_slice(&data[..need]);
            let block = self.buf;
            Self::compress(&mut self.state, &block);
            self.buf_len = 0;
            data = &data[need..];
        }
        while data.len() >= 64 {
            let block: &[u8; 64] = data[..64].try_into().unwrap();
            Self::compress(&mut self.state, block);
            data = &data[64..];
        }
        if !data.is_empty() {
            self.buf[..data.len()].copy_from_slice(data);
            self.buf_len = data.len();
        }
    }

    fn finalize_hex(mut self) -> String {
        let total_bits = self.total_bits;
        self.buf[self.buf_len] = 0x80;
        self.buf_len += 1;
        if self.buf_len > 56 {
            for b in &mut self.buf[self.buf_len..64] {
                *b = 0;
            }
            let block = self.buf;
            Self::compress(&mut self.state, &block);
            self.buf_len = 0;
        }
        for b in &mut self.buf[self.buf_len..56] {
            *b = 0;
        }
        self.buf[56..64].copy_from_slice(&total_bits.to_be_bytes());
        let block = self.buf;
        Self::compress(&mut self.state, &block);

        let mut out = String::with_capacity(64);
        for word in self.state {
            use std::fmt::Write as _;
            let _ = write!(out, "{:08x}", word);
        }
        out
    }
}

fn sha256_file(path: &Path) -> Result<(String, u64), String> {
    let mut file = File::open(path).map_err(|e| format!("无法读取文件: {e}"))?;
    let mut hasher = Sha256::new();
    let mut buf = [0u8; 65536];
    let mut total = 0u64;
    loop {
        let n = file.read(&mut buf).map_err(|e| format!("读取失败: {e}"))?;
        if n == 0 {
            break;
        }
        hasher.update(&buf[..n]);
        total += n as u64;
    }
    Ok((hasher.finalize_hex(), total))
}

/* ============================================================================
   Version Comparison & Feed Parsing
   ============================================================================ */

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct UpdateCheckResult {
    pub current_version: String,
    pub latest_version: String,
    pub has_update: bool,
    pub notes: String,
    pub download_url: String,
    pub asset_name: String,
    pub file_size: u64,
    pub sha256: Option<String>,
    pub release_page: Option<String>,
    pub feed_kind: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct UpdateProgressEvent {
    stage: String,
    downloaded: u64,
    total: u64,
    percent: f64,
}

pub fn parse_semver(raw: &str) -> (u64, u64, u64) {
    let cleaned = raw.trim().trim_start_matches(|c| c == 'v' || c == 'V');
    let core = cleaned.split(|c| c == '-' || c == '+' || c == ' ').next().unwrap_or("");
    let mut nums = core.split('.').map(|p| p.parse::<u64>().unwrap_or(0));
    (
        nums.next().unwrap_or(0),
        nums.next().unwrap_or(0),
        nums.next().unwrap_or(0),
    )
}

pub fn is_newer_version(current: &str, latest: &str) -> bool {
    parse_semver(latest) > parse_semver(current)
}

pub fn normalize_feed_url(raw: &str) -> Result<String, String> {
    let s = raw.trim();
    if s.is_empty() {
        return Err("请先填写更新源地址（GitHub 仓库名/链接，或 latest.json 地址）".to_string());
    }
    // Shorthand: `owner/repo`
    if !s.contains("://") {
        let parts: Vec<&str> = s.trim_matches('/').split('/').collect();
        if parts.len() == 2 && !parts[0].is_empty() && !parts[1].is_empty() {
            return Ok(format!(
                "https://api.github.com/repos/{}/{}/releases/latest",
                parts[0], parts[1]
            ));
        }
        return Err("更新源格式不正确：请填写 https://... 或 GitHub 仓库（如 用户名/仓库名）".to_string());
    }
    // Full GitHub repo or releases URL -> GitHub Releases Latest API
    if let Ok(parsed) = url::Url::parse(s) {
        if parsed.host_str().map(|h| h.eq_ignore_ascii_case("github.com")).unwrap_or(false) {
            let segs: Vec<&str> = parsed.path().trim_matches('/').split('/').collect();
            if segs.len() >= 2 && !segs[0].is_empty() && !segs[1].is_empty() {
                // Only convert if it's repo root or /releases... (NOT /raw/ or /blob/ json)
                let is_raw_json = s.ends_with(".json");
                if !is_raw_json {
                    let repo = segs[1].trim_end_matches(".git");
                    return Ok(format!(
                        "https://api.github.com/repos/{}/{}/releases/latest",
                        segs[0], repo
                    ));
                }
            }
        }
    }
    Ok(s.to_string())
}

fn apply_mirror_prefix(download_url: &str, mirror_prefix: Option<&str>) -> String {
    let Some(prefix_raw) = mirror_prefix else {
        return download_url.to_string();
    };
    let prefix = prefix_raw.trim();
    if prefix.is_empty() || download_url.starts_with(prefix) {
        return download_url.to_string();
    }
    let is_github = download_url.starts_with("https://github.com/")
        || download_url.starts_with("https://objects.githubusercontent.com/")
        || download_url.starts_with("https://raw.githubusercontent.com/");
    if !is_github {
        return download_url.to_string();
    }
    let sep = if prefix.ends_with('/') { "" } else { "/" };
    format!("{prefix}{sep}{download_url}")
}

fn resolve_manifest_url(base_feed: &str, target: &str) -> String {
    let t = target.trim();
    if t.starts_with("http://") || t.starts_with("https://") {
        return t.to_string();
    }
    if let Ok(base) = url::Url::parse(base_feed) {
        if let Ok(joined) = base.join(t) {
            return joined.to_string();
        }
    }
    t.to_string()
}

pub fn parse_update_feed_json(
    feed_url: &str,
    current_version: &str,
    body_text: &str,
) -> Result<UpdateCheckResult, String> {
    let val: Value = serde_json::from_str(body_text)
        .map_err(|e| format!("更新源返回的不是合法 JSON: {e}"))?;

    // 1. GitHub Releases API format (`tag_name` + `assets`)
    if let Some(tag) = val.get("tag_name").and_then(Value::as_str) {
        let latest = tag.trim().trim_start_matches(|c| c == 'v' || c == 'V').to_string();
        let notes = val
            .get("body")
            .and_then(Value::as_str)
            .unwrap_or("")
            .trim()
            .to_string();
        let release_page = val
            .get("html_url")
            .and_then(Value::as_str)
            .map(ToString::to_string);
        let assets = val
            .get("assets")
            .and_then(Value::as_array)
            .cloned()
            .unwrap_or_default();

        // Pick best Windows .exe asset
        let exe_asset = assets
            .iter()
            .filter(|a| {
                a.get("name")
                    .and_then(Value::as_str)
                    .map(|n| n.to_ascii_lowercase().ends_with(".exe"))
                    .unwrap_or(false)
            })
            .max_by_key(|a| {
                let n = a.get("name").and_then(Value::as_str).unwrap_or("").to_lowercase();
                let mut score = 0i32;
                if n.contains("不准时阅读") || n.contains("buzhunshi") {
                    score += 10;
                }
                if !n.contains("setup") && !n.contains("installer") {
                    score += 5;
                }
                score
            });

        let (download_url, asset_name, file_size, sha256) = if let Some(asset) = exe_asset {
            let url = asset
                .get("browser_download_url")
                .and_then(Value::as_str)
                .unwrap_or("")
                .to_string();
            let name = asset
                .get("name")
                .and_then(Value::as_str)
                .unwrap_or("不准时阅读.exe")
                .to_string();
            let size = asset.get("size").and_then(Value::as_u64).unwrap_or(0);
            let digest = asset
                .get("digest")
                .and_then(Value::as_str)
                .and_then(|d| d.strip_prefix("sha256:"))
                .map(|s| s.trim().to_string())
                .filter(|s| s.len() == 64);
            (url, name, size, digest)
        } else {
            (String::new(), String::new(), 0, None)
        };

        return Ok(UpdateCheckResult {
            current_version: current_version.to_string(),
            has_update: is_newer_version(current_version, &latest),
            latest_version: latest,
            notes,
            download_url,
            asset_name,
            file_size,
            sha256,
            release_page,
            feed_kind: "github".to_string(),
        });
    }

    // 2. Custom Static JSON Manifest (`version` + `url`)
    let latest_raw = val
        .get("version")
        .and_then(Value::as_str)
        .ok_or_else(|| "更新清单缺少 version 字段".to_string())?;
    let latest = latest_raw
        .trim()
        .trim_start_matches(|c| c == 'v' || c == 'V')
        .to_string();
    let raw_url = val
        .get("url")
        .or_else(|| val.get("downloadUrl"))
        .or_else(|| val.get("download_url"))
        .and_then(Value::as_str)
        .unwrap_or("");
    let download_url = if raw_url.is_empty() {
        String::new()
    } else {
        resolve_manifest_url(feed_url, raw_url)
    };
    let asset_name = val
        .get("assetName")
        .or_else(|| val.get("filename"))
        .and_then(Value::as_str)
        .map(ToString::to_string)
        .unwrap_or_else(|| {
            download_url
                .rsplit('/')
                .next()
                .filter(|s| !s.is_empty())
                .unwrap_or("不准时阅读.exe")
                .to_string()
        });
    let notes = val
        .get("notes")
        .or_else(|| val.get("changelog"))
        .and_then(Value::as_str)
        .unwrap_or("")
        .trim()
        .to_string();
    let file_size = val
        .get("size")
        .or_else(|| val.get("fileSize"))
        .and_then(Value::as_u64)
        .unwrap_or(0);
    let sha256 = val
        .get("sha256")
        .and_then(Value::as_str)
        .map(|s| s.trim().trim_start_matches("sha256:").to_string())
        .filter(|s| !s.is_empty());
    let release_page = val
        .get("releasePage")
        .or_else(|| val.get("homepage"))
        .and_then(Value::as_str)
        .map(ToString::to_string);

    Ok(UpdateCheckResult {
        current_version: current_version.to_string(),
        has_update: is_newer_version(current_version, &latest),
        latest_version: latest,
        notes,
        download_url,
        asset_name,
        file_size,
        sha256,
        release_page,
        feed_kind: "manifest".to_string(),
    })
}

fn build_updater_client(timeout_secs: u64) -> Result<reqwest::Client, String> {
    reqwest::Client::builder()
        .timeout(Duration::from_secs(timeout_secs))
        .user_agent(format!(
            "buzhunshi-reader/{} (Windows NT 10.0; Win64; x64)",
            env!("CARGO_PKG_VERSION")
        ))
        .build()
        .map_err(|e| format!("初始化网络客户端失败: {e}"))
}

/* ============================================================================
   Tauri Commands
   ============================================================================ */

#[tauri::command]
pub fn updater_get_version() -> String {
    env!("CARGO_PKG_VERSION").to_string()
}

#[tauri::command]
pub async fn updater_check(
    feed_url: String,
    mirror_prefix: Option<String>,
) -> Result<UpdateCheckResult, String> {
    let normalized = normalize_feed_url(&feed_url)?;
    let fetch_url = if normalized.contains("raw.githubusercontent.com/") {
        apply_mirror_prefix(&normalized, mirror_prefix.as_deref())
    } else {
        normalized.clone()
    };

    let client = build_updater_client(20)?;
    let resp = client
        .get(&fetch_url)
        .header("Accept", "application/vnd.github+json, application/json")
        .send()
        .await
        .map_err(|e| format!("连接更新源失败: {e}"))?;

    let status = resp.status();
    if !status.is_success() {
        return Err(format!("更新源返回 HTTP {status}（请检查仓库是否公开或链接是否正确）"));
    }
    let body = resp
        .text()
        .await
        .map_err(|e| format!("读取更新信息失败: {e}"))?;

    parse_update_feed_json(&normalized, env!("CARGO_PKG_VERSION"), &body)
}

#[tauri::command]
pub async fn updater_download_and_apply(
    app: AppHandle,
    download_url: String,
    expected_sha256: Option<String>,
    mirror_prefix: Option<String>,
) -> Result<String, String> {
    let clean_url = download_url.trim();
    if clean_url.is_empty() {
        return Err("更新下载地址为空".to_string());
    }
    let actual_url = apply_mirror_prefix(clean_url, mirror_prefix.as_deref());

    let current_exe = std::env::current_exe()
        .map_err(|e| format!("无法定位当前程序路径: {e}"))?;
    let exe_dir = current_exe
        .parent()
        .ok_or_else(|| "无法定位程序所在目录".to_string())?;
    let tmp_path: PathBuf = exe_dir.join(".buzhunshi_update.tmp");

    let _ = app.emit(
        "app-update-progress",
        UpdateProgressEvent {
            stage: "downloading".to_string(),
            downloaded: 0,
            total: 0,
            percent: 0.0,
        },
    );

    let client = build_updater_client(600)?;
    let mut resp = client
        .get(&actual_url)
        .send()
        .await
        .map_err(|e| format!("下载更新包失败: {e}"))?;

    if !resp.status().is_success() {
        return Err(format!("下载失败：服务器返回 HTTP {}", resp.status()));
    }

    let total = resp.content_length().unwrap_or(0);
    let mut out_file = File::create(&tmp_path)
        .map_err(|e| format!("无法在程序目录写入临时文件（请确认目录有写入权限）: {e}"))?;
    let mut hasher = Sha256::new();
    let mut downloaded = 0u64;
    let mut first_two = [0u8; 2];
    let mut header_filled = 0usize;
    let mut last_emit = Instant::now();

    while let Some(chunk) = resp
        .chunk()
        .await
        .map_err(|e| {
            let _ = std::fs::remove_file(&tmp_path);
            format!("下载中断: {e}")
        })?
    {
        if header_filled < 2 {
            let take = (2 - header_filled).min(chunk.len());
            first_two[header_filled..header_filled + take].copy_from_slice(&chunk[..take]);
            header_filled += take;
        }
        out_file.write_all(&chunk).map_err(|e| {
            let _ = std::fs::remove_file(&tmp_path);
            format!("写入临时文件失败: {e}")
        })?;
        hasher.update(&chunk);
        downloaded += chunk.len() as u64;

        if last_emit.elapsed() >= Duration::from_millis(120) {
            let pct = if total > 0 {
                ((downloaded as f64 / total as f64) * 100.0).min(100.0)
            } else {
                0.0
            };
            let _ = app.emit(
                "app-update-progress",
                UpdateProgressEvent {
                    stage: "downloading".to_string(),
                    downloaded,
                    total,
                    percent: pct,
                },
            );
            last_emit = Instant::now();
        }
    }
    out_file.flush().map_err(|e| format!("刷新文件缓存失败: {e}"))?;
    drop(out_file);

    // Validate Windows PE executable header & minimum size
    if header_filled < 2 || first_two != [b'M', b'Z'] || downloaded < 512 * 1024 {
        let _ = std::fs::remove_file(&tmp_path);
        return Err("下载的文件不是有效的 Windows 可执行程序（可能是镜像站返回了错误页面）".to_string());
    }

    let actual_sha = hasher.finalize_hex();
    if let Some(exp) = expected_sha256.as_deref().map(str::trim).filter(|s| !s.is_empty()) {
        if !actual_sha.eq_ignore_ascii_case(exp) {
            let _ = std::fs::remove_file(&tmp_path);
            return Err(format!(
                "SHA-256 校验失败（期望 {}…，实际 {}…），已自动丢弃损坏文件",
                &exp[..exp.len().min(12)],
                &actual_sha[..12]
            ));
        }
    }

    let _ = app.emit(
        "app-update-progress",
        UpdateProgressEvent {
            stage: "applying".to_string(),
            downloaded,
            total: total.max(downloaded),
            percent: 100.0,
        },
    );

    #[cfg(target_os = "windows")]
    {
        use std::os::windows::process::CommandExt;
        const CREATE_NO_WINDOW: u32 = 0x0800_0000;

        let pid = std::process::id();
        let bat_path = std::env::temp_dir().join(format!("buzhunshi_update_{pid}.cmd"));
        let cur_str = current_exe.to_string_lossy().replace('%', "%%");
        let tmp_str = tmp_path.to_string_lossy().replace('%', "%%");

        // Self-replacing Windows batch helper: waits for PID exit, atomically swaps exe, relaunches, deletes self.
        let script = format!(
            "@echo off\r\n\
             chcp 65001 >nul\r\n\
             set \"PID={pid}\"\r\n\
             set \"SRC={tmp_str}\"\r\n\
             set \"DST={cur_str}\"\r\n\
             set /a tries=0\r\n\
             :waitloop\r\n\
             tasklist /FI \"PID eq %PID%\" 2>nul | find /I \"%PID%\" >nul\r\n\
             if errorlevel 1 goto replace\r\n\
             set /a tries+=1\r\n\
             if %tries% GEQ 60 goto replace\r\n\
             ping -n 2 127.0.0.1 >nul\r\n\
             goto waitloop\r\n\
             :replace\r\n\
             set /a r=0\r\n\
             :trymove\r\n\
             move /Y \"%SRC%\" \"%DST%\" >nul 2>&1\r\n\
             if not errorlevel 1 goto launch\r\n\
             set /a r+=1\r\n\
             if %r% GEQ 15 goto cleanup\r\n\
             ping -n 2 127.0.0.1 >nul\r\n\
             goto trymove\r\n\
             :launch\r\n\
             start \"\" \"%DST%\"\r\n\
             :cleanup\r\n\
             del \"%~f0\" >nul 2>&1\r\n"
        );
        std::fs::write(&bat_path, script.as_bytes())
            .map_err(|e| format!("无法生成自动替换脚本: {e}"))?;

        std::process::Command::new("cmd.exe")
            .args(["/C", &bat_path.to_string_lossy()])
            .creation_flags(CREATE_NO_WINDOW)
            .spawn()
            .map_err(|e| format!("无法启动更新替换程序: {e}"))?;

        let app_clone = app.clone();
        std::thread::spawn(move || {
            std::thread::sleep(Duration::from_millis(350));
            app_clone.exit(0);
        });
    }

    Ok(actual_sha)
}

#[tauri::command]
pub fn updater_generate_manifest(notes: String, download_url: String) -> Result<String, String> {
    let exe = std::env::current_exe().map_err(|e| format!("定位当前程序失败: {e}"))?;
    let (sha256, size) = sha256_file(&exe)?;
    let filename = exe
        .file_name()
        .and_then(|n| n.to_str())
        .unwrap_or("不准时阅读.exe")
        .to_string();
    let manifest = serde_json::json!({
        "version": env!("CARGO_PKG_VERSION"),
        "notes": if notes.trim().is_empty() { "优化阅读体验并修复已知问题" } else { notes.trim() },
        "url": if download_url.trim().is_empty() { format!("https://你的下载域名/{filename}") } else { download_url.trim().to_string() },
        "assetName": filename,
        "size": size,
        "sha256": sha256
    });
    serde_json::to_string_pretty(&manifest).map_err(|e| format!("生成 JSON 失败: {e}"))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn sha256_matches_standard_vectors() {
        let mut h = Sha256::new();
        h.update(b"abc");
        assert_eq!(
            h.finalize_hex(),
            "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad"
        );
        let mut h2 = Sha256::new();
        h2.update(b"");
        assert_eq!(
            h2.finalize_hex(),
            "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855"
        );
    }

    #[test]
    fn semver_and_feed_parsing_work() {
        assert!(is_newer_version("3.12.0", "v3.12.1"));
        assert!(is_newer_version("3.12.0", "3.13.0"));
        assert!(!is_newer_version("3.12.0", "3.12.0"));
        assert!(!is_newer_version("3.12.0", "3.11.9"));

        assert_eq!(
            normalize_feed_url("alice/buzhunshi-reader").unwrap(),
            "https://api.github.com/repos/alice/buzhunshi-reader/releases/latest"
        );
        assert_eq!(
            normalize_feed_url("https://github.com/alice/buzhunshi-reader/releases").unwrap(),
            "https://api.github.com/repos/alice/buzhunshi-reader/releases/latest"
        );

        let gh_json = r#"{
            "tag_name": "v3.13.0",
            "body": "新增功能",
            "html_url": "https://github.com/alice/repo/releases/tag/v3.13.0",
            "assets": [
                {"name": "notes.txt", "browser_download_url": "https://github.com/alice/repo/releases/download/v3.13.0/notes.txt", "size": 120},
                {"name": "不准时阅读-v3.13.0.exe", "browser_download_url": "https://github.com/alice/repo/releases/download/v3.13.0/reader.exe", "size": 10485760}
            ]
        }"#;
        let parsed = parse_update_feed_json("https://api.github.com/repos/alice/repo/releases/latest", "3.12.0", gh_json).unwrap();
        assert!(parsed.has_update);
        assert_eq!(parsed.latest_version, "3.13.0");
        assert_eq!(parsed.asset_name, "不准时阅读-v3.13.0.exe");
        assert_eq!(parsed.feed_kind, "github");

        let manifest_json = r#"{
            "version": "3.13.2",
            "notes": "修复图源",
            "url": "buzhunshi-v3.13.2.exe",
            "sha256": "deadbeef"
        }"#;
        let parsed2 = parse_update_feed_json("https://example.com/app/latest.json", "3.12.0", manifest_json).unwrap();
        assert!(parsed2.has_update);
        assert_eq!(parsed2.download_url, "https://example.com/app/buzhunshi-v3.13.2.exe");
        assert_eq!(parsed2.sha256.as_deref(), Some("deadbeef"));
    }
}
