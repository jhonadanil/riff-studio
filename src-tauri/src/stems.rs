//! Separación de una canción en batería, bajo, resto y voz con el modelo htdemucs (ONNX).
//!
//! El modelo no viaja con la app: cada usuario lo descarga la primera vez (≈166 MB) a la carpeta
//! de datos de la aplicación. La interfaz manda el audio ya a 44,1 kHz estéreo y recibe las rutas
//! de cuatro WAV temporales.

use std::io::Write;
use std::path::{Path, PathBuf};
use std::sync::OnceLock;
use std::sync::atomic::{AtomicBool, Ordering};

use ort::environment::Environment;
use ort::session::Session;
use ort::value::Tensor;
use sha2::{Digest, Sha256};
use tauri::{AppHandle, Emitter, Manager};

const MODEL_URL: &str = "https://huggingface.co/StemSplitio/htdemucs-onnx/resolve/d54ed9eb60e258ea82131c6ee14578628816456a/htdemucs_fp16weights.onnx";
const MODEL_SHA256: &str = "d05c269d0178d2a72ad484b10b11dd370193fc923201c3b27a99f848745db70a";
const MODEL_SIZE: u64 = 165_612_636;
const MODEL_FILE: &str = "htdemucs_fp16.onnx";

const RATE: u32 = 44_100;
/// Muestras por canal que procesa el modelo de una vez (7,8 s).
const SEGMENT: usize = 343_980;
const OVERLAP: usize = SEGMENT / 4;
const STEMS: [&str; 4] = ["drums", "bass", "other", "vocals"];

/// Solo hay una separación a la vez; `cancel` la detiene entre trozo y trozo.
#[derive(Default)]
pub struct Stems {
    busy: AtomicBool,
    cancel: AtomicBool,
}

struct Busy<'a>(&'a Stems);

impl<'a> Busy<'a> {
    fn take(state: &'a Stems) -> Result<Self, String> {
        if state.busy.swap(true, Ordering::SeqCst) {
            return Err("Ya hay una separación en marcha".into());
        }
        state.cancel.store(false, Ordering::SeqCst);
        Ok(Self(state))
    }

    fn check(&self) -> Result<(), String> {
        if self.0.cancel.load(Ordering::SeqCst) { Err("cancelado".into()) } else { Ok(()) }
    }
}

impl Drop for Busy<'_> {
    fn drop(&mut self) {
        self.0.busy.store(false, Ordering::SeqCst);
    }
}

fn model_path(app: &AppHandle) -> Result<PathBuf, String> {
    Ok(app.path().app_local_data_dir().map_err(text)?.join("models").join(MODEL_FILE))
}

fn text(e: impl std::fmt::Display) -> String {
    e.to_string()
}

#[tauri::command]
pub fn stems_model_ready(app: AppHandle) -> bool {
    model_path(&app).ok().and_then(|p| p.metadata().ok()).is_some_and(|m| m.len() == MODEL_SIZE)
}

#[tauri::command]
pub fn stems_cancel(state: tauri::State<'_, Stems>) {
    state.cancel.store(true, Ordering::SeqCst);
}

/// Descarga el modelo y comprueba que es exactamente el esperado antes de usarlo.
#[tauri::command]
pub async fn stems_download(app: AppHandle, state: tauri::State<'_, Stems>) -> Result<(), String> {
    let busy = Busy::take(&state)?;
    let path = model_path(&app)?;
    std::fs::create_dir_all(path.parent().ok_or("ruta no válida")?).map_err(text)?;
    let part = path.with_extension("part");

    let result = async {
        let mut response = reqwest::get(MODEL_URL).await.and_then(|r| r.error_for_status()).map_err(text)?;
        let mut file = std::fs::File::create(&part).map_err(text)?;
        let mut hash = Sha256::new();
        let (mut done, mut shown) = (0u64, 0u64);
        while let Some(chunk) = response.chunk().await.map_err(text)? {
            busy.check()?;
            file.write_all(&chunk).map_err(text)?;
            hash.update(&chunk);
            done += chunk.len() as u64;
            let percent = done * 100 / MODEL_SIZE;
            if percent != shown {
                shown = percent;
                let _ = app.emit("stems-progress", percent);
            }
        }
        let got: String = hash.finalize().iter().map(|b| format!("{b:02x}")).collect();
        if got != MODEL_SHA256 {
            return Err("La descarga está dañada o el archivo ha cambiado".into());
        }
        file.sync_all().map_err(text)?;
        drop(file);
        std::fs::rename(&part, &path).map_err(text)
    }
    .await;

    if result.is_err() {
        let _ = std::fs::remove_file(&part);
    }
    result
}

