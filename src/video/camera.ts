import { create } from "zustand";
import { toast } from "sonner";

/**
 * Cámara para grabar covers.
 *
 * Mientras `open` es false no hay panel en pantalla ni flujo de vídeo abierto
 * (la luz de la cámara se apaga): no ocupa espacio ni gasta recursos.
 */

const PREFS_KEY = "riff.camera";

/** Ventana flotante: esquina superior izquierda y ancho (el alto sale de la proporción 16:9). */
export type CameraWindow = { x: number; y: number; w: number };
export const CAMERA_MIN_W = 200;
export const CAMERA_MAX_W = 720;

type Prefs = { deviceId?: string; mirror: boolean; win?: CameraWindow };

function readPrefs(): Prefs {
  try {
    const v = JSON.parse(localStorage.getItem(PREFS_KEY) ?? "{}");
    const w = v.win;
    const win =
      w && [w.x, w.y, w.w].every((n: unknown) => typeof n === "number" && Number.isFinite(n))
        ? { x: w.x as number, y: w.y as number, w: w.w as number }
        : undefined;
    return { deviceId: typeof v.deviceId === "string" ? v.deviceId : undefined, mirror: v.mirror !== false, win };
  } catch {
    return { mirror: true };
  }
}

function savePrefs(p: Prefs) {
  try {
    localStorage.setItem(PREFS_KEY, JSON.stringify(p));
  } catch {
    /* sin almacenamiento: se pierden los ajustes, nada más */
  }
}

export type CameraDevice = { deviceId: string; label: string };

type CameraState = {
  /** Panel visible y cámara encendida. */
  open: boolean;
  /** Flujo activo (null si está apagada o aún arrancando). */
  stream: MediaStream | null;
  starting: boolean;
  error: string | null;
  devices: CameraDevice[];
  deviceId?: string;
  /** Vista previa en espejo (como un espejo, la imagen grabada no cambia). */
  mirror: boolean;
  /** Dónde está la ventana flotante (null: en su sitio por defecto, abajo a la derecha). */
  win: CameraWindow | null;
};

const initial = readPrefs();

export const useCamera = create<CameraState>(() => ({
  open: false,
  stream: null,
  starting: false,
  error: null,
  devices: [],
  deviceId: initial.deviceId,
  mirror: initial.mirror,
  win: initial.win ?? null,
}));

const prefsNow = (): Prefs => {
  const { deviceId, mirror, win } = useCamera.getState();
  return { deviceId, mirror, win: win ?? undefined };
};

/** Para cada pista del flujo y suelta la cámara. */
function release() {
  useCamera.getState().stream?.getTracks().forEach((t) => t.stop());
}

async function listDevices() {
  const all = await navigator.mediaDevices.enumerateDevices();
  return all
    .filter((d) => d.kind === "videoinput")
    .map((d, i) => ({ deviceId: d.deviceId, label: d.label || `Cámara ${i + 1}` }));
}

/** Evita que una petición lenta pise a otra más reciente (o a un cierre). */
let generation = 0;

async function startStream(deviceId?: string) {
  const gen = ++generation;
  release();
  useCamera.setState({ stream: null, starting: true, error: null });
  try {
    if (!navigator.mediaDevices?.getUserMedia) throw new Error("Este equipo no permite usar la cámara");
    const stream = await navigator.mediaDevices.getUserMedia({
      // Sin audio: el sonido sale de la interfaz, no de la cámara
      audio: false,
      video: {
        ...(deviceId ? { deviceId: { exact: deviceId } } : {}),
        width: { ideal: 1920 },
        height: { ideal: 1080 },
        frameRate: { ideal: 30 },
      },
    });
    if (gen !== generation) {
      stream.getTracks().forEach((t) => t.stop());
      return;
    }
    // Las etiquetas de las cámaras solo aparecen una vez concedido el permiso
    const devices = await listDevices();
    if (gen !== generation) {
      stream.getTracks().forEach((t) => t.stop());
      return;
    }
    const active = stream.getVideoTracks()[0]?.getSettings().deviceId ?? deviceId;
    useCamera.setState({ stream, starting: false, devices, deviceId: active });
  } catch (err) {
    if (gen !== generation) return;
    const name = err instanceof DOMException ? err.name : "";
    const text =
      name === "NotAllowedError"
        ? "Riff Studio no tiene permiso para usar la cámara (revisa los permisos de Windows)"
        : name === "NotFoundError" || name === "OverconstrainedError"
          ? "No se encuentra la cámara elegida"
          : name === "NotReadableError"
            ? "La cámara está en uso por otra aplicación"
            : err instanceof Error
              ? err.message
              : String(err);
    useCamera.setState({ stream: null, starting: false, error: text });
  }
}

export async function openCamera() {
  if (useCamera.getState().open) return;
  useCamera.setState({ open: true });
  await startStream(useCamera.getState().deviceId);
}

export function closeCamera() {
  generation++;
  release();
  useCamera.setState({ open: false, stream: null, starting: false, error: null });
}

export function toggleCamera() {
  if (useCamera.getState().open) closeCamera();
  else void openCamera();
}

export async function selectCamera(deviceId: string) {
  const { open } = useCamera.getState();
  useCamera.setState({ deviceId });
  savePrefs(prefsNow());
  if (open) await startStream(deviceId);
}

export function setMirror(mirror: boolean) {
  useCamera.setState({ mirror });
  savePrefs(prefsNow());
}

export function setCameraWindow(win: CameraWindow) {
  useCamera.setState({ win });
  savePrefs(prefsNow());
}

/** Si se conecta o desconecta una cámara con el panel abierto, se actualiza la lista. */
export function watchDevices() {
  const md = navigator.mediaDevices;
  if (!md?.addEventListener) return () => {};
  const onChange = async () => {
    const { open, deviceId } = useCamera.getState();
    if (!open) return;
    const devices = await listDevices();
    useCamera.setState({ devices });
    if (deviceId && !devices.some((d) => d.deviceId === deviceId)) {
      toast.warning("Se ha desconectado la cámara");
      await startStream(undefined);
    }
  };
  md.addEventListener("devicechange", onChange);
  return () => md.removeEventListener("devicechange", onChange);
}
