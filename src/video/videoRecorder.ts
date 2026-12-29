import * as Tone from "tone";
import { toast } from "sonner";
import { useCamera } from "./camera";
import { addVideo } from "./videoStore";

/**
 * Graba la imagen de la cámara mientras se graba una toma.
 *
 * Solo imagen: el sonido es el de la toma (o el de la mezcla al exportar). Si la
 * cámara está apagada al grabar, la toma se queda sin vídeo y no pasa nada.
 *
 * Empieza al arrancar la grabación (antes de la cuenta previa) y para al parar,
 * así que el vídeo es más largo que la toma. Se anota en qué instante del
 * AudioContext empezó para poder alinearlo con la línea de tiempo.
 */

const MIME_TYPES = [
  "video/mp4;codecs=avc1.640028",
  "video/mp4;codecs=avc1",
  "video/webm;codecs=vp9",
  "video/webm;codecs=vp8",
  "video/webm",
];

type Active = {
  rec: MediaRecorder;
  chunks: Blob[];
  mime: string;
  /** Instante (AudioContext, s) en que el grabador empezó de verdad a capturar. */
  startedAt: number;
  /** Giro que tenía la cámara al empezar la toma. */
  rotate: number;
  failed: boolean;
  stopped: Promise<void>;
};

let active: Active | null = null;

export type FinishedVideo = { id: string; startedAt: number; rotate: number };

/** Empieza a grabar la imagen si la cámara está encendida. No falla nunca: grabar el audio es lo importante. */
export function beginVideo() {
  cancelVideo();
  const stream = useCamera.getState().stream;
  if (!stream?.getVideoTracks().some((t) => t.readyState === "live")) return;
  if (typeof MediaRecorder === "undefined") return;
  try {
    const mime = MIME_TYPES.find((m) => MediaRecorder.isTypeSupported(m)) ?? "";
    const rec = new MediaRecorder(stream, { ...(mime ? { mimeType: mime } : {}), videoBitsPerSecond: 8_000_000 });
    const a: Active = {
      rec,
      chunks: [],
      mime: rec.mimeType || mime || "video/webm",
      startedAt: Tone.getContext().currentTime,
      rotate: useCamera.getState().rotate,
      failed: false,
      stopped: Promise.resolve(),
    };
    a.stopped = new Promise<void>((resolve) => {
      rec.onstop = () => resolve();
    });
    rec.onstart = () => {
      a.startedAt = Tone.getContext().currentTime;
    };
    rec.ondataavailable = (e) => {
      if (e.data.size) a.chunks.push(e.data);
    };
    rec.onerror = () => {
      a.failed = true;
    };
    // Cada segundo se entrega un trozo: así no queda todo en un único bloque al final
    rec.start(1000);
    active = a;
  } catch (err) {
    console.error("[vídeo] no se pudo empezar a grabar", err);
    toast.warning("No se pudo grabar el vídeo de esta toma", { description: "El audio se graba igualmente." });
  }
}

/** Para la grabación de imagen y devuelve el vídeo ya guardado en memoria (null si no había o falló). */
export async function finishVideo(): Promise<FinishedVideo | null> {
  const a = active;
  active = null;
  if (!a) return null;
  // Si la cámara se cerró durante la toma, el grabador ya paró solo
  if (a.rec.state !== "inactive") {
    try {
      a.rec.stop();
    } catch {
      /* ya parado */
    }
  }
  await a.stopped;
  if (a.failed || !a.chunks.length) {
    toast.warning("No se pudo guardar el vídeo de esta toma", { description: "El audio sí se ha grabado." });
    return null;
  }
  const blob = new Blob(a.chunks, { type: a.mime.split(";")[0] });
  return { id: addVideo(blob, blob.type === "video/mp4" ? "mp4" : "webm"), startedAt: a.startedAt, rotate: a.rotate };
}

/** Descarta lo grabado (grabación cancelada). */
export function cancelVideo() {
  const a = active;
  active = null;
  if (!a) return;
  a.rec.ondataavailable = null;
  if (a.rec.state !== "inactive") {
    try {
      a.rec.stop();
    } catch {
      /* ya parado */
    }
  }
}
