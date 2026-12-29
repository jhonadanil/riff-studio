import { invoke } from "@tauri-apps/api/core";
import { refreshChains } from "@/audio/chains";
import { markPluginsChanged } from "@/project/recovery";
import { useProject } from "@/store/project";
import { askJson } from "./ollama";
import { describeImported, importedPedals, type Imported } from "./rig";

/** Los pedales de Riff Rig: interruptor y mandos (clave del modelo -> nombre del mando en el plugin). */
const PEDALS = [
  { key: "puerta", label: "Puerta de ruido", on: "Gate", knobs: {} },
  { key: "fuzz", label: "Fuzz", on: "Fuzz", knobs: { cantidad: "Fuzz Amount", tono: "Fuzz Tone", nivel: "Fuzz Level" } },
  { key: "overdrive", label: "Overdrive", on: "Overdrive", knobs: { drive: "Overdrive Drive", tono: "Overdrive Tone", nivel: "Overdrive Level" } },
  { key: "distorsion", label: "Distorsión", on: "Distortion", knobs: { drive: "Distortion Drive", tono: "Distortion Tone", nivel: "Distortion Level" } },
  { key: "ampli", label: "Ampli", on: "Amp", knobs: { gain: "Gain", graves: "Bass", medios: "Mid", agudos: "Treble", volumen: "Volume" } },
  { key: "chorus", label: "Chorus", on: "Chorus", knobs: { velocidad: "Chorus Rate", profundidad: "Chorus Depth", mezcla: "Chorus Mix" } },
  { key: "delay", label: "Delay", on: "Delay", knobs: { tiempo: "Delay Time", repeticiones: "Delay Feedback", mezcla: "Delay Mix" } },
  { key: "reverb", label: "Reverb", on: "Reverb", knobs: { tamano: "Reverb Size", amortiguacion: "Reverb Damping", mezcla: "Reverb Mix" } },
] as const;

type Pedal = { encendido: boolean } & Record<string, number>;
export type Tone = {
  explicacion: string;
  pantalla: "1x12" | "4x12";
  /** Los VST3 de otros que hay dentro de Riff Rig, y si van encendidos. */
  importados: (Imported & { encendido: boolean })[];
} & Record<(typeof PEDALS)[number]["key"], Pedal>;

type Slot = { id: number; path: string };
const isRig = (p: { path: string }) => p.path.toLowerCase().endsWith("riff rig.vst3");

/** Los pedales importados en el Riff Rig de la pista. */
export async function importedOn(trackId: string | undefined): Promise<Imported[]> {
  if (!trackId) return [];
  try {
    const rig = (await invoke<{ path: string; state: string }[]>("plugin_snapshot_track", { track: trackId })).find(isRig);
    return rig ? importedPedals(rig.state) : [];
  } catch {
    return [];
  }
}

const key = (p: Imported) => `importado_${p.slot}`;

const object = (properties: Record<string, object>) => ({ type: "object", properties, required: Object.keys(properties) });
const knob = { type: "integer", minimum: 0, maximum: 10 };

const SCHEMA = object({
  ...Object.fromEntries(
    PEDALS.map((p) => [p.key, object({ encendido: { type: "boolean" }, ...Object.fromEntries(Object.keys(p.knobs).map((k) => [k, knob])) })]),
  ),
  pantalla: { type: "string", enum: ["1x12", "4x12"] },
  explicacion: { type: "string" },
});

const SYSTEM = `Eres técnico de guitarra. Configuras la pedalera Riff Rig para conseguir el sonido que pide el usuario.
Orden de la señal: puerta de ruido, fuzz, overdrive, distorsión, ampli limpio, pantalla, chorus, delay, reverb.
Los mandos van de 0 a 10. El ampli es limpio: la saturación sale del fuzz, el overdrive o la distorsión.
Enciende solo lo que el sonido necesita y normalmente como mucho uno de fuzz, overdrive o distorsión. El ampli casi siempre encendido.
La pantalla 1x12 es abierta y brillante; la 4x12 es cerrada y gorda.
Reglas fijas:
- Si piden un sonido limpio, fuzz, overdrive y distorsión van APAGADOS.
- Blues o rock suave: solo overdrive. Rock duro o metal: solo distorsión. Fuzz solo si piden fuzz, stoner o psicodelia sucia.
- Chorus, delay y reverb solo si el sonido pide efecto o ambiente.
En "explicacion" di en una o dos frases en español qué has puesto y por qué.`;

export async function proposeTone(wish: string, trackId: string | undefined): Promise<Tone> {
  const imported = await importedOn(trackId);
  let system = SYSTEM;
  let schema = SCHEMA;
  if (imported.length) {
    system += `
Además, el usuario ha importado en Riff Rig pedales de otros: ${describeImported(imported)}.
De ellos solo decides si van encendidos (${imported.map(key).join(", ")}): sus mandos se ajustan en su propia ventana y solo los conoces por el nombre.
Déjalos encendidos salvo que el usuario pida lo contrario o choquen claramente con el sonido que pide.`;
    const extra = Object.fromEntries(imported.map((p) => [key(p), { type: "boolean" }]));
    schema = object({ ...SCHEMA.properties, ...extra });
  }
  const answer = await askJson<Tone & Record<string, unknown>>(system, wish, schema);
  return { ...answer, importados: imported.map((p) => ({ ...p, encendido: answer[key(p)] !== false })) } as Tone;
}

export const pedalsOn = (tone: Tone) => [
  ...PEDALS.filter((p) => tone[p.key]?.encendido).map((p) => p.label),
  ...tone.importados.filter((p) => p.encendido).map((p) => p.name),
];

/** Pone el sonido en el Riff Rig de la pista; si no lo tiene, lo carga. */
export async function applyTone(tone: Tone, trackId: string) {
  let slot = (await invoke<Slot[]>("plugin_list", { track: trackId })).find(isRig);
  if (!slot) {
    const rig = (await invoke<{ path: string }[]>("plugin_scan")).find(isRig);
    if (!rig) throw new Error("No encuentro Riff Rig instalado");
    slot = await invoke<Slot>("plugin_load", { track: trackId, path: rig.path });
    void refreshChains();
  }

  const values: [string, number][] = [["Cab", 1], ["Cab Type", tone.pantalla === "1x12" ? 0 : 0.5]];
  for (const p of PEDALS) {
    const set = tone[p.key];
    values.push([p.on, set.encendido ? 1 : 0]);
    for (const [key, name] of Object.entries(p.knobs as Record<string, string>)) {
      // Con las repeticiones al máximo el delay no se apaga nunca
      const max = name === "Delay Feedback" ? 7 : 10;
      values.push([name, Math.min(max, Math.max(0, set[key])) / 10]);
    }
  }
  for (const p of tone.importados) values.push([p.slot === "antes" ? "VST Pre" : "VST Post", p.encendido ? 1 : 0]);
  await invoke("plugin_set_params", { id: slot.id, values });
  markPluginsChanged();
  useProject.getState().selectTrack(trackId);
}
