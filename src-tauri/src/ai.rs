//! Optional AI assistant transport (desktop).
//!
//! The webview never talks to an AI provider directly on desktop: requests go
//! through these commands so CORS does not matter and the API key stays in the
//! OS credential store (Windows Credential Manager / Linux Secret Service via
//! \`keyring\`). The key is never returned to JavaScript.

use std::collections::HashMap;
use std::io::{BufRead, BufReader, Read};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex, OnceLock};
use std::time::Duration;

use serde::{Deserialize, Serialize};
use tauri::ipc::Channel;

const KEYRING_SERVICE: &str = "folio-ai";
const KEYRING_USER: &str = "api-key";
const MAX_RESPONSE_BYTES: u64 = 32 * 1024 * 1024;

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AiHttpRequest {
    pub request_id: String,
    pub url: String,
    #[serde(default)]
    pub method: Option<String>,
    #[serde(default)]
    pub headers: HashMap<String, String>,
    #[serde(default)]
    pub body: Option<String>,
    /// "bearer" (Authorization header), "x-api-key" (Anthropic) or "none".
    #[serde(default)]
    pub auth: Option<String>,
    /// A key typed in Settings but not saved yet (used by "Test connection").
    #[serde(default)]
    pub api_key_override: Option<String>,
    #[serde(default)]
    pub timeout_secs: Option<u64>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(tag = "type", rename_all = "camelCase")]
pub enum AiStreamEvent {
    #[serde(rename_all = "camelCase")]
    Status { status: u16 },
    #[serde(rename_all = "camelCase")]
    Chunk { text: String },
    Done,
    #[serde(rename_all = "camelCase")]
    Error { message: String },
}

fn cancellations() -> &'static Mutex<HashMap<String, Arc<AtomicBool>>> {
    static MAP: OnceLock<Mutex<HashMap<String, Arc<AtomicBool>>>> = OnceLock::new();
    MAP.get_or_init(|| Mutex::new(HashMap::new()))
}

/// Only http(s) URLs with a host are allowed.
pub fn validate_url(url: &str) -> Result<(), String> {
    let trimmed = url.trim();
    let lower = trimmed.to_ascii_lowercase();
    let rest = if let Some(rest) = lower.strip_prefix("https://") {
        rest
    } else if let Some(rest) = lower.strip_prefix("http://") {
        rest
    } else {
        return Err("Only http:// and https:// AI endpoints are allowed.".into());
    };
    let host = rest.split(['/', '?', '#']).next().unwrap_or("");
    if host.is_empty() || host.contains('@') || trimmed.chars().any(|c| c.is_whitespace() || c.is_control()) {
        return Err("The AI endpoint URL is not valid.".into());
    }
    Ok(())
}

fn stored_key() -> Option<String> {
    keyring::Entry::new(KEYRING_SERVICE, KEYRING_USER)
        .ok()
        .and_then(|entry| entry.get_password().ok())
        .filter(|key| !key.is_empty())
}

#[tauri::command]
pub fn folio_ai_secret_set(key: String) -> Result<(), String> {
    let entry = keyring::Entry::new(KEYRING_SERVICE, KEYRING_USER)
        .map_err(|e| format!("Credential store error: {e}"))?;
    if key.trim().is_empty() {
        let _ = entry.delete_credential();
        return Ok(());
    }
    entry
        .set_password(key.trim())
        .map_err(|e| format!("Could not store the AI key: {e}"))
}

#[tauri::command]
pub fn folio_ai_secret_clear() -> Result<(), String> {
    let entry = keyring::Entry::new(KEYRING_SERVICE, KEYRING_USER)
        .map_err(|e| format!("Credential store error: {e}"))?;
    let _ = entry.delete_credential();
    Ok(())
}

/// Tells the UI whether a key is stored. Never returns the key itself.
#[tauri::command]
pub fn folio_ai_secret_status() -> bool {
    stored_key().is_some()
}

