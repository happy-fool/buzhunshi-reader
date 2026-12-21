use base64::Engine;
use reqwest::header::{REFERER, USER_AGENT};
use serde::Serialize;
use std::cmp::Ordering;
use std::collections::hash_map::DefaultHasher;
use std::collections::HashMap;
use std::fs::{self, File};
use std::hash::{Hash, Hasher};
use std::io::{Read, Seek, SeekFrom, Write};
use std::path::{Path, PathBuf};
use std::sync::{Mutex, OnceLock};
use std::time::UNIX_EPOCH;
use tauri::http::{header, Request, Response, StatusCode};
use tauri::{AppHandle, Emitter, Manager, State, UriSchemeContext};

use crate::legado::{
    build_http_client, legado_fetch_chapter, reading_client, ChapterItem, LegadoDownloadCancel,
    LegadoSource,
};

const COMIC_UA: &str = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36";

struct MediaRegistry {
    files: HashMap<String, PathBuf>,
    comics: HashMap<String, (PathBuf, Vec<String>)>,
}

fn registry() -> &'static Mutex<MediaRegistry> {
    static REG: OnceLock<Mutex<MediaRegistry>> = OnceLock::new();
    REG.get_or_init(|| {
        Mutex::new(MediaRegistry {
            files: HashMap::new(),
            comics: HashMap::new(),
        })
    })
}

fn hash_token(prefix: &str, input: &str) -> String {
    let mut h = DefaultHasher::new();
    input.hash(&mut h);
    format!("{prefix}_{:016x}", h.finish())
}

fn register_file_token(path: &Path) -> String {
    let key = hash_token("f", &path.to_string_lossy());
    if let Ok(mut guard) = registry().lock() {
        guard.files.insert(key.clone(), path.to_path_buf());
    }
    key
}

fn file_mtime_ms(meta: &fs::Metadata) -> u64 {
    meta.modified()
        .ok()
        .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0)
}

fn is_comic_image_entry(name: &str) -> bool {
    let normalized = name.replace('\\', "/");
    if normalized.ends_with('/') {
        return false;
    }
    for seg in normalized.split('/') {
        if seg == "__MACOSX" || seg.starts_with('.') {
            return false;
        }
    }
    let low = normalized.to_ascii_lowercase();
    low.ends_with(".jpg")
        || low.ends_with(".jpeg")
        || low.ends_with(".png")
        || low.ends_with(".webp")
        || low.ends_with(".gif")
        || low.ends_with(".bmp")
        || low.ends_with(".avif")
}

fn mime_for_path(name: &str) -> &'static str {
    let low = name.to_ascii_lowercase();
    if low.ends_with(".pdf") {
        "application/pdf"
    } else if low.ends_with(".png") {
        "image/png"
    } else if low.ends_with(".webp") {
        "image/webp"
    } else if low.ends_with(".gif") {
        "image/gif"
    } else if low.ends_with(".bmp") {
        "image/bmp"
    } else if low.ends_with(".avif") {
        "image/avif"
    } else {
        "image/jpeg"
    }
}

fn detect_image_mime_ext(bytes: &[u8]) -> Option<(&'static str, &'static str)> {
    if bytes.len() < 12 {
        return None;
    }
    if bytes[0] == 0xFF && bytes[1] == 0xD8 && bytes[2] == 0xFF {
        return Some(("image/jpeg", "jpg"));
    }
    if bytes[0] == 0x89 && bytes[1] == 0x50 && bytes[2] == 0x4E && bytes[3] == 0x47 {
        return Some(("image/png", "png"));
    }
    if &bytes[0..4] == b"GIF8" {
        return Some(("image/gif", "gif"));
    }
    if &bytes[0..4] == b"RIFF" && &bytes[8..12] == b"WEBP" {
        return Some(("image/webp", "webp"));
    }
    if bytes[0] == 0x42 && bytes[1] == 0x4D {
        return Some(("image/bmp", "bmp"));
    }
    if bytes.len() >= 12 && &bytes[4..8] == b"ftyp" && (&bytes[8..12] == b"avif" || &bytes[8..12] == b"avis") {
        return Some(("image/avif", "avif"));
    }
    None
}

fn natural_cmp(a: &str, b: &str) -> Ordering {
    let mut ai = a.chars().peekable();
    let mut bi = b.chars().peekable();
    loop {
        match (ai.peek(), bi.peek()) {
            (None, None) => return Ordering::Equal,
            (None, Some(_)) => return Ordering::Less,
            (Some(_), None) => return Ordering::Greater,
            (Some(&ac), Some(&bc)) => {
                if ac.is_ascii_digit() && bc.is_ascii_digit() {
                    let mut an = String::new();
                    while let Some(&c) = ai.peek() {
                        if c.is_ascii_digit() {
                            an.push(c);
                            ai.next();
                        } else {
                            break;
                        }
                    }
                    let mut bn = String::new();
                    while let Some(&c) = bi.peek() {
                        if c.is_ascii_digit() {
                            bn.push(c);
                            bi.next();
                        } else {
                            break;
                        }
                    }
                    let a_trim = an.trim_start_matches('0');
                    let b_trim = bn.trim_start_matches('0');
                    let ord = a_trim
                        .len()
                        .cmp(&b_trim.len())
                        .then_with(|| a_trim.cmp(b_trim))
                        .then_with(|| an.len().cmp(&bn.len()));
                    if ord != Ordering::Equal {
                        return ord;
                    }
                } else {
                    let al = ac.to_ascii_lowercase();
                    let bl = bc.to_ascii_lowercase();
                    if al != bl {
                        return al.cmp(&bl);
                    }
                    ai.next();
                    bi.next();
                }
            }
        }
    }
}

