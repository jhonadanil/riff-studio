import { create } from "zustand";
import type { Clip } from "@/store/project";

/**
 * Qué imagen corresponde a cada instante de la canción.
 *
 * El vídeo de una toma se guarda entero y no se recorta: cada clip sabe qué segundo del vídeo
 * coincide con el segundo 0 de su audio original (`video.offset`). Al recortar, dividir o mover el
 * clip cambian `start` y `offset`, y con ellos la imagen que le toca: el vídeo sigue a los cortes
 * del audio sin tocar el archivo.
 */

/** Segundo del vídeo que se ve en el instante `time` de la canción, o undefined si ahí no hay imagen. */
export function videoTimeAt(clip: Clip, time: number) {
  if (!clip.video) return undefined;
  return clip.video.offset + clip.offset + (time - clip.start);
}

/** Clip con vídeo que está sonando en `time` (si hay varios, el que empezó más tarde). */
export function takeClipAt(clips: Clip[], time: number) {
  let hit: Clip | undefined;
  for (const c of clips) {
    if (!c.video || time < c.start || time >= c.start + c.duration) continue;
    if (!hit || c.start >= hit.start) hit = c;
  }
  return hit;
}

export const hasAnyTakeVideo = (clips: Clip[]) => clips.some((c) => !!c.video);

/** Ventana del vídeo de las tomas: abierta o cerrada. */
export const useTakeVideo = create<{ open: boolean }>(() => ({ open: false }));
export const toggleTakeVideo = () => useTakeVideo.setState((s) => ({ open: !s.open }));
