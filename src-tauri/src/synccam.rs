use std::{
    io::{BufRead, BufReader, Write},
    process::{ChildStdin, Command, Stdio},
    sync::Mutex,
};
use tauri::ipc::Channel;

#[derive(Default)]
pub struct Sony(pub Mutex<Option<(String, ChildStdin)>>);

#[tauri::command]
pub fn sony_open(
    session: String,
    events: Channel<String>,
    state: tauri::State<Sony>,
) -> Result<(), String> {
    let mut slot = state.0.lock().map_err(|_| "Sesión ocupada")?;
    slot.take();
    let exe = std::env::current_exe()
        .map_err(|e| e.to_string())?
        .with_file_name("riff-synccam.exe");
    let mut command = Command::new(exe);
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        command.creation_flags(0x08000000);
    }
    let mut child = command
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .spawn()
        .map_err(|e| e.to_string())?;
    let stdout = child.stdout.take().ok_or("Falta el canal Sony")?;
    *slot = Some((session, child.stdin.take().ok_or("Falta la entrada Sony")?));
    std::thread::spawn(move || {
        for line in BufReader::new(stdout).lines().map_while(Result::ok) {
            if events.send(line).is_err() {
                let _ = child.kill();
                break;
            }
        }
        let _ = child.wait();
        let _ = events.send(r#"{"kind":"exit"}"#.into());
    });
    Ok(())
}

#[tauri::command]
pub fn sony_signal(
    session: String,
    signal: String,
    state: tauri::State<Sony>,
) -> Result<(), String> {
    let mut slot = state.0.lock().map_err(|_| "Sesión ocupada")?;
    let Some((id, input)) = slot.as_mut() else {
        return Ok(());
    };
    if id != &session {
        return Ok(());
    }
    match signal.as_str() {
        "close" => {
            slot.take();
            Ok(())
        }
        "hide" | "show" | "reference" | "clock" | "retry" => writeln!(input, "{signal}").map_err(|e| e.to_string()),
        _ => Err("Mensaje Sony desconocido".into()),
    }
}
