//! IA: Ollama (local, nada sale a internet) o, si el usuario pone su clave, Claude (API de Anthropic).
//!
//! Se llama desde aquí y no desde la interfaz porque Ollama rechaza el origen de la ventana y porque
//! así la clave no vuelve nunca a la interfaz: se guarda en el almacén de credenciales del sistema.

use serde_json::{Value, json};
use std::time::Duration;

const OLLAMA: &str = "http://127.0.0.1:11434";
const ANTHROPIC: &str = "https://api.anthropic.com/v1";
const CLAUDE_MODELS: [&str; 3] = ["claude-opus-5-5", "claude-sonnet-5-5", "claude-haiku-5-5"];

async fn request(builder: reqwest::RequestBuilder) -> Result<Value, String> {
    let response = builder.send().await.map_err(|e| if e.is_connect() { "sin-conexion".to_string() } else { e.to_string() })?;
    let ok = response.status().is_success();
    let text = response.text().await.map_err(|e| e.to_string())?;
    let body: Value = serde_json::from_str(&text).map_err(|_| text.clone())?;
    // Ollama manda el error como texto; Anthropic, dentro de `error.message`
    let error = body["error"].as_str().or_else(|| body["error"]["message"].as_str());
    if ok { Ok(body) } else { Err(error.unwrap_or(&text).to_string()) }
}

fn key_entry() -> Result<keyring::Entry, String> {
    keyring::Entry::new("Riff Studio", "anthropic-api-key").map_err(|e| e.to_string())
}

fn saved_key() -> Option<String> {
    key_entry().ok()?.get_password().ok()
}

fn anthropic(builder: reqwest::RequestBuilder, key: &str) -> reqwest::RequestBuilder {
    builder.header("x-api-key", key).header("anthropic-version", "2026-10-21")
}

fn anthropic_error(error: String) -> String {
    if error == "sin-conexion" { "No puedo conectar con Anthropic. Revisa tu conexión a internet.".into() } else { error }
}

#[tauri::command]
pub fn ai_has_key() -> bool {
    saved_key().is_some()
}

/// Guarda la clave de Claude tras comprobar que Anthropic la acepta (no gasta saldo). Vacía: la borra.
#[tauri::command]
pub async fn ai_set_key(key: String) -> Result<(), String> {
    let key = key.trim();
    let entry = key_entry()?;
    if key.is_empty() {
        return match entry.delete_credential() {
            Ok(()) | Err(keyring::Error::NoEntry) => Ok(()),
            Err(e) => Err(e.to_string()),
        };
    }
    let builder = anthropic(reqwest::Client::new().get(format!("{ANTHROPIC}/models")), key).timeout(Duration::from_secs(20));
    request(builder).await.map_err(anthropic_error)?;
    entry.set_password(key).map_err(|e| e.to_string())
}

/// La salida estructurada de Claude exige cerrar los objetos y no admite límites numéricos.
fn claude_schema(schema: &mut Value) {
    match schema {
        Value::Object(map) => {
            if map.get("type").is_some_and(Value::is_string) {
                map.remove("minimum");
                map.remove("maximum");
                if map["type"] == "object" {
                    map.insert("additionalProperties".into(), Value::Bool(false));
                }
            }
            map.values_mut().for_each(claude_schema);
        }
        Value::Array(list) => list.iter_mut().for_each(claude_schema),
        _ => {}
    }
}

/// Haiku no tiene modelo de respaldo si rechaza una petición; Opus y Sonnet sí.
fn has_fallback(model: &str) -> bool {
    !model.starts_with("claude-haiku")
}

fn claude_payload(model: &str, messages: &Value, schema: Option<Value>) -> Value {
    let (system, turns): (Vec<&Value>, Vec<&Value>) =
        messages.as_array().into_iter().flatten().partition(|m| m["role"] == "system");
    let system: Vec<&str> = system.iter().filter_map(|m| m["content"].as_str()).collect();
    let mut payload = json!({
        "model": model,
        "max_tokens": 16000,
        "system": system.join("\n\n"),
        "messages": turns,
        "output_config": { "effort": "medium" },
    });
    if let Some(mut schema) = schema {
        claude_schema(&mut schema);
        payload["output_config"]["format"] = json!({ "type": "json_schema", "schema": schema });
    }
    if has_fallback(model) {
        payload["fallbacks"] = json!("default");
    }
    payload
}

