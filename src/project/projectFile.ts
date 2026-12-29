import { message, open, save } from "@tauri-apps/plugin-dialog";
import { copyFile, exists, mkdir, readFile, readTextFile, rename, writeFile, writeTextFile } from "@tauri-apps/plugin-fs";
import { dirname, join } from "@tauri-apps/api/path";
import { invoke, isTauri } from "@tauri-apps/api/core";
import { toast } from "sonner";
import * as engine from "@/audio/engine";
import { emptyProject, useProject, type Clip, type ProjectData } from "@/store/project";
import { addDiskVideo, getVideo, hasVideo, loadVideo } from "@/video/videoStore";
import { addRecent, removeRecent } from "./recent";

/**
 * Formato en disco:
 *   Mi canción.riff   JSON con pistas, clips y ajustes
 *   Audio/            los audios del proyecto, nombrados por su id
 *   Video/            el vídeo de cada toma («riff video», «riff video 2»…) y, junto a él, su audio en WAV (mismo nombre, alineado con la imagen)
 * Varios proyectos pueden compartir carpeta (y su carpeta Audio).
 */
const FORMAT_VERSION = 1;
const AUDIO_DIR = "Audio";
const VIDEO_DIR = "Video";

export type RiffFile = ProjectData & {
  /** Solo en la copia de recuperación: dónde estaba guardado el proyecto. */
  originalPath?: string | null;
  format: "riff";
  version: number;
  /** bufferId -> nombre de archivo dentro de Audio/ */
  audio: Record<string, string>;
  /** id de vídeo -> nombre de archivo dentro de Video/ (la imagen de la cámara de cada toma). */
  video?: Record<string, string>;
  /** Plugins VST3 de cada pista (id de pista -> cadena con su estado). */
  plugins?: Record<string, unknown[]>;
};

/** Cadenas de plugins de todas las pistas, con su estado, para guardarlas. */
async function snapshotPlugins(): Promise<Record<string, unknown[]>> {
  if (!isTauri()) return {};
  // Los plugins de pistas que ya no existen se descargan ahora (hasta aquí se podían recuperar con deshacer).
  // Si algo falla, se deja que el guardado falle: guardar sin plugins borraría los que había.
  await invoke("plugin_prune", { keep: useProject.getState().tracks.map((t) => t.id) });
  return invoke<Record<string, unknown[]>>("plugin_snapshot");
}

/** Carga las cadenas de un proyecto (sustituye a las que hubiera). */
async function restorePlugins(chains: Record<string, unknown[]>) {
  if (!isTauri()) return;
  try {
    const failed = await invoke<string[]>("plugin_restore", { chains });
    if (failed.length) toast.warning(`No se pudieron cargar ${failed.length} plugin(s)`, { description: failed.join("\n") });
  } catch (err) {
    console.error(err);
  }
}

export const projectName = (path: string | null) =>
  path ? path.split(/[\\/]/).pop()!.replace(/\.riff$/i, "") : "Sin título";

/**
 * Cambia el nombre del proyecto, que es el del archivo .riff. Audio/ y Video/ no dependen de él,
 * así que basta con renombrar ese archivo. Si aún no está guardado, pregunta dónde guardarlo.
 */
