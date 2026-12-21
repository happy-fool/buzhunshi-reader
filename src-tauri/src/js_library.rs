use serde_json::Value;
use std::collections::HashMap;
use std::sync::{Mutex, OnceLock};
use std::time::{Duration, Instant};

type Cache = HashMap<String, (Instant, String)>;
static LIBRARIES: OnceLock<Mutex<Cache>> = OnceLock::new();

async fn load(raw: &str) -> Result<String, String> {
    if !raw.starts_with("https://") {
        if raw.starts_with("http://") {
            return Err("jsLib 远程库需要 HTTPS".into());
        }
        return Ok(raw.to_owned());
    }
    let cache = LIBRARIES.get_or_init(Default::default);
    if let Some((ts, data)) = cache.lock().unwrap().get(raw) {
        if ts.elapsed() < Duration::from_secs(3600) {
            return Ok(data.clone());
        }
    }
    // Never forward source credentials to a script host.
    let client = reqwest::Client::builder()
        .https_only(true)
        .timeout(Duration::from_secs(10))
        .build()
        .map_err(|e| e.to_string())?;
    let mut resp = client
        .get(raw)
        .send()
        .await
        .and_then(|r| r.error_for_status())
        .map_err(|e| format!("jsLib 下载失败 {}", e.without_url()))?;
    let mut bytes = Vec::new();
    while let Some(block) = resp.chunk().await.map_err(|e| e.to_string())? {
        if bytes.len() + block.len() > 1024 * 1024 {
            return Err("jsLib 单文件超过 1 MiB".into());
        }
        bytes.extend_from_slice(&block);
    }
    let data = String::from_utf8(bytes).map_err(|_| "jsLib 需要 UTF-8")?;
    let mut map = cache.lock().unwrap();
    if map.len() >= 16 {
        map.clear();
    }
    map.insert(raw.to_owned(), (Instant::now(), data.clone()));
    Ok(data)
}

pub async fn resolve(raw: &str) -> Result<String, String> {
    let parts: Vec<Value> = match serde_json::from_str(raw) {
        Ok(Value::Object(m)) => m.into_iter().map(|(_, v)| v).collect(),
        Ok(Value::Array(v)) => v,
        Ok(Value::String(v)) => vec![Value::String(v)],
        _ => vec![Value::String(raw.to_owned())],
    };
    if parts.len() > 8 {
        return Err("jsLib 最多 8 项".into());
    }
    let mut out = String::new();
    for part in parts {
        let script = part.as_str().ok_or("jsLib 条目必须为脚本或 HTTPS 地址")?;
        out.push_str(&load(script.trim()).await?);
        out.push_str("\n;\n");
    }
    Ok(out)
}
