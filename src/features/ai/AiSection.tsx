import { useEffect, useState } from "react";
import { Loader2, RefreshCw } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { useNative } from "@/audio/native";
import { useProject } from "@/store/project";
import { cn } from "@/lib/utils";
import { createDrums } from "./drums";
import { applyMix, proposeMix, type MixChange } from "./mix";
import { ask, chooseModel, isClaude, loadModels, saveKey, useAi, type Message } from "./ollama";
import { describeImported } from "./rig";
import { applyTone, importedOn, pedalsOn, proposeTone, type Tone } from "./tone";

const TABS = [
  { id: "tone", label: "Tono" },
  { id: "drums", label: "Batería" },
  { id: "mix", label: "Mezcla" },
  { id: "chat", label: "Chat" },
] as const;

const field = "w-full resize-none rounded-md border bg-background px-2.5 py-2 text-xs outline-none focus-visible:ring-2 focus-visible:ring-ring";

const fail = (err: unknown) => toast.error("La IA no ha podido", { description: err instanceof Error ? err.message : String(err) });

/** Las funciones de IA, todas con el modelo que se elija: local (Ollama) o Claude. */
export function AiSection() {
  const { models, model, problem, busy } = useAi();
  const [tab, setTab] = useState<(typeof TABS)[number]["id"]>("tone");

  useEffect(() => void loadModels(), []);

  return (
    <div className="flex h-full flex-col gap-3">
      <div className="flex items-center gap-1">
        <select
          className="h-8 min-w-0 flex-1 cursor-pointer rounded-md border bg-card px-2 text-xs"
          value={model}
          onChange={(e) => chooseModel(e.target.value)}
          aria-label="Modelo de IA"
          disabled={!models.length || busy}
        >
          {!models.length && <option value="">Sin modelos</option>}
          {models.map((m) => (
            <option key={m} value={m}>
              {m}
            </option>
          ))}
        </select>
        <Button variant="ghost" size="icon-sm" onClick={() => void loadModels()} aria-label="Actualizar la lista de modelos" title="Actualizar la lista">
          <RefreshCw />
        </Button>
      </div>
      {problem && <p className="rounded-md border border-warn/40 bg-warn/5 p-2.5 text-xs">{problem}</p>}
      <ClaudeKey />

      <div className="flex shrink-0 border-b" role="tablist">
        {TABS.map((t) => (
          <button
            key={t.id}
            type="button"
            role="tab"
            aria-selected={tab === t.id}
            onClick={() => setTab(t.id)}
            className={cn(
              "flex-1 border-b-2 py-1.5 text-xs font-medium",
              tab === t.id ? "border-primary text-foreground" : "border-transparent text-muted-foreground hover:text-foreground",
            )}
          >
            {t.label}
          </button>
        ))}
      </div>

      {tab === "tone" && <ToneTab />}
      {tab === "drums" && <DrumsTab />}
      {tab === "mix" && <MixTab />}
      {tab === "chat" && <ChatTab />}
    </div>
  );
}

function ClaudeKey() {
  const { hasKey, model, busy } = useAi();
  const [open, setOpen] = useState(false);
  const [key, setKey] = useState("");
  const [saving, setSaving] = useState(false);

  const save = async (value: string) => {
    setSaving(true);
    try {
      await saveKey(value);
      setKey("");
      setOpen(false);
      toast.success(value ? "Clave guardada: elige un modelo de Claude en la lista" : "Clave borrada");
    } catch (err) {
      fail(err);
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="flex flex-col gap-2 text-xs">
      <button type="button" className="self-start text-muted-foreground underline-offset-2 hover:text-foreground hover:underline" onClick={() => setOpen(!open)} aria-expanded={open}>
        {hasKey ? "Clave de Claude guardada" : "Usar Claude con tu clave de API"}
      </button>
      {open && (
        <form
          className="flex flex-col gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            void save(key.trim());
          }}
        >
          <input
            type="password"
            className={field}
            value={key}
            onChange={(e) => setKey(e.target.value)}
            onKeyDown={(e) => e.stopPropagation()}
            placeholder="sk-ant-…"
            aria-label="Clave de la API de Claude"
            autoComplete="off"
          />
          <div className="flex gap-2">
            <Button type="submit" size="sm" disabled={!key.trim() || saving || busy}>
              {saving && <Loader2 className="animate-spin" />}
              Guardar
            </Button>
            {hasKey && (
              <Button type="button" size="sm" variant="outline" disabled={saving || busy} onClick={() => void save("")}>
                Quitar
              </Button>
            )}
          </div>
          <p className="text-muted-foreground">Se crea en platform.claude.com y se paga por uso. No vale la suscripción de claude.ai.</p>
        </form>
      )}
      {isClaude(model) && (
        <p className="text-muted-foreground">Con Claude, lo que escribes (y en Mezcla, los nombres de tus pistas) se envía a Anthropic y se cobra en tu cuenta.</p>
      )}
    </div>
  );
}

