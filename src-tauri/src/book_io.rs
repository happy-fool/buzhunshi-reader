use encoding_rs::Encoding;
use quick_xml::events::Event;
use quick_xml::Reader;
use serde::Serialize;
use std::collections::BTreeSet;
use std::fs::{self, File};
use std::io::{Read, Seek, SeekFrom};
use std::path::Path;
use std::time::UNIX_EPOCH;
use tauri::ipc::Response;

const MAX_RANGE_READ: usize = 32 * 1024 * 1024;

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct StatFileResult {
    pub filepath: String,
    pub filename: String,
    pub size: u64,
    pub last_modified: u64,
    pub format: String,
    pub exists: bool,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct BookData {
    pub filepath: String,
    pub filename: String,
    pub size: u64,
    pub last_modified: u64,
    pub format: String,
    pub encoding: String,
    pub content: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub chapters: Option<Vec<BookChapter>>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub direct_disk_ebook: Option<bool>,
}

#[derive(Serialize)]
pub struct BookChapter {
    pub title: String,
    pub content: String,
}

#[derive(Serialize)]
pub struct EncodingPreview {
    pub encoding: String,
    pub text: String,
    pub ok: bool,
    pub reason: String,
}

fn extension_lower(path: &Path) -> String {
    path.extension()
        .and_then(|e| e.to_str())
        .map(|s| s.to_ascii_lowercase())
        .unwrap_or_default()
}

fn is_direct_ebook_ext(ext: &str) -> bool {
    matches!(ext, "epub" | "azw3" | "awz3" | "mobi")
}

fn file_mtime_ms(meta: &fs::Metadata) -> u64 {
    meta.modified()
        .ok()
        .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0)
}

#[tauri::command]
pub fn stat_file(path: String) -> Result<StatFileResult, String> {
    let p = Path::new(&path);
    let filename = p
        .file_name()
        .and_then(|n| n.to_str())
        .unwrap_or("")
        .to_string();
    let format = extension_lower(p);
    match fs::metadata(p) {
        Ok(meta) if meta.is_file() => Ok(StatFileResult {
            filepath: path,
            filename,
            size: meta.len(),
            last_modified: file_mtime_ms(&meta),
            format,
            exists: true,
        }),
        _ => Ok(StatFileResult {
            filepath: path,
            filename,
            size: 0,
            last_modified: 0,
            format,
            exists: false,
        }),
    }
}

#[tauri::command]
pub fn read_file_range(path: String, offset: u64, length: usize) -> Result<Response, String> {
    let mut file = File::open(&path).map_err(|e| format!("无法打开文件：{e}"))?;
    let total = file
        .metadata()
        .map_err(|e| format!("无法读取文件信息：{e}"))?
        .len();
    if offset >= total || length == 0 {
        return Ok(Response::new(Vec::<u8>::new()));
    }
    let to_read = (length as u64).min(total - offset).min(MAX_RANGE_READ as u64) as usize;
    file.seek(SeekFrom::Start(offset))
        .map_err(|e| format!("文件定位失败：{e}"))?;
    let mut buf = vec![0u8; to_read];
    let mut filled = 0;
    while filled < to_read {
        let n = file
            .read(&mut buf[filled..])
            .map_err(|e| format!("读取文件失败：{e}"))?;
        if n == 0 {
            break;
        }
        filled += n;
    }
    buf.truncate(filled);
    Ok(Response::new(buf))
}

#[tauri::command]
pub fn pick_ebook_path() -> Result<Option<StatFileResult>, String> {
    #[cfg(not(any(target_os = "android", target_os = "ios")))]
    {
        let picked = rfd::FileDialog::new()
            .set_title("选择电子书文件")
            .add_filter("电子书 (EPUB / AZW3 / MOBI)", &["epub", "azw3", "awz3", "mobi"])
            .add_filter("所有文件", &["*"])
            .pick_file();
        return match picked {
            Some(p) => Ok(Some(stat_file(p.to_string_lossy().into_owned())?)),
            None => Ok(None),
        };
    }
    #[cfg(any(target_os = "android", target_os = "ios"))]
    {
        Ok(None)
    }
}

