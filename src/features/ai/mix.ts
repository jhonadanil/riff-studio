import { useProject } from "@/store/project";
import { askJson } from "./ollama";

export type MixChange = { id: string; name: string; volume: number; pan: number; why: string };

/** Propone volumen y panorama por pista a partir de sus nombres: el modelo no oye el audio. */
export async function proposeMix(wish: string): Promise<MixChange[]> {
  const { tracks } = useProject.getState();
  if (!tracks.length) throw new Error("No hay pistas que mezclar");
  const current = tracks.map((t, i) => ({ pista: i + 1, nombre: t.name, volumen: Math.round(t.volume * 100), panorama: Math.round(t.pan * 100) }));
  const item = {
    type: "object",
    properties: {
      pista: { type: "integer" },
      volumen: { type: "integer", minimum: 0, maximum: 100 },
      panorama: { type: "integer", minimum: -100, maximum: 100 },
      motivo: { type: "string" },
    },
    required: ["pista", "volumen", "panorama", "motivo"],
  };
  const system = `Eres técnico de mezcla de rock. No puedes oír el audio: decides por el nombre de cada pista.
Volumen de 0 a 100 (80 es normal). Panorama de -100 (izquierda) a 100 (derecha). Voz, bajo, bombo y batería van al centro;
las guitarras dobladas se abren a los lados. Devuelve una entrada por pista y un motivo corto en español.`;
  const answer = await askJson<{ pistas: { pista: number; volumen: number; panorama: number; motivo: string }[] }>(
    system,
    `Pistas: ${JSON.stringify(current)}\nPetición: ${wish || "una mezcla equilibrada"}`,
    { type: "object", properties: { pistas: { type: "array", items: item } }, required: ["pistas"] },
  );
  const clamp = (v: number, min: number, max: number) => Math.min(max, Math.max(min, v));
  return answer.pistas.flatMap((c) => {
    const t = tracks[c.pista - 1];
    return t ? [{ id: t.id, name: t.name, volume: clamp(c.volumen, 0, 100) / 100, pan: clamp(c.panorama, -100, 100) / 100, why: c.motivo }] : [];
  });
}

/** Aplica la propuesta en un solo paso de deshacer. */
export function applyMix(changes: MixChange[]) {
  const store = useProject.getState();
  store.checkpoint();
  for (const c of changes) store.updateTrack(c.id, { volume: c.volume, pan: c.pan });
}
