import { invoke } from "@tauri-apps/api/core";
import * as engine from "@/audio/engine";
import { refreshChains } from "@/audio/chains";
import { markPluginsChanged } from "@/project/recovery";
import { barSeconds, useProject, type MidiNote } from "@/store/project";
import { askJson } from "./ollama";

/** Notas estándar General MIDI. */
const GM = { bombo: 36, caja: 38, charles: 42, charles_abierto: 46, plato: 49, ride: 51 };
type Piece = keyof typeof GM;
/** MODO DRUM no sigue ese orden: son las notas de su pestaña Mapping (36, 38 y 42 no suenan). */
const MODO: Record<Piece, number> = { bombo: 17, caja: 16, charles: 14, charles_abierto: 15, plato: 24, ride: 26 };
type Pattern = Record<Piece, number[]>;

const TRACK_NAME = "Batería IA";

/** `kit`: se ha abierto MODO DRUM para elegirlo; `ready`: ya tenía instrumento; `none`: no hay ninguno. */
export type DrumSound = "kit" | "ready" | "none";

export async function createDrums(style: string, bars: number): Promise<DrumSound> {
  const { bpm, timeSig } = useProject.getState();
  const steps = timeSig[0] * (16 / timeSig[1]); // semicorcheas por compás
  const list = { type: "array", items: { type: "integer", minimum: 0, maximum: steps - 1 } };
  const schema = {
    type: "object",
    properties: Object.fromEntries(Object.keys(GM).map((k) => [k, list])),
    required: Object.keys(GM),
  };
  const system = `Eres batería de rock. Escribes un compás de ${timeSig.join("/")} a ${bpm} BPM que se repetirá.
El compás tiene ${steps} pasos (semicorcheas), numerados de 0 a ${steps - 1}. Para cada pieza da los pasos en los que se golpea.
En un 4/4 de rock básico: bombo [0,8], caja [4,12], charles [0,2,4,6,8,10,12,14]. Usa plato solo para acentos y no uses charles y ride a la vez.`;
  const pattern = await askJson<Pattern>(system, style, schema);

  const hits = (Object.keys(GM) as Piece[]).flatMap((piece) =>
    [...new Set(pattern[piece] ?? [])].filter((s) => s >= 0 && s < steps).map((s) => ({ piece, s })),
  );
  if (!hits.length) throw new Error("El modelo no ha escrito ningún golpe. Prueba otra vez.");

  const store = useProject.getState();
  const trackId = store.tracks.find((t) => t.name === TRACK_NAME)?.id ?? store.addTrack({ name: TRACK_NAME });
  // El instrumento va antes que las notas: de cuál sea depende qué nota es cada pieza
  const { sound, modo } = await loadDrumPlugin(trackId);
  const map = modo ? MODO : GM;

  const bar = barSeconds(bpm, timeSig);
  const step = bar / steps;
  const notes: MidiNote[] = [];
  for (let b = 0; b < bars; b++) {
    for (const { piece, s } of hits) {
      notes.push({ t: b * bar + s * step, d: step * 0.9, n: map[piece], v: s % 4 ? 85 : 110, ch: 0 });
    }
  }

  // Empieza en el compás donde está el cursor
  const start = Math.floor(engine.position() / bar + 1e-6) * bar;
  const clipId = useProject.getState().addMidiClip(trackId, start, bars * bar);
  useProject.getState().updateClip(clipId, { name: style.slice(0, 40), midi: notes.sort((a, b) => a.t - b.t) });

  return sound;
}

/**
 * Para que suene hace falta un instrumento de batería: carga uno si la pista no tiene nada y abre su
 * ventana, porque MODO DRUM no suena hasta que se elige un kit.
 */
async function loadDrumPlugin(trackId: string): Promise<{ sound: DrumSound; modo: boolean }> {
  const isModo = (name: string) => /modo ?drum/i.test(name);
  try {
    const [first] = await invoke<{ name: string }[]>("plugin_list", { track: trackId });
    if (first) return { sound: "ready", modo: isModo(first.name) };
    const drum = (await invoke<{ path: string; name: string }[]>("plugin_scan")).find((p) => /drum/i.test(p.name));
    if (!drum) return { sound: "none", modo: false };
    const slot = await invoke<{ id: number; hasEditor: boolean }>("plugin_load", { track: trackId, path: drum.path });
    markPluginsChanged();
    void refreshChains();
    const modo = isModo(drum.name);
    if (!slot.hasEditor) return { sound: "ready", modo };
    await invoke("plugin_editor", { id: slot.id, open: true });
    return { sound: "kit", modo };
  } catch {
    return { sound: "none", modo: false };
  }
}