function Go({ label, onClick, disabled }: { label: string; onClick: () => void; disabled?: boolean }) {
  const { busy, model } = useAi();
  return (
    <Button onClick={onClick} disabled={disabled || busy || !model}>
      {busy && <Loader2 className="animate-spin" />}
      {busy ? "Pensando…" : label}
    </Button>
  );
}

function ToneTab() {
  const [wish, setWish] = useState("");
  const [tone, setTone] = useState<Tone | null>(null);
  const track = useProject((s) => s.tracks.find((t) => t.id === s.selectedTrackId) ?? s.tracks[0]);
  const engineOff = useNative((s) => !s.enabled);

  const run = async () => {
    try {
      setTone(null);
      const next = await proposeTone(wish, track?.id);
      if (track) await applyTone(next, track.id);
      setTone(next);
    } catch (err) {
      fail(err);
    }
  };

  return (
    <div className="flex flex-col gap-3">
      <textarea
        className={field}
        rows={3}
        value={wish}
        onChange={(e) => setWish(e.target.value)}
        placeholder="Describe el sonido: «limpio de los 80 con chorus»"
        aria-label="Sonido que quieres"
      />
      <Go label="Montar el sonido" onClick={() => void run()} disabled={!wish.trim() || !track} />
      <p className="text-xs text-muted-foreground">
        {track ? `Se pone en la pista «${track.name}», con Riff Rig.` : "Añade una pista para ponerle el sonido."}
      </p>
      {engineOff && (
        <p className="text-xs text-warn">Para oírlo, activa el motor de baja latencia en Entrada de audio.</p>
      )}
      {tone && (
        <div className="rounded-md border p-2.5 text-xs">
          <p className="font-medium">{pedalsOn(tone).join(" · ")}</p>
          <p className="mt-1 text-muted-foreground">{tone.explicacion}</p>
        </div>
      )}
    </div>
  );
}

function DrumsTab() {
  const [style, setStyle] = useState("");
  const [bars, setBars] = useState(4);
  const bpm = useProject((s) => s.bpm);

  const run = async () => {
    try {
      const sound = await createDrums(style, bars);
      if (sound === "kit") toast.info("Elige un kit en la ventana de MODO DRUM", { description: "Sin kit no suena.", duration: 12000 });
      else if (sound === "ready") toast.success("Batería creada en la pista «Batería IA»", { description: "Si no suena, abre su instrumento y elige un kit." });
      else toast.info("Batería creada", { description: "Ponle un instrumento de batería a la pista para oírla." });
    } catch (err) {
      fail(err);
    }
  };

  return (
    <div className="flex flex-col gap-3">
      <textarea
        className={field}
        rows={3}
        value={style}
        onChange={(e) => setStyle(e.target.value)}
        placeholder="Describe el ritmo: «rock lento con el bombo doblado»"
        aria-label="Ritmo que quieres"
      />
      <label className="flex items-center justify-between text-xs">
        Compases
        <select className="h-8 rounded-md border bg-card px-2" value={bars} onChange={(e) => setBars(Number(e.target.value))}>
          {[1, 2, 4, 8, 16].map((n) => (
            <option key={n}>{n}</option>
          ))}
        </select>
      </label>
      <Go label="Crear batería" onClick={() => void run()} disabled={!style.trim()} />
      <p className="text-xs text-muted-foreground">A {bpm} BPM, desde el compás donde está el cursor. Puedes editarla en el piano roll.</p>
    </div>
  );
}

function MixTab() {
  const [wish, setWish] = useState("");
  const [changes, setChanges] = useState<MixChange[] | null>(null);

  const run = async () => {
    try {
      setChanges(null);
      setChanges(await proposeMix(wish));
    } catch (err) {
      fail(err);
    }
  };

  return (
    <div className="flex flex-col gap-3">
      <textarea
        className={field}
        rows={2}
        value={wish}
        onChange={(e) => setWish(e.target.value)}
        placeholder="Opcional: «que la voz destaque»"
        aria-label="Cómo quieres la mezcla"
      />
      <Go label="Proponer mezcla" onClick={() => void run()} />
      <p className="text-xs text-muted-foreground">No oye el audio: propone volumen y panorama según el nombre de cada pista.</p>
      {changes && (
        <>
          <ul className="flex flex-col gap-1.5">
            {changes.map((c) => (
              <li key={c.id} className="rounded-md border p-2 text-xs">
                <p className="font-medium">
                  {c.name}: volumen {Math.round(c.volume * 100)}, {c.pan === 0 ? "centro" : `${Math.round(Math.abs(c.pan) * 100)} ${c.pan < 0 ? "izq." : "der."}`}
                </p>
                <p className="text-muted-foreground">{c.why}</p>
              </li>
            ))}
          </ul>
          <Button
            variant="outline"
            onClick={() => {
              applyMix(changes);
              setChanges(null);
              toast.success("Mezcla aplicada", { description: "Ctrl+Z para volver a la anterior." });
            }}
          >
            Aplicar
          </Button>
        </>
      )}
    </div>
  );
}