export async function renameProject(name: string): Promise<boolean> {
  const clean = name.replace(/[\\/:*?"<>|]/g, "").replace(/\.riff$/i, "").trim().replace(/[. ]+$/, "");
  const { projectPath } = useProject.getState();
  if (!clean) return false;
  if (!projectPath) return saveProjectAs(clean);
  if (clean === projectName(projectPath)) return true;
  try {
    const target = await join(await dirname(projectPath), `${clean}.riff`);
    if (await exists(target)) {
      toast.error("Ya hay un proyecto con ese nombre", { description: target });
      return false;
    }
    await rename(projectPath, target);
    useProject.getState().setProjectPath(target);
    removeRecent(projectPath);
    addRecent(target);
    return true;
  } catch (err) {
    console.error(err);
    toast.error("No se pudo cambiar el nombre", { description: errorText(err) });
    return false;
  }
}

const errorText = (err: unknown) => (err instanceof Error ? err.message : String(err));

/** Si hay cambios sin guardar, pregunta. Devuelve false si el usuario cancela. */
export async function confirmDiscard(): Promise<boolean> {
  const { dirty, projectPath } = useProject.getState();
  if (!dirty) return true;
  const answer = await message(`¿Guardar los cambios de «${projectName(projectPath)}» antes de continuar?`, {
    title: "Riff Studio",
    kind: "warning",
    buttons: { yes: "Guardar", no: "No guardar", cancel: "Cancelar" },
  });
  if (answer === "Guardar" || answer === "Yes") return saveProject();
  return answer === "No guardar" || answer === "No";
}

function stopPlayback() {
  engine.pause();
  engine.seek(0);
  useProject.getState().setPlaying(false);
}

export async function newProject() {
  if (!(await confirmDiscard())) return;
  stopPlayback();
  useProject.getState().loadProject(emptyProject(), null);
  await restorePlugins({});
}

export async function openProject(path?: string) {
  if (!(await confirmDiscard())) return;
  const chosen =
    path ??
    (await open({ title: "Abrir proyecto", filters: [{ name: "Proyecto de Riff Studio", extensions: ["riff"] }] }));
  if (typeof chosen !== "string") return;

  const id = toast.loading(`Abriendo «${projectName(chosen)}»…`);
  try {
    const { missing, audioDir } = await readProject(chosen, () => chosen);
    addRecent(chosen);
    if (missing.length) {
      toast.warning(`Faltan ${missing.length} audio(s)`, {
        id,
        description: `No se encontraron en ${audioDir}. Sus clips se han quitado.`,
      });
    } else {
      toast.success(`«${projectName(chosen)}» abierto`, { id });
    }
  } catch (err) {
    console.error(err);
    if (path) removeRecent(path);
    toast.error("No se pudo abrir el proyecto", { id, description: errorText(err) });
  }
}

/** Lee un archivo de proyecto, carga sus audios y plugins y lo pone en pantalla. */
async function readProject(path: string, savedAs: (file: RiffFile) => string | null) {
  const file = JSON.parse(await readTextFile(path)) as RiffFile;
  if (file.format !== "riff") throw new Error("No es un proyecto de Riff Studio");
  if (file.version > FORMAT_VERSION) throw new Error("El proyecto es de una versión más nueva de Riff Studio");

  const audioDir = await join(await dirname(path), AUDIO_DIR);
  const missing: string[] = [];
  for (const [bufferId, fileName] of Object.entries(file.audio)) {
    if (engine.hasBuffer(bufferId)) continue;
    const audioPath = await join(audioDir, fileName);
    try {
      const bytes = await readFile(audioPath);
      await engine.loadBuffer(bufferId, bytes, fileName.split(".").pop() ?? "wav");
    } catch {
      missing.push(fileName);
    }
  }

  // Los vídeos que falten no quitan el clip: se queda con su audio
  const videoDir = await join(await dirname(path), VIDEO_DIR);
  let missingVideos = 0;
  for (const [id, fileName] of Object.entries(file.video ?? {})) {
    // el nombre que ya tiene en disco se conserva al volver a guardar
    videoBases.set(`${await dirname(path)}|${id}`, fileName.replace(/\.[^.]+$/, ""));
    if (hasVideo(id)) continue;
    try {
      const videoPath = await join(videoDir,fileName);
      if(/^[^/\\]+\.mp4$/i.test(fileName) && await exists(videoPath)) addDiskVideo(videoPath,id);
      else loadVideo(id, await readFile(videoPath), fileName.split(".").pop() ?? "webm");
    } catch {
      missingVideos++;
    }
  }
  if (missingVideos) toast.warning(`Faltan ${missingVideos} vídeo(s)`, { description: `No se encontraron en ${videoDir}.` });

  const clips = file.clips
    .filter((c) => c.midi || engine.hasBuffer(c.bufferId))
    .map((c) => (c.video && !hasVideo(c.video.id) ? { ...c, video: undefined } : c));
  const projectPath = savedAs(file);
  stopPlayback();
  useProject.getState().loadProject(
    {
      bpm: file.bpm,
      timeSig: file.timeSig ?? [4, 4],
      tracks: file.tracks,
      clips,
      buses: file.buses ?? [],
      master: file.master ?? 1,
      loop: file.loop,
      loopEnabled: file.loopEnabled,
    },
    projectPath,
  );
  await restorePlugins(file.plugins ?? {});
  return { missing, audioDir, projectPath };
}

/** Carga la copia de recuperación. Devuelve la ruta que tenía el proyecto. */
export async function loadProjectFrom(path: string, savedAs: (file: RiffFile) => string | null) {
  const { missing, projectPath } = await readProject(path, savedAs);
  if (missing.length) toast.warning(`Faltan ${missing.length} audio(s)`);
  return projectPath;
}

/** Guarda en la ruta actual (o pregunta dónde si es nuevo). Devuelve true si se guardó. */
export async function saveProject(): Promise<boolean> {
  const { projectPath } = useProject.getState();
  return projectPath ? writeProject(projectPath) : saveProjectAs();
}

export async function saveProjectAs(suggested?: string): Promise<boolean> {
  const path = await save({
    title: "Guardar proyecto",
    defaultPath: `${suggested ?? projectName(useProject.getState().projectPath)}.riff`,
    filters: [{ name: "Proyecto de Riff Studio", extensions: ["riff"] }],
  });
  if (!path) return false;
  return writeProject(path.toLowerCase().endsWith(".riff") ? path : `${path}.riff`);
}

/**
 * Escribe en `dir/Audio` los audios del proyecto actual y devuelve el contenido de su archivo.
 * No toca los plugins cargados (ver `snapshotPlugins` al guardar).
 */
/** Qué toma ya está escrita como WAV junto a su vídeo (ruta -> huella), para no reescribirla en cada guardado. */
const writtenTakeWavs = new Map<string, string>();

/** Nombre (sin extensión) de cada vídeo dentro de Video/, por carpeta e id: «riff video», «riff video 2»… */
const VIDEO_BASE = "riff video";
const videoBases = new Map<string, string>();

async function videoBaseName(dir: string, id: string, ext: string): Promise<string> {
  const key = `${dir}|${id}`;
  const known = videoBases.get(key);
  if (known) return known;
  const taken = new Set([...videoBases].filter(([k]) => k.startsWith(`${dir}|`)).map(([, v]) => v));
  for (let n = 1; ; n++) {
    const base = n === 1 ? VIDEO_BASE : `${VIDEO_BASE} ${n}`;
    if (taken.has(base) || (await exists(await join(dir, VIDEO_DIR, `${base}.${ext}`)))) continue;
    videoBases.set(key, base);
    return base;
  }
}

export async function buildProjectFile(
  dir: string,
  plugins = () => invoke<Record<string, unknown[]>>("plugin_snapshot"),
  { takeWavs = true }: { takeWavs?: boolean } = {},
) {
  const s = useProject.getState();
  const audioDir = await join(dir, AUDIO_DIR);
  await mkdir(audioDir, { recursive: true });

  const audio: Record<string, string> = {};
  for (const bufferId of new Set(s.clips.map((c) => c.bufferId))) {
    const src = engine.getSource(bufferId);
    if (!src) continue;
    const fileName = `${bufferId}.${src.ext}`;
    const filePath = await join(audioDir, fileName);
    // Los audios no cambian nunca: si ya están en disco no hace falta reescribirlos
    if (!(await exists(filePath))) await writeFile(filePath, src.bytes);
    audio[bufferId] = fileName;
  }

  // Solo los vídeos que usa algún clip
  const video: Record<string, string> = {};
  const videoIds = new Set(s.clips.flatMap((c) => (c.video ? [c.video.id] : [])));
  if (videoIds.size) await mkdir(await join(dir, VIDEO_DIR), { recursive: true });
  // Primer clip de cada vídeo: de él sale el WAV que va junto al vídeo
  const takeClip = new Map<string, Clip & { video: NonNullable<Clip["video"]> }>();
  for (const c of s.clips) if (c.video && !takeClip.has(c.video.id)) takeClip.set(c.video.id, { ...c, video: c.video });
  for (const id of videoIds) {
    const v = getVideo(id);
    if (!v) continue;
    const base = await videoBaseName(dir, id, v.ext);
    const fileName = `${base}.${v.ext}`;
    const filePath = await join(dir, VIDEO_DIR, fileName);
    if (!(await exists(filePath))) {
      if(v.path!==undefined) await copyFile(v.path,filePath);
      else await writeFile(filePath, new Uint8Array(await v.blob.arrayBuffer()));
    }
    video[id] = fileName;

    // El audio de la toma en WAV, en la misma carpeta y con el mismo nombre que el vídeo, y alineado con él:
    // empieza en el mismo instante que la imagen (como «Exportar toma»). No va en la copia de recuperación.
    const clip = takeClip.get(id);
    if (takeWavs && clip) {
      const wavPath = await join(dir, VIDEO_DIR, `${base}.wav`);
      const key = [clip.bufferId, clip.offset, clip.duration, clip.gain, clip.fadeIn, clip.fadeOut, clip.video.offset].join("|");
      if (writtenTakeWavs.get(wavPath) !== key || !(await exists(wavPath))) {
        const wav = engine.renderClipOverVideo(clip);
        if (wav) {
          await writeFile(wavPath, wav);
          writtenTakeWavs.set(wavPath, key);
        }
      }
    }
  }

  const file: RiffFile = {
    format: "riff",
    version: FORMAT_VERSION,
    bpm: s.bpm,
    timeSig: s.timeSig,
    tracks: s.tracks,
    clips: s.clips,
    buses: s.buses,
    master: s.master,
    loop: s.loop,
    loopEnabled: s.loopEnabled,
    audio,
    video,
    plugins: await plugins(),
  };
  return file;
}

async function writeProject(path: string, quiet = false): Promise<boolean> {
  try {
    const file = await buildProjectFile(await dirname(path), snapshotPlugins);
    await writeTextFile(path, JSON.stringify(file, null, 2));
    useProject.getState().markSaved(path);
    addRecent(path);
    if (!quiet) toast.success(`Guardado «${projectName(path)}»`);
    return true;
  } catch (err) {
    console.error(err);
    toast.error("No se pudo guardar", { description: errorText(err) });
    return false;
  }
}

export async function exportWav() {
  const { clips, projectPath } = useProject.getState();
  if (!clips.length) {
    toast.info("No hay nada que exportar", { description: "Importa algo de audio primero." });
    return;
  }
  const path = await save({
    title: "Exportar mezcla",
    defaultPath: `${projectName(projectPath)}.wav`,
    filters: [{ name: "Audio WAV", extensions: ["wav"] }],
  });
  if (!path) return;

  const id = toast.loading("Exportando mezcla…");
  try {
    const wav = await engine.renderMixToWav();
    await writeFile(path, wav);
    toast.success("Mezcla exportada", { id, description: path });
  } catch (err) {
    console.error(err);
    toast.error("No se pudo exportar", { id, description: errorText(err) });
  }
}

// --- Autoguardado -----------------------------------------------------------

const AUTOSAVE_MS = 2 * 60 * 1000;

/** Guarda solo cada pocos minutos si el proyecto ya tiene archivo y hay cambios. */
export function startAutosave() {
  const timer = setInterval(() => {
    const { projectPath, dirty, isPlaying } = useProject.getState();
    // No guardar mientras suena para no provocar cortes
    if (projectPath && dirty && !isPlaying) writeProject(projectPath, true);
  }, AUTOSAVE_MS);
  return () => clearInterval(timer);
}
