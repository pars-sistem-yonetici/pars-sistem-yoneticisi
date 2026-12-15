/*!
  Tauri/Rust portu: kayıt defteri temizleme, güvenlik duvarı, yönetilen ilke,
  sağ tık menüsü, kabuk uzantıları, autorun ve zamanlanmış görev komutları.
  Not: bu modül yalnızca komutları uygular; modül kaydı main.rs tarafında yapılmalıdır.
*/
use serde_json::{json, Value};
use std::fs;
use std::path::{Path, PathBuf};
use std::process::Command;

fn err_text(prefix: &str, output: &std::process::Output) -> String {
    let stdout = String::from_utf8_lossy(&output.stdout).trim().to_string();
    let stderr = String::from_utf8_lossy(&output.stderr).trim().to_string();
    let detail = match (stdout.is_empty(), stderr.is_empty()) {
        (false, false) => format!("{stdout}\n{stderr}"),
        (false, true) => stdout,
        (true, false) => stderr,
        (true, true) => "çıktı yok".to_string(),
    };
    format!("{prefix}: {detail}")
}

fn run_ps(script: &str) -> Result<String, String> {
    let output = Command::new("powershell.exe")
        .args(["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-Command", script])
        .output()
        .map_err(|error| error.to_string())?;
    if !output.status.success() {
        return Err(err_text("PowerShell hatası", &output));
    }
    Ok(String::from_utf8_lossy(&output.stdout).trim().to_string())
}

fn run_reg(args: &[&str]) -> Result<String, String> {
    let output = Command::new("reg.exe")
        .args(args)
        .output()
        .map_err(|error| error.to_string())?;
    if !output.status.success() {
        return Err(err_text("reg.exe hatası", &output));
    }
    Ok(String::from_utf8_lossy(&output.stdout).trim().to_string())
}

fn run_schtasks(args: &[&str]) -> Result<String, String> {
    let output = Command::new("schtasks.exe")
        .args(args)
        .output()
        .map_err(|error| error.to_string())?;
    if !output.status.success() {
        return Err(err_text("schtasks hatası", &output));
    }
    Ok(String::from_utf8_lossy(&output.stdout).trim().to_string())
}

fn ensure_dir(dir: &Path) -> Result<(), String> {
    fs::create_dir_all(dir).map_err(|error| error.to_string())
}

fn sanitize_file_token(value: &str, fallback: &str) -> String {
    let cleaned: String = value
        .chars()
        .map(|ch| if ch.is_ascii_alphanumeric() || matches!(ch, '.' | '-' | '_') { ch } else { '_' })
        .collect();
    let trimmed = cleaned.trim_matches('_');
    let token = if trimmed.is_empty() { fallback } else { trimmed };
    token.chars().take(100).collect()
}

fn timestamp_stamp() -> String {
    // Yerel bağımlılık eklemeden basit, sıralanabilir zaman damgası.
    let now = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_millis())
        .unwrap_or(0);
    format!("{now}")
}

fn iso_now() -> String {
    // ISO-8601 üretimi için harici crate yok; PowerShell'den alıyoruz.
    run_ps("[DateTime]::UtcNow.ToString('o')").unwrap_or_else(|_| timestamp_stamp())
}

fn as_str(value: &Value, key: &str) -> String {
    value.get(key).and_then(Value::as_str).unwrap_or("").trim().to_string()
}

fn as_bool(value: &Value, key: &str) -> bool {
    match value.get(key) {
        Some(Value::Bool(v)) => *v,
        Some(Value::Number(v)) => v.as_i64().unwrap_or(0) != 0,
        Some(Value::String(v)) => matches!(v.to_ascii_lowercase().as_str(), "true" | "1" | "yes"),
        _ => false,
    }
}

fn as_i64(value: &Value, key: &str, default: i64) -> i64 {
    value.get(key).and_then(Value::as_i64).unwrap_or(default)
}

fn valid_reg_key_name(key: &str) -> bool {
    !key.is_empty()
        && key.len() <= 255
        && key.chars().all(|c| c.is_ascii_alphanumeric() || " _.-()+,@%!#~{}".contains(c))
        && !key.contains("..")
        && !key.contains('\\')
        && !key.contains('/')
}

fn normalize_hive(hive: &str) -> Result<(&'static str, &'static str), String> {
    match hive.to_ascii_uppercase().as_str() {
        "HKLM" | "HKEY_LOCAL_MACHINE" => Ok(("HKLM", "HKEY_LOCAL_MACHINE")),
        "HKCU" | "HKEY_CURRENT_USER" => Ok(("HKCU", "HKEY_CURRENT_USER")),
        _ => Err("Yalnızca HKCU/HKLM kollarına izin verilir.".into()),
    }
}

fn allowed_registry_root(root: &str) -> bool {
    matches!(
        root,
        "SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\Uninstall"
            | "SOFTWARE\\WOW6432Node\\Microsoft\\Windows\\CurrentVersion\\Uninstall"
            | "Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall"
            | "SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\App Paths"
            | "SOFTWARE\\WOW6432Node\\Microsoft\\Windows\\CurrentVersion\\App Paths"
            | "Software\\Microsoft\\Windows\\CurrentVersion\\App Paths"
    )
}

fn is_protected_registry_issue(issue: &Value) -> bool {
    let category = as_str(issue, "category");
    let fixable = issue.get("fixable").and_then(Value::as_bool).unwrap_or(false);
    let system = issue.get("system").and_then(Value::as_bool).unwrap_or(false);
    let hive = as_str(issue, "hive");
    let root = as_str(issue, "rootPath");
    let key = as_str(issue, "key");

    if !fixable || system {
        return true;
    }
    if !matches!(category.as_str(), "uninstall" | "app-paths") {
        return true;
    }
    if normalize_hive(&hive).is_err() {
        return true;
    }
    if !allowed_registry_root(&root) {
        return true;
    }
    if !valid_reg_key_name(&key) {
        return true;
    }
    let lower = format!("{} {}", root.to_ascii_lowercase(), key.to_ascii_lowercase());
    // Sistem/bileşen köklerine yönelik geniş silmeleri engelle.
    let blocked_markers = [
        "\\windows\\", "\\system32", "\\winsxs", "microsoft\\windows\\currentversion\\component based servicing",
        "classes\\clsid", "policies\\microsoft\\windows",
    ];
    blocked_markers.iter().any(|marker| lower.contains(marker))
}

fn full_reg_path(hive: &str, root: &str, key: &str) -> Result<String, String> {
    let (hive_short, _) = normalize_hive(hive)?;
    if !allowed_registry_root(root) {
        return Err("Kayıt kökü izin verilenler dışında; işlem reddedildi.".into());
    }
    if !valid_reg_key_name(key) {
        return Err("Geçersiz kayıt anahtarı adı; işlem reddedildi.".into());
    }
    Ok(format!("{hive_short}\\{root}\\{key}"))
}

fn write_json_file(path: &Path, value: &Value) -> Result<(), String> {
    if let Some(parent) = path.parent() {
        ensure_dir(parent)?;
    }
    let text = serde_json::to_string_pretty(value).map_err(|error| error.to_string())?;
    fs::write(path, text).map_err(|error| error.to_string())
}

fn read_json_array_file(path: &Path) -> Vec<Value> {
    let Ok(text) = fs::read_to_string(path) else { return Vec::new() };
    let Ok(value) = serde_json::from_str::<Value>(&text) else { return Vec::new() };
    value.as_array().cloned().unwrap_or_default()
}
