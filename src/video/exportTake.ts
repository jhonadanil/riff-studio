import { save } from "@tauri-apps/plugin-dialog";
import { remove, writeFile } from "@tauri-apps/plugin-fs";
import { dirname, join, tempDir } from "@tauri-apps/api/path";
import { invoke } from "@tauri-apps/api/core";
import { toast } from "sonner";
import { renderClipOverVideo } from "@/audio/engine";
import type { Clip } from "@/store/project";
import { getVideo } from "./videoStore";

/**
 * Exporta la toma de un clip para llevarla a un editor de vídeo: imagen y audio empiezan
 * en el mismo instante. Si hay ffmpeg se unen en un solo archivo; si no, se guardan dos
 * archivos con el mismo nombre (nombre.webm + nombre.wav).
 */
export const hasTakeVideo = (c: Clip) => !!c.video && !!getVideo(c.video.id);

export async function exportTake(clip: Clip) {
  const video = clip.video && getVideo(clip.video.id);
  if (!clip.video || !video) return toast.info("Este clip no tiene vídeo");
  const wav = renderClipOverVideo({ ...clip, video: clip.video });
  if (!wav) return toast.info("Este clip no tiene audio que exportar");

  const ext = video.ext;
  const path = await save({
    title: "Exportar toma",
    defaultPath: `${clip.name || "Toma"}.${ext}`,
    filters: [{ name: ext === "mp4" ? "Vídeo MP4" : "Vídeo WebM", extensions: [ext] }],
  });
  if (!path) return;
  const out = path.toLowerCase().endsWith(`.${ext}`) ? path : `${path}.${ext}`;
  const base = out.slice(0, -(ext.length + 1));

  const id = toast.loading("Exportando toma…");
  const videoBytes = new Uint8Array(await video.blob.arrayBuffer());
  try {
    // Con ffmpeg: un solo archivo. Se pasa por la carpeta temporal para no dejar sueltos los dos
    const tmp = await tempDir();
    const tmpVideo = await join(tmp, `riff-take-${clip.id}.${ext}`);
    const tmpAudio = await join(tmp, `riff-take-${clip.id}.wav`);
    await writeFile(tmpVideo, videoBytes);
    await writeFile(tmpAudio, wav);
    try {
      await invoke("mux_take", { video: tmpVideo, audio: tmpAudio, out });
      toast.success("Toma exportada", { id, description: out });
      return;
    } catch (err) {
      if (String(err) !== "no-ffmpeg") throw err;
    } finally {
      await remove(tmpVideo).catch(() => {});
      await remove(tmpAudio).catch(() => {});
    }
    // Sin ffmpeg: dos archivos con el mismo nombre
    await writeFile(out, videoBytes);
    await writeFile(`${base}.wav`, wav);
    toast.success("Toma exportada en dos archivos", {
      id,
      description: `${await dirname(out)} — ${base.split(/[\\/]/).pop()}.${ext} y .wav empiezan a la vez. Instala ffmpeg para unirlos en uno solo.`,
    });
  } catch (err) {
    console.error(err);
    toast.error("No se pudo exportar la toma", { id, description: err instanceof Error ? err.message : String(err) });
  }
}