#[tauri::command]
pub fn open_book(encoding: Option<String>) -> Result<Option<BookData>, String> {
    #[cfg(not(any(target_os = "android", target_os = "ios")))]
    {
        let picked = rfd::FileDialog::new()
            .set_title("打开电子书或文档")
            .add_filter(
                "支持的书籍与漫画格式",
                &[
                    "txt", "epub", "azw3", "awz3", "mobi", "pdf", "cbz", "zip", "md", "markdown",
                    "fb2", "html", "htm", "rtf", "docx",
                ],
            )
            .add_filter("纯文本", &["txt", "md", "markdown"])
            .add_filter("电子书", &["epub", "azw3", "awz3", "mobi", "fb2"])
            .add_filter("PDF 文档", &["pdf"])
            .add_filter("漫画归档 (CBZ / ZIP)", &["cbz", "zip"])
            .add_filter("所有文件", &["*"])
            .pick_file();
        return match picked {
            Some(p) => {
                let path = p.to_string_lossy().into_owned();
                read_book_internal(path, encoding.as_deref())
            }
            None => Ok(None),
        };
    }
    #[cfg(any(target_os = "android", target_os = "ios"))]
    {
        let _ = encoding;
        Ok(None)
    }
}

#[tauri::command]
pub fn open_book_from_bytes(
    app: tauri::AppHandle,
    filename: String,
    bytes: Vec<u8>,
    encoding: Option<String>,
) -> Result<Option<BookData>, String> {
    use tauri::Manager;
    let dir = app
        .path()
        .app_data_dir()
        .map_err(|e| format!("无法获取应用数据目录: {e}"))?
        .join("imported_books");
    std::fs::create_dir_all(&dir).map_err(|e| format!("创建导入目录失败: {e}"))?;
    let safe_name: String = filename
        .trim()
        .chars()
        .map(|c| match c {
            '<' | '>' | ':' | '"' | '/' | '\\' | '|' | '?' | '*' => '_',
            c if c.is_control() => '_',
            _ => c,
        })
        .take(120)
        .collect();
    let final_name = if safe_name.is_empty() { "book.txt".to_string() } else { safe_name };
    let target = dir.join(&final_name);
    std::fs::write(&target, &bytes).map_err(|e| format!("保存导入文件失败: {e}"))?;
    read_book_internal(target.to_string_lossy().into_owned(), encoding.as_deref())
}

#[tauri::command]
pub fn read_book(path: String) -> Result<Option<BookData>, String> {
    read_book_internal(path, None)
}

#[tauri::command]
pub fn read_book_encoded(path: String, encoding: String) -> Result<Option<BookData>, String> {
    read_book_internal(path, Some(&encoding))
}

fn lookup_encoding(label: &str) -> Option<(&'static Encoding, &'static str)> {
    let norm = label.trim().to_ascii_lowercase();
    match norm.as_str() {
        "utf-8" | "utf8" => Some((encoding_rs::UTF_8, "UTF-8")),
        "gbk" | "gb2312" => Some((encoding_rs::GBK, "GBK")),
        "gb18030" => Some((encoding_rs::GB18030, "GB18030")),
        "big5" => Some((encoding_rs::BIG5, "Big5")),
        "utf-16le" | "utf16le" => Some((encoding_rs::UTF_16LE, "UTF-16LE")),
        "utf-16be" | "utf16be" => Some((encoding_rs::UTF_16BE, "UTF-16BE")),
        "shift_jis" | "shift-jis" | "sjis" => Some((encoding_rs::SHIFT_JIS, "Shift_JIS")),
        "euc-jp" => Some((encoding_rs::EUC_JP, "EUC-JP")),
        "euc-kr" => Some((encoding_rs::EUC_KR, "EUC-KR")),
        "windows-1252" | "latin1" | "iso-8859-1" => {
            Some((encoding_rs::WINDOWS_1252, "Windows-1252"))
        }
        other => Encoding::for_label(other.as_bytes()).map(|enc| (enc, enc.name())),
    }
}