const HELP = `Eres el asistente de Riff Studio, un programa para grabar rock en casa. Respondes en español, corto y claro.
Solo afirmas cosas del programa que estén en esta lista; si no está, di que no lo sabes.
- Espacio reproduce, R graba en las pistas armadas, M metrónomo, L loop, G rejilla. La cuenta previa se activa con C o con el botón del reloj de arena.
- Ctrl+Z deshace, Ctrl+Y rehace, Ctrl+I importa audio.
- Para grabar: añade una pista, ármala con el botón R de la pista y pulsa grabar.
- La entrada de la guitarra y el motor de baja latencia (ASIO) se eligen en el botón de Entrada de audio, arriba a la derecha.
- Los plugins VST3 se ponen en el botón del enchufe de cada pista. Riff Rig es la pedalera: puerta, fuzz, overdrive, distorsión, ampli limpio, pantalla, chorus, delay y reverb.
- En Riff Rig, la × de un pedal lo quita del tablero y la pestaña que queda lo recupera. Los botones − y + de arriba cambian el tamaño de su ventana.
- En Riff Rig se pueden importar pedales VST3 de otros con las pestañas «Pedal VST» de los extremos: la izquierda va antes del ampli y la derecha al final. «Abrir» enseña la ventana del pedal.
- Barra lateral derecha: Cámara (grabar vídeo con la toma), Separar (dividir una canción en batería, bajo, voz y resto) e IA (tono, batería, mezcla y chat).
- En el menú Archivo se guarda el proyecto y se exporta a WAV.
También puedes dar consejos generales de guitarra y mezcla.`;

/** La ayuda, más los pedales importados en la pista elegida. */
async function chatHelp() {
  const { tracks, selectedTrackId } = useProject.getState();
  const imported = await importedOn((tracks.find((t) => t.id === selectedTrackId) ?? tracks[0])?.id);
  return imported.length ? `${HELP}
Ahora mismo, en el Riff Rig de la pista elegida están importados: ${describeImported(imported)}.` : HELP;
}

/** La conversación se conserva aunque se cierre el panel. */
let history: Message[] = [];

function ChatTab() {
  const [messages, setMessages] = useState(history);
  const [text, setText] = useState("");
  const busy = useAi((s) => s.busy);
  const model = useAi((s) => s.model);

  const keep = (next: Message[]) => {
    history = next;
    setMessages(next);
  };

  const send = async () => {
    const question = text.trim();
    if (!question || busy || !model) return;
    const next: Message[] = [...messages, { role: "user", content: question }];
    keep(next);
    setText("");
    try {
      const answer = await ask([{ role: "system", content: await chatHelp() }, ...next]);
      keep([...next, { role: "assistant", content: answer }]);
    } catch (err) {
      keep(messages);
      setText(question);
      fail(err);
    }
  };

  return (
    <div className="flex min-h-0 flex-1 flex-col gap-2">
      <div className="flex min-h-0 flex-1 flex-col gap-2 overflow-y-auto">
        {!messages.length && <p className="text-xs text-muted-foreground">Pregunta cómo hacer algo en Riff Studio o sobre tu sonido.</p>}
        {messages.map((m, i) => (
          <p
            key={i}
            className={cn("rounded-md border px-2.5 py-2 text-xs whitespace-pre-wrap select-text", m.role === "user" && "ml-6 bg-accent")}
          >
            {m.content}
          </p>
        ))}
        {busy && <Loader2 className="size-4 shrink-0 animate-spin text-muted-foreground" />}
      </div>
      <textarea
        className={field}
        rows={2}
        value={text}
        onChange={(e) => setText(e.target.value)}
        onKeyDown={(e) => {
          e.stopPropagation();
          if (e.key === "Enter" && !e.shiftKey) {
            e.preventDefault();
            void send();
          }
        }}
        placeholder="Escribe y pulsa Intro"
        aria-label="Mensaje"
      />
    </div>
  );
}