/// Lightweight zero-crate heuristic PDF page counter.
fn count_pdf_pages(path: &Path) -> usize {
    let Ok(mut file) = File::open(path) else {
        return 0;
    };
    let len = file.metadata().map(|m| m.len()).unwrap_or(0);
    if len == 0 || len > 64 * 1024 * 1024 {
        // For huge PDFs (> 64 MB), sample first 256 KB + last 512 KB for /Count
        let mut sample = Vec::new();
        let head_len = len.min(262_144) as usize;
        let mut head = vec![0u8; head_len];
        if file.read_exact(&mut head).is_ok() {
            sample.extend_from_slice(&head);
        }
        if len > 524_288 {
            if file.seek(SeekFrom::End(-524_288)).is_ok() {
                let mut tail = vec![0u8; 524_288];
                if file.read_exact(&mut tail).is_ok() {
                    sample.extend_from_slice(&tail);
                }
            }
        }
        return parse_pdf_page_count_bytes(&sample);
    }
    let mut bytes = Vec::with_capacity(len as usize);
    if file.read_to_end(&mut bytes).is_err() {
        return 0;
    }
    parse_pdf_page_count_bytes(&bytes)
}

fn parse_pdf_page_count_bytes(bytes: &[u8]) -> usize {
    let text = String::from_utf8_lossy(bytes);
    // 1. Prefer highest `/Type /Pages ... /Count N` (the root page tree node)
    let mut max_pages_count = 0usize;
    if let Ok(re_pages) = regex::Regex::new(r"/Type\s*/Pages\b[^>]{0,240}?/Count\s+(\d+)") {
        for cap in re_pages.captures_iter(&text) {
            if let Ok(n) = cap[1].parse::<usize>() {
                if n > max_pages_count && n < 100_000 {
                    max_pages_count = n;
                }
            }
        }
    }
    if let Ok(re_pages_rev) = regex::Regex::new(r"/Count\s+(\d+)[^>]{0,240}?/Type\s*/Pages\b") {
        for cap in re_pages_rev.captures_iter(&text) {
            if let Ok(n) = cap[1].parse::<usize>() {
                if n > max_pages_count && n < 100_000 {
                    max_pages_count = n;
                }
            }
        }
    }
    if max_pages_count > 0 {
        return max_pages_count;
    }
    // 2. Fallback: count `/Type /Page` (not `/Pages`)
    if let Ok(re_page) = regex::Regex::new(r"/Type\s*/Page\b") {
        let mut count = 0usize;
        for m in re_page.find_iter(&text) {
            let after = text.as_bytes().get(m.end()).copied();
            if after != Some(b's') {
                count += 1;
            }
        }
        return count;
    }
    0
}

