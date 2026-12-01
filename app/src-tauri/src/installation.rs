use std::{env, fs, path::{Path, PathBuf}};

fn python_path(root: &Path) -> PathBuf {
    let bundled = root.join(if cfg!(windows) { "runtime/python.exe" } else { "runtime/bin/python3" });
    if bundled.is_file() {
        return bundled;
    }
    root.join(if cfg!(windows) { ".venv/Scripts/python.exe" } else { ".venv/bin/python" })
}

pub struct Installation {
    pub project: PathBuf,
    pub python: PathBuf,
    pub data: PathBuf,
}

impl Installation {
    pub fn discover(info: &tauri::PackageInfo) -> Result<Self, String> {
        let resource_dir = tauri::utils::platform::resource_dir(info, &tauri::Env::default())
            .map_err(|e| e.to_string())?;
        let project = if let Some(value) = env::var_os("FANGCUN_PROJECT") {
            PathBuf::from(value)
        } else if resource_dir.join("runtime").is_dir() {
            resource_dir
        } else {
            let exe = env::current_exe().map_err(|e| e.to_string())?;
            exe.ancestors().skip(1)
                .find(|root| root.join("server/src/fangcun_server").is_dir() && root.join(".venv").is_dir())
                .ok_or("找不到方寸的安装资源，请重新安装方寸。")?.to_path_buf()
        };
        let project = project.canonicalize().map_err(|e| e.to_string())?;
        let python = env::var_os("FANGCUN_PYTHON").map(PathBuf::from).unwrap_or_else(|| python_path(&project));
        if !python.is_file() {
            return Err(format!("找不到方寸的 Python 运行环境：{}", python.display()));
        }
        let data = data_dir()?;
        fs::create_dir_all(&data).map_err(|e| e.to_string())?;
        let data = data.canonicalize().map_err(|e| e.to_string())?;
        Ok(Self { project, python, data })
    }
}

fn data_dir() -> Result<PathBuf, String> {
    if let Some(path) = env::var_os("FANGCUN_DATA_DIR") {
        return Ok(PathBuf::from(path));
    }
    #[cfg(windows)]
    let parent = env::var_os("LOCALAPPDATA").map(PathBuf::from);
    #[cfg(not(windows))]
    let parent = env::var_os("XDG_DATA_HOME").map(PathBuf::from)
        .or_else(|| env::var_os("HOME").map(|home| PathBuf::from(home).join(".local/share")));
    parent.map(|path| path.join("fangcun")).ok_or_else(|| "找不到用户数据目录。".to_owned())
}
