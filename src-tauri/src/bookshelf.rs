use base64::Engine;
use reqwest::header::{REFERER, USER_AGENT};
use serde::{Deserialize, Serialize};
use std::collections::hash_map::DefaultHasher;
use std::collections::HashMap;
use std::fs;
use std::hash::{Hash, Hasher};
use std::io::Read;
use std::path::{Path, PathBuf};
use tauri::{AppHandle, Manager};

use crate::legado::{build_http_client, fetch_chapter_content_inner, LegadoSource};

const COVER_UA: &str = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36";

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase", default)]
pub struct BookMetaEntry {
    pub title: Option<String>,
    pub author: Option<String>,
    pub intro: Option<String>,
    pub group: Option<String>,
    pub pinned: bool,
    pub cover_file: Option<String>,
    pub source_name: Option<String>,
    pub is_online: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase", default)]
pub struct BookshelfMeta {
    pub groups: Vec<String>,
    pub books: HashMap<String, BookMetaEntry>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CoverPayload {
    pub cover_file: String,
    pub data_uri: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct OnlineChapterResult {
    pub text: String,
    pub from_cache: bool,
    pub cached_count: usize,
}

fn app_root(app: &AppHandle) -> Result<PathBuf, String> {
    let dir = app
        .path()
        .app_data_dir()
        .map_err(|e| format!("无法获取应用数据目录: {e}"))?;
    fs::create_dir_all(&dir).map_err(|e| format!("创建数据目录失败: {e}"))?;
    Ok(dir)
}

fn covers_dir(app: &AppHandle) -> Result<PathBuf, String> {
    let dir = app_root(app)?.join("covers");
    fs::create_dir_all(&dir).map_err(|e| format!("创建封面目录失败: {e}"))?;
    Ok(dir)
}

fn online_book_dir(app: &AppHandle, book_id: &str) -> Result<PathBuf, String> {
    let safe: String = book_id
        .chars()
        .filter(|c| c.is_ascii_alphanumeric() || *c == '_' || *c == '-')
        .take(64)
        .collect();
    let name = if safe.is_empty() { "book".to_string() } else { safe };
    let dir = app_root(app)?.join("online_cache").join(name);
    fs::create_dir_all(&dir).map_err(|e| format!("创建在线缓存目录失败: {e}"))?;
    Ok(dir)
}

fn hash_hex(input: &str) -> String {
    let mut h = DefaultHasher::new();
    input.hash(&mut h);
    format!("{:016x}", h.finish())
}

fn detect_image_mime_and_ext(bytes: &[u8]) -> Option<(&'static str, &'static str)> {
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
    None
}

fn bytes_to_data_uri(bytes: &[u8], mime: &str) -> String {
    let b64 = base64::engine::general_purpose::STANDARD.encode(bytes);
    format!("data:{mime};base64,{b64}")
}

fn read_cover_file_as_payload(dir: &Path, filename: &str) -> Option<CoverPayload> {
    let clean = Path::new(filename).file_name()?.to_str()?;
    let path = dir.join(clean);
    let bytes = fs::read(&path).ok()?;
    let (mime, _) = detect_image_mime_and_ext(&bytes)?;
    Some(CoverPayload {
        cover_file: clean.to_string(),
        data_uri: bytes_to_data_uri(&bytes, mime),
    })
}

/* ============================================================================
   Bookshelf Metadata Commands (Groups, Pinning, Author, Cover Mapping)
   ============================================================================ */

#[tauri::command]
pub fn bookshelf_load_meta(app: AppHandle) -> Result<BookshelfMeta, String> {
    let path = app_root(&app)?.join("bookshelf_meta.json");
    if !path.is_file() {
        return Ok(BookshelfMeta::default());
    }
    let raw = fs::read_to_string(&path).map_err(|e| format!("读取书架元数据失败: {e}"))?;
    Ok(serde_json::from_str(&raw).unwrap_or_default())
}

#[tauri::command]
pub fn bookshelf_save_meta(app: AppHandle, meta: BookshelfMeta) -> Result<bool, String> {
    let path = app_root(&app)?.join("bookshelf_meta.json");
    let data = serde_json::to_string_pretty(&meta).map_err(|e| format!("序列化书架元数据失败: {e}"))?;
    fs::write(&path, data).map_err(|e| format!("保存书架元数据失败: {e}"))?;
    Ok(true)
}

/// Remove temporary remote cover files (`r_*`) that are NOT referenced by any book on the bookshelf.
pub(crate) fn cleanup_orphan_remote_covers_in_dir(
    root: &Path,
    active_paths: Option<&[String]>,
) -> usize {
    let meta_path = root.join("bookshelf_meta.json");
    let mut meta: BookshelfMeta = fs::read_to_string(&meta_path)
        .ok()
        .and_then(|raw| serde_json::from_str(&raw).ok())
        .unwrap_or_default();

    // If caller provides the exact active bookshelf filepaths, prune stale entries for removed online books
    if let Some(active) = active_paths {
        let active_set: std::collections::HashSet<&str> = active.iter().map(String::as_str).collect();
        let before = meta.books.len();
        meta.books.retain(|fp, entry| {
            if active_set.contains(fp.as_str()) {
                return true;
            }
            // Drop stale online book metadata once removed from bookshelf so its cover is also cleaned
            !(entry.is_online || fp.starts_with("legado-book:"))
        });
        if meta.books.len() != before {
            if let Ok(json) = serde_json::to_string_pretty(&meta) {
                let _ = fs::write(&meta_path, json);
            }
        }
    }

    let keep_covers: std::collections::HashSet<String> = meta
        .books
        .values()
        .filter_map(|e| e.cover_file.clone())
        .collect();

    let dir = root.join("covers");
    let Ok(entries) = fs::read_dir(&dir) else {
        return 0;
    };
    let mut removed = 0usize;
    for entry in entries.flatten() {
        let path = entry.path();
        if !path.is_file() {
            continue;
        }
        let Some(name) = path.file_name().and_then(|n| n.to_str()) else {
            continue;
        };
        // Only purge unreferenced remote search/discovery covers (`r_*`)
        if name.starts_with("r_") && !keep_covers.contains(name) && fs::remove_file(&path).is_ok() {
            removed += 1;
        }
    }
    removed
}

pub fn cleanup_orphan_remote_covers(app: &AppHandle, active_paths: Option<&[String]>) -> usize {
    let Ok(root) = app_root(app) else {
        return 0;
    };
    cleanup_orphan_remote_covers_in_dir(&root, active_paths)
}

#[tauri::command]
pub fn bookshelf_cleanup_unused_covers(
    app: AppHandle,
    active_paths: Vec<String>,
) -> Result<usize, String> {
    let root = app_root(&app)?;
    Ok(cleanup_orphan_remote_covers_in_dir(&root, Some(&active_paths)))
}

/* ============================================================================
   Cover Cache & Extraction Commands (Remote Proxy / EPUB Extract / Local Pick)
   ============================================================================ */

#[tauri::command]
pub fn book_read_cover(app: AppHandle, cover_file: String) -> Result<Option<CoverPayload>, String> {
    let dir = covers_dir(&app)?;
    Ok(read_cover_file_as_payload(&dir, &cover_file))
}

#[tauri::command]
pub async fn book_fetch_remote_cover(
    app: AppHandle,
    url: String,
    referer: Option<String>,
) -> Result<Option<CoverPayload>, String> {
    let trimmed = url.trim();
    if !trimmed.starts_with("http://") && !trimmed.starts_with("https://") {
        return Ok(None);
    }
    let dir = covers_dir(&app)?;
    let key = hash_hex(trimmed);
    for ext in ["jpg", "png", "webp", "gif", "bmp"] {
        let candidate = format!("r_{key}.{ext}");
        if let Some(hit) = read_cover_file_as_payload(&dir, &candidate) {
            return Ok(Some(hit));
        }
    }

    let client = build_http_client()?;
    let mut req = client.get(trimmed).header(USER_AGENT, COVER_UA);
    if let Some(ref rf) = referer {
        let clean_rf = rf.split('#').next().unwrap_or(rf).trim();
        if clean_rf.starts_with("http://") || clean_rf.starts_with("https://") {
            req = req.header(REFERER, clean_rf);
        }
    }
    let resp = match req.send().await {
        Ok(r) if r.status().is_success() => r,
        _ => return Ok(None),
    };
    let bytes = match resp.bytes().await {
        Ok(b) if !b.is_empty() && b.len() <= 5 * 1024 * 1024 => b,
        _ => return Ok(None),
    };
    let Some((mime, ext)) = detect_image_mime_and_ext(&bytes) else {
        return Ok(None);
    };
    let filename = format!("r_{key}.{ext}");
    let _ = fs::write(dir.join(&filename), &bytes);
    Ok(Some(CoverPayload {
        cover_file: filename,
        data_uri: bytes_to_data_uri(&bytes, mime),
    }))
}

#[tauri::command]
pub fn book_pick_cover(app: AppHandle) -> Result<Option<CoverPayload>, String> {
    #[cfg(not(any(target_os = "android", target_os = "ios")))]
    {
        let picked = rfd::FileDialog::new()
            .set_title("选择书籍封面图片")
            .add_filter("图片文件", &["jpg", "jpeg", "png", "webp", "bmp", "gif"])
            .pick_file();
        let Some(path) = picked else {
            return Ok(None);
        };
        let bytes = fs::read(&path).map_err(|e| format!("读取封面图片失败: {e}"))?;
        return book_save_cover_bytes(app, path.to_string_lossy().to_string(), bytes);
    }
    #[cfg(any(target_os = "android", target_os = "ios"))]
    {
        let _ = app;
        Ok(None)
    }
}

#[tauri::command]
pub fn book_save_cover_bytes(
    app: AppHandle,
    filename: String,
    bytes: Vec<u8>,
) -> Result<Option<CoverPayload>, String> {
    if bytes.len() > 8 * 1024 * 1024 {
        return Err("封面图片请小于 8 MB".to_string());
    }
    let Some((mime, ext)) = detect_image_mime_and_ext(&bytes) else {
        return Err("不支持的图片格式".to_string());
    };
    let dir = covers_dir(&app)?;
    let key = hash_hex(&format!("{}:{}", filename, bytes.len()));
    let out_name = format!("c_{key}.{ext}");
    fs::write(dir.join(&out_name), &bytes).map_err(|e| format!("保存封面失败: {e}"))?;
    Ok(Some(CoverPayload {
        cover_file: out_name,
        data_uri: bytes_to_data_uri(&bytes, mime),
    }))
}

fn resolve_zip_rel(base_file: &str, rel: &str) -> String {
    let clean_rel = rel.trim().split(['?', '#']).next().unwrap_or("");
    if let Some(slash) = base_file.rfind('/') {
        let base_dir = &base_file[..=slash];
        let combined = format!("{base_dir}{clean_rel}");
        let mut stack: Vec<&str> = Vec::new();
        for seg in combined.split('/') {
            match seg {
                "" | "." => {}
                ".." => {
                    stack.pop();
                }
                other => stack.push(other),
            }
        }
        stack.join("/")
    } else {
        clean_rel.to_string()
    }
}

#[tauri::command]
pub fn book_extract_epub_cover(app: AppHandle, filepath: String) -> Result<Option<CoverPayload>, String> {
    let src_path = Path::new(&filepath);
    if !src_path.is_file() {
        return Ok(None);
    }
    let dir = covers_dir(&app)?;
    let key = hash_hex(&filepath);
    for ext in ["jpg", "png", "webp", "gif", "bmp"] {
        let candidate = format!("e_{key}.{ext}");
        if let Some(hit) = read_cover_file_as_payload(&dir, &candidate) {
            return Ok(Some(hit));
        }
    }

    let file = match fs::File::open(src_path) {
        Ok(f) => f,
        Err(_) => return Ok(None),
    };
    let mut archive = match zip::ZipArchive::new(file) {
        Ok(a) => a,
        Err(_) => return Ok(None),
    };

    // 1. Locate OPF path via META-INF/container.xml
    let mut opf_path = String::new();
    if let Ok(mut entry) = archive.by_name("META-INF/container.xml") {
        let mut xml = String::new();
        let _ = entry.read_to_string(&mut xml);
        if let Ok(re) = regex::Regex::new(r#"full-path\s*=\s*["']([^"']+)["']"#) {
            if let Some(cap) = re.captures(&xml) {
                opf_path = cap[1].to_string();
            }
        }
    }
    if opf_path.is_empty() {
        for idx in 0..archive.len() {
            if let Ok(f) = archive.by_index(idx) {
                if f.name().to_ascii_lowercase().ends_with(".opf") {
                    opf_path = f.name().to_string();
                    break;
                }
            }
        }
    }

    let mut cover_candidates: Vec<String> = Vec::new();
    if !opf_path.is_empty() {
        if let Ok(mut opf_entry) = archive.by_name(&opf_path) {
            let mut opf_xml = String::new();
            let _ = opf_entry.read_to_string(&mut opf_xml);
            let mut cover_id = String::new();
            if let Ok(re_meta) = regex::Regex::new(r#"(?i)<meta[^>]+name\s*=\s*["']cover["'][^>]+content\s*=\s*["']([^"']+)["']"#) {
                if let Some(cap) = re_meta.captures(&opf_xml) {
                    cover_id = cap[1].to_string();
                }
            }
            if cover_id.is_empty() {
                if let Ok(re_meta2) = regex::Regex::new(r#"(?i)<meta[^>]+content\s*=\s*["']([^"']+)["'][^>]+name\s*=\s*["']cover["']"#) {
                    if let Some(cap) = re_meta2.captures(&opf_xml) {
                        cover_id = cap[1].to_string();
                    }
                }
            }
            if let Ok(re_item) = regex::Regex::new(r#"(?is)<item\b[^>]+>"#) {
                let re_id = regex::Regex::new(r#"(?i)\bid\s*=\s*["']([^"']+)["']"#).unwrap();
                let re_href = regex::Regex::new(r#"(?i)\bhref\s*=\s*["']([^"']+)["']"#).unwrap();
                let re_props = regex::Regex::new(r#"(?i)\bproperties\s*=\s*["']([^"']+)["']"#).unwrap();
                let re_mt = regex::Regex::new(r#"(?i)\bmedia-type\s*=\s*["']([^"']+)["']"#).unwrap();
                for m in re_item.find_iter(&opf_xml) {
                    let tag = m.as_str();
                    let mt = re_mt.captures(tag).map(|c| c[1].to_ascii_lowercase()).unwrap_or_default();
                    if !mt.starts_with("image/") {
                        continue;
                    }
                    let href = match re_href.captures(tag) {
                        Some(c) => c[1].to_string(),
                        None => continue,
                    };
                    let id = re_id.captures(tag).map(|c| c[1].to_string()).unwrap_or_default();
                    let props = re_props.captures(tag).map(|c| c[1].to_ascii_lowercase()).unwrap_or_default();
                    let resolved = resolve_zip_rel(&opf_path, &href);
                    if props.contains("cover-image") || (!cover_id.is_empty() && id == cover_id) {
                        cover_candidates.insert(0, resolved);
                    } else if id.to_ascii_lowercase().contains("cover") || href.to_ascii_lowercase().contains("cover") {
                        cover_candidates.push(resolved);
                    }
                }
            }
        }
    }

    // Fallback: any image entry named *cover*
    if cover_candidates.is_empty() {
        for idx in 0..archive.len() {
            if let Ok(f) = archive.by_index(idx) {
                let low = f.name().to_ascii_lowercase();
                if low.contains("cover") && (low.ends_with(".jpg") || low.ends_with(".jpeg") || low.ends_with(".png") || low.ends_with(".webp")) {
                    cover_candidates.push(f.name().to_string());
                    break;
                }
            }
        }
    }

    for cand in cover_candidates {
        if let Ok(mut entry) = archive.by_name(&cand) {
            if entry.size() > 8 * 1024 * 1024 {
                continue;
            }
            let mut bytes = Vec::new();
            if entry.read_to_end(&mut bytes).is_ok() {
                if let Some((mime, ext)) = detect_image_mime_and_ext(&bytes) {
                    let filename = format!("e_{key}.{ext}");
                    let _ = fs::write(dir.join(&filename), &bytes);
                    return Ok(Some(CoverPayload {
                        cover_file: filename,
                        data_uri: bytes_to_data_uri(&bytes, mime),
                    }));
                }
            }
        }
    }

    Ok(None)
}

/* ============================================================================
   Online Stream-and-Cache (边看边下) Local Disk Chapter Cache Commands
   ============================================================================ */

fn count_cached_chapters(dir: &Path) -> usize {
    let Ok(entries) = fs::read_dir(dir) else { return 0 };
    entries
        .filter_map(|e| e.ok())
        .filter(|e| {
            let name = e.file_name().to_string_lossy().to_string();
            name.starts_with("ch_") && name.ends_with(".txt")
        })
        .count()
}

#[tauri::command]
pub fn online_save_book_meta(app: AppHandle, book_id: String, meta_json: String) -> Result<bool, String> {
    let dir = online_book_dir(&app, &book_id)?;
    fs::write(dir.join("meta.json"), meta_json).map_err(|e| format!("保存在线书籍信息失败: {e}"))?;
    Ok(true)
}

#[tauri::command]
pub fn online_load_book_meta(app: AppHandle, book_id: String) -> Result<Option<String>, String> {
    let dir = online_book_dir(&app, &book_id)?;
    let path = dir.join("meta.json");
    if !path.is_file() {
        return Ok(None);
    }
    let raw = fs::read_to_string(&path).map_err(|e| format!("读取在线书籍信息失败: {e}"))?;
    Ok(Some(raw))
}

#[tauri::command]
pub fn online_cached_indices(app: AppHandle, book_id: String) -> Result<Vec<usize>, String> {
    let dir = online_book_dir(&app, &book_id)?;
    let mut indices = Vec::new();
    if let Ok(entries) = fs::read_dir(&dir) {
        for e in entries.flatten() {
            let name = e.file_name().to_string_lossy().to_string();
            if let Some(rest) = name.strip_prefix("ch_").and_then(|s| s.strip_suffix(".txt")) {
                if let Ok(idx) = rest.parse::<usize>() {
                    indices.push(idx);
                }
            }
        }
    }
    indices.sort_unstable();
    Ok(indices)
}

#[tauri::command]
pub async fn online_fetch_and_cache_chapter(
    app: AppHandle,
    book_id: String,
    index: usize,
    source: LegadoSource,
    chapter_url: String,
    force_refresh: Option<bool>,
) -> Result<OnlineChapterResult, String> {
    let dir = online_book_dir(&app, &book_id)?;
    let ch_path = dir.join(format!("ch_{index}.txt"));
    if !force_refresh.unwrap_or(false) && ch_path.is_file() {
        if let Ok(cached) = fs::read_to_string(&ch_path) {
            if !cached.trim().is_empty() {
                return Ok(OnlineChapterResult {
                    text: cached,
                    from_cache: true,
                    cached_count: count_cached_chapters(&dir),
                });
            }
        }
    }
    let client = crate::legado::reading_client(&source, &chapter_url)?;
    let text = fetch_chapter_content_inner(&client, &source, &chapter_url).await?;
    if !text.trim().is_empty() {
        let _ = fs::write(&ch_path, &text);
    }
    Ok(OnlineChapterResult {
        text,
        from_cache: false,
        cached_count: count_cached_chapters(&dir),
    })
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct OnlineCachedBookInfo {
    pub book_id: String,
    pub filepath: String,
    pub name: String,
    pub author: String,
    pub source_name: String,
    pub cached_chapters: usize,
    pub total_chapters: usize,
    pub bytes: u64,
    pub updated_ms: u64,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct OnlineCacheSummary {
    pub total_books: usize,
    pub total_chapters: usize,
    pub total_bytes: u64,
    pub comic_temp_files: usize,
    pub comic_temp_bytes: u64,
    pub cover_files: usize,
    pub cover_bytes: u64,
    pub cache_dir: String,
    pub books: Vec<OnlineCachedBookInfo>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CacheCleanResult {
    pub cleared_books: usize,
    pub cleared_chapters: usize,
    pub cleared_covers: usize,
    pub freed_bytes: u64,
}

fn dir_modified_ms(path: &Path) -> u64 {
    fs::metadata(path)
        .and_then(|m| m.modified())
        .ok()
        .and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok())
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0)
}

#[tauri::command]
pub fn online_clear_chapter_cache(app: AppHandle, book_id: String) -> Result<bool, String> {
    let dir = online_book_dir(&app, &book_id)?;
    if let Ok(entries) = fs::read_dir(&dir) {
        for e in entries.flatten() {
            let name = e.file_name().to_string_lossy().to_string();
            if name.starts_with("ch_") && name.ends_with(".txt") {
                let _ = fs::remove_file(e.path());
            }
        }
    }
    Ok(true)
}

#[tauri::command]
pub fn online_clear_single_chapter(app: AppHandle, book_id: String, index: usize) -> Result<usize, String> {
    let dir = online_book_dir(&app, &book_id)?;
    let ch_path = dir.join(format!("ch_{index}.txt"));
    if ch_path.is_file() {
        let _ = fs::remove_file(&ch_path);
    }
    Ok(count_cached_chapters(&dir))
}

#[tauri::command]
pub fn online_cache_summary(app: AppHandle) -> Result<OnlineCacheSummary, String> {
    let root = app_root(&app)?;
    let cache_root = root.join("online_cache");
    let _ = fs::create_dir_all(&cache_root);

    let mut books = Vec::new();
    let mut total_chapters = 0usize;
    let mut total_bytes = 0u64;
    let mut comic_temp_files = 0usize;
    let mut comic_temp_bytes = 0u64;

    // Count temporary comic image cache under `_comic_temp`
    let temp_root = cache_root.join("_comic_temp");
    if let Ok(tdirs) = fs::read_dir(&temp_root) {
        for td in tdirs.flatten() {
            if td.path().is_dir() {
                if let Ok(files) = fs::read_dir(td.path()) {
                    for f in files.flatten() {
                        if f.path().is_file() {
                            comic_temp_files += 1;
                            comic_temp_bytes += f.metadata().map(|m| m.len()).unwrap_or(0);
                        }
                    }
                }
            }
        }
    }

    if let Ok(entries) = fs::read_dir(&cache_root) {
        for entry in entries.flatten() {
            let path = entry.path();
            if !path.is_dir() || entry.file_name() == "_comic_temp" {
                continue;
            }
            let book_id = entry.file_name().to_string_lossy().to_string();
            let mut cached_chapters = 0usize;
            let mut book_bytes = 0u64;
            let mut latest_ms = dir_modified_ms(&path);

            if let Ok(files) = fs::read_dir(&path) {
                for f in files.flatten() {
                    let fpath = f.path();
                    let fname = f.file_name().to_string_lossy().to_string();
                    let fsize = f.metadata().map(|m| m.len()).unwrap_or(0);
                    let fms = dir_modified_ms(&fpath);
                    if fms > latest_ms {
                        latest_ms = fms;
                    }
                    if fname.starts_with("ch_") && fname.ends_with(".txt") {
                        cached_chapters += 1;
                        book_bytes += fsize;
                    } else if fname == "meta.json" {
                        book_bytes += fsize;
                    } else if fname == "imgs" && fpath.is_dir() {
                        if let Ok(img_files) = fs::read_dir(&fpath) {
                            for im in img_files.flatten() {
                                let sz = im.metadata().map(|m| m.len()).unwrap_or(0);
                                comic_temp_files += 1;
                                comic_temp_bytes += sz;
                            }
                        }
                    }
                }
            }

            let mut name = book_id.clone();
            let mut author = String::new();
            let mut source_name = String::new();
            let mut total_ch = cached_chapters;

            let meta_path = path.join("meta.json");
            if let Ok(raw) = fs::read_to_string(&meta_path) {
                if let Ok(val) = serde_json::from_str::<serde_json::Value>(&raw) {
                    if let Some(n) = val.get("name").and_then(|v| v.as_str()) {
                        if !n.trim().is_empty() {
                            name = n.trim().to_string();
                        }
                    }
                    if let Some(a) = val.get("author").and_then(|v| v.as_str()) {
                        author = a.trim().to_string();
                    }
                    if let Some(sn) = val.get("activeSource").and_then(|s| s.get("bookSourceName")).and_then(|v| v.as_str()) {
                        source_name = sn.trim().to_string();
                    }
                    if let Some(arr) = val.get("chapters").and_then(|v| v.as_array()) {
                        total_ch = arr.len();
                    }
                }
            }

            total_chapters += cached_chapters;
            total_bytes += book_bytes;
            books.push(OnlineCachedBookInfo {
                filepath: format!("legado-book:{book_id}"),
                book_id,
                name,
                author,
                source_name,
                cached_chapters,
                total_chapters: total_ch,
                bytes: book_bytes,
                updated_ms: latest_ms,
            });
        }
    }

    books.sort_by(|a, b| b.bytes.cmp(&a.bytes).then_with(|| b.updated_ms.cmp(&a.updated_ms)));

    let covers_path = covers_dir(&app)?;
    let mut cover_files = 0usize;
    let mut cover_bytes = 0u64;
    if let Ok(entries) = fs::read_dir(&covers_path) {
        for entry in entries.flatten() {
            if entry.path().is_file() {
                cover_files += 1;
                cover_bytes += entry.metadata().map(|m| m.len()).unwrap_or(0);
            }
        }
    }

    Ok(OnlineCacheSummary {
        total_books: books.len(),
        total_chapters,
        total_bytes,
        comic_temp_files,
        comic_temp_bytes,
        cover_files,
        cover_bytes,
        cache_dir: cache_root.to_string_lossy().to_string(),
        books,
    })
}

#[tauri::command]
pub fn online_clear_book_cache(
    app: AppHandle,
    book_id: String,
    remove_meta: Option<bool>,
) -> Result<CacheCleanResult, String> {
    let dir = online_book_dir(&app, &book_id)?;
    let mut cleared_chapters = 0usize;
    let mut freed_bytes = 0u64;
    let drop_all = remove_meta.unwrap_or(false);

    if let Ok(entries) = fs::read_dir(&dir) {
        for e in entries.flatten() {
            let p = e.path();
            let name = e.file_name().to_string_lossy().to_string();
            let sz = e.metadata().map(|m| m.len()).unwrap_or(0);
            let is_ch = name.starts_with("ch_") && name.ends_with(".txt");
            if is_ch || drop_all {
                if p.is_dir() {
                    if let Ok(sub) = fs::read_dir(&p) {
                        for sf in sub.flatten() {
                            freed_bytes += sf.metadata().map(|m| m.len()).unwrap_or(0);
                        }
                    }
                    let _ = fs::remove_dir_all(&p);
                } else if fs::remove_file(&p).is_ok() {
                    if is_ch {
                        cleared_chapters += 1;
                    }
                    freed_bytes += sz;
                }
            } else if name == "imgs" && p.is_dir() {
                if let Ok(sub) = fs::read_dir(&p) {
                    for sf in sub.flatten() {
                        freed_bytes += sf.metadata().map(|m| m.len()).unwrap_or(0);
                    }
                }
                let _ = fs::remove_dir_all(&p);
            }
        }
    }
    if drop_all {
        let _ = fs::remove_dir_all(&dir);
    }

    Ok(CacheCleanResult {
        cleared_books: 1,
        cleared_chapters,
        cleared_covers: 0,
        freed_bytes,
    })
}

#[tauri::command]
pub fn online_clear_all_cache(
    app: AppHandle,
    include_covers: Option<bool>,
) -> Result<CacheCleanResult, String> {
    let root = app_root(&app)?;
    let cache_root = root.join("online_cache");
    let mut cleared_books = 0usize;
    let mut cleared_chapters = 0usize;
    let mut cleared_covers = 0usize;
    let mut freed_bytes = 0u64;

    if let Ok(dirs) = fs::read_dir(&cache_root) {
        for entry in dirs.flatten() {
            let p = entry.path();
            if !p.is_dir() {
                continue;
            }
            let mut book_had_ch = false;
            if let Ok(files) = fs::read_dir(&p) {
                for f in files.flatten() {
                    let name = f.file_name().to_string_lossy().to_string();
                    if name.starts_with("ch_") && name.ends_with(".txt") {
                        let sz = f.metadata().map(|m| m.len()).unwrap_or(0);
                        if fs::remove_file(f.path()).is_ok() {
                            cleared_chapters += 1;
                            freed_bytes += sz;
                            book_had_ch = true;
                        }
                    } else if name == "imgs" && f.path().is_dir() {
                        if let Ok(sub) = fs::read_dir(f.path()) {
                            for sf in sub.flatten() {
                                freed_bytes += sf.metadata().map(|m| m.len()).unwrap_or(0);
                            }
                        }
                        if fs::remove_dir_all(f.path()).is_ok() {
                            book_had_ch = true;
                        }
                    }
                }
            }
            if book_had_ch {
                cleared_books += 1;
            }
        }
    }

    if include_covers.unwrap_or(false) {
        let covers_path = covers_dir(&app)?;
        if let Ok(entries) = fs::read_dir(&covers_path) {
            for e in entries.flatten() {
                let p = e.path();
                if p.is_file() {
                    let sz = e.metadata().map(|m| m.len()).unwrap_or(0);
                    if fs::remove_file(&p).is_ok() {
                        cleared_covers += 1;
                        freed_bytes += sz;
                    }
                }
            }
        }
    }

    let temp_clean = crate::media::cleanup_all_temp_comic_images(&app);
    freed_bytes += temp_clean.freed_bytes;

    Ok(CacheCleanResult {
        cleared_books,
        cleared_chapters,
        cleared_covers,
        freed_bytes,
    })
}

#[cfg(test)]
mod cover_cleanup_tests {
    use super::*;

    #[test]
    fn orphan_remote_covers_are_purged_while_shelved_and_custom_survive() {
        let tmp = std::env::temp_dir().join(format!("buzhunshi_cov_test_{}", std::process::id()));
        let _ = fs::remove_dir_all(&tmp);
        let cov_dir = tmp.join("covers");
        fs::create_dir_all(&cov_dir).unwrap();

        fs::write(cov_dir.join("r_kept.jpg"), b"kept").unwrap();
        fs::write(cov_dir.join("r_orphan.jpg"), b"orphan").unwrap();
        fs::write(cov_dir.join("r_removed.jpg"), b"removed").unwrap();
        fs::write(cov_dir.join("c_custom.png"), b"custom").unwrap();

        let mut meta = BookshelfMeta::default();
        meta.books.insert(
            "legado-book:lg_0001".to_string(),
            BookMetaEntry {
                cover_file: Some("r_kept.jpg".to_string()),
                is_online: true,
                ..Default::default()
            },
        );
        meta.books.insert(
            "legado-book:lg_0002".to_string(),
            BookMetaEntry {
                cover_file: Some("r_removed.jpg".to_string()),
                is_online: true,
                ..Default::default()
            },
        );
        fs::write(tmp.join("bookshelf_meta.json"), serde_json::to_string(&meta).unwrap()).unwrap();

        // Only lg_0001 is still on the bookshelf; lg_0002 was removed and r_orphan was never opened
        let removed = cleanup_orphan_remote_covers_in_dir(&tmp, Some(&["legado-book:lg_0001".to_string()]));
        assert_eq!(removed, 2);
        assert!(cov_dir.join("r_kept.jpg").is_file());
        assert!(cov_dir.join("c_custom.png").is_file());
        assert!(!cov_dir.join("r_orphan.jpg").exists());
        assert!(!cov_dir.join("r_removed.jpg").exists());

        let _ = fs::remove_dir_all(&tmp);
    }
}