fn detect_and_decode(bytes: &[u8], requested: Option<&str>) -> Result<(String, String, bool), String> {
    if let Some(req) = requested {
        let trimmed = req.trim();
        if !trimmed.is_empty() && !trimmed.eq_ignore_ascii_case("auto") {
            let (enc, name) = lookup_encoding(trimmed)
                .ok_or_else(|| format!("不支持的编码：{trimmed}"))?;
            let (cow, _, had_errors) = enc.decode(bytes);
            return Ok((cow.into_owned(), name.to_string(), !had_errors));
        }
    }

    // BOM detection first
    if bytes.starts_with(&[0xEF, 0xBB, 0xBF]) {
        let (cow, _, had_errors) = encoding_rs::UTF_8.decode(&bytes[3..]);
        return Ok((cow.into_owned(), "UTF-8".to_string(), !had_errors));
    }
    if bytes.starts_with(&[0xFF, 0xFE]) {
        let (cow, _, had_errors) = encoding_rs::UTF_16LE.decode(&bytes[2..]);
        return Ok((cow.into_owned(), "UTF-16LE".to_string(), !had_errors));
    }
    if bytes.starts_with(&[0xFE, 0xFF]) {
        let (cow, _, had_errors) = encoding_rs::UTF_16BE.decode(&bytes[2..]);
        return Ok((cow.into_owned(), "UTF-16BE".to_string(), !had_errors));
    }

    // Fast strict UTF-8 check
    if let Ok(s) = std::str::from_utf8(bytes) {
        return Ok((s.to_string(), "UTF-8".to_string(), true));
    }

    // Statistical detection via chardetng (sample up to 64 KB for speed)
    let sample_len = bytes.len().min(65536);
    let mut detector = chardetng::EncodingDetector::new();
    detector.feed(&bytes[..sample_len], sample_len == bytes.len());
    let enc = detector.guess(None, true);
    let display = if enc == encoding_rs::GBK {
        "GBK"
    } else if enc == encoding_rs::GB18030 {
        "GB18030"
    } else {
        enc.name()
    };
    let (cow, _, had_errors) = enc.decode(bytes);
    Ok((cow.into_owned(), display.to_string(), !had_errors))
}

fn extract_docx_text(path: &Path) -> Result<String, String> {
    let file = File::open(path).map_err(|e| format!("无法打开 DOCX：{e}"))?;
    let mut archive = zip::ZipArchive::new(file).map_err(|e| format!("DOCX 压缩包损坏：{e}"))?;
    let mut xml = String::new();
    archive
        .by_name("word/document.xml")
        .map_err(|_| "DOCX 缺少正文 document.xml".to_string())?
        .read_to_string(&mut xml)
        .map_err(|e| format!("读取 DOCX 正文失败：{e}"))?;

    let mut reader = Reader::from_str(&xml);
    let mut out = String::new();
    let mut para = String::new();
    let mut in_text = false;
    loop {
        match reader.read_event() {
            Ok(Event::Start(e)) => {
                let local = e.local_name();
                if local.as_ref() == b"t" {
                    in_text = true;
                } else if local.as_ref() == b"br" {
                    para.push('\n');
                }
            }
            Ok(Event::Empty(e)) => {
                if e.local_name().as_ref() == b"br" {
                    para.push('\n');
                } else if e.local_name().as_ref() == b"tab" {
                    para.push('\t');
                }
            }
            Ok(Event::Text(e)) if in_text => {
                if let Ok(t) = e.unescape() {
                    para.push_str(&t);
                }
            }
            Ok(Event::End(e)) => {
                let local = e.local_name();
                if local.as_ref() == b"t" {
                    in_text = false;
                } else if local.as_ref() == b"p" {
                    let trimmed = para.trim();
                    if !trimmed.is_empty() {
                        out.push_str(trimmed);
                        out.push('\n');
                    }
                    para.clear();
                }
            }
            Ok(Event::Eof) => break,
            Err(e) => return Err(format!("解析 DOCX XML 失败：{e}")),
            _ => {}
        }
    }
    Ok(out)
}

fn extract_fb2_text(bytes: &[u8]) -> Result<String, String> {
    let (xml, _, _) = detect_and_decode(bytes, None)?;
    let mut reader = Reader::from_str(&xml);
    let mut out = String::new();
    let mut para = String::new();
    let mut in_body = false;
    let mut in_para = false;
    loop {
        match reader.read_event() {
            Ok(Event::Start(e)) => {
                let local = e.local_name();
                match local.as_ref() {
                    b"body" => in_body = true,
                    b"p" | b"v" | b"subtitle" if in_body => in_para = true,
                    _ => {}
                }
            }
            Ok(Event::Text(e)) if in_body && in_para => {
                if let Ok(t) = e.unescape() {
                    para.push_str(&t);
                }
            }
            Ok(Event::End(e)) => {
                let local = e.local_name();
                match local.as_ref() {
                    b"body" => in_body = false,
                    b"p" | b"v" | b"subtitle" if in_body => {
                        let trimmed = para.trim();
                        if !trimmed.is_empty() {
                            out.push_str(trimmed);
                            out.push('\n');
                        }
                        para.clear();
                        in_para = false;
                    }
                    _ => {}
                }
            }
            Ok(Event::Eof) => break,
            Err(_) => break,
            _ => {}
        }
    }
    Ok(out)
}

