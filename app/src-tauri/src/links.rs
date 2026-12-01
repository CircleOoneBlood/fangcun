use std::{path::{Path, PathBuf}, process::{Command, Stdio}};
use tauri::Url;

#[derive(Debug, PartialEq)]
pub enum Target { Web(String), Folder(PathBuf), Text(PathBuf, Option<u32>, Option<u32>), Document(PathBuf) }

pub fn app_url(url: &Url) -> bool {
    // WebKit asks the navigation handler about sandboxed srcdoc subframes too.
    if url.as_str() == "about:srcdoc" { return true; }
    if let Some(query) = url.query() {
        let version = query.strip_prefix("build=").unwrap_or("");
        if url.scheme() != "http" || version.len() != 16 || !version.bytes().all(|b| b.is_ascii_hexdigit()) { return false; }
    }
    if !matches!(url.path(), "/" | "/index.html") { return false; }
    match url.scheme() {
        "tauri" => url.host_str() == Some("localhost"),
        "http" => (url.host_str() == Some("127.0.0.1") && matches!(url.port(), Some(8765 | 8767 | 4174)))
            || (cfg!(windows) && url.host_str() == Some("tauri.localhost") && url.port().is_none() && url.query().is_none()),
        _ => false,
    }
}
fn location(value: &str) -> (&str, Option<u32>, Option<u32>) {
    if let Some((path, line)) = value.rsplit_once("#L") {
        if let Ok(line) = line.parse::<u32>() { if line > 0 { return (path, Some(line), None); } }
    }
    if let Some((path, last)) = value.rsplit_once(':') {
        if let Ok(last) = last.parse::<u32>() {
            if last > 0 {
                if let Some((path, line)) = path.rsplit_once(':') {
                    if let Ok(line) = line.parse::<u32>() { if line > 0 { return (path, Some(line), Some(last)); } }
                }
                return (path, Some(last), None);
            }
        }
    }
    (value, None, None)
}
pub fn resolve(value: &str, base: Option<&Path>) -> Result<Target, String> {
    let value = value.trim();
    if value.is_empty() || value.chars().any(char::is_control) { return Err("链接格式无效".into()); }
    if let Some(url) = (!Path::new(value).is_absolute()).then(|| Url::parse(value).ok()).flatten() {
        if matches!(url.scheme(), "http" | "https" | "mailto") { return Ok(Target::Web(url.to_string())); }
        if url.scheme() != "file" && !(url.scheme().contains('.') && location(value).1.is_some()) { return Err("不支持此类型的链接".into()); }
    }
    // An actual filename ending in :digits wins over the source-line notation.
    let (file, line, column) = if Path::new(value).exists() { (value, None, None) } else { location(value) };
    let path = if file.starts_with("file:") {
        Url::parse(file).ok().and_then(|url|url.to_file_path().ok()).ok_or("本地文件链接无效")?
    } else {
        let candidate = Path::new(file);
        if candidate.is_absolute() { candidate.to_path_buf() }
        else { base.ok_or("无法确定相对文件的位置")?.join(candidate) }
    };
    let path = path.canonicalize().or_else(|error| {
        if !file.contains('%') { return Err(error); }
        let decoded=if file.starts_with('/') { Url::parse(&format!("file://{file}")).ok() }
            else { base.and_then(|base|Url::from_directory_path(base).ok()).and_then(|url|url.join(file).ok()) };
        decoded.and_then(|url|url.to_file_path().ok()).ok_or(error)?.canonicalize()
    }).map_err(|_|format!("找不到链接指向的文件：{}",path.display()))?;
    if path.is_dir() { return Ok(Target::Folder(path)); }
    if !path.is_file() { return Err("链接指向的不是普通文件".into()); }
    let extension = path.extension().and_then(|s|s.to_str()).unwrap_or("").to_lowercase();
    if matches!(extension.as_str(), "pdf" | "png" | "jpg" | "jpeg" | "webp" | "gif") { return Ok(Target::Document(path)); }
    // Source files always go to a text editor, including .py/.sh/.desktop.
    // Never run a linked file or pass its path to a shell.
    use std::io::Read;
    let mut sample=Vec::new();
    std::fs::File::open(&path).and_then(|file|file.take(8192).read_to_end(&mut sample)).map_err(|_|"无法读取此文件")?;
    if sample.contains(&0) { return Err("此文件不是可打开的文本或文档".into()); }
    Ok(Target::Text(path,line,column))
}
fn spawn(program: &str, args: &[String]) -> Result<(), std::io::Error> {
    let mut child=Command::new(program).args(args).stdin(Stdio::null()).stdout(Stdio::null()).stderr(Stdio::null()).spawn()?;
    std::thread::spawn(move || { let _=child.wait(); });
    Ok(())
}
#[cfg(windows)]
fn open_default(value: &std::ffi::OsStr) -> Result<(), String> {
    use std::os::windows::ffi::OsStrExt;
    use windows_sys::Win32::UI::{Shell::ShellExecuteW, WindowsAndMessaging::SW_SHOWNORMAL};
    let value: Vec<_> = value.encode_wide().chain(Some(0)).collect();
    // Use the OS file association for validated web URLs, folders and documents.
    // The operation has no shell command line or user-controlled arguments.
    let result = unsafe {
        ShellExecuteW(std::ptr::null_mut(), std::ptr::null(), value.as_ptr(), std::ptr::null(), std::ptr::null(), SW_SHOWNORMAL)
    };
    if result as isize > 32 { Ok(()) } else { Err(format!("系统无法打开此链接（{}）。", result as isize)) }
}
#[cfg(not(windows))]
fn open_default(value: &std::ffi::OsStr) -> Result<(), String> {
    spawn("xdg-open", &[value.to_string_lossy().into_owned()]).map_err(|e| e.to_string())
}
pub fn open(target: Target) -> Result<(), String> {
    match target {
        Target::Web(url) => open_default(url.as_ref()),
        Target::Folder(path) | Target::Document(path) => open_default(path.as_os_str()),
        Target::Text(path,line,column) => {
            let file=path.to_string_lossy().into_owned();
            let position=match line {Some(line)=>format!("{file}:{line}:{}",column.unwrap_or(1)),None=>file.clone()};
            for editor in ["code","codium"] { if spawn(editor,&["--goto".into(),position.clone()]).is_ok() { return Ok(()); } }
            #[cfg(windows)]
            if spawn("notepad.exe", &[file.clone()]).is_ok() { return Ok(()); }
            #[cfg(not(windows))]
            for editor in ["gedit","gnome-text-editor","kate","mousepad","xed"] { if spawn(editor,&[file.clone()]).is_ok() { return Ok(()); } }
            Err("未找到可用的文本编辑器，请安装 VS Code 或系统文本编辑器".into())
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test] fn source_line_positions() {
        assert_eq!(location("/项目/geometry.py:39"),("/项目/geometry.py",Some(39),None));
        assert_eq!(location("/项目/geometry.py:39:8"),("/项目/geometry.py",Some(39),Some(8)));
        assert_eq!(location("/a.py#L2"),("/a.py",Some(2),None));
        assert_eq!(location("/a.py:no"),("/a.py:no",None,None));
    }
    #[test] fn navigation_cannot_replace_the_editor() {
        for url in ["http://127.0.0.1:8765/","http://127.0.0.1:8765/?build=0123456789abcdef","http://127.0.0.1:8767/#heading","tauri://localhost/index.html", "about:srcdoc"] { assert!(app_url(&url.parse().unwrap())); }
        for url in ["http://127.0.0.1:8765/home/user/file.py:39","https://example.com/","http://127.0.0.1:8766/","http://example.com:8765/","http://127.0.0.1:8765/?url=x", "about:blank", "about:srcdoc?url=x", "about:srcdoc#x", "file:///tmp/test.html", "data:text/html,test"] { assert!(!app_url(&url.parse().unwrap())); }
    }
    #[test] fn file_resolution_never_executes_source() {
        let root=std::env::temp_dir().join(format!("fangcun-links-{}",std::process::id()));
        std::fs::create_dir_all(&root).unwrap();
        let root=root.canonicalize().unwrap();
        let file=root.join("中文 with space.py"); std::fs::write(&file,"print('test')\n").unwrap();
        assert_eq!(resolve(file.to_str().unwrap(),None).unwrap(),Target::Text(file.clone(),None,None));
        assert_eq!(resolve("中文 with space.py:2",Some(&root)).unwrap(),Target::Text(file.clone(),Some(2),None));
        assert_eq!(resolve("中文%20with%20space.py:2",Some(&root)).unwrap(),Target::Text(file.clone(),Some(2),None));
        assert_eq!(resolve(&Url::from_file_path(&file).unwrap().to_string(),None).unwrap(),Target::Text(file.clone(),None,None));
        assert_eq!(resolve(root.to_str().unwrap(),None).unwrap(),Target::Folder(root.clone()));
        assert!(resolve("missing.py",Some(&root)).is_err());
        assert!(resolve("javascript:alert(1)",None).is_err());
        assert!(resolve("data:text/html,hello",None).is_err());
        std::fs::remove_dir_all(root).unwrap();
    }
}