#[tauri::command]
pub fn folio_ai_cancel(request_id: String) {
    if let Some(flag) = cancellations().lock().unwrap().get(&request_id) {
        flag.store(true, Ordering::SeqCst);
    }
}

fn header_allowed(name: &str) -> bool {
    let lower = name.to_ascii_lowercase();
    !matches!(
        lower.as_str(),
        "host" | "content-length" | "connection" | "cookie" | "authorization" | "x-api-key"
    )
}

fn run_request(
    request: AiHttpRequest,
    cancel: Arc<AtomicBool>,
    on_event: &Channel<AiStreamEvent>,
) -> Result<(), String> {
    validate_url(&request.url)?;
    let agent: ureq::Agent = ureq::Agent::config_builder()
        .http_status_as_error(false)
        .timeout_global(Some(Duration::from_secs(request.timeout_secs.unwrap_or(300).clamp(5, 1800))))
        .build()
        .into();

    let method = request.method.clone().unwrap_or_else(|| "POST".into()).to_ascii_uppercase();
    let mut builder_headers: Vec<(String, String)> = Vec::new();
    for (name, value) in &request.headers {
        if header_allowed(name) {
            builder_headers.push((name.clone(), value.clone()));
        }
    }
    let auth = request.auth.clone().unwrap_or_else(|| "none".into());
    if auth != "none" {
        let key = request
            .api_key_override
            .clone()
            .filter(|k| !k.trim().is_empty())
            .or_else(stored_key);
        if let Some(key) = key {
            match auth.as_str() {
                "bearer" => builder_headers.push(("Authorization".into(), format!("Bearer {}", key.trim()))),
                "x-api-key" => builder_headers.push(("x-api-key".into(), key.trim().to_string())),
                other => return Err(format!("Unknown auth mode: {other}")),
            }
        }
    }

    let response = if method == "GET" {
        let mut req = agent.get(request.url.trim());
        for (name, value) in &builder_headers {
            req = req.header(name.as_str(), value.as_str());
        }
        req.call()
    } else {
        let mut req = agent.post(request.url.trim());
        for (name, value) in &builder_headers {
            req = req.header(name.as_str(), value.as_str());
        }
        req.send(request.body.clone().unwrap_or_default())
    };
    let mut response = response.map_err(|e| format!("Could not reach the AI endpoint: {e}"))?;
    let status = response.status().as_u16();
    let _ = on_event.send(AiStreamEvent::Status { status });

    let mut reader = BufReader::new(response.body_mut().as_reader());
    let mut total: u64 = 0;
    let mut pending: Vec<u8> = Vec::new();
    loop {
        if cancel.load(Ordering::SeqCst) {
            break;
        }
        let mut buf = Vec::new();
        let read = reader
            .by_ref()
            .take(16 * 1024)
            .read_until(b'\n', &mut buf)
            .map_err(|e| format!("AI response read failed: {e}"))?;
        if read == 0 {
            break;
        }
        total += read as u64;
        if total > MAX_RESPONSE_BYTES {
            return Err("The AI response is too large.".into());
        }
        pending.extend_from_slice(&buf);
        // Emit only complete UTF-8 sequences; keep a trailing partial one.
        let valid = match std::str::from_utf8(&pending) {
            Ok(_) => pending.len(),
            Err(err) => err.valid_up_to(),
        };
        if valid > 0 {
            let text = String::from_utf8_lossy(&pending[..valid]).to_string();
            pending.drain(..valid);
            let _ = on_event.send(AiStreamEvent::Chunk { text });
        }
    }
    if !pending.is_empty() {
        let text = String::from_utf8_lossy(&pending).to_string();
        let _ = on_event.send(AiStreamEvent::Chunk { text });
    }
    Ok(())
}

