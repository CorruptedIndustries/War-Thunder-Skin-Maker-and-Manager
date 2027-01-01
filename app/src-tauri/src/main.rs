// No console window beside the app in release builds.
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

use hangar_core::api::{Api, Reply};
use percent_encoding::percent_decode_str;
use std::sync::Arc;
use tauri::{ipc::{InvokeBody, Request, Response}, Manager, State};

/// The one command. The name and JSON arguments travel in headers so that the body can be raw bytes.
#[tauri::command]
async fn call(request: Request<'_>, api: State<'_, Arc<Api>>) -> Result<Response, String> {
    let header = |k: &str| request.headers().get(k).and_then(|v| v.to_str().ok()).unwrap_or_default().to_string();
    let name = header("x-name");
    let args = percent_decode_str(&header("x-args")).decode_utf8_lossy().into_owned();
    let args = serde_json::from_str(&args).map_err(|e| e.to_string())?;
    let body = match request.body() {
        InvokeBody::Raw(b) => b.clone(),
        InvokeBody::Json(_) => Vec::new(),
    };
    let api = api.inner().clone();
    // Reading packs and compressing textures would freeze the window if done here.
    tauri::async_runtime::spawn_blocking(move || api.call(&name, &args, &body))
        .await
        .map_err(|e| e.to_string())?
        .map(|r| match r {
            Reply::Json(v) => Response::new(v.to_string()),
            Reply::Bytes(b) => Response::new(b),
        })
        .map_err(|e| e.to_string())
}

/// Overlays that inject themselves into every program (RivaTuner is the common one) sometimes take the page's process
/// down with them, which leaves an empty window. Start again with the same project instead.
#[cfg(windows)]
mod revive {
    use super::*;
    use tauri::{AppHandle, WebviewWindow};
    use tauri_plugin_dialog::DialogExt;
    use webview2_com::{Microsoft::Web::WebView2::Win32::*, ProcessFailedEventHandler};

    pub fn watch(window: &WebviewWindow, app: AppHandle) {
        let _ = window.with_webview(move |view| unsafe {
            let Ok(core) = view.controller().CoreWebView2() else { return };
            let page = core.clone();
            let handler = ProcessFailedEventHandler::create(Box::new(move |_, args| {
                let mut kind = COREWEBVIEW2_PROCESS_FAILED_KIND::default();
                if let Some(a) = args { a.ProcessFailedKind(&mut kind)?; }
                match kind {
                    COREWEBVIEW2_PROCESS_FAILED_KIND_BROWSER_PROCESS_EXITED => restart(&app),
                    COREWEBVIEW2_PROCESS_FAILED_KIND_RENDER_PROCESS_EXITED => page.Reload()?,
                    // A lost graphics process reaches the page as a lost WebGL context, which it handles itself.
                    _ => {}
                }
                Ok(())
            }));
            let mut token = Default::default();
            let _ = core.add_ProcessFailed(&handler, &mut token);
        });
    }

    fn restart(app: &AppHandle) {
        let times = std::env::var("HANGAR_RESTARTS").ok().and_then(|v| v.parse::<u32>().ok()).unwrap_or(0) + 1;
        if times > 3 {
            app.dialog().message("Something on this PC keeps closing this window. Overlays such as RivaTuner or MSI Afterburner are the usual reason: add msedgewebview2.exe to their exceptions. Your projects are saved.").title("War Thunder Skin Maker and Manager").blocking_show();
            app.exit(1);
            return;
        }
        std::env::set_var("HANGAR_RESTARTS", times.to_string());
        std::env::set_var("HANGAR_RESUME", app.state::<Arc<Api>>().editing().unwrap_or_default());
        app.restart();
    }
}

fn main() {
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_opener::init())
        .setup(|app| {
            // HANGAR_DATA keeps settings and projects somewhere else: a USB stick, or a test run.
            let own = std::env::var_os("HANGAR_DATA").map(std::path::PathBuf::from);
            let data = match &own {
                Some(d) => d.clone(),
                None => app.path().app_data_dir()?,
            };
            app.manage(Arc::new(Api::new(&data)?));
            let mut window = tauri::WebviewWindowBuilder::from_config(app.handle(), &app.config().app.windows[0])?;
            // The browser's own files too, or two copies of the app would fight over one profile.
            if let Some(d) = own { window = window.data_directory(d.join("webview")); }
            // For scripts/desktop-check.mjs only. WebView2 ignores its own environment variable once the window
            // library passes arguments, so the port has to be added here, together with that library's defaults.
            #[cfg(feature = "desktop-check")]
            let window = window.additional_browser_args("--disable-features=msWebOOUI,msPdfOOUI,msSmartScreenProtection --remote-debugging-port=9341");
            let window = window.build()?;
            #[cfg(windows)]
            revive::watch(&window, app.handle().clone());
            let _ = window;
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![call])
        .run(tauri::generate_context!())
        .expect("War Thunder Skin Maker and Manager could not start");
}
