#[tauri::command]
pub async fn read_clipboard_image(app: tauri::AppHandle) -> Result<tauri::ipc::Response, String> {
    #[cfg(target_os = "linux")]
    {
        let (sender, mut receiver) = tauri::async_runtime::channel(1);
        app.run_on_main_thread(move || {
            let clipboard = gtk::Clipboard::get(&gtk::gdk::SELECTION_CLIPBOARD);
            clipboard.request_image(move |_, image| {
                let result = image
                    .ok_or_else(|| "剪贴板里没有图片。".to_owned())
                    .and_then(|image| {
                        image
                            .save_to_bufferv("png", &[])
                            .map_err(|_| "无法读取剪贴板里的图片。".to_owned())
                    })
                    .and_then(|bytes| {
                        if bytes.len() > 5 * 1024 * 1024 {
                            Err("图片需小于 5 MB。".to_owned())
                        } else {
                            Ok(bytes)
                        }
                    });
                let _ = sender.try_send(result);
            });
        })
        .map_err(|_| "无法访问系统剪贴板。".to_owned())?;
        let bytes = receiver
            .recv()
            .await
            .ok_or_else(|| "无法访问系统剪贴板。".to_owned())??;
        Ok(tauri::ipc::Response::new(bytes))
    }
    #[cfg(not(target_os = "linux"))]
    {
        let _ = app;
        Err("请使用系统粘贴快捷键。".to_owned())
    }
}
