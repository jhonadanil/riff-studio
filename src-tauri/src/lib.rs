mod ai;
mod audio;
mod logfile;
mod midi;
mod plugins;
mod stems;
mod synccam;

/// Muestra el archivo de registro en el explorador.
#[tauri::command]
fn open_logs() -> Result<(), String> {
    let path = logfile::path().ok_or("No hay archivo de registro")?;
    tauri_plugin_opener::reveal_item_in_dir(path).map_err(|e| e.to_string())
}

/// Une imagen y audio ya alineados en un solo archivo con ffmpeg. Si se pasa `start` y `duration` (s),
/// recorta la imagen a ese tramo (hay que recodificarla para cortar en el fotograma exacto); si no,
/// copia la imagen sin recodificar. `rotate` (90, 180 o 270, en el sentido del reloj) la gira, y
/// también obliga a recodificar.
/// Devuelve Err("no-ffmpeg") si ffmpeg no está instalado.
#[tauri::command]
async fn mux_take(video: String, audio: String, out: String, start: Option<f64>, duration: Option<f64>, rotate: Option<u32>) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || {
        let webm = out.to_ascii_lowercase().ends_with(".webm");
        // El ffmpeg que viaja con la app (junto al ejecutable); si no está, el del PATH
        let bundled = std::env::current_exe()
            .ok()
            .and_then(|p| p.parent().map(|d| d.join(if cfg!(windows) { "ffmpeg.exe" } else { "ffmpeg" })))
            .filter(|p| p.exists());
        let mut cmd = std::process::Command::new(bundled.unwrap_or_else(|| "ffmpeg".into()));
        cmd.args(["-y", "-v", "error"]);
        let turn = match rotate {
            Some(90) => Some("transpose=1"),
            Some(180) => Some("hflip,vflip"),
            Some(270) => Some("transpose=2"),
            _ => None,
        };
        let encode = start.is_some() || duration.is_some() || turn.is_some();
        if let Some(s) = start {
            cmd.args(["-ss", &format!("{s:.4}")]);
        }
        if let Some(d) = duration {
            cmd.args(["-t", &format!("{d:.4}")]);
        }
        cmd.args(["-i", &video, "-i", &audio, "-map", "0:v:0", "-map", "1:a:0"]);
        if let Some(filter) = turn {
            cmd.args(["-vf", filter]);
        }
        if !encode {
            cmd.args(["-c:v", "copy"]);
        } else if webm {
            cmd.args(["-c:v", "libvpx-vp9", "-b:v", "0", "-crf", "28", "-deadline", "realtime", "-cpu-used", "8"]);
        } else {
            cmd.args(["-c:v", "libx264", "-preset", "veryfast", "-crf", "18", "-pix_fmt", "yuv420p"]);
        }
        cmd.args(["-shortest", "-c:a", if webm { "libopus" } else { "aac" }, "-b:a", "192k", &out]);
        #[cfg(windows)]
        {
            use std::os::windows::process::CommandExt;
            cmd.creation_flags(0x0800_0000); // sin ventana de consola
        }
        let output = cmd.output().map_err(|e| {
            if e.kind() == std::io::ErrorKind::NotFound { "no-ffmpeg".to_string() } else { e.to_string() }
        })?;
        if output.status.success() {
            Ok(())
        } else {
            Err(String::from_utf8_lossy(&output.stderr).trim().to_string())
        }
    })
    .await
    .map_err(|e| e.to_string())?
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        // Una sola copia abierta (dos se pelearían por el driver de audio): tiene que ir la primera
        .plugin(tauri_plugin_single_instance::init(|app, _args, _cwd| {
            use tauri::Manager;
            if let Some(w) = app.get_webview_window("main") {
                let _ = w.unminimize();
                let _ = w.set_focus();
            }
        }))
        .plugin(tauri_plugin_updater::Builder::new().build())
        .plugin(tauri_plugin_process::init())
        .plugin(tauri_plugin_fs::init())
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_opener::init())
        .manage(audio::Engine::default())
        .manage(midi::Midi::default())
        .manage(stems::Stems::default())
        .manage(synccam::Sony::default())
        .setup(|app| {
            use tauri::Manager;
            if let Ok(dir) = app.path().app_log_dir() {
                logfile::init(&dir);
            }
            logfile::write(format!("Riff Studio {} arrancado", app.package_info().version));
            let chain = app.state::<audio::Engine>().chain();
            app.manage(plugins::PluginHost::new(chain));
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            synccam::sony_open,
            synccam::sony_signal,
            audio::audio_hosts,
            audio::audio_devices,
            audio::audio_start,
            audio::audio_stop,
            audio::audio_info,
            audio::audio_set_monitor,
            audio::audio_set_input_channel,
            audio::audio_meter,
            plugins::plugin_scan,
            plugins::plugin_list,
            plugins::plugin_load,
            plugins::plugin_remove,
            plugins::plugin_editor,
            plugins::plugin_move,
            plugins::plugin_bypass,
            plugins::plugin_prune,
            plugins::plugin_snapshot,
            plugins::plugin_restore,
            plugins::plugin_snapshot_track,
            plugins::plugin_apply,
            plugins::plugin_set_monitored,
            plugins::midi_set_clips,
            plugins::midi_set_mix,
            plugins::midi_set_offset,
            plugins::midi_play,
            plugins::midi_stop,
            plugins::plugin_render,
            plugins::plugin_rate,
            plugins::plugin_process,
            plugins::track_set_audio,
            stems::stems_model_ready,
            stems::stems_download,
            stems::stems_separate,
            stems::stems_cancel,
            ai::ai_models,
            ai::ai_chat,
            ai::ai_has_key,
            ai::ai_set_key,
            plugins::plugin_set_params,
            open_logs,
            mux_take,
            plugins::plugin_set_inputs,
            plugins::plugin_set_armed,
            plugins::plugin_overview,
            plugins::plugin_set_midi_ports,
            plugins::audio_record_start,
            plugins::audio_record_stop,
            midi::midi_record_start,
            midi::midi_record_stop,
            midi::midi_record_peek,
            midi::midi_ports,
            midi::midi_connect,
            midi::midi_status,
        ])
        .on_window_event(|window, event| {
            use tauri::Manager;
            if let tauri::WindowEvent::Destroyed = event {
                window.state::<audio::Engine>().shutdown();
            }
        })
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}