fn extract_rtf_text(bytes: &[u8]) -> String {
    let text = String::from_utf8_lossy(bytes);
    let chars: Vec<char> = text.chars().collect();
    let mut out = String::new();
    let mut i = 0;
    let mut skip_depth: i32 = 0;
    let mut depth: i32 = 0;
    let mut hex_buf: Vec<u8> = Vec::new();

    let flush_hex = |buf: &mut Vec<u8>, out: &mut String| {
        if !buf.is_empty() {
            let (cow, _, _) = encoding_rs::GB18030.decode(buf);
            out.push_str(&cow);
            buf.clear();
        }
    };

    while i < chars.len() {
        let ch = chars[i];
        if ch == '{' {
            flush_hex(&mut hex_buf, &mut out);
            depth += 1;
            i += 1;
        } else if ch == '}' {
            flush_hex(&mut hex_buf, &mut out);
            if skip_depth > 0 && depth <= skip_depth {
                skip_depth = 0;
            }
            depth = (depth - 1).max(0);
            i += 1;
        } else if ch == '\\' && i + 1 < chars.len() {
            let next = chars[i + 1];
            if next == '\'' && i + 3 < chars.len() {
                if skip_depth == 0 {
                    let h: String = [chars[i + 2], chars[i + 3]].iter().collect();
                    if let Ok(byte) = u8::from_str_radix(&h, 16) {
                        hex_buf.push(byte);
                    }
                }
                i += 4;
                continue;
            }
            flush_hex(&mut hex_buf, &mut out);
            if matches!(next, '\\' | '{' | '}') {
                if skip_depth == 0 {
                    out.push(next);
                }
                i += 2;
            } else if next == '*' {
                if skip_depth == 0 {
                    skip_depth = depth;
                }
                i += 2;
            } else if next == '~' {
                if skip_depth == 0 {
                    out.push(' ');
                }
                i += 2;
            } else {
                i += 1;
                let start = i;
                while i < chars.len() && chars[i].is_ascii_alphabetic() {
                    i += 1;
                }
                let word: String = chars[start..i].iter().collect();
                let num_start = i;
                if i < chars.len() && chars[i] == '-' {
                    i += 1;
                }
                while i < chars.len() && chars[i].is_ascii_digit() {
                    i += 1;
                }
                let num_str: String = chars[num_start..i].iter().collect();
                if i < chars.len() && chars[i] == ' ' {
                    i += 1;
                }
                if skip_depth == 0 {
                    match word.as_str() {
                        "par" | "line" => out.push('\n'),
                        "tab" => out.push('\t'),
                        "u" => {
                            if let Ok(code) = num_str.parse::<i32>() {
                                let cp = if code < 0 { (code + 65536) as u32 } else { code as u32 };
                                if let Some(c) = char::from_u32(cp) {
                                    out.push(c);
                                }
                            }
                            if i < chars.len() && chars[i] == '?' {
                                i += 1;
                            }
                        }
                        "fonttbl" | "colortbl" | "stylesheet" | "info" | "pict" | "header"
                        | "footer" => {
                            skip_depth = depth;
                        }
                        _ => {}
                    }
                }
            }
        } else if ch == '\r' || ch == '\n' {
            i += 1;
        } else {
            flush_hex(&mut hex_buf, &mut out);
            if skip_depth == 0 {
                out.push(ch);
            }
            i += 1;
        }
    }
    flush_hex(&mut hex_buf, &mut out);
    out
}

