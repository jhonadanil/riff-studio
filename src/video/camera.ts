import { SONY, connectSony, closeSony } from "./sony";
import { create } from "zustand";
import { toast } from "sonner";

/**
 * Cámara para grabar covers.
 *
 * Mientras `open` es false no hay flujo de vídeo abierto (la luz de la cámara se
 * apaga): no gasta recursos.
 */

const PREFS_KEY = "riff.camera";

/** Giro de la imagen en grados, en el sentido de las agujas del reloj (para cámaras puestas de lado). */
export type Rotation = 0 | 90 | 180 | 270;

type Prefs = { deviceId?: string; mirror: boolean; rotate: Rotation };

function readPrefs(): Prefs {
  try {
    const v = JSON.parse(localStorage.getItem(PREFS_KEY) ?? "{}");
    return {
      deviceId: typeof v.deviceId === "string" ? v.deviceId : undefined,
      mirror: v.mirror !== false,
      rotate: [90, 180, 270].includes(v.rotate) ? v.rotate : 0,
    };
  } catch {
    return { mirror: true, rotate: 0 };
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
  /** Cámara encendida. */
  open: boolean;
  /** Flujo activo (null si está apagada o aún arrancando). */
  stream: MediaStream | null;
  starting: boolean;
  error: string | null;
  devices: CameraDevice[];
  deviceId?: string;
  /** Vista previa en espejo (como un espejo, la imagen grabada no cambia). */
  mirror: boolean;
  /** Giro elegido: se ve en la vista previa y se guarda con cada toma que se grabe. */
  rotate: Rotation;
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
  rotate: initial.rotate,
}));

const prefsNow = (): Prefs => {
  const { deviceId, mirror, rotate } = useCamera.getState();
  return { deviceId, mirror, rotate };
};

/** Para cada pista del flujo y suelta la cámara. */
function release() {
  closeSony();
  useCamera.getState().stream?.getTracks().forEach((t) => t.stop());
}

async function listDevices() {
  const all = await navigator.mediaDevices?.enumerateDevices().catch(()=>[]) ?? [];
  return all
    .filter((d) => d.kind === "videoinput")
    .map((d, i) => ({ deviceId: d.deviceId, label: d.label || `Cámara ${i + 1}` })).concat({deviceId:SONY,label:"Sony ZV-E10 · SyncCam"});
}

/** Evita que una petición lenta pise a otra más reciente (o a un cierre). */
let generation = 0;

async function startStream(deviceId?: string) {
  const gen = ++generation;
  release();
  useCamera.setState({ stream: null, starting: true, error: null });
  try {
    const available=await listDevices();
    if(gen!==generation)return;
    useCamera.setState({devices:available});
    if(deviceId===SONY){await connectSony();return;}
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
  await startStream(useCamera.getState().deviceId || undefined);
}

export function closeCamera() {
  generation++;
  release();
  useCamera.setState({ open: false, stream: null, starting: false, error: null });
}

export async function selectCamera(deviceId: string) {
  const { open } = useCamera.getState();
  useCamera.setState({ deviceId });
  savePrefs(prefsNow());
  if (open) await startStream(deviceId || undefined);
}

export function setMirror(mirror: boolean) {
  useCamera.setState({ mirror });
  savePrefs(prefsNow());
}

/** Gira la imagen un cuarto de vuelta. */
export function rotateCamera() {
  useCamera.setState((s) => ({ rotate: ((s.rotate + 90) % 360) as Rotation }));
  savePrefs(prefsNow());
}

/**
 * Estilo de un <video> (con object-contain) centrado en una caja de proporción `ratio` (ancho/alto)
 * para que se vea girado y entero. A 90° y 270° el elemento intercambia ancho y alto antes de girar.
 */
export function rotatedStyle(rotate: number, ratio: number, mirror = false) {
  const side = rotate % 180 !== 0;
  return {
    position: "absolute" as const,
    left: "50%",
    top: "50%",
    width: side ? `${100 / ratio}%` : "100%",
    height: side ? `${100 * ratio}%` : "100%",
    maxWidth: "none",
    transform: `translate(-50%, -50%) ${mirror ? "scaleX(-1) " : ""}rotate(${rotate}deg)`,
  };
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
    if(useCamera.getState().deviceId!==deviceId || !useCamera.getState().open)return;
    if (deviceId && deviceId!==SONY && !devices.some((d) => d.deviceId === deviceId)) {
      toast.warning("Se ha desconectado la cámara");
      await startStream(undefined);
    }
  };
  md.addEventListener("devicechange", onChange);
  return () => md.removeEventListener("devicechange", onChange);
}