pub fn zip_contains_comic_images(path: &Path) -> bool {
    let Ok(file) = File::open(path) else {
        return false;
    };
    let Ok(mut archive) = zip::ZipArchive::new(file) else {
        return false;
    };
    let limit = archive.len().min(500);
    let mut imgs = 0usize;
    for i in 0..limit {
        if let Ok(entry) = archive.by_index(i) {
            if is_comic_image_entry(entry.name()) {
                imgs += 1;
                if imgs >= 1 {
                    return true;
                }
            }
        }
    }
    false
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LocalPdfInfo {
    pub filepath: String,
    pub filename: String,
    pub size: u64,
    pub last_modified: u64,
    pub page_count: usize,
    pub token: String,
    pub stream_url: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ComicChapterGroup {
    pub title: String,
    pub start_index: usize,
    pub count: usize,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LocalComicInfo {
    pub filepath: String,
    pub filename: String,
    pub size: u64,
    pub last_modified: u64,
    pub token: String,
    pub total_pages: usize,
    pub stream_base: String,
    pub chapters: Vec<ComicChapterGroup>,
    pub cover_file: Option<String>,
    pub cover_data_uri: Option<String>,
}

#[tauri::command]
pub fn media_open_pdf(path: String) -> Result<LocalPdfInfo, String> {
    let p = Path::new(&path);
    let meta = fs::metadata(p).map_err(|e| format!("无法打开 PDF 文件：{e}"))?;
    if !meta.is_file() {
        return Err("目标路径不是有效的 PDF 文件".to_string());
    }
    let filename = p
        .file_name()
        .and_then(|n| n.to_str())
        .unwrap_or("document.pdf")
        .to_string();
    let token = register_file_token(p);
    let page_count = count_pdf_pages(p);
    Ok(LocalPdfInfo {
        filepath: path,
        filename,
        size: meta.len(),
        last_modified: file_mtime_ms(&meta),
        page_count,
        stream_url: format!("http://bmedia.localhost/pdf/{token}"),
        token,
    })
}

#[tauri::command]
pub fn media_open_comic_archive(app: AppHandle, path: String) -> Result<LocalComicInfo, String> {
    let p = Path::new(&path);
    let meta = fs::metadata(p).map_err(|e| format!("无法打开漫画压缩包：{e}"))?;
    if !meta.is_file() {
        return Err("目标路径不是有效文件".to_string());
    }
    let filename = p
        .file_name()
        .and_then(|n| n.to_str())
        .unwrap_or("comic.cbz")
        .to_string();

    let file = File::open(p).map_err(|e| format!("打开漫画压缩包失败：{e}"))?;
    let mut archive = zip::ZipArchive::new(file).map_err(|e| format!("无法解析 CBZ/ZIP 压缩包：{e}"))?;

    let mut entries: Vec<String> = Vec::new();
    for i in 0..archive.len() {
        if let Ok(entry) = archive.by_index(i) {
            let name = entry.name().to_string();
            if is_comic_image_entry(&name) {
                entries.push(name);
            }
        }
    }
    if entries.is_empty() {
        return Err("该压缩包内未找到任何图片文件（支持 JPG/PNG/WebP/GIF/BMP/AVIF）".to_string());
    }
    entries.sort_by(|a, b| natural_cmp(a, b));

    // Group by parent folder if multiple folders exist
    let mut chapters: Vec<ComicChapterGroup> = Vec::new();
    for (idx, entry_name) in entries.iter().enumerate() {
        let norm = entry_name.replace('\\', "/");
        let folder = norm
            .rsplit_once('/')
            .map(|(dir, _)| dir.rsplit('/').next().unwrap_or(dir))
            .unwrap_or("正篇")
            .trim();
        let label = if folder.is_empty() { "正篇" } else { folder };
        if let Some(last) = chapters.last_mut() {
            if last.title == label {
                last.count += 1;
                continue;
            }
        }
        chapters.push(ComicChapterGroup {
            title: label.to_string(),
            start_index: idx,
            count: 1,
        });
    }
    if chapters.is_empty() {
        chapters.push(ComicChapterGroup {
            title: "全部页面".to_string(),
            start_index: 0,
            count: entries.len(),
        });
    }

    // Auto-extract first page as bookshelf cover
    let mut cover_file = None;
    let mut cover_data_uri = None;
    if let Ok(app_dir) = app.path().app_data_dir() {
        let covers_dir = app_dir.join("covers");
        let _ = fs::create_dir_all(&covers_dir);
        let ckey = hash_token("m", &path);
        if let Ok(mut first_entry) = archive.by_name(&entries[0]) {
            if first_entry.size() <= 8 * 1024 * 1024 {
                let mut buf = Vec::new();
                if first_entry.read_to_end(&mut buf).is_ok() {
                    if let Some((mime, ext)) = detect_image_mime_ext(&buf) {
                        let fname = format!("{ckey}.{ext}");
                        if fs::write(covers_dir.join(&fname), &buf).is_ok() {
                            let b64 = base64::engine::general_purpose::STANDARD.encode(&buf);
                            cover_file = Some(fname);
                            cover_data_uri = Some(format!("data:{mime};base64,{b64}"));
                        }
                    }
                }
            }
        }
    }

    let total_pages = entries.len();
    let token = hash_token("cbz", &path);
    if let Ok(mut guard) = registry().lock() {
        guard.comics.insert(token.clone(), (p.to_path_buf(), entries));
    }

    Ok(LocalComicInfo {
        filepath: path,
        filename,
        size: meta.len(),
        last_modified: file_mtime_ms(&meta),
        stream_base: format!("http://bmedia.localhost/cbz/{token}"),
        token,
        total_pages,
        chapters,
        cover_file,
        cover_data_uri,
    })
}

fn parse_comic_image_spec(raw: &str) -> (String, HashMap<String, String>, Option<String>) {
    let trimmed = raw.trim();
    let mut headers = HashMap::new();
    let low = trimmed.to_ascii_lowercase();

    let extract_frag = |u: String| -> (String, Option<String>) {
        if let Some((base, frag)) = u.split_once('#') {
            let f = frag.trim();
            (
                base.trim().to_string(),
                if f.is_empty() { None } else { Some(f.to_string()) },
            )
        } else {
            (u, None)
        }
    };

    // 1. 异次元 `@Header:{Referer:"...", "User-Agent":"..."}`
    if let Some(pos) = low.find("@header:{") {
        let url_part = trimmed[..pos].trim().to_string();
        let json_part = trimmed[pos + 8..].trim();
        if let Some(serde_json::Value::Object(map)) = crate::legado::parse_loose_json_options(json_part) {
            for (k, v) in map {
                if let Some(vs) = v.as_str() {
                    headers.insert(k, vs.to_string());
                }
            }
        }
        let (clean, frag) = extract_frag(url_part);
        return (clean, headers, frag);
    }

    // 2. Legado 3.0 `url,{"headers":{"Referer":"..."}}`
    for (comma_pos, _) in trimmed.match_indices(',') {
        let after = trimmed[comma_pos + 1..].trim();
        if after.starts_with('{') {
            if let Some(val) = crate::legado::parse_loose_json_options(after) {
                let url_part = trimmed[..comma_pos].trim().to_string();
                if let Some(hmap) = val.get("headers").and_then(|v| v.as_object()).or_else(|| val.as_object()) {
                    for (k, v) in hmap {
                        if let Some(vs) = v.as_str() {
                            if !matches!(k.as_str(), "method" | "body" | "charset") {
                                headers.insert(k.clone(), vs.to_string());
                            }
                        }
                    }
                }
                let (clean, frag) = extract_frag(url_part);
                return (clean, headers, frag);
            }
        }
    }

    let (clean, frag) = extract_frag(trimmed.to_string());
    (clean, headers, frag)
}

/// Generic binary image pre-processor driven by URL fragment directives (e.g. `#xor=5A` or `#xor=0x5A,0xFF`).
fn apply_generic_image_bytes_transform(mut bytes: Vec<u8>, fragment: Option<&str>) -> Vec<u8> {
    let Some(frag) = fragment else {
        return bytes;
    };
    for part in frag.split('&') {
        if let Some(val) = part.trim().strip_prefix("xor=") {
            let mut key: Vec<u8> = Vec::new();
            for tok in val.split(',') {
                let clean = tok.trim().trim_start_matches("0x").trim_start_matches("0X");
                if clean.len() == 2 {
                    if let Ok(b) = u8::from_str_radix(clean, 16) {
                        key.push(b);
                    }
                } else if clean.len() > 2 && clean.len() % 2 == 0 {
                    for chunk in clean.as_bytes().chunks(2) {
                        if let Ok(s) = std::str::from_utf8(chunk) {
                            if let Ok(b) = u8::from_str_radix(s, 16) {
                                key.push(b);
                            }
                        }
                    }
                } else if let Ok(b) = clean.parse::<u8>() {
                    key.push(b);
                }
            }
            if !key.is_empty() {
                for (idx, b) in bytes.iter_mut().enumerate() {
                    *b ^= key[idx % key.len()];
                }
            }
        }
    }
    bytes
}

fn filter_frontend_image_fragment(fragment: Option<&str>) -> Option<String> {
    let frag = fragment?;
    let kept: Vec<&str> = frag
        .split('&')
        .map(str::trim)
        .filter(|p| {
            !p.is_empty()
                && !p.starts_with("xor=")
                && (p.starts_with("slices=")
                    || p.starts_with("reverse_slices=")
                    || p.starts_with("h_slices=")
                    || p.starts_with("invert=")
                    || p.starts_with("rotate="))
        })
        .collect();
    if kept.is_empty() {
        None
    } else {
        Some(kept.join("&"))
    }
}

async fn fetch_comic_image_bytes(
    raw_url: &str,
    referer: Option<&str>,
    source: Option<&LegadoSource>,
) -> Result<(Vec<u8>, &'static str, Option<String>), String> {
    let (clean_url, custom_headers, fragment) = parse_comic_image_spec(raw_url);
    let trimmed = clean_url.trim();
    if let Some(rest) = trimmed.strip_prefix("data:image/") {
        if let Some((meta, b64)) = rest.split_once(',') {
            if meta.contains("base64") {
                let decoded = base64::engine::general_purpose::STANDARD
                    .decode(b64.trim())
                    .map_err(|e| format!("解析 data URI 图片失败: {e}"))?;
                let ext = detect_image_mime_ext(&decoded).map(|(_, e)| e).unwrap_or("png");
                return Ok((decoded, ext, filter_frontend_image_fragment(fragment.as_deref())));
            }
        }
    }
    if !trimmed.starts_with("http://") && !trimmed.starts_with("https://") {
        return Err("无效的漫画图片地址".to_string());
    }

    let client = if let Some(src) = source {
        reading_client(src, trimmed)?
    } else {
        build_http_client()?
    };
    let mut req = client.get(trimmed).header(USER_AGENT, COMIC_UA);
    if let Some(src) = source {
        if let Some(ref hdr) = src.header {
            let ht = hdr.trim();
            if ht.starts_with('{') {
                if let Some(serde_json::Value::Object(map)) = crate::legado::parse_loose_json_options(ht) {
                    for (k, v) in map {
                        if let Some(vs) = v.as_str() {
                            let lower = k.trim().to_ascii_lowercase();
                            if matches!(lower.as_str(), "user-agent" | "referer" | "accept-language" | "origin" | "cookie") {
                                if let (Ok(name), Ok(val)) = (
                                    reqwest::header::HeaderName::from_bytes(lower.as_bytes()),
                                    reqwest::header::HeaderValue::from_str(vs.trim()),
                                ) {
                                    req = req.header(name, val);
                                }
                            }
                        }
                    }
                }
            }
        }
    }
    let has_custom_referer = custom_headers.keys().any(|k| k.eq_ignore_ascii_case("referer"));
    if !has_custom_referer {
        if let Some(rf) = referer {
            let clean = rf.split('#').next().unwrap_or(rf).trim();
            if clean.starts_with("http://") || clean.starts_with("https://") {
                req = req.header(REFERER, clean);
            }
        } else if let Some(src) = source {
            let clean = src.book_source_url.split('#').next().unwrap_or(&src.book_source_url).trim();
            if clean.starts_with("http://") || clean.starts_with("https://") {
                req = req.header(REFERER, clean);
            }
        }
    }
    for (hk, hv) in &custom_headers {
        let lower = hk.trim().to_ascii_lowercase();
        if let (Ok(name), Ok(val)) = (
            reqwest::header::HeaderName::from_bytes(lower.as_bytes()),
            reqwest::header::HeaderValue::from_str(hv.trim()),
        ) {
            req = req.header(name, val);
        }
    }

    let resp = req
        .send()
        .await
        .map_err(|e| format!("拉取漫画图片失败: {e}"))?;
    // Auto-retry once WITHOUT Referer if a CDN rejects third-party Referers with 401/403
    let resp = if matches!(resp.status().as_u16(), 401 | 403) && !has_custom_referer {
        client
            .get(trimmed)
            .header(USER_AGENT, COMIC_UA)
            .send()
            .await
            .unwrap_or(resp)
    } else {
        resp
    };
    if !resp.status().is_success() {
        return Err(format!("漫画图片返回 HTTP {}", resp.status().as_u16()));
    }
    let raw_bytes = resp
        .bytes()
        .await
        .map_err(|e| format!("读取漫画图片数据失败: {e}"))?
        .to_vec();
    if raw_bytes.is_empty() || raw_bytes.len() > 20 * 1024 * 1024 {
        return Err("漫画图片为空或超过 20 MB".to_string());
    }
    let bytes = apply_generic_image_bytes_transform(raw_bytes, fragment.as_deref());
    let head_trim = bytes
        .iter()
        .skip_while(|b| b.is_ascii_whitespace())
        .take(16)
        .copied()
        .collect::<Vec<u8>>();
    let head_low = String::from_utf8_lossy(&head_trim).to_ascii_lowercase();
    if head_low.starts_with("<!doctype") || head_low.starts_with("<html") {
        return Err("图床返回了 HTML 页面而非图片（可能触发防盗链、需要代理或登录 Cookie）".to_string());
    }
    let ext = detect_image_mime_ext(&bytes).map(|(_, e)| e).unwrap_or("jpg");
    Ok((bytes, ext, filter_frontend_image_fragment(fragment.as_deref())))
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ComicTempCleanResult {
    pub removed_files: usize,
    pub freed_bytes: u64,
}

fn comic_temp_root(app: &AppHandle) -> Result<PathBuf, String> {
    let dir = app
        .path()
        .app_data_dir()
        .map_err(|e| format!("无法获取数据目录: {e}"))?
        .join("online_cache")
        .join("_comic_temp");
    fs::create_dir_all(&dir).map_err(|e| format!("创建漫画临时缓存目录失败: {e}"))?;
    Ok(dir)
}

fn sanitize_book_id(book_id: &str) -> String {
    let safe_id: String = book_id
        .chars()
        .filter(|c| c.is_ascii_alphanumeric() || *c == '_' || *c == '-')
        .take(64)
        .collect();
    if safe_id.is_empty() {
        "comic".to_string()
    } else {
        safe_id
    }
}

/// Evict oldest temporary comic image files when total bytes exceed `max_bytes` (LRU by mtime).
pub(crate) fn enforce_comic_temp_quota_in_dir(temp_root: &Path, max_bytes: u64) -> (usize, u64) {
    if max_bytes == 0 || !temp_root.is_dir() {
        return (0, 0);
    }
    let mut entries: Vec<(PathBuf, u64, u128)> = Vec::new();
    let mut total_bytes = 0u64;
    if let Ok(book_dirs) = fs::read_dir(temp_root) {
        for bd in book_dirs.flatten() {
            let p = bd.path();
            if !p.is_dir() || p.join(".pinned").is_file() {
                continue;
            }
            if let Ok(files) = fs::read_dir(&p) {
                for f in files.flatten() {
                    let fp = f.path();
                    if !fp.is_file() {
                        continue;
                    }
                    let Ok(meta) = f.metadata() else { continue };
                    let sz = meta.len();
                    let mtime = meta
                        .modified()
                        .ok()
                        .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
                        .map(|d| d.as_millis())
                        .unwrap_or(0);
                    total_bytes += sz;
                    entries.push((fp, sz, mtime));
                }
            }
        }
    }
    if total_bytes <= max_bytes {
        return (0, 0);
    }
    // Oldest first
    entries.sort_by_key(|(_, _, mt)| *mt);
    let target = max_bytes.saturating_mul(85) / 100;
    let mut removed = 0usize;
    let mut freed = 0u64;
    for (fp, sz, _) in entries {
        if total_bytes <= target {
            break;
        }
        if fs::remove_file(&fp).is_ok() {
            total_bytes = total_bytes.saturating_sub(sz);
            removed += 1;
            freed += sz;
        }
    }
    (removed, freed)
}

/// Release temporary un-saved comic images (also sweeps legacy `online_cache/*/imgs/` directories).
pub(crate) fn release_comic_temp_in_root(
    online_cache_root: &Path,
    book_id: Option<&str>,
    keep_keys: Option<&std::collections::HashSet<String>>,
) -> ComicTempCleanResult {
    let mut removed_files = 0usize;
    let mut freed_bytes = 0u64;

    let clean_dir = |dir: &Path, keep: Option<&std::collections::HashSet<String>>, rm_files: &mut usize, freed: &mut u64| {
        if !dir.is_dir() || dir.join(".pinned").is_file() {
            return;
        }
        let mut remaining = 0usize;
        if let Ok(files) = fs::read_dir(dir) {
            for f in files.flatten() {
                let fp = f.path();
                if !fp.is_file() {
                    continue;
                }
                let stem = fp.file_stem().and_then(|s| s.to_str()).unwrap_or("");
                if let Some(kset) = keep {
                    if kset.contains(stem) {
                        remaining += 1;
                        continue;
                    }
                }
                let sz = f.metadata().map(|m| m.len()).unwrap_or(0);
                if fs::remove_file(&fp).is_ok() {
                    *rm_files += 1;
                    *freed += sz;
                } else {
                    remaining += 1;
                }
            }
        }
        if remaining == 0 {
            let _ = fs::remove_dir(dir);
        }
    };

    let temp_root = online_cache_root.join("_comic_temp");
    if let Some(bid) = book_id {
        let safe = sanitize_book_id(bid);
        clean_dir(&temp_root.join(&safe), keep_keys, &mut removed_files, &mut freed_bytes);
        // Also clean legacy `online_cache/<book_id>/imgs`
        clean_dir(&online_cache_root.join(&safe).join("imgs"), keep_keys, &mut removed_files, &mut freed_bytes);
    } else {
        if let Ok(dirs) = fs::read_dir(&temp_root) {
            for d in dirs.flatten() {
                clean_dir(&d.path(), keep_keys, &mut removed_files, &mut freed_bytes);
            }
        }
        // Also sweep legacy `online_cache/*/imgs`
        if let Ok(dirs) = fs::read_dir(online_cache_root) {
            for d in dirs.flatten() {
                let p = d.path();
                if p.is_dir() && d.file_name() != "_comic_temp" {
                    clean_dir(&p.join("imgs"), keep_keys, &mut removed_files, &mut freed_bytes);
                }
            }
        }
    }

    ComicTempCleanResult {
        removed_files,
        freed_bytes,
    }
}

pub fn cleanup_all_temp_comic_images(app: &AppHandle) -> ComicTempCleanResult {
    let Ok(root) = app.path().app_data_dir() else {
        return ComicTempCleanResult { removed_files: 0, freed_bytes: 0 };
    };
    release_comic_temp_in_root(&root.join("online_cache"), None, None)
}

#[tauri::command]
pub fn comic_release_temp_images(
    app: AppHandle,
    book_id: Option<String>,
    keep_urls: Option<Vec<String>>,
) -> Result<ComicTempCleanResult, String> {
    let cache_root = app
        .path()
        .app_data_dir()
        .map_err(|e| format!("无法获取数据目录: {e}"))?
        .join("online_cache");
    let keep_keys = keep_urls.map(|urls| {
        urls.into_iter()
            .map(|u| {
                let (clean, _, _) = parse_comic_image_spec(&u);
                hash_token("img", clean.trim())
            })
            .collect::<std::collections::HashSet<String>>()
    });
    Ok(release_comic_temp_in_root(
        &cache_root,
        book_id.as_deref(),
        keep_keys.as_ref(),
    ))
}

#[tauri::command]
pub async fn comic_fetch_remote_image(
    app: AppHandle,
    book_id: String,
    url: String,
    referer: Option<String>,
    source: Option<LegadoSource>,
    force_refresh: Option<bool>,
    max_cache_mb: Option<u64>,
) -> Result<String, String> {
    let (clean_url, _custom_headers, fragment) = parse_comic_image_spec(&url);
    let trimmed = clean_url.trim();
    if trimmed.starts_with("data:image/") {
        return Ok(trimmed.to_string());
    }
    if !trimmed.starts_with("http://") && !trimmed.starts_with("https://") {
        return Err("无效的漫画图片地址".to_string());
    }
    let id_folder = sanitize_book_id(&book_id);
    let temp_root = comic_temp_root(&app)?;
    let img_dir = temp_root.join(&id_folder);
    fs::create_dir_all(&img_dir).map_err(|e| format!("创建漫画图片缓存目录失败: {e}"))?;

    let key = hash_token("img", trimmed);
    let frontend_frag = filter_frontend_image_fragment(fragment.as_deref());
    let format_out = |token: String, bust: bool| -> String {
        let mut s = format!("http://bmedia.localhost/file/{token}");
        if bust {
            let ms = std::time::SystemTime::now()
                .duration_since(UNIX_EPOCH)
                .map(|d| d.as_millis())
                .unwrap_or(0);
            s.push_str(&format!("?t={ms}"));
        }
        if let Some(ref f) = frontend_frag {
            s.push('#');
            s.push_str(f);
        }
        s
    };

    if !force_refresh.unwrap_or(false) {
        for ext in ["jpg", "png", "webp", "gif", "bmp", "avif"] {
            let cached_path = img_dir.join(format!("{key}.{ext}"));
            if cached_path.is_file() {
                let token = register_file_token(&cached_path);
                return Ok(format_out(token, false));
            }
        }
    }

    let (bytes, ext, _) = fetch_comic_image_bytes(&url, referer.as_deref(), source.as_ref()).await?;
    let out_path = img_dir.join(format!("{key}.{ext}"));
    fs::write(&out_path, &bytes).map_err(|e| format!("缓存漫画图片失败: {e}"))?;

    // Auto-enforce temp comic cache disk quota (default 120 MB) so un-saved comic images never bloat disk
    let quota_mb = max_cache_mb.unwrap_or(120).clamp(20, 2048);
    let _ = enforce_comic_temp_quota_in_dir(&temp_root, quota_mb * 1024 * 1024);

    let token = register_file_token(&out_path);
    Ok(format_out(token, force_refresh.unwrap_or(false)))
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ComicDownloadResult {
    pub filepath: String,
    pub format: String,
    pub saved_chapters: usize,
    pub failed_chapters: usize,
    pub saved_images: usize,
    pub failed_images: usize,
    pub cancelled: bool,
    pub first_error: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct ComicDownloadProgressEvent {
    done: usize,
    total: usize,
    failed: usize,
    chapter_title: String,
}

fn sanitize_comic_fs_name(raw: &str, max_chars: usize) -> String {
    let cleaned: String = raw
        .trim()
        .chars()
        .map(|c| match c {
            '<' | '>' | ':' | '"' | '/' | '\\' | '|' | '?' | '*' => '_',
            c if c.is_control() => '_',
            _ => c,
        })
        .take(max_chars)
        .collect();
    let trimmed = cleaned.trim_matches(|c| c == '.' || c == ' ' || c == '_');
    if trimmed.is_empty() {
        "untitled".to_string()
    } else {
        trimmed.to_string()
    }
}

#[tauri::command]
pub async fn legado_download_comic(
    app: AppHandle,
    cancel: State<'_, LegadoDownloadCancel>,
    source: LegadoSource,
    book_name: String,
    chapters: Vec<ChapterItem>,
    save_dir: String,
    format: String,
) -> Result<ComicDownloadResult, String> {
    if chapters.is_empty() {
        return Err("没有可下载的漫画章节".to_string());
    }
    let dir = PathBuf::from(save_dir.trim());
    if save_dir.trim().is_empty() {
        return Err("请先选择本地保存目录".to_string());
    }
    fs::create_dir_all(&dir).map_err(|e| format!("无法创建保存目录: {e}"))?;

    let is_cbz = !format.trim().eq_ignore_ascii_case("folder");
    let safe_book = sanitize_comic_fs_name(&book_name, 80);
    cancel.reset();

    let (target_path, mut zip_writer, root_folder) = if is_cbz {
        let mut candidate = dir.join(format!("{safe_book}.cbz"));
        for idx in 2..=999 {
            if !candidate.exists() {
                break;
            }
            candidate = dir.join(format!("{safe_book} ({idx}).cbz"));
        }
        let file = File::create(&candidate).map_err(|e| format!("创建 CBZ 文件失败: {e}"))?;
        (candidate, Some(zip::ZipWriter::new(file)), None)
    } else {
        let mut folder = dir.join(&safe_book);
        for idx in 2..=999 {
            if !folder.exists() {
                break;
            }
            folder = dir.join(format!("{safe_book} ({idx})"));
        }
        fs::create_dir_all(&folder).map_err(|e| format!("创建漫画文件夹失败: {e}"))?;
        (folder.clone(), None, Some(folder))
    };

    let total = chapters.len();
    let mut saved_chapters = 0usize;
    let mut failed_chapters = 0usize;
    let mut saved_images = 0usize;
    let mut failed_images = 0usize;
    let mut first_error: Option<String> = None;
    let mut cancelled = false;

    for (ch_idx, ch) in chapters.iter().enumerate() {
        if cancel.is_stopped() {
            cancelled = true;
            break;
        }
        let _ = app.emit(
            "legado-download-progress",
            ComicDownloadProgressEvent {
                done: ch_idx,
                total,
                failed: failed_chapters,
                chapter_title: format!("解析「{}」图集…", ch.title),
            },
        );
        let raw_text = match legado_fetch_chapter(source.clone(), ch.url.clone()).await {
            Ok(t) => t,
            Err(e) => {
                failed_chapters += 1;
                if first_error.is_none() {
                    first_error = Some(e);
                }
                continue;
            }
        };
        let urls: Vec<String> = raw_text
            .strip_prefix("__COMIC_IMAGES__\n")
            .unwrap_or(&raw_text)
            .lines()
            .map(str::trim)
            .filter(|s| s.starts_with("http://") || s.starts_with("https://") || s.starts_with("data:image/"))
            .map(ToString::to_string)
            .collect();
        if urls.is_empty() {
            failed_chapters += 1;
            if first_error.is_none() {
                first_error = Some(format!("「{}」未解析到图片", ch.title));
            }
            continue;
        }

        let safe_ch = sanitize_comic_fs_name(&ch.title, 60);
        let ch_folder_name = format!("{:03}_{}", ch_idx + 1, safe_ch);
        let ch_disk_dir = root_folder.as_ref().map(|rf| rf.join(&ch_folder_name));
        if let Some(ref d) = ch_disk_dir {
            let _ = fs::create_dir_all(d);
        }

        // Fetch up to 4 images concurrently per chapter with 1 auto-retry
        let sem = std::sync::Arc::new(tokio::sync::Semaphore::new(4));
        let mut handles = Vec::with_capacity(urls.len());
        for (img_idx, img_url) in urls.iter().enumerate() {
            let permit = sem.clone();
            let u = img_url.clone();
            let rf = ch.url.clone();
            let src = source.clone();
            handles.push(tokio::spawn(async move {
                let _g = permit.acquire_owned().await.ok();
                let mut last_err = String::new();
                for attempt in 0..2 {
                    match fetch_comic_image_bytes(&u, Some(&rf), Some(&src)).await {
                        Ok((bytes, ext, _)) => return (img_idx, Ok((bytes, ext))),
                        Err(e) => {
                            last_err = e;
                            if attempt == 0 {
                                tokio::time::sleep(std::time::Duration::from_millis(500)).await;
                            }
                        }
                    }
                }
                (img_idx, Err(last_err))
            }));
        }

        let mut results: Vec<(usize, Result<(Vec<u8>, &'static str), String>)> = Vec::with_capacity(handles.len());
        for h in handles {
            if cancel.is_stopped() {
                cancelled = true;
                break;
            }
            if let Ok(item) = h.await {
                results.push(item);
            }
        }
        results.sort_by_key(|(idx, _)| *idx);

        let mut ch_saved = 0usize;
        for (img_idx, res) in results {
            match res {
                Ok((bytes, ext)) => {
                    let fname = format!("{:03}.{ext}", img_idx + 1);
                    if let Some(ref mut zw) = zip_writer {
                        let entry_name = format!("{ch_folder_name}/{fname}");
                        let opts = zip::write::SimpleFileOptions::default()
                            .compression_method(zip::CompressionMethod::Stored);
                        if zw.start_file(&entry_name, opts).is_ok() && zw.write_all(&bytes).is_ok() {
                            ch_saved += 1;
                            saved_images += 1;
                        } else {
                            failed_images += 1;
                        }
                    } else if let Some(ref d) = ch_disk_dir {
                        if fs::write(d.join(&fname), &bytes).is_ok() {
                            ch_saved += 1;
                            saved_images += 1;
                        } else {
                            failed_images += 1;
                        }
                    }
                }
                Err(e) => {
                    failed_images += 1;
                    if first_error.is_none() {
                        first_error = Some(e);
                    }
                }
            }
        }

        if ch_saved > 0 {
            saved_chapters += 1;
        } else {
            failed_chapters += 1;
        }
        let _ = app.emit(
            "legado-download-progress",
            ComicDownloadProgressEvent {
                done: ch_idx + 1,
                total,
                failed: failed_chapters,
                chapter_title: format!("{}（已存 {} 图）", ch.title, ch_saved),
            },
        );
        if cancelled {
            break;
        }
    }

    if let Some(zw) = zip_writer {
        let _ = zw.finish();
    }
    if saved_images == 0 && target_path.exists() {
        if is_cbz {
            let _ = fs::remove_file(&target_path);
        } else {
            let _ = fs::remove_dir_all(&target_path);
        }
        return Err(first_error.unwrap_or_else(|| "未能成功下载任何漫画图片".to_string()));
    }

    Ok(ComicDownloadResult {
        filepath: target_path.to_string_lossy().to_string(),
        format: if is_cbz { "cbz".to_string() } else { "folder".to_string() },
        saved_chapters,
        failed_chapters,
        saved_images,
        failed_images,
        cancelled,
        first_error,
    })
}

fn error_response(status: StatusCode, msg: &str) -> Response<Vec<u8>> {
    Response::builder()
        .status(status)
        .header(header::CONTENT_TYPE, "text/plain; charset=utf-8")
        .header(header::ACCESS_CONTROL_ALLOW_ORIGIN, "*")
        .body(msg.as_bytes().to_vec())
        .unwrap_or_else(|_| Response::new(Vec::new()))
}

fn serve_local_file_with_range(path: &Path, range_header: Option<&str>, force_pdf: bool) -> Response<Vec<u8>> {
    let mut file = match File::open(path) {
        Ok(f) => f,
        Err(_) => return error_response(StatusCode::NOT_FOUND, "File not found"),
    };
    let total = match file.metadata() {
        Ok(m) => m.len(),
        Err(_) => return error_response(StatusCode::INTERNAL_SERVER_ERROR, "Stat failed"),
    };
    let mime = if force_pdf {
        "application/pdf"
    } else {
        mime_for_path(&path.to_string_lossy())
    };

    if let Some(range) = range_header.and_then(|s| s.strip_prefix("bytes=")) {
        if let Some((start_s, end_s)) = range.split_once('-') {
            let start = start_s.trim().parse::<u64>().unwrap_or(0);
            let max_end = total.saturating_sub(1);
            let end = end_s
                .trim()
                .parse::<u64>()
                .ok()
                .map(|e| e.min(max_end))
                .unwrap_or_else(|| (start + 4 * 1024 * 1024 - 1).min(max_end));
            if start < total && start <= end {
                let len = (end - start + 1) as usize;
                let mut buf = vec![0u8; len];
                if file.seek(SeekFrom::Start(start)).is_ok() && file.read_exact(&mut buf).is_ok() {
                    return Response::builder()
                        .status(StatusCode::PARTIAL_CONTENT)
                        .header(header::CONTENT_TYPE, mime)
                        .header(header::CONTENT_DISPOSITION, "inline")
                        .header(header::ACCEPT_RANGES, "bytes")
                        .header(header::CONTENT_RANGE, format!("bytes {start}-{end}/{total}"))
                        .header(header::CONTENT_LENGTH, len.to_string())
                        .header(header::ACCESS_CONTROL_ALLOW_ORIGIN, "*")
                        .body(buf)
                        .unwrap_or_else(|_| Response::new(Vec::new()));
                }
            }
        }
    }

    let mut buf = Vec::with_capacity(total.min(64 * 1024 * 1024) as usize);
    if file.read_to_end(&mut buf).is_err() {
        return error_response(StatusCode::INTERNAL_SERVER_ERROR, "Read failed");
    }
    Response::builder()
        .status(StatusCode::OK)
        .header(header::CONTENT_TYPE, mime)
        .header(header::CONTENT_DISPOSITION, "inline")
        .header(header::ACCEPT_RANGES, "bytes")
        .header(header::CONTENT_LENGTH, buf.len().to_string())
        .header(header::CACHE_CONTROL, "public, max-age=3600")
        .header(header::ACCESS_CONTROL_ALLOW_ORIGIN, "*")
        .body(buf)
        .unwrap_or_else(|_| Response::new(Vec::new()))
}

pub fn handle_bmedia_protocol<R: tauri::Runtime>(
    _ctx: UriSchemeContext<'_, R>,
    request: Request<Vec<u8>>,
) -> Response<Vec<u8>> {
    let uri_path = request.uri().path();
    let trimmed = uri_path.trim_start_matches('/');
    let parts: Vec<&str> = trimmed.split('/').filter(|s| !s.is_empty()).collect();
    if parts.len() < 2 {
        return error_response(StatusCode::BAD_REQUEST, "Invalid media path");
    }
    let range_hdr = request
        .headers()
        .get(header::RANGE)
        .and_then(|v| v.to_str().ok());

    match parts[0] {
        "pdf" | "file" => {
            let token = parts[1];
            let path = registry()
                .lock()
                .ok()
                .and_then(|g| g.files.get(token).cloned());
            match path {
                Some(p) => serve_local_file_with_range(&p, range_hdr, parts[0] == "pdf"),
                None => error_response(StatusCode::NOT_FOUND, "Unknown media token"),
            }
        }
        "cbz" if parts.len() >= 3 => {
            let token = parts[1];
            let Ok(idx) = parts[2].parse::<usize>() else {
                return error_response(StatusCode::BAD_REQUEST, "Invalid page index");
            };
            let target = registry()
                .lock()
                .ok()
                .and_then(|g| {
                    g.comics
                        .get(token)
                        .and_then(|(p, list)| list.get(idx).map(|name| (p.clone(), name.clone())))
                });
            let Some((archive_path, entry_name)) = target else {
                return error_response(StatusCode::NOT_FOUND, "Comic page not found");
            };
            let Ok(file) = File::open(&archive_path) else {
                return error_response(StatusCode::NOT_FOUND, "Comic archive missing");
            };
            let Ok(mut archive) = zip::ZipArchive::new(file) else {
                return error_response(StatusCode::INTERNAL_SERVER_ERROR, "Invalid archive");
            };
            let Ok(mut entry) = archive.by_name(&entry_name) else {
                return error_response(StatusCode::NOT_FOUND, "Entry not found");
            };
            let mut buf = Vec::with_capacity(entry.size().min(20 * 1024 * 1024) as usize);
            if entry.read_to_end(&mut buf).is_err() {
                return error_response(StatusCode::INTERNAL_SERVER_ERROR, "Failed to read entry");
            }
            let mime = detect_image_mime_ext(&buf)
                .map(|(m, _)| m)
                .unwrap_or_else(|| mime_for_path(&entry_name));
            Response::builder()
                .status(StatusCode::OK)
                .header(header::CONTENT_TYPE, mime)
                .header(header::CONTENT_LENGTH, buf.len().to_string())
                .header(header::CACHE_CONTROL, "public, max-age=3600")
                .header(header::ACCESS_CONTROL_ALLOW_ORIGIN, "*")
                .body(buf)
                .unwrap_or_else(|_| Response::new(Vec::new()))
        }
        _ => error_response(StatusCode::NOT_FOUND, "Unsupported media route"),
    }
}

#[cfg(test)]
mod media_tests {
    use super::*;

    #[test]
    fn comic_image_spec_and_generic_transform() {
        let (url, hdrs, frag) = parse_comic_image_spec(
            r#"https://img.example.com/01.jpg#xor=5A&slices=10@Header:{Referer:"https://comic.example.com"}"#,
        );
        assert_eq!(url, "https://img.example.com/01.jpg");
        assert_eq!(hdrs.get("Referer").map(String::as_str), Some("https://comic.example.com"));
        assert_eq!(frag.as_deref(), Some("xor=5A&slices=10"));
        assert_eq!(filter_frontend_image_fragment(frag.as_deref()).as_deref(), Some("slices=10"));

        // XOR round-trip verifies PNG magic header recovery (>= 12 bytes required by MIME detector)
        let png_magic = vec![0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A, 0x00, 0x00, 0x00, 0x0D];
        let scrambled: Vec<u8> = png_magic.iter().map(|b| b ^ 0x5A).collect();
        let restored = apply_generic_image_bytes_transform(scrambled, Some("xor=5A&slices=10"));
        assert_eq!(restored, png_magic);
        assert_eq!(detect_image_mime_ext(&restored), Some(("image/png", "png")));
    }

    #[test]
    fn comic_fs_name_sanitizes_invalid_chars() {
        assert_eq!(sanitize_comic_fs_name("  第01话: 暴走/测试?*  ", 40), "第01话_ 暴走_测试");
        assert_eq!(sanitize_comic_fs_name("...", 40), "untitled");
    }

    #[test]
    fn comic_temp_cache_quota_and_release() {
        let tmp = std::env::temp_dir().join(format!("buzhunshi_comic_temp_{}", std::process::id()));
        let _ = fs::remove_dir_all(&tmp);
        let temp_book = tmp.join("_comic_temp").join("lg_c1");
        fs::create_dir_all(&temp_book).unwrap();

        let keep_key = hash_token("img", "https://cdn.example.com/keep.jpg");
        let drop_key = hash_token("img", "https://cdn.example.com/old.jpg");
        fs::write(temp_book.join(format!("{keep_key}.jpg")), vec![1u8; 600]).unwrap();
        fs::write(temp_book.join(format!("{drop_key}.jpg")), vec![2u8; 600]).unwrap();

        // 1. Keep only current chapter key while releasing old chapter images
        let mut keep = std::collections::HashSet::new();
        keep.insert(keep_key.clone());
        let res1 = release_comic_temp_in_root(&tmp, Some("lg_c1"), Some(&keep));
        assert_eq!(res1.removed_files, 1);
        assert_eq!(res1.freed_bytes, 600);
        assert!(temp_book.join(format!("{keep_key}.jpg")).is_file());
        assert!(!temp_book.join(format!("{drop_key}.jpg")).exists());

        // 2. Full release on exit removes everything unpinned
        let res2 = release_comic_temp_in_root(&tmp, None, None);
        assert_eq!(res2.removed_files, 1);
        assert!(!temp_book.join(format!("{keep_key}.jpg")).exists());

        let _ = fs::remove_dir_all(&tmp);
    }
}
