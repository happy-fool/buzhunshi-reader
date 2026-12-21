use super::*;
use std::collections::BTreeMap;
use std::io::{BufWriter, Write};
use tokio::sync::watch;

const PARALLEL: usize = 4;
const WINDOW: usize = 8;

pub struct DownloadState {
    active: tokio::sync::Mutex<()>,
    stop: watch::Sender<bool>,
}
impl Default for DownloadState {
    fn default() -> Self {
        Self {
            active: tokio::sync::Mutex::new(()),
            stop: watch::channel(false).0,
        }
    }
}

impl DownloadState {
    pub(super) fn stop(&self) {
        self.stop.send_replace(true);
    }

    pub(crate) fn reset(&self) {
        self.stop.send_replace(false);
    }

    pub(crate) fn is_stopped(&self) -> bool {
        *self.stop.borrow()
    }
}

// Open on first success so a cancelled/failed run never creates an empty book.
fn open_output(
    dir: &Path,
    book: &str,
    author: &str,
    source: &str,
) -> std::io::Result<(PathBuf, BufWriter<fs::File>)> {
    let mut stem = sanitize_filename(book);
    if !author.trim().is_empty() {
        stem.push_str(&format!(" - {}", sanitize_filename(author)));
    }
    while stem.encode_utf16().count() > 210 {
        stem.pop();
    }
    for i in 1..=10000 {
        let name = if i == 1 {
            format!("{stem}.txt")
        } else {
            format!("{stem} ({i}).txt")
        };
        let path = dir.join(name);
        let file = match fs::File::create_new(&path) {
            Ok(file) => file,
            Err(e) if e.kind() == std::io::ErrorKind::AlreadyExists => continue,
            Err(e) => return Err(e),
        };
        let mut w = BufWriter::with_capacity(65536, file);
        writeln!(w, "{}", book.trim())?;
        if !author.trim().is_empty() {
            writeln!(w, "作者：{}", author.trim())?;
        }
        writeln!(w, "来源：{}\n", source.trim())?;
        return Ok((path, w));
    }
    Err(std::io::Error::other("同名文件过多，请更换保存目录"))
}

fn write_chapter(w: &mut impl Write, title: &str, text: &str) -> std::io::Result<()> {
    writeln!(w, "{title}\n")?;
    for para in text.lines().map(str::trim).filter(|s| !s.is_empty()) {
        writeln!(w, "    {para}")?;
    }
    writeln!(w)
}