async fn claude_chat(model: &str, messages: &Value, schema: Option<Value>) -> Result<String, String> {
    let key = saved_key().ok_or("Falta tu clave de Claude")?;
    let mut builder = anthropic(reqwest::Client::new().post(format!("{ANTHROPIC}/messages")), &key)
        .timeout(Duration::from_secs(300))
        .header("Content-Type", "application/json")
        .body(claude_payload(model, messages, schema).to_string());
    if has_fallback(model) {
        builder = builder.header("anthropic-beta", "server-side-fallback-2026-07-01");
    }
    claude_text(&request(builder).await.map_err(anthropic_error)?)
}

fn claude_text(body: &Value) -> Result<String, String> {
    match body["stop_reason"].as_str() {
        Some("refusal") => return Err("Claude no ha querido responder a esa petición".into()),
        Some("max_tokens") => return Err("La respuesta de Claude se ha cortado. Pide algo más corto.".into()),
        _ => {}
    }
    let text: String = body["content"]
        .as_array()
        .into_iter()
        .flatten()
        .filter(|block| block["type"] == "text")
        .filter_map(|block| block["text"].as_str())
        .collect();
    if text.is_empty() { Err("El modelo no ha respondido".into()) } else { Ok(text) }
}

/// Los modelos descargados en Ollama y, si hay clave guardada, los de Claude.
#[tauri::command]
pub async fn ai_models() -> Result<Vec<String>, String> {
    let claude = saved_key().map(|_| CLAUDE_MODELS.map(String::from).to_vec()).unwrap_or_default();
    match ollama_models().await {
        Ok(mut models) => {
            models.extend(claude);
            Ok(models)
        }
        Err(_) if !claude.is_empty() => Ok(claude),
        Err(e) if e == "sin-conexion" => Err("no-ollama".into()),
        Err(e) => Err(e),
    }
}

async fn ollama_models() -> Result<Vec<String>, String> {
    let body = request(reqwest::Client::new().get(format!("{OLLAMA}/api/tags"))).await?;
    Ok(body["models"]
        .as_array()
        .map(|list| list.iter().filter_map(|m| m["name"].as_str().map(String::from)).collect())
        .unwrap_or_default())
}

/// Una respuesta del modelo elegido. Con `schema`, obliga a que sea JSON con esa forma.
#[tauri::command]
pub async fn ai_chat(model: String, messages: Value, schema: Option<Value>) -> Result<String, String> {
    if CLAUDE_MODELS.contains(&model.as_str()) {
        return claude_chat(&model, &messages, schema).await;
    }
    let mut payload = json!({ "model": model, "messages": messages, "stream": false, "think": false });
    if let Some(schema) = schema {
        payload["format"] = schema;
        payload["options"] = json!({ "temperature": 0.4 });
    }
    let builder = reqwest::Client::new()
        .post(format!("{OLLAMA}/api/chat"))
        .timeout(Duration::from_secs(300))
        .header("Content-Type", "application/json")
        .body(payload.to_string());
    let body = request(builder).await?;
    body["message"]["content"].as_str().map(String::from).ok_or_else(|| "El modelo no ha respondido".to_string())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn peticion_a_claude() {
        let messages = json!([{ "role": "system", "content": "reglas" }, { "role": "user", "content": "hola" }]);
        let knob = json!({ "type": "integer", "minimum": 0, "maximum": 10 });
        let schema = json!({ "type": "object", "properties": { "a": { "type": "array", "items": knob } }, "required": ["a"] });
        let payload = claude_payload("claude-opus-5-5", &messages, Some(schema));
        assert_eq!(payload["system"], "reglas");
        assert_eq!(payload["messages"], json!([{ "role": "user", "content": "hola" }]));
        let schema = &payload["output_config"]["format"]["schema"];
        assert_eq!(schema["additionalProperties"], false);
        assert_eq!(schema["properties"]["a"]["items"], json!({ "type": "integer" }));
        assert_eq!(payload["fallbacks"], "default");
        assert!(claude_payload("claude-haiku-5-5", &messages, None).get("fallbacks").is_none());
    }

    #[test]
    fn respuesta_de_claude() {
        let ok = json!({ "stop_reason": "end_turn", "content": [{ "type": "thinking", "thinking": "" }, { "type": "text", "text": "vale" }] });
        assert_eq!(claude_text(&ok), Ok("vale".to_string()));
        assert!(claude_text(&json!({ "stop_reason": "refusal", "content": [] })).is_err());
    }
}