#[tauri::command]
pub async fn folio_ai_request(
    request: AiHttpRequest,
    on_event: Channel<AiStreamEvent>,
) -> Result<(), String> {
    let cancel = Arc::new(AtomicBool::new(false));
    let id = request.request_id.clone();
    cancellations().lock().unwrap().insert(id.clone(), cancel.clone());
    let worker_cancel = cancel.clone();
    let worker_channel = on_event.clone();
    let result = tauri::async_runtime::spawn_blocking(move || run_request(request, worker_cancel, &worker_channel))
        .await
        .map_err(|e| format!("AI request task failed: {e}"));
    cancellations().lock().unwrap().remove(&id);
    match result {
        Ok(Ok(())) => {
            let _ = on_event.send(AiStreamEvent::Done);
            Ok(())
        }
        Ok(Err(message)) | Err(message) => {
            let _ = on_event.send(AiStreamEvent::Error { message: message.clone() });
            Err(message)
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::Write;
    use std::net::TcpListener;

    #[test]
    fn only_http_urls_are_accepted() {
        assert!(validate_url("http://localhost:11434/v1/chat/completions").is_ok());
        assert!(validate_url("https://api.openai.com/v1/models").is_ok());
        assert!(validate_url("file:///etc/passwd").is_err());
        assert!(validate_url("ftp://example.com").is_err());
        assert!(validate_url("http://").is_err());
        assert!(validate_url("http://user@host/").is_err());
        assert!(validate_url("http://local host/").is_err());
    }

    #[test]
    fn auth_headers_cannot_be_overridden_by_the_webview() {
        assert!(!header_allowed("Authorization"));
        assert!(!header_allowed("x-api-key"));
        assert!(header_allowed("anthropic-version"));
        assert!(header_allowed("Content-Type"));
    }

    /// Minimal local HTTP server that streams an SSE body in two writes.
    fn serve_once(body_parts: Vec<&'static str>, status: &'static str) -> String {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let addr = listener.local_addr().unwrap();
        std::thread::spawn(move || {
            let (mut stream, _) = listener.accept().unwrap();
            let mut reader = BufReader::new(stream.try_clone().unwrap());
            let mut length = 0usize;
            loop {
                let mut line = String::new();
                if reader.read_line(&mut line).unwrap() == 0 || line == "\r\n" {
                    break;
                }
                if let Some(value) = line.to_ascii_lowercase().strip_prefix("content-length:") {
                    length = value.trim().parse().unwrap_or(0);
                }
            }
            let mut body = vec![0u8; length];
            reader.read_exact(&mut body).unwrap();
            let total: usize = body_parts.iter().map(|p| p.len()).sum();
            write!(
                stream,
                "HTTP/1.1 {status}\r\nContent-Type: text/event-stream\r\nContent-Length: {total}\r\nConnection: close\r\n\r\n"
            )
            .unwrap();
            for part in body_parts {
                stream.write_all(part.as_bytes()).unwrap();
                stream.flush().unwrap();
                std::thread::sleep(Duration::from_millis(20));
            }
        });
        format!("http://{addr}/v1/chat/completions")
    }

    #[test]
    fn streams_a_local_sse_response() {
        let url = serve_once(
            vec!["data: {\"a\":\"привіт\"}\n\n", "data: {\"a\":\"світ\"}\n\ndata: [DONE]\n\n"],
            "200 OK",
        );
        let agent: ureq::Agent = ureq::Agent::config_builder().http_status_as_error(false).build().into();
        let mut response = agent.post(&url).send("{}").unwrap();
        assert_eq!(response.status().as_u16(), 200);
        let mut text = String::new();
        response.body_mut().as_reader().read_to_string(&mut text).unwrap();
        assert!(text.contains("привіт"));
        assert!(text.contains("[DONE]"));
    }

    #[test]
    fn error_statuses_are_returned_not_raised() {
        let url = serve_once(vec!["{\"error\":\"bad key\"}"], "401 Unauthorized");
        let agent: ureq::Agent = ureq::Agent::config_builder().http_status_as_error(false).build().into();
        let response = agent.post(&url).send("{}").unwrap();
        assert_eq!(response.status().as_u16(), 401);
    }
}
