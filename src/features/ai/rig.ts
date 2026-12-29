// Los pedales VST3 de otros que el usuario ha importado dentro de Riff Rig, leídos de lo que
// Riff Rig guarda con el proyecto. No se importa nada más: así se puede probar con node.

export type Imported = { slot: "antes" | "final"; name: string };

/** `state`: el estado de Riff Rig en hexadecimal, como lo devuelve `plugin_snapshot_track`. */
export function importedPedals(state: string): Imported[] {
  try {
    const bytes = Uint8Array.from(state.match(/../g) ?? [], (b) => parseInt(b, 16));
    // Sobre de vst3-host: 16 bytes de marca, versión, largo del componente y del controlador (4 cada uno)
    const length = new DataView(bytes.buffer).getUint32(20, true);
    const json = JSON.parse(new TextDecoder().decode(bytes.subarray(28, 28 + length)));
    const saved: { path: string }[] = JSON.parse(json.fields.external);
    return saved.flatMap((pedal, i) => {
      const name = pedal.path.split(/[\\/]/).pop()?.replace(/\.vst3$/i, "");
      return name ? [{ slot: i === 0 ? ("antes" as const) : ("final" as const), name }] : [];
    });
  } catch {
    // Un Riff Rig antiguo no tiene pedales importados
    return [];
  }
}

/** Cómo se le cuenta a la IA. */
export const describeImported = (list: Imported[]) =>
  list.map((p) => `«${p.name}» (${p.slot === "antes" ? "antes del ampli" : "al final de la cadena"})`).join(" y ");