fn read_book_internal(path: String, encoding: Option<&str>) -> Result<Option<BookData>, String> {
    let p = Path::new(&path);
    let meta = match fs::metadata(p) {
        Ok(m) if m.is_file() => m,
        _ => return Ok(None),
    };
    let filename = p
        .file_name()
        .and_then(|n| n.to_str())
        .unwrap_or("")
        .to_string();
    let format = extension_lower(p);
    let size = meta.len();
    let last_modified = file_mtime_ms(&meta);

    // Direct disk streaming for EPUB / AZW3 / AWZ3 / MOBI: instant metadata return!
    if is_direct_ebook_ext(&format) {
        return Ok(Some(BookData {
            filepath: path,
            filename,
            size,
            last_modified,
            format,
            encoding: "UTF-8".to_string(),
            content: String::new(),
            chapters: None,
            direct_disk_ebook: Some(true),
        }));
    }

    // Native lightweight streaming for PDF & local Comic archives (CBZ / image ZIP)
    if format == "pdf" || format == "cbz" || (format == "zip" && crate::media::zip_contains_comic_images(p)) {
        return Ok(Some(BookData {
            filepath: path,
            filename,
            size,
            last_modified,
            format: if format == "pdf" { "pdf".to_string() } else { "cbz".to_string() },
            encoding: "BINARY".to_string(),
            content: String::new(),
            chapters: None,
            direct_disk_ebook: None,
        }));
    }

    if format == "docx" {
        let content = extract_docx_text(p)?;
        return Ok(Some(BookData {
            filepath: path,
            filename,
            size,
            last_modified,
            format,
            encoding: "UTF-8".to_string(),
            content,
            chapters: None,
            direct_disk_ebook: None,
        }));
    }

    let bytes = fs::read(p).map_err(|e| format!("读取文件失败：{e}"))?;
    let (content, detected) = if format == "fb2" {
        (extract_fb2_text(&bytes)?, "UTF-8".to_string())
    } else if format == "rtf" {
        (extract_rtf_text(&bytes), "UTF-8".to_string())
    } else {
        let (text, enc, _) = detect_and_decode(&bytes, encoding)?;
        (text, enc)
    };

    Ok(Some(BookData {
        filepath: path,
        filename,
        size,
        last_modified,
        format: if format.is_empty() {
            "txt".to_string()
        } else {
            format
        },
        encoding: detected,
        content,
        chapters: None,
        direct_disk_ebook: None,
    }))
}

#[tauri::command]
pub fn preview_encoding(path: String, encoding: String) -> Result<EncodingPreview, String> {
    let mut file = File::open(&path).map_err(|e| format!("无法打开文件：{e}"))?;
    let mut buf = vec![0u8; 8192];
    let n = file.read(&mut buf).map_err(|e| format!("读取失败：{e}"))?;
    buf.truncate(n);
    match detect_and_decode(&buf, Some(&encoding)) {
        Ok((text, enc, ok)) => {
            let preview: String = text.chars().take(600).collect();
            let reason = if ok {
                String::new()
            } else {
                "解码存在无法识别字符，建议换用其它编码".to_string()
            };
            Ok(EncodingPreview {
                encoding: enc,
                text: preview,
                ok,
                reason,
            })
        }
        Err(reason) => Ok(EncodingPreview {
            encoding,
            text: String::new(),
            ok: false,
            reason,
        }),
    }
}

#[tauri::command]
pub fn list_system_fonts() -> Vec<String> {
    #[cfg(target_os = "windows")]
    {
        use windows_sys::Win32::Graphics::Gdi::{
            EnumFontFamiliesExW, GetDC, ReleaseDC, DEFAULT_CHARSET, ENUMLOGFONTEXW, LOGFONTW,
            TEXTMETRICW,
        };

        unsafe extern "system" fn enum_proc(
            lpelfe: *const LOGFONTW,
            _lpntme: *const TEXTMETRICW,
            _font_type: u32,
            lparam: isize,
        ) -> i32 {
            if lpelfe.is_null() || lparam == 0 {
                return 1;
            }
            let ext = &*(lpelfe as *const ENUMLOGFONTEXW);
            let raw = &ext.elfLogFont.lfFaceName;
            let len = raw.iter().position(|&c| c == 0).unwrap_or(raw.len());
            if let Ok(name) = String::from_utf16(&raw[..len]) {
                let trimmed = name.trim();
                if !trimmed.is_empty() && !trimmed.starts_with('@') {
                    let set = &mut *(lparam as *mut BTreeSet<String>);
                    set.insert(trimmed.to_string());
                }
            }
            1
        }

        let mut fonts = BTreeSet::<String>::new();
        unsafe {
            let hdc = GetDC(std::ptr::null_mut());
            if !hdc.is_null() {
                let mut lf: LOGFONTW = std::mem::zeroed();
                lf.lfCharSet = DEFAULT_CHARSET as u8;
                EnumFontFamiliesExW(
                    hdc,
                    &mut lf,
                    Some(std::mem::transmute(enum_proc as *const ())),
                    (&mut fonts as *mut BTreeSet<String>) as isize,
                    0,
                );
                ReleaseDC(std::ptr::null_mut(), hdc);
            }
        }
        return fonts.into_iter().collect();
    }
    #[cfg(not(target_os = "windows"))]
    {
        vec![
            "Noto Sans CJK SC".to_string(),
            "Noto Serif CJK SC".to_string(),
            "Roboto".to_string(),
            "sans-serif".to_string(),
            "serif".to_string(),
        ]
    }
}
