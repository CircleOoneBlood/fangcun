#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]
use std::{fs::{self, OpenOptions}, io::{Read, Write}, net::TcpStream, path::Path, process::{Child, Command, Stdio}, sync::{atomic::{AtomicBool, Ordering}, Mutex}, time::{Duration, Instant}};
use tauri::{Manager, Emitter};
use tauri_plugin_dialog::DialogExt;
mod installation;
mod links;
mod clipboard;
mod close_guard;
#[cfg(target_os = "linux")]
mod renderer_watch;
use close_guard::CloseGuard;

struct Backend(Mutex<Option<Child>>);
impl Backend {
    fn stop(&self) {
        if let Ok(mut guard) = self.0.lock() {
            if let Some(mut child) = guard.take() {
                #[cfg(windows)]
                drop(child.stdin.take());
                #[cfg(unix)]
                { let _ = Command::new("kill").args(["-TERM", &child.id().to_string()]).status(); }
                let deadline = Instant::now() + Duration::from_secs(5);
                while Instant::now() < deadline {
                    if matches!(child.try_wait(), Ok(Some(_))) { return; }
                    std::thread::sleep(Duration::from_millis(50));
                }
                let _ = child.kill(); let _ = child.wait();
            }
        }
    }
}
impl Drop for Backend { fn drop(&mut self) { self.stop(); } }
struct Launch { install: installation::Installation, smoke: bool, ready: AtomicBool }

