use std::sync::OnceLock;
use tauri::AppHandle;

pub static APP: OnceLock<AppHandle> = OnceLock::new();

#[cfg(not(any(target_os = "android", target_os = "ios")))]
mod desktop {
    use super::APP;
    use std::sync::atomic::{AtomicU64, Ordering};
    use std::time::Duration;
    use tauri::{WebviewUrl, WebviewWindow, WebviewWindowBuilder};
    use tokio::sync::Semaphore;
    use url::Url;

    static SLOTS: Semaphore = Semaphore::const_new(2);
    static SERIAL: AtomicU64 = AtomicU64::new(0);

    struct Hidden(WebviewWindow);
    impl Drop for Hidden {
        fn drop(&mut self) {
            let _ = self.0.destroy();
        }
    }

    pub async fn render(raw: &str, script: &str, delay: u64, timeout_ms: u64) -> Result<(String, String), String> {
        let app = APP.get().ok_or("WebView2 需要桌面运行环境")?;
        let url = Url::parse(raw).map_err(|e| e.to_string())?;
        if !matches!(url.scheme(), "https" | "http") || !url.has_host() {
            return Err("WebView2 仅支持 HTTP(S)".into());
        }
        let _slot = SLOTS.acquire().await.map_err(|e| e.to_string())?;
        let origin = url.origin();
        let label = format!("source-render-{}", SERIAL.fetch_add(1, Ordering::Relaxed));
        let window = Hidden(
            WebviewWindowBuilder::new(app, label, WebviewUrl::External(url))
                .visible(false)
                .focused(false)
                .skip_taskbar(true)
                .on_navigation(move |next| next.origin() == origin)
                .on_new_window(|_, _| tauri::webview::NewWindowResponse::Deny)
                .build()
                .map_err(|e| format!("WebView2 初始化失败 {e}"))?,
        );
        let script = serde_json::to_string(script).unwrap();
        let js = format!(
            r#"(()=>{{
        if(!/^https?:$/.test(location.protocol)||document.readyState!=='complete')return null;
        if(!window.__reader310){{
            const state=window.__reader310={{}};
            setTimeout(async()=>{{
              try {{
                const code={script};
                let value=null;
                if(code){{
                  try {{ value=await (0,eval)(code); }}
                  catch(e){{
                    if(!(e instanceof SyntaxError) || !/\breturn\b/.test(code))throw e;
                    const AsyncFunction=Object.getPrototypeOf(async function(){{}}).constructor;
                    value=await new AsyncFunction(code)();
                  }}
                }}
                const body=typeof value==='string' && value.length ? value :
                  (Array.isArray(value) || Object.prototype.toString.call(value)==='[object Object]') ?
                  JSON.stringify(value) : document.documentElement.outerHTML;
                state.data={{body}};
              }}catch(e){{state.data={{error:String(e)}}}}
            }},{delay});
        }}
        return window.__reader310.data||null;
    }})()"#
        );
        tokio::time::timeout(Duration::from_millis(timeout_ms), async {
            loop {
                tokio::time::sleep(Duration::from_millis(180)).await;
                let (tx, rx) = tokio::sync::oneshot::channel();
                let tx = std::sync::Mutex::new(Some(tx));
                window
                    .0
                    .eval_with_callback(js.clone(), move |s| {
                        if let Some(t) = tx.lock().unwrap().take() {
                            let _ = t.send(s);
                        }
                    })
                    .map_err(|e| e.to_string())?;
                let raw = rx.await.map_err(|e| e.to_string())?;
                let Ok(v) = serde_json::from_str::<serde_json::Value>(&raw) else {
                    continue;
                };
                if let Some(err) = v["error"].as_str() {
                    return Err(format!("webJs 执行失败 {err}"));
                }
                if let Some(body) = v["body"].as_str() {
                    let final_url = window.0.url().map_err(|e| e.to_string())?;
                    return Ok((body.to_owned(), final_url.into()));
                }
            }
        })
        .await
        .map_err(|_| "WebView2 加载超时，请检查登录状态或跨域跳转".to_string())?
    }
}

pub async fn render(raw: &str, script: &str, delay: u64, timeout_ms: u64) -> Result<(String, String), String> {
    #[cfg(not(any(target_os = "android", target_os = "ios")))]
    {
        desktop::render(raw, script, delay, timeout_ms).await
    }
    #[cfg(any(target_os = "android", target_os = "ios"))]
    {
        let _ = (script, delay);
        let client = crate::legado::build_http_client()?;
        let resp = tokio::time::timeout(
            std::time::Duration::from_millis(timeout_ms.clamp(3000, 30_000)),
            client.get(raw).send(),
        )
        .await
        .map_err(|_| "移动端请求超时".to_string())?
        .map_err(|e| format!("移动端网络请求失败: {e}"))?;
        let final_url = resp.url().to_string();
        let body = resp.text().await.map_err(|e| format!("读取响应正文失败: {e}"))?;
        Ok((body, final_url))
    }
}
