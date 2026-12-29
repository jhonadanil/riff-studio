import { invoke, isTauri } from "@tauri-apps/api/core";
import { create } from "zustand";

const MODEL_KEY = "riff.ai.model";

export type Message = { role: "system" | "user" | "assistant"; content: string };

type AiState = {
  models: string[];
  /** Modelo elegido; vale para todas las funciones de IA. */
  model: string;
  /** Hay una clave de Claude guardada (la clave en sí no sale del backend). */
  hasKey: boolean;
  /** Por qué no se puede usar la IA (null: todo bien). */
  problem: string | null;
  busy: boolean;
};

export const useAi = create<AiState>(() => ({ models: [], model: "", hasKey: false, problem: null, busy: false }));

export function chooseModel(model: string) {
  useAi.setState({ model });
  localStorage.setItem(MODEL_KEY, model);
}

export const isClaude = (model: string) => model.startsWith("claude-");

/** Guarda la clave de Claude (vacía: la borra) y rehace la lista de modelos. */
export async function saveKey(key: string) {
  await invoke("ai_set_key", { key });
  await loadModels();
}

/** Vuelve a preguntar qué modelos hay: los de Ollama y, con clave, los de Claude. */
export async function loadModels() {
  if (!isTauri()) return useAi.setState({ problem: "La IA solo funciona en la aplicación de escritorio." });
  try {
    useAi.setState({ hasKey: await invoke<boolean>("ai_has_key") });
    const models = await invoke<string[]>("ai_models");
    const saved = useAi.getState().model || localStorage.getItem(MODEL_KEY) || "";
    useAi.setState({
      models,
      model: models.includes(saved) ? saved : (models[0] ?? ""),
      problem: models.length ? null : "Ollama no tiene ningún modelo. Descarga uno, por ejemplo con: ollama pull qwen3.5:4b",
    });
  } catch (err) {
    useAi.setState({
      models: [],
      model: "",
      problem: String(err) === "no-ollama" ? "No encuentro Ollama. Instálalo (ollama.com) y déjalo abierto, o pon tu clave de Claude." : String(err),
    });
  }
}

/** Pide una respuesta al modelo elegido; una petición cada vez. */
export async function ask(messages: Message[], schema?: object): Promise<string> {
  const { model, busy } = useAi.getState();
  if (!model) throw new Error("Elige un modelo");
  if (busy) throw new Error("La IA todavía está respondiendo");
  useAi.setState({ busy: true });
  try {
    return await invoke<string>("ai_chat", { model, messages, schema: schema ?? null });
  } finally {
    useAi.setState({ busy: false });
  }
}

export async function askJson<T>(system: string, user: string, schema: object): Promise<T> {
  const text = await ask([{ role: "system", content: system }, { role: "user", content: user }], schema);
  try {
    return JSON.parse(text) as T;
  } catch {
    throw new Error("El modelo ha respondido mal. Prueba otra vez o con otro modelo.");
  }
}