fn http_json(port: u16, path: &str) -> Option<serde_json::Value> {
    let address = format!("127.0.0.1:{port}").parse().ok()?;
    let mut stream = TcpStream::connect_timeout(&address, Duration::from_millis(300)).ok()?;
    stream.set_read_timeout(Some(Duration::from_millis(600))).ok()?;
    stream.set_write_timeout(Some(Duration::from_millis(600))).ok()?;
    write!(stream, "GET {path} HTTP/1.1\r\nHost: 127.0.0.1:{port}\r\nConnection: close\r\n\r\n").ok()?;
    let mut reply = String::new(); stream.read_to_string(&mut reply).ok()?;
    if !reply.starts_with("HTTP/1.1 200") { return None; }
    serde_json::from_str(reply.split_once("\r\n\r\n")?.1).ok()
}
fn same_service(port: u16, data: &Path) -> bool {
    let Some(health) = http_json(port, "/api/health") else { return false; };
    if health.get("ok").and_then(|v| v.as_bool()) != Some(true) { return false; }
    // An older development server can still be listening after an upgrade.
    health.get("app").and_then(|v| v.as_str()) == Some("fangcun")
        && health.get("version").and_then(|v| v.as_u64()) == Some(1)
        && health.get("courseSyncVersion").and_then(|v| v.as_u64()) == Some(1)
        && health.get("githubAccountVersion").and_then(|v| v.as_u64()) == Some(1)
        && health.get("dataDir").and_then(|v| v.as_str()).map(Path::new) == Some(data)
}
// The shell names the content-hashed bundles. Give each shell its own WebKit
// navigation URL so relaunching after an update cannot reuse an older entry.
fn frontend_url(project: &Path, port: u16) -> Result<tauri::Url, String> {
    use std::hash::{DefaultHasher, Hasher};
    let entry = fs::read(project.join("web/dist/index.html")).map_err(|e| e.to_string())?;
    let mut version = DefaultHasher::new();
    version.write(&entry);
    Ok(format!("http://127.0.0.1:{port}/?build={:016x}", version.finish()).parse().expect("local URL"))
}
fn start_service(app: &tauri::AppHandle) -> Result<u16, String> {
    let launch = app.state::<Launch>();
    let install = &launch.install;
    if !install.project.join("web/dist/index.html").is_file() { return Err("应用文件不完整：缺少网页构建产物。".into()); }
    for port in [8765,8767] { if same_service(port, &install.data) { return Ok(port); } }
    let port = [8765,8767].into_iter().find(|port| std::net::TcpListener::bind(("127.0.0.1", *port)).is_ok()).ok_or("本地服务端口已被其他程序使用。")?;
    let logs = if install.project.join(".venv").is_dir() && !install.project.join("runtime").is_dir() {
        install.project.join(".logs")
    } else {
        install.data.join("logs")
    };
    fs::create_dir_all(&logs).map_err(|e| e.to_string())?;
    let log_path = logs.join("desktop-server.log");
    let log = OpenOptions::new().create(true).append(true).open(&log_path).map_err(|e| e.to_string())?;
    let mut command = Command::new(&install.python);
    command.args(["-m", "fangcun_server.main", "--project-root"]).arg(&install.project)
        .arg("--data-dir").arg(&install.data).arg("--port").arg(port.to_string())
        .env("PYTHONPATH", install.project.join("server/src"))
        .env("PYTHONNOUSERSITE", "1").env("PYTHONDONTWRITEBYTECODE", "1").env("PYTHONUTF8", "1")
        .env_remove("PYTHONHOME").current_dir(&install.data)
        .stdout(Stdio::from(log.try_clone().map_err(|e| e.to_string())?)).stderr(Stdio::from(log));
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        // CREATE_NO_WINDOW keeps the background interpreter out of the taskbar.
        command.creation_flags(0x08000000).arg("--watch-stdin").stdin(Stdio::piped());
    }
    #[cfg(not(windows))]
    command.arg("--parent-pid").arg(std::process::id().to_string()).stdin(Stdio::null());
    let child = command.spawn().map_err(|e| e.to_string())?;
    *app.state::<Backend>().0.lock().map_err(|e|e.to_string())?=Some(child);
    let deadline=Instant::now()+Duration::from_secs(30);
    while Instant::now()<deadline {
        if same_service(port,&install.data) { return Ok(port); }
        if let Some(child)=app.state::<Backend>().0.lock().map_err(|e|e.to_string())?.as_mut() {
            if let Some(status)=child.try_wait().map_err(|e|e.to_string())? { return Err(format!("本地服务启动失败（{status}）。详情见 {}", log_path.display())); }
        }
        std::thread::sleep(Duration::from_millis(100));
    }
    Err(format!("本地服务启动超时，详情见 {}", log_path.display()))
}
#[tauri::command]
fn close_application(app: tauri::AppHandle, request_id: u64) -> Result<(), String> {
    if !app.state::<CloseGuard>().finish(request_id) { return Err("关闭请求已取消".into()); }
    let launch = app.state::<Launch>();
    if launch.smoke {
        let result = serde_json::json!({"saved": true, "pid": std::process::id()});
        if let Err(error) = fs::write(launch.install.data.join("smoke-saved.json"), result.to_string()) {
            app.exit(1);
            return Err(error.to_string());
        }
    }
    eprintln!("FANGCUN_SAVE_COMPLETED"); app.exit(0); Ok(())
}
fn close_fallback(app: &tauri::AppHandle, request_id: u64) {
    if !app.state::<CloseGuard>().prompt(request_id) { return; }
    let handle=app.clone();
    app.dialog().message("页面尚未完成保存或没有响应。已保存的笔记和恢复草稿会保留。要关闭方寸，还是继续等待？")
        .title("关闭方寸")
        .buttons(tauri_plugin_dialog::MessageDialogButtons::OkCancelCustom("关闭方寸".into(),"继续等待".into()))
        .show(move |close| { if handle.state::<CloseGuard>().finish(request_id) && close { handle.exit(0); } });
}
#[tauri::command]
fn close_failed(app: tauri::AppHandle, request_id: u64) { close_fallback(&app,request_id); }
#[tauri::command]
async fn open_link(target: String, base_dir: Option<String>) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || links::open(links::resolve(&target,base_dir.as_deref().map(Path::new))?))
        .await.map_err(|e|e.to_string())?
}
// The backend and the native window can outlive WebKit's content process.
#[cfg(target_os = "linux")]
fn recover_renderer(window: &tauri::WebviewWindow) -> tauri::Result<()> {
    use std::cell::RefCell;
    use webkit2gtk::WebViewExt;
    let app = window.app_handle().clone();
    window.with_webview(move |platform| {
        renderer_watch::install(&platform.inner(), &app);
        let failures = RefCell::new(Vec::<Instant>::new());
        platform.inner().connect_web_process_terminated(move |web, reason| {
            let launch = app.state::<Launch>();
            launch.ready.store(false, Ordering::SeqCst);
            eprintln!("FANGCUN_RENDERER_TERMINATED {reason:?}");
            if reason == webkit2gtk::WebProcessTerminationReason::TerminatedByApi {
                web.reload();
                return;
            }
            let mut recent = failures.borrow_mut();
            recent.retain(|when| when.elapsed() < Duration::from_secs(60));
            recent.push(Instant::now());
            if recent.len() <= 2 {
                web.reload();
            } else {
                let retry = app.clone();
                app.dialog().message("笔记页面连续异常退出。重新载入将打开已保存的笔记并检查恢复草稿。")
                    .title("笔记页面已停止").buttons(tauri_plugin_dialog::MessageDialogButtons::OkCancelCustom("重新载入".into(),"关闭窗口".into()))
                    .show(move |reload| {
                        if reload {
                            if let Some(w) = retry.get_webview_window("main") { let _ = w.reload(); }
                        } else { retry.exit(0); }
                    });
            }
        });
    })
}
#[tauri::command]
fn frontend_ready(app: tauri::AppHandle) {
    let launch=app.state::<Launch>();
    if launch.ready.swap(true,Ordering::SeqCst) { return; }
    eprintln!("FANGCUN_DESKTOP_READY");
    if let Some(id) = app.state::<CloseGuard>().pending_id() {
        if let Some(w) = app.get_webview_window("main") { let _ = w.emit("fangcun-close-requested", id); }
    }
    if launch.smoke { if let Some(window)=app.get_webview_window("main") { let _=window.close(); } }
}
fn main() {
    if let Err(error) = run() {
        eprintln!("{error}");
        std::process::exit(1);
    }
}
fn run() -> Result<(), String> {
    let context = tauri::generate_context!();
    let install = installation::Installation::discover(context.package_info())?;
    let mut args = std::env::args_os().skip(1);
    if args.next().as_deref() == Some(std::ffi::OsStr::new("--print-install-paths")) {
        let destination = args.next().ok_or("缺少安装信息输出路径。")?;
        let paths = serde_json::json!({"resourceDir": install.project, "python": install.python, "dataDir": install.data});
        return fs::write(destination, paths.to_string()).map_err(|error| error.to_string());
    }
    let smoke=std::env::args().any(|arg|arg=="--smoke-test");
    let builder=tauri::Builder::default();
    // Smoke tests use a separate data/profile directory and must not focus the
    // user's existing window or attach their test close request to it.
    let builder=if smoke { builder } else { builder.plugin(tauri_plugin_single_instance::init(|app,_,_|{if let Some(window)=app.get_webview_window("main"){let _=window.unminimize();let _=window.show();let _=window.set_focus();}})) };
    let app=builder
        .plugin(tauri_plugin_dialog::init())
        .manage(Backend(Mutex::new(None)))
        .manage(Launch{install,smoke,ready:AtomicBool::new(false)})
        .manage(CloseGuard::default())
        .invoke_handler(tauri::generate_handler![close_application,close_failed,frontend_ready,open_link,clipboard::read_clipboard_image])
        .on_page_load(|webview,payload| { if matches!(payload.event(),tauri::webview::PageLoadEvent::Started) { webview.state::<Launch>().ready.store(false,Ordering::SeqCst); } })
        .on_window_event(|window,event| {
            if let tauri::WindowEvent::CloseRequested{api,..}=event {
                api.prevent_close();
                let handle=window.app_handle();
                if !handle.state::<Launch>().ready.load(Ordering::SeqCst) { handle.exit(0); return; }
                if let Some(id)=handle.state::<CloseGuard>().begin() {
                    if window.emit("fangcun-close-requested",id).is_err() { close_fallback(handle,id); return; }
                    let handle=handle.clone();
                    std::thread::spawn(move || { std::thread::sleep(Duration::from_secs(8)); close_fallback(&handle,id); });
                }
            }
        })
        .setup(|app| {
            let config=app.config().app.windows.iter().find(|window|window.label=="main").expect("main window").clone();
            let main_window = tauri::WebviewWindowBuilder::from_config(app,&config)?
                .on_navigation(links::app_url)
                .on_new_window(|_,_|tauri::webview::NewWindowResponse::Deny)
                .build()?;
            #[cfg(target_os = "linux")]
            recover_renderer(&main_window)?;
            if cfg!(debug_assertions) { if let Some(window)=app.get_webview_window("main"){let _=window.show();}return Ok(()); }
            let handle=app.handle().clone();
            std::thread::spawn(move||{
                match start_service(&handle).and_then(|port| frontend_url(&handle.state::<Launch>().install.project, port)) {
                    Ok(url)=>if let Some(window)=handle.get_webview_window("main"){
                        if let Err(error)=window.navigate(url){eprintln!("{error}");handle.exit(1);return;}
                        let _=window.show();let _=window.set_focus();
                    },
                    Err(error)=>{eprintln!("{error}");let exit=handle.clone();handle.dialog().message(error).title("方寸未能启动").kind(tauri_plugin_dialog::MessageDialogKind::Error).show(move |_|exit.exit(1));}
                }
            });
            Ok(())
        })
        .build(context).map_err(|e| e.to_string())?;
    app.run(|handle,event|if matches!(event,tauri::RunEvent::Exit){handle.state::<Backend>().stop();});
    Ok(())
}
