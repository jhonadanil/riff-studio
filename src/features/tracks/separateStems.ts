import { invoke, isTauri } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { ask } from "@tauri-apps/plugin-dialog";
import { readFile } from "@tauri-apps/plugin-fs";
import { toast } from "sonner";
import { create } from "zustand";
import * as engine from "@/audio/engine";
import { useProject, type Clip } from "@/store/project";

/** La frecuencia a la que trabaja el modelo. */
const RATE = 44100;
const TOAST = "stems";
/** En el mismo orden en que los devuelve el motor. */
const NAMES = ["Batería", "Bajo", "Resto", "Voz"];

let running = false;

/** Lo que se está haciendo ahora, para enseñar su progreso en la barra lateral. */
export const useStems = create<{ task: { label: string; percent: number } | null }>(() => ({ task: null }));

/** El trozo audible del clip, en estéreo a 44,1 kHz: primero todo el canal izquierdo y después el derecho. */
async function clipSamples(clip: Clip) {
  const audio = engine.getAudio(clip.bufferId);
  if (!audio) throw new Error("No se encontró el audio del clip");
  const length = Math.max(1, Math.round(clip.duration * RATE));
  const context = new OfflineAudioContext(2, length, RATE);
  const source = context.createBufferSource();
  source.buffer = audio;
  source.connect(context.destination);
  source.start(0, clip.offset, clip.duration);
  const rendered = await context.startRendering();
  const planar = new Float32Array(length * 2);
  planar.set(rendered.getChannelData(0), 0);
  planar.set(rendered.getChannelData(1), length);
  return planar;
}

/** Ejecuta una orden del motor enseñando su porcentaje en un aviso que se puede cancelar. */
async function withProgress<T>(label: string, run: () => Promise<T>): Promise<T> {
  const show = (percent: number) => {
    useStems.setState({ task: { label, percent } });
    toast.loading(`${label}… ${percent}%`, {
      id: TOAST,
      duration: Infinity,
      cancel: { label: "Cancelar", onClick: () => void invoke("stems_cancel") },
    });
  };
  show(0);
  const unlisten = await listen<number>("stems-progress", (e) => show(e.payload));
  try {
    return await run();
  } finally {
    unlisten();
    useStems.setState({ task: null });
  }
}

/** Descarga el modelo si falta, preguntando antes. */
async function ensureModel() {
  if (await invoke<boolean>("stems_model_ready")) return true;
  const ok = await ask(
    "La primera vez hay que descargar el modelo de separación (166 MB, desde Hugging Face). " +
      "Es htdemucs, de Meta, publicado con fines de investigación.\n\n¿Descargarlo ahora?",
    { title: "Separar pistas", kind: "info", okLabel: "Descargar", cancelLabel: "Cancelar" },
  );
  if (!ok) return false;
  await withProgress("Descargando el modelo", () => invoke("stems_download"));
  return true;
}

/** Separa un clip de audio en batería, bajo, resto y voz, cada uno en una pista nueva. */
export async function separateStems(clip: Clip) {
  if (!isTauri()) return void toast.info("Separar pistas solo funciona en la aplicación de escritorio");
  if (running) return void toast.info("Ya hay una separación en marcha");
  running = true;
  try {
    if (!(await ensureModel())) return;
    const samples = await clipSamples(clip);
    const [paths, scale] = await withProgress("Separando (puede tardar unos minutos)", () =>
      invoke<[string[], number]>("stems_separate", new Uint8Array(samples.buffer)),
    );

    const stems = [];
    for (const [i, path] of paths.entries()) {
      const bufferId = crypto.randomUUID();
      const duration = await engine.loadBuffer(bufferId, await readFile(path), "wav");
      stems.push({ name: NAMES[i], bufferId, duration });
    }

    // Mientras se separaba se puede haber movido, recortado o borrado el clip
    const now = useProject.getState().clips.find((c) => c.id === clip.id && c.bufferId === clip.bufferId);
    if (!now) return void toast.info("El clip ya no está: no se han añadido las pistas", { id: TOAST });
    const offset = Math.min(Math.max(0, now.offset - clip.offset), clip.duration);
    const muted = useProject.getState().addStems(
      now.id,
      stems.map((s) => ({
        name: `${s.name} · ${now.name}`,
        clip: {
          name: `${now.name} (${s.name.toLowerCase()})`,
          start: now.start,
          offset,
          duration: Math.min(now.duration, s.duration - offset),
          sourceDuration: s.duration,
          bufferId: s.bufferId,
          gain: (now.gain ?? 1) / scale,
          fadeIn: now.fadeIn,
          fadeOut: now.fadeOut,
        },
      })),
    );
    toast.success("Pistas separadas", {
      id: TOAST,
      duration: 6000,
      description: muted
        ? "La pista original se ha silenciado."
        : "Silencia el clip o la pista original para no oírlo dos veces.",
      cancel: undefined,
    });
  } catch (err) {
    console.error(err);
    const text = err instanceof Error ? err.message : String(err);
    if (text === "cancelado") toast.info("Separación cancelada", { id: TOAST, duration: 3000, cancel: undefined });
    else toast.error("No se pudo separar", { id: TOAST, duration: 8000, description: text, cancel: undefined });
  } finally {
    running = false;
  }
}