pub(super) async fn run(
    state: &DownloadState,
    source: LegadoSource,
    book: &str,
    author: &str,
    chapters: Vec<ChapterItem>,
    dir: &Path,
    progress: impl Fn(DownloadProgressPayload),
) -> Result<DownloadResult, String> {
    if chapters.is_empty() {
        return Err("没有可下载的章节".into());
    }
    if dir.as_os_str().is_empty() {
        return Err("未指定保存目录".into());
    }
    let _lock = state
        .active
        .try_lock()
        .map_err(|_| "已有下载任务正在进行")?;
    state.stop.send_replace(false);
    let mut stop = state.stop.subscribe();
    fs::create_dir_all(dir).map_err(|e| format!("无法创建保存目录: {e}"))?;
    let client = build_http_client()?;
    let source = Arc::new(source);
    let total = chapters.len();
    let mut set = JoinSet::new();
    let mut buffer = BTreeMap::new();
    let mut output = None;
    let (mut started, mut next, mut done, mut failed, mut saved) = (0, 0, 0, 0, 0);
    let mut retry_positions = Vec::new();
    let mut cancelled = false;
    let mut last = Instant::now();
    let mut first_error = None;
    let write_error = |e: std::io::Error| format!("写入 TXT 失败，已写入的文件可能不完整：{e}");
    while next < total {
        while started < total && started < next + WINDOW && set.len() < PARALLEL && !*stop.borrow()
        {
            let pos = started;
            started += 1;
            let url = chapters[pos].url.clone();
            let src = source.clone();
            let cli = client.clone();
            set.spawn(async move {
                let mut outcome = Err("正文为空".to_string());
                for attempt in 0..2 {
                    if attempt > 0 {
                        tokio::time::sleep(Duration::from_millis(350)).await;
                    }
                    outcome = fetch_chapter_content_inner(&cli, &src, &url)
                        .await
                        .and_then(|text| {
                            if text.trim().is_empty() {
                                Err("正文为空".into())
                            } else {
                                Ok(text)
                            }
                        });
                    if outcome.is_ok() {
                        break;
                    }
                }
                (pos, outcome)
            });
        }
        let joined = tokio::select! {
            biased;
            _=stop.changed()=>{cancelled=true;break;},
            result=set.join_next()=>result,
        };
        let Some(joined) = joined else {
            cancelled = true;
            break;
        };
        let (pos, outcome) = joined.map_err(|e| format!("章节任务异常：{e}"))?;
        done += 1;
        if let Err(err) = &outcome {
            failed += 1;
            first_error.get_or_insert_with(|| format!("{}：{}", chapters[pos].title, err));
        }
        buffer.insert(pos, outcome);
        if done == total || done == 1 || last.elapsed() >= Duration::from_millis(120) {
            progress(DownloadProgressPayload {
                done,
                total,
                chapter_title: chapters[pos].title.clone(),
                failed,
            });
            last = Instant::now();
        }
        // Only a contiguous prefix is flushed. A slow first chapter cannot
        // grow the queue beyond WINDOW, even on a very long book.
        while let Some(result) = buffer.remove(&next) {
            if result.is_ok() && output.is_none() {
                let (path, mut writer) = open_output(dir, book, author, &source.book_source_name)
                    .map_err(write_error)?;
                for chapter in &chapters[..next] {
                    write_chapter(&mut writer, &chapter.title, "（本章下载失败）")
                        .map_err(write_error)?;
                }
                output = Some((path, writer));
            }
            let text = match result {
                Ok(body) => {
                    saved += 1;
                    body
                }
                Err(_) => {
                    retry_positions.push(next);
                    "（本章下载失败）".to_owned()
                }
            };
            if let Some((_, writer)) = &mut output {
                write_chapter(writer, &chapters[next].title, &text).map_err(write_error)?;
            }
            next += 1;
        }
    }
    set.abort_all();
    // Keep successful out-of-order responses on cancellation without writing
    // placeholders for requests that were never started.
    if cancelled {
        for pos in next..total {
            if let Some(Ok(body)) = buffer.remove(&pos) {
                if output.is_none() {
                    output = Some(
                        open_output(dir, book, author, &source.book_source_name)
                            .map_err(write_error)?,
                    );
                }
                if let Some((_, writer)) = &mut output {
                    write_chapter(writer, &chapters[pos].title, &body).map_err(write_error)?;
                }
                saved += 1;
            } else {
                retry_positions.push(pos);
            }
        }
    }
    let filepath = if let Some((path, mut writer)) = output {
        writer.flush().map_err(write_error)?;
        path.to_string_lossy().into_owned()
    } else {
        String::new()
    };
    Ok(DownloadResult {
        filepath,
        saved_chapters: saved,
        failed_chapters: failed,
        cancelled,
        retry_positions,
        first_error,
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::Read;
    use std::net::TcpListener;
    use std::sync::atomic::AtomicUsize;
    struct TestDir(PathBuf);
    impl TestDir {
        fn new() -> Self {
            static SEQ: AtomicUsize = AtomicUsize::new(0);
            let n = SEQ.fetch_add(1, std::sync::atomic::Ordering::Relaxed);
            let path = std::env::temp_dir().join(format!(
                "reader-test-{}-{}-{}",
                std::process::id(),
                n,
                std::time::SystemTime::now()
                    .duration_since(std::time::UNIX_EPOCH)
                    .unwrap()
                    .as_nanos()
            ));
            fs::create_dir(&path).unwrap();
            Self(path)
        }
    }
    impl Drop for TestDir {
        fn drop(&mut self) {
            for item in fs::read_dir(&self.0).unwrap().flatten() {
                let _ = fs::remove_file(item.path());
            }
            let _ = fs::remove_dir(&self.0);
        }
    }
    fn fixture() -> (
        LegadoSource,
        Vec<ChapterItem>,
        Arc<AtomicUsize>,
        std::sync::mpsc::Sender<()>,
    ) {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let base = format!("http://{}/", listener.local_addr().unwrap());
        let source = parse_single_source_value(&serde_json::json!({
            "bookSourceUrl":base,"bookSourceName":"local","ruleContent":{"content":"@css:p@text"}
        }))
        .unwrap();
        let chapters = (0..20)
            .map(|i| ChapterItem {
                index: i + 15,
                title: format!("chapter-{i:02}"),
                url: format!("{base}{i}"),
            })
            .collect();
        let (stop, rx) = std::sync::mpsc::channel::<()>();
        let requests = Arc::new(AtomicUsize::new(0));
        let count = requests.clone();
        let retries = Arc::new(AtomicUsize::new(0));
        listener.set_nonblocking(true).unwrap();
        std::thread::spawn(move || {
            while rx.try_recv() == Err(std::sync::mpsc::TryRecvError::Empty) {
                let Ok((mut socket, _)) = listener.accept() else {
                    std::thread::sleep(Duration::from_millis(3));
                    continue;
                };
                let attempts = retries.clone();
                count.fetch_add(1, Ordering::SeqCst);
                std::thread::spawn(move || {
                    socket.set_nonblocking(false).unwrap();
                    socket
                        .set_read_timeout(Some(Duration::from_secs(3)))
                        .unwrap();
                    let mut buf = [0; 2048];
                    let Ok(n) = socket.read(&mut buf) else { return };
                    let req = String::from_utf8_lossy(&buf[..n]);
                    let Some(path) = req.split_whitespace().nth(1) else {
                        return;
                    };
                    if path == "/0" {
                        std::thread::sleep(Duration::from_millis(160));
                    }
                    let body = if path == "/4"
                        || (path == "/2" && attempts.fetch_add(1, Ordering::SeqCst) == 0)
                    {
                        String::new()
                    } else {
                        format!("<p>text-{path}</p>")
                    };
                    let _=write!(socket,"HTTP/1.1 200 OK\r\nConnection: close\r\nContent-Type: text/html; charset=utf-8\r\nContent-Length: {}\r\n\r\n{}",body.len(),body);
                });
            }
        });
        (source, chapters, requests, stop)
    }

    #[tokio::test(flavor = "multi_thread", worker_threads = 2)]
    async fn ordered_stream_retry_and_collision() {
        let (src, chapters, count, _server) = fixture();
        let dir = TestDir::new();
        fs::write(dir.0.join("book.txt"), "original").unwrap();
        let state = DownloadState::default();
        let out = run(&state, src, "book", "", chapters, &dir.0, |_| {})
            .await
            .unwrap();
        assert_eq!(out.saved_chapters, 19);
        assert_eq!(out.failed_chapters, 1);
        assert_eq!(out.retry_positions, [4]);
        assert_eq!(count.load(Ordering::SeqCst), 22);
        assert_eq!(
            fs::read_to_string(dir.0.join("book.txt")).unwrap(),
            "original"
        );
        assert!(out.filepath.ends_with("book (2).txt"));
        let data = fs::read_to_string(out.filepath).unwrap();
        let names = data
            .lines()
            .filter(|s| s.starts_with("chapter-"))
            .collect::<Vec<_>>();
        assert_eq!(names.len(), 20);
        for (i, title) in names.iter().enumerate() {
            assert_eq!(**title, format!("chapter-{i:02}"));
        }
        assert!(data.contains("text-/2"));
        assert_eq!(data.matches("本章下载失败").count(), 1);
    }

    #[tokio::test(flavor = "multi_thread", worker_threads = 2)]
    async fn cancel_preserves_completed_and_stops_queue() {
        let (src, chapters, count, _server) = fixture();
        let dir = TestDir::new();
        let state = DownloadState::default();
        let out = run(&state, src, "cancel", "", chapters, &dir.0, |_| {
            state.stop()
        })
        .await
        .unwrap();
        assert!(out.cancelled);
        assert_eq!(out.saved_chapters, 1);
        assert_eq!(out.retry_positions.len(), 19);
        assert_eq!(out.failed_chapters, 0);
        assert!(count.load(Ordering::SeqCst) <= PARALLEL);
        assert_eq!(
            fs::read_to_string(out.filepath)
                .unwrap()
                .matches("chapter-")
                .count(),
            1
        );
    }

    #[tokio::test(flavor = "multi_thread", worker_threads = 2)]
    async fn no_empty_output_on_failure() {
        let (src, chapters, _, _server) = fixture();
        let dir = TestDir::new();
        let out = run(
            &DownloadState::default(),
            src,
            "none",
            "",
            vec![chapters[4].clone()],
            &dir.0,
            |_| {},
        )
        .await
        .unwrap();
        assert!(out.filepath.is_empty());
        assert_eq!(out.retry_positions, [0]);
        assert_eq!(fs::read_dir(&dir.0).unwrap().count(), 0);
    }
}