/// Recibe el audio como f32 planar (todo el canal izquierdo y después el derecho) y devuelve las
/// rutas de los cuatro WAV, en el orden de `STEMS`, más la escala con la que se han escrito.
#[tauri::command]
pub async fn stems_separate(app: AppHandle, request: tauri::ipc::Request<'_>) -> Result<(Vec<String>, f32), String> {
    let tauri::ipc::InvokeBody::Raw(bytes) = request.body() else {
        return Err("Se esperaba audio".into());
    };
    let samples: Vec<f32> = bytes.chunks_exact(4).map(|b| f32::from_le_bytes([b[0], b[1], b[2], b[3]])).collect();
    tauri::async_runtime::spawn_blocking(move || {
        let state = app.state::<Stems>();
        let busy = Busy::take(&state)?;
        let dir = app.path().app_cache_dir().map_err(text)?.join("stems");
        // Los WAV de la vez anterior ya están cargados en la interfaz
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).map_err(text)?;

        let model = model_path(&app)?;
        let stems = separate(&model, &samples, || busy.check(), |p| {
            let _ = app.emit("stems-progress", p);
        })?;
        write_stems(&dir, &stems)
    })
    .await
    .map_err(text)?
}

/// ONNX Runtime admite un solo entorno por proceso: se crea la primera vez y se queda.
/// Sin telemetría.
fn environment() -> Result<&'static Environment, String> {
    static ENV: OnceLock<Result<Environment, String>> = OnceLock::new();
    ENV.get_or_init(|| ort::init().with_telemetry(false).build().map_err(text))
        .as_ref()
        .map_err(Clone::clone)
}

/// `mix` es estéreo planar a 44,1 kHz. Devuelve las cuatro pistas con el mismo formato.
fn separate(
    model: &Path,
    mix: &[f32],
    check: impl Fn() -> Result<(), String>,
    progress: impl Fn(u64),
) -> Result<Vec<Vec<f32>>, String> {
    let len = mix.len() / 2;
    if len == 0 {
        return Err("El clip no tiene audio".into());
    }
    // Como hace Demucs: se normaliza la canción entera y se deshace al final
    let mono = |i: usize| (mix[i] + mix[len + i]) * 0.5;
    let mean = (0..len).map(|i| mono(i) as f64).sum::<f64>() / len as f64;
    let var = (0..len).map(|i| (mono(i) as f64 - mean).powi(2)).sum::<f64>() / len as f64;
    let (mean, std) = (mean as f32, (var.sqrt() as f32).max(1e-5));

    let threads = std::thread::available_parallelism().map_or(4, |n| n.get().div_ceil(2));
    let mut session = Session::builder(environment()?)
        .map_err(text)?
        .with_intra_threads(threads)
        .map_err(text)?
        .commit_from_file(model)
        .map_err(|e| format!("No se pudo cargar el modelo: {e}"))?;

    let stride = SEGMENT - OVERLAP;
    let chunks = len.saturating_sub(OVERLAP).div_ceil(stride).max(1);
    let mut out = vec![vec![0.0f32; len * 2]; STEMS.len()];
    let mut weight = vec![0.0f32; len];

    for i in 0..chunks {
        check()?;
        progress((i * 100 / chunks) as u64);
        let start = i * stride;
        let n = SEGMENT.min(len - start);
        let mut input = vec![0.0f32; SEGMENT * 2];
        for c in 0..2 {
            for k in 0..n {
                input[c * SEGMENT + k] = (mix[c * len + start + k] - mean) / std;
            }
        }
        let tensor = Tensor::from_array(([1usize, 2, SEGMENT], input)).map_err(text)?;
        let outputs = session.run(ort::inputs!["mix" => tensor]).map_err(text)?;
        let (_, data) = outputs["stems"].try_extract_tensor::<f32>().map_err(text)?;
        if data.len() != STEMS.len() * 2 * SEGMENT {
            return Err("El modelo ha devuelto algo inesperado".into());
        }
        for k in 0..n {
            // Fundido entre trozos (menos en los extremos de la canción)
            let fade_in = if i > 0 { (k + 1) as f32 / OVERLAP as f32 } else { 1.0 };
            let fade_out = if i + 1 < chunks { (SEGMENT - k) as f32 / OVERLAP as f32 } else { 1.0 };
            let w = fade_in.min(fade_out).min(1.0);
            weight[start + k] += w;
            for (s, stem) in out.iter_mut().enumerate() {
                for c in 0..2 {
                    stem[c * len + start + k] += data[(s * 2 + c) * SEGMENT + k] * w;
                }
            }
        }
    }
    for stem in &mut out {
        for (i, v) in stem.iter_mut().enumerate() {
            *v = *v / weight[i % len].max(1e-8) * std + mean;
        }
    }
    Ok(out)
}

