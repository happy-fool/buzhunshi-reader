// Local-only integration probe. No user windows, profiles or external websites required.
#[path = "../src/render.rs"]
mod render;
use std::{
    io::{Read, Write},
    net::TcpListener,
    sync::atomic::{AtomicBool, Ordering},
};
static OK: AtomicBool = AtomicBool::new(false);
fn main() {
    let listener = TcpListener::bind("127.0.0.1:0").unwrap();
    let url = format!("http://{}/", listener.local_addr().unwrap());
    std::thread::spawn(move || {
        for mut stream in listener.incoming().flatten() {
            std::thread::spawn(move || {
                let mut buf = [0; 2048];
                let _ = stream.read(&mut buf);
                let body="<html><body><p>old</p><script>setTimeout(()=>document.querySelector('p').textContent='ready',120)</script></body></html>";
                let _=write!(stream,"HTTP/1.1 200 OK\r\nContent-Type: text/html\r\nConnection: close\r\nContent-Length: {}\r\n\r\n{}",body.len(),body);
            });
        }
    });
    let mut context = tauri::generate_context!();
    context.config_mut().app.windows.clear();
    context.config_mut().identifier = "com.xiyue.renderprobe".into();
    tauri::Builder::default()
        .setup(move |app| {
            let handle = app.handle().clone();
            let _ = render::APP.set(handle.clone());
            tauri::async_runtime::spawn(async move {
                let result =
                    render::render(&url, "document.querySelector('p').textContent", 450).await;
                println!("WebView2: {result:?}");
                let structured = render::render(&url, "return await Promise.resolve({rows:[1,2]})", 0).await;
                let dom = render::render(&url, "", 450).await;
                println!("Object: {structured:?}, DOM: {}",matches!(dom,Ok((ref text,_)) if text.contains("<p>ready</p>")));
                OK.store(
                    matches!(result,Ok((ref text,_)) if text=="ready")
                    && matches!(structured,Ok((ref text,_)) if text==r#"{"rows":[1,2]}"#)
                    && matches!(dom,Ok((ref text,_)) if text.contains("<p>ready</p>")) ,
                    Ordering::SeqCst,
                );
                handle.exit(if OK.load(Ordering::SeqCst) {0} else {1});
            });
            Ok(())
        })
        .build(context)
        .unwrap()
        .run(|_, event| {
            if let tauri::RunEvent::ExitRequested {code: None, api, ..} = event {
                api.prevent_exit();
            }
        });
    assert!(OK.load(Ordering::SeqCst));
}