/// WAV de 16 bits. Si alguna pista se pasa del máximo, todas se bajan lo mismo (y la interfaz lo
/// compensa con la ganancia del clip), así la suma sigue sonando como el original.
fn write_stems(dir: &Path, stems: &[Vec<f32>]) -> Result<(Vec<String>, f32), String> {
    let peak = stems.iter().flatten().fold(0.0f32, |m, v| m.max(v.abs()));
    let scale = if peak > 0.99 { 0.99 / peak } else { 1.0 };
    let mut paths = Vec::new();
    for (name, stem) in STEMS.iter().zip(stems) {
        let path = dir.join(format!("{name}.wav"));
        write_wav(&path, stem, scale).map_err(text)?;
        paths.push(path.to_string_lossy().into_owned());
    }
    Ok((paths, scale))
}

fn write_wav(path: &Path, planar: &[f32], scale: f32) -> std::io::Result<()> {
    let len = planar.len() / 2;
    let data = (len * 4) as u32;
    let mut w = std::io::BufWriter::new(std::fs::File::create(path)?);
    w.write_all(b"RIFF")?;
    w.write_all(&(36 + data).to_le_bytes())?;
    w.write_all(b"WAVEfmt ")?;
    w.write_all(&16u32.to_le_bytes())?;
    w.write_all(&1u16.to_le_bytes())?; // PCM
    w.write_all(&2u16.to_le_bytes())?;
    w.write_all(&RATE.to_le_bytes())?;
    w.write_all(&(RATE * 4).to_le_bytes())?;
    w.write_all(&4u16.to_le_bytes())?;
    w.write_all(&16u16.to_le_bytes())?;
    w.write_all(b"data")?;
    w.write_all(&data.to_le_bytes())?;
    for i in 0..len {
        for v in [planar[i], planar[len + i]] {
            w.write_all(&(((v * scale).clamp(-1.0, 1.0) * 32767.0).round() as i16).to_le_bytes())?;
        }
    }
    w.flush()
}

#[cfg(test)]
mod tests {
    use super::*;

    /// Prueba con el modelo de verdad: `RIFF_STEMS_MODEL=ruta cargo test stems -- --ignored`.
    /// Las cuatro pistas sumadas tienen que parecerse a la mezcla.
    #[test]
    #[ignore]
    fn real_model_stems_add_up_to_the_mix() {
        let model = PathBuf::from(std::env::var("RIFF_STEMS_MODEL").expect("falta RIFF_STEMS_MODEL"));
        let len = RATE as usize * 10;
        let mix: Vec<f32> = (0..len * 2)
            .map(|i| {
                let t = (i % len) as f32 / RATE as f32;
                let hit = if (t * 2.0).fract() < 0.05 { 0.4 } else { 0.0 };
                0.3 * (t * 110.0 * std::f32::consts::TAU).sin() + hit * (t * 5000.0 * std::f32::consts::TAU).sin()
            })
            .collect();
        let stems = separate(&model, &mix, || Ok(()), |_| {}).unwrap();
        let error: f32 = (0..mix.len()).map(|i| (stems.iter().map(|s| s[i]).sum::<f32>() - mix[i]).powi(2)).sum();
        let total: f32 = mix.iter().map(|v| v * v).sum();
        assert!(error / total < 0.1, "{}", error / total);
    }
}
