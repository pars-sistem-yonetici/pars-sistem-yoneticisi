#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod tweak_catalog;

use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use tweak_catalog::TWEAKS;
use sha2::{Digest, Sha256};
use std::fs;
use tauri::menu::{Menu, MenuItem};
use tauri::tray::{TrayIconBuilder, TrayIconEvent};
use tauri::{Emitter, Manager};
use std::io::{Read, Write};
use std::net::TcpListener;
use std::path::{Path, PathBuf};
use std::process::Command;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::time::Duration;

#[derive(Serialize, Deserialize, Clone)]
#[serde(default)]
pub(crate) struct Settings {
    language: String,
    theme: String,
    #[serde(rename = "excludedFolders", default)]
    excluded_folders: Vec<String>,
    #[serde(rename = "excludedExtensions", default)]
    excluded_extensions: Vec<String>,
}

impl Default for Settings {
    fn default() -> Self {
        Self {
            language: "tr".into(),
            theme: "windows11".into(),
            excluded_folders: Vec::new(),
            excluded_extensions: Vec::new(),
        }
    }
}

pub(crate) fn settings_path() -> PathBuf {
    app_data_dir().join("settings.json")
}

#[tauri::command]
fn settings_get() -> Result<Settings, String> {
    let path = settings_path();
    if !path.exists() {
        return Ok(Settings::default());
    }
    let text = fs::read_to_string(&path).map_err(|error| error.to_string())?;
    serde_json::from_str(&text).map_err(|error| error.to_string())
}

#[tauri::command]
fn settings_set(patch: Settings) -> Result<Settings, String> {
    let path = settings_path();
    if let Some(dir) = path.parent() {
        fs::create_dir_all(dir).map_err(|error| error.to_string())?;
    }
    let text = serde_json::to_string_pretty(&patch).map_err(|error| error.to_string())?;
    fs::write(&path, text).map_err(|error| error.to_string())?;
    Ok(patch)
}

pub(crate) fn current_settings() -> Settings {
    settings_get().unwrap_or_default()
}

/// PowerShell değişkenlerini güvenli tek tırnaklı literal olarak gömer.
pub(crate) fn ps_literal(value: &str) -> String {
    format!("'{}'", value.replace('\'', "''"))
}

/// Arayüzün `LogEntry` sözleşmesiyle eşleşen günlük olayı yayar.
fn emit_log(app: &tauri::AppHandle, scope: &str, line: &str) {
    let _ = app.emit("log", json!({
        "time": iso_timestamp(now_seconds()),
        "scope": scope,
        "line": line,
    }));
}

pub(crate) fn sha256_hex(input: &str) -> String {
    let mut hasher = Sha256::new();
    hasher.update(input.as_bytes());
    hasher.finalize().iter().map(|byte| format!("{byte:02X}")).collect()
}

pub(crate) fn path_key(path: &Path) -> String {
    path.to_string_lossy().replace('/', "\\").trim_end_matches('\\').to_lowercase()
}

pub(crate) fn absolute_normalized(path: PathBuf) -> PathBuf {
    let base = if path.is_absolute() {
        path
    } else {
        std::env::current_dir().unwrap_or_default().join(path)
    };
    let mut result = PathBuf::new();
    for component in base.components() {
        match component {
            std::path::Component::CurDir => {}
            std::path::Component::ParentDir => { result.pop(); }
            other => result.push(other.as_os_str()),
        }
    }
    result
}

pub(crate) fn canonical_path(value: &str) -> PathBuf {
    let candidate = absolute_normalized(PathBuf::from(value));
    fs::canonicalize(&candidate).unwrap_or(candidate)
}

/// `fs::canonicalize` Windows'ta `\\?\` önekli yol döndürür; .NET/Explorer bunu kabul etmez.
fn plain_path(path: &Path) -> PathBuf {
    let text = path.to_string_lossy();
    match text.strip_prefix(r"\\?\") {
        Some(rest) => PathBuf::from(rest),
        None => path.to_path_buf(),
    }
}

pub(crate) fn is_inside_path(path: &Path, root: &Path) -> bool {
    let path = path_key(path);
    let root = path_key(root);
    path == root || path.starts_with(&format!("{root}\\"))
}

pub(crate) fn excluded_path(value: &str) -> bool {
    if value.trim().is_empty() { return false; }
    let settings = current_settings();
    let resolved = path_key(&canonical_path(value));
    let extension = Path::new(value).extension().map(|ext| format!(".{}", ext.to_string_lossy()).to_lowercase()).unwrap_or_default();
    if !extension.is_empty() && settings.excluded_extensions.iter().any(|item| {
        let cleaned = item.trim().trim_start_matches(['*', '.']).to_lowercase();
        !cleaned.is_empty() && format!(".{cleaned}") == extension
    }) {
        return true;
    }
    settings.excluded_folders.iter().any(|folder| {
        let folder = path_key(&absolute_normalized(PathBuf::from(folder.trim())));
        !folder.is_empty() && (resolved == folder || resolved.starts_with(&format!("{folder}\\")))
    })
}

/// `powercfg /list` çıktısını ayrıştırır: "Power Scheme GUID: <guid>  (Ad) *"
pub(crate) fn parse_power_plans(output: &str) -> Vec<Value> {
    let mut plans = Vec::new();
    for line in output.lines() {
        if !line.contains("GUID") {
            continue;
        }
        let guid = line.split_whitespace().find_map(|part| {
            let candidate = part.to_ascii_lowercase();
            (candidate.len() == 36
                && candidate.chars().all(|c| c.is_ascii_hexdigit() || c == '-')
                && candidate.matches('-').count() == 4)
                .then_some(candidate)
        });
        let Some(guid) = guid else { continue };
        let name = line
            .split('(')
            .nth(1)
            .and_then(|rest| rest.split(')').next())
            .map(str::trim)
            .filter(|text| !text.is_empty())
            .unwrap_or(&guid)
            .to_string();
        let active = line.trim_end().ends_with('*');
        plans.push(json!({ "guid": guid, "name": name, "active": active }));
    }
    plans
}

#[tauri::command]
fn power_plans() -> Result<Vec<Value>, String> {
    let output = Command::new("powercfg.exe")
        .arg("/list")
        .output()
        .map_err(|error| error.to_string())?;
    Ok(parse_power_plans(&String::from_utf8_lossy(&output.stdout)))
}

#[tauri::command]
fn power_set(guid: String) -> Result<Value, String> {
    let value = guid.trim().to_lowercase();
    let valid = value.len() == 36
        && value.chars().all(|c| c.is_ascii_hexdigit() || c == '-')
        && value.matches('-').count() == 4;
    if !valid {
        return Err("Geçersiz güç planı GUID.".into());
    }
    let output = Command::new("powercfg.exe")
        .args(["/setactive", &value])
        .output()
        .map_err(|error| error.to_string())?;
    if !output.status.success() {
        return Err(String::from_utf8_lossy(&output.stderr).trim().to_string());
    }
    Ok(json!({ "ok": true, "message": "Güç planı değiştirildi" }))
}

const PROCESS_SCRIPT: &str = r#"
$ErrorActionPreference = 'SilentlyContinue'
$cores = [Environment]::ProcessorCount
$commands = @{}
foreach ($p in Get-CimInstance Win32_Process) { $commands[[int]$p.ProcessId] = [string]$p.CommandLine }
$perf = @{}
foreach ($p in Get-CimInstance Win32_PerfFormattedData_PerfProc_Process) { $perf[[int]$p.IDProcess] = [double]$p.PercentProcessorTime }
$users = @{}
foreach ($p in Get-Process -IncludeUserName) { $users[[int]$p.Id] = [string]$p.UserName }
Get-Process | ForEach-Object {
  $cpu = 0.0
  if ($cores -gt 0) { $cpu = [math]::Round($perf[[int]$_.Id] / $cores, 1) }
  [pscustomobject]@{
    pid = [int]$_.Id
    name = [string]$_.ProcessName
    cpu = $cpu
    memory = [int64]$_.WorkingSet64
    commandLine = [string]$commands[[int]$_.Id]
    userName = [string]$users[[int]$_.Id]
  }
} | ConvertTo-Json -Compress
"#;

/// Uygulamadaki SystemSnapshot sözleşmesiyle aynı alanları döner.
const SNAPSHOT_SCRIPT: &str = r#"
$ErrorActionPreference = 'SilentlyContinue'
$os = Get-CimInstance Win32_OperatingSystem
$cpu = 0.0
try { $cpu = [double]((Get-CimInstance Win32_Processor | Measure-Object -Property LoadPercentage -Average).Average) } catch { }
$driveName = $env:SystemDrive.TrimEnd(':')
$disk = Get-PSDrive -Name $driveName -PSProvider FileSystem
$diskTotal = [double]$disk.Used + [double]$disk.Free
[pscustomobject]@{
  cpuPercent = [math]::Round($cpu, 1)
  memoryTotal = [int64]$os.TotalVisibleMemorySize * 1024
  memoryAvailable = [int64]$os.FreePhysicalMemory * 1024
  memoryPercent = [math]::Round(($os.TotalVisibleMemorySize - $os.FreePhysicalMemory) * 100 / $os.TotalVisibleMemorySize, 1)
  diskTotal = [int64]$diskTotal
  diskFree = [int64]$disk.Free
  diskPercent = if ($diskTotal -gt 0) { [math]::Round([double]$disk.Used * 100 / $diskTotal, 1) } else { 0 }
  diskPath = $env:SystemDrive + '\'
} | ConvertTo-Json -Compress
"#;

pub(crate) fn run_powershell(script: &str) -> Result<String, String> {
    // Windows komut satırı sınırı ~32 KB; uzun betikler geçici dosyadan -File ile çalıştırılır.
    const MAX_COMMAND: usize = 24_000;
    if script.len() > MAX_COMMAND {
        let stamp = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_millis()).unwrap_or(0);
        let file = std::env::temp_dir().join(format!("pars-ps-{}-{stamp}.ps1", std::process::id()));
        fs::write(&file, format!("\u{FEFF}{script}")).map_err(|error| error.to_string())?;
        let result = Command::new("powershell.exe")
            .args(["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-File"])
            .arg(&file)
            .output();
        let _ = fs::remove_file(&file);
        let output = result.map_err(|error| error.to_string())?;
        return Ok(String::from_utf8_lossy(&output.stdout).trim().to_string());
    }
    let output = Command::new("powershell.exe")
        .args(["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-Command", script])
        .output()
        .map_err(|error| error.to_string())?;
    Ok(String::from_utf8_lossy(&output.stdout).trim().to_string())
}

#[tauri::command]
fn list_processes() -> Result<Value, String> {
    let text = run_powershell(PROCESS_SCRIPT)?;
    serde_json::from_str(&text).map_err(|error| format!("JSON ayrıştırılamadı: {error}"))
}

#[tauri::command]
fn system_snapshot() -> Result<Value, String> {
    let text = run_powershell(SNAPSHOT_SCRIPT)?;
    serde_json::from_str(&text).map_err(|error| format!("JSON ayrıştırılamadı: {error}"))
}

const DRIVES_SCRIPT: &str = r#"
$ErrorActionPreference = 'SilentlyContinue'
Get-PSDrive -PSProvider FileSystem | ForEach-Object {
  [pscustomobject]@{ name = $_.Name; used = [int64]$_.Used; free = [int64]$_.Free }
} | ConvertTo-Json -Compress
"#;

#[tauri::command]
fn system_drives() -> Result<Value, String> {
    let text = run_powershell(DRIVES_SCRIPT)?;
    serde_json::from_str(&text).map_err(|error| format!("JSON ayrıştırılamadı: {error}"))
}

const NETWORK_SPEED_SCRIPT: &str = r#"
$ErrorActionPreference = 'SilentlyContinue'
function Get-Total {
  $stats = Get-NetAdapterStatistics
  if (-not $stats) { return 0 }
  return [double](($stats | Measure-Object -Property ReceivedBytes -Sum).Sum)
}
$before = Get-Total
Start-Sleep -Seconds 1
$after = Get-Total
$delta = $after - $before
if ($delta -lt 0) { $delta = 0 }
@{ bytesPerSec = [math]::Round($delta) } | ConvertTo-Json -Compress
"#;

/// Anlık ağ alış hızı (bayt/sn); hata durumunda 0 döner.
#[tauri::command]
fn network_speed() -> u64 {
    run_powershell(NETWORK_SPEED_SCRIPT).ok()
        .and_then(|text| serde_json::from_str::<Value>(&text).ok())
        .and_then(|value| value.get("bytesPerSec").and_then(Value::as_u64))
        .unwrap_or(0)
}

// ---------- Güncelleme taraması ----------

pub(crate) fn run_program(command: &str, args: &[&str]) -> Result<String, String> {
    let output = Command::new(command).args(args).output().map_err(|error| error.to_string())?;
    Ok(String::from_utf8_lossy(&output.stdout).to_string())
}

/// .cmd/.bat dosyaları CreateProcess ile başlatılamaz; cmd.exe üzerinden çağrılır.
pub(crate) fn run_cmd_line(line: &str) -> Result<String, String> {
    run_program("cmd.exe", &["/d", "/s", "/c", line])
}

pub(crate) fn has_update(available: &str) -> bool {
    let value = available.trim().to_lowercase();
    !value.is_empty() && !matches!(value.as_str(), "unknown" | "n/a" | "-")
}

pub(crate) fn is_notice_row(cells: &[&str]) -> bool {
    let text = cells.join(" ").split_whitespace().collect::<Vec<_>>().join(" ").to_lowercase();
    if text.is_empty() {
        return false;
    }
    let starts_with_digit = text.chars().next().is_some_and(|c| c.is_ascii_digit());
    text.contains("package(s) have version numbers that cannot be determined")
        || text.contains("include-unknown")
        || text.contains("upgrades available")
        || text.starts_with("no package")
        || (starts_with_digit && (text.contains("package(s)") || text.contains("packages found") || text.contains("paket bulundu")))
}

/// winget tablo çıktısını ayrıştırır (başlık yerelleştirilebilir).
/// `require_update` yalnızca güncelleme listesinde sürüm filtresi uygular.
pub(crate) fn parse_winget_table(text: &str, require_update: bool) -> Vec<Value> {
    let lines: Vec<&str> = text.lines().collect();
    let header_index = lines.iter().enumerate().take(lines.len().saturating_sub(1)).find_map(|(index, line)| {
        let lower = line.to_lowercase();
        (lower.contains("name") && lower.contains("id") && lower.contains("version")).then_some(index)
    });
    let Some(header_index) = header_index else { return Vec::new() };
    let separator = lines.get(header_index + 1).copied().unwrap_or("");
    if separator.trim().is_empty() || !separator.chars().all(|c| c == '-' || c.is_whitespace()) {
        return Vec::new();
    }
    let header = lines[header_index];
    let mut positions: std::collections::HashMap<String, usize> = std::collections::HashMap::new();
    let mut cursor = 0;
    while cursor < header.len() {
        if header.as_bytes()[cursor].is_ascii_whitespace() {
            cursor += 1;
            continue;
        }
        let start = cursor;
        while cursor < header.len() && !header.as_bytes()[cursor].is_ascii_whitespace() {
            cursor += 1;
        }
        positions.insert(header[start..cursor].to_lowercase(), start);
    }
    if !positions.contains_key("name") || !positions.contains_key("id") || !positions.contains_key("version") {
        return Vec::new();
    }
    // Sütunları gerçek başlık sırasına göre dilimle; bilinmeyen sütunlar araya girse bile kaymaz.
    let labels = ["name", "id", "version", "available", "source", "match"];
    let mut columns: Vec<(&str, usize)> = labels.iter().filter_map(|label| positions.get(*label).map(|start| (*label, *start))).collect();
    columns.sort_by_key(|(_, start)| *start);
    let spans: Vec<(&str, usize, Option<usize>)> = columns.iter().enumerate()
        .map(|(index, (label, start))| (*label, *start, columns.get(index + 1).map(|(_, next)| *next)))
        .collect();
    let mut rows = Vec::new();
    for line in lines.iter().skip(header_index + 2) {
        if line.trim().is_empty() || line.trim().chars().all(|c| c == '-') {
            continue;
        }
        let mut cells: std::collections::HashMap<&str, &str> = std::collections::HashMap::new();
        for (label, start, end) in &spans {
            cells.insert(label, line.get(*start..end.unwrap_or(line.len())).unwrap_or("").trim());
        }
        let name = *cells.get("name").unwrap_or(&"");
        let ident = *cells.get("id").unwrap_or(&"");
        let version = *cells.get("version").unwrap_or(&"");
        let available = *cells.get("available").unwrap_or(&"");
        let source = *cells.get("source").unwrap_or(&"");
        if name.is_empty() || ident.is_empty() {
            continue;
        }
        if require_update && !has_update(available) {
            continue;
        }
        if is_notice_row(&[name, ident, version, available, source]) {
            continue;
        }
        rows.push(json!({ "name": name, "ident": ident, "version": version, "available": available, "source": if source.is_empty() { "winget" } else { source } }));
    }
    rows
}

pub(crate) fn winget_updates() -> Vec<Value> {
    let base = ["list", "--disable-interactivity", "--nowarn", "--accept-source-agreements", "--upgrade-available"];
    if let Ok(text) = run_program("winget", &base) {
        parse_winget_table(&text, true)
    } else {
        Vec::new()
    }
}

pub(crate) fn choco_updates() -> Vec<Value> {
    let Ok(text) = run_program("choco", &["outdated", "--limit-output", "--no-color"]) else { return Vec::new() };
    text.lines().filter_map(|line| {
        let cells: Vec<&str> = line.trim().split('|').map(str::trim).collect();
        if cells.len() < 3 {
            return None;
        }
        let (ident, current, available) = (cells[0], cells[1], cells[2]);
        let pinned = cells.get(3).map(|value| value.eq_ignore_ascii_case("true")).unwrap_or(false);
        if ident.is_empty() || current.is_empty() || available.is_empty() || current == available || pinned {
            return None;
        }
        Some(json!({ "name": ident, "ident": ident, "version": current, "available": available, "source": "choco" }))
    }).collect()
}

pub(crate) fn npm_updates() -> Vec<Value> {
    let Ok(text) = run_cmd_line("npm.cmd outdated -g --json --no-audit --no-fund") else { return Vec::new() };
    let start = text.find('{');
    let end = text.rfind('}');
    let (Some(start), Some(end)) = (start, end) else { return Vec::new() };
    let Ok(data) = serde_json::from_str::<Value>(&text[start..=end]) else { return Vec::new() };
    let Some(object) = data.as_object() else { return Vec::new() };
    if object.contains_key("error") {
        return Vec::new();
    }
    object.iter().filter_map(|(ident, info)| {
        let current = info.get("current").and_then(Value::as_str).unwrap_or("");
        let available = info.get("latest").or_else(|| info.get("wanted")).and_then(Value::as_str).unwrap_or("");
        (!current.is_empty() && !available.is_empty() && current != available)
            .then(|| json!({ "name": ident, "ident": ident, "version": current, "available": available, "source": "npm" }))
    }).collect()
}

pub(crate) fn scoop_updates() -> Vec<Value> {
    let Ok(text) = run_cmd_line("scoop.cmd status") else { return Vec::new() };
    text.lines().filter_map(|line| {
        let trimmed = line.trim();
        if trimmed.is_empty() || trimmed.to_lowercase().starts_with("name") || trimmed.starts_with("--") || trimmed.to_lowercase().starts_with("scoop") || trimmed.to_lowercase().starts_with("everything") || trimmed.to_lowercase().starts_with("no apps") {
            return None;
        }
        let mut cells: Vec<&str> = trimmed.split("  ").map(str::trim).filter(|cell| !cell.is_empty()).collect();
        if cells.len() < 3 {
            cells = trimmed.split_whitespace().collect();
        }
        if cells.len() < 3 {
            return None;
        }
        let (ident, current, available) = (cells[0], cells[1], cells[2]);
        (current != available).then(|| json!({ "name": ident, "ident": ident, "version": current, "available": available, "source": "scoop" }))
    }).collect()
}

pub(crate) fn pip_updates() -> Vec<Value> {
    let text = run_program("python", &["-m", "pip", "list", "--outdated", "--format=json"])
        .or_else(|_| run_program("pip", &["list", "--outdated", "--format=json"]))
        .unwrap_or_default();
    let start = text.find('[');
    let end = text.rfind(']');
    let (Some(start), Some(end)) = (start, end) else { return Vec::new() };
    let Ok(data) = serde_json::from_str::<Vec<Value>>(&text[start..=end]) else { return Vec::new() };
    data.iter().filter_map(|item| {
        let ident = item.get("name").and_then(Value::as_str)?;
        let current = item.get("version").and_then(Value::as_str).unwrap_or("");
        let available = item.get("latest_version").and_then(Value::as_str).unwrap_or("");
        (!current.is_empty() && !available.is_empty() && current != available)
            .then(|| json!({ "name": ident, "ident": ident, "version": current, "available": available, "source": "pip" }))
    }).collect()
}

#[tauri::command]
fn updates_list(source: String) -> Vec<Value> {
    let wanted = |id: &str| source == "all" || source == id;
    let mut rows = Vec::new();
    if wanted("winget") { rows.extend(winget_updates()); }
    if wanted("choco") { rows.extend(choco_updates()); }
    if wanted("npm") { rows.extend(npm_updates()); }
    if wanted("scoop") { rows.extend(scoop_updates()); }
    if wanted("pip") { rows.extend(pip_updates()); }
    rows
}

// ---------- Paket yöneticileri ve yazılım arama ----------

pub(crate) fn status_row(source: &str, label: &str, command: &str, args: &[&str]) -> Value {
    let (available, version) = match Command::new(command).args(args).output() {
        Ok(output) if output.status.success() => {
            let text = String::from_utf8_lossy(&output.stdout);
            let version = text.lines().find(|line| line.chars().any(|c| c.is_ascii_digit())).unwrap_or("").trim().to_string();
            (true, version.chars().take(80).collect::<String>())
        }
        _ => (false, String::new()),
    };
    json!({ "source": source, "label": label, "available": available, "version": version })
}

#[tauri::command]
fn winget_version() -> Value {
    match Command::new("winget").arg("--version").output() {
        Ok(output) if output.status.success() => {
            let text = String::from_utf8_lossy(&output.stdout);
            let version = text.lines().find(|line| line.trim().chars().any(|c| c.is_ascii_digit())).unwrap_or("").trim().to_string();
            json!({ "available": true, "version": version })
        }
        _ => json!({ "available": false, "version": "" }),
    }
}

#[tauri::command]
fn package_manager_status() -> Vec<Value> {
    vec![
        status_row("winget", "winget", "winget", &["--version"]),
        status_row("choco", "Chocolatey", "choco", &["--version"]),
        status_row("scoop", "Scoop", "cmd.exe", &["/d", "/s", "/c", "scoop.cmd --version"]),
        status_row("npm", "npm", "cmd.exe", &["/d", "/s", "/c", "npm.cmd --version"]),
        status_row("pip", "pip", "python", &["-m", "pip", "--version"]),
        status_row("uv", "uv", "uv", &["--version"]),
        status_row("bun", "Bun", "bun", &["--version"]),
        status_row("dotnet", ".NET Tool", "dotnet", &["--version"]),
        status_row("psgallery", "PSGallery", "powershell.exe", &["-NoProfile", "-Command", "$PSVersionTable.PSVersion.ToString()"]),
    ]
}

pub(crate) fn winget_search(query: &str) -> Vec<Value> {
    match run_program("winget", &["search", query, "--disable-interactivity", "--nowarn", "--accept-source-agreements"]) {
        Ok(text) => parse_winget_table(&text, false),
        Err(_) => Vec::new(),
    }
}

pub(crate) fn choco_search(query: &str) -> Vec<Value> {
    let Ok(text) = run_program("choco", &["search", query, "--limit-output", "--no-color"]) else { return Vec::new() };
    text.lines().filter_map(|line| {
        let cells: Vec<&str> = line.trim().split('|').map(str::trim).collect();
        if cells.len() < 2 || cells[0].is_empty() || cells[0].to_lowercase().contains("chocolatey") {
            return None;
        }
        Some(json!({ "name": cells[0], "ident": cells[0], "version": "", "available": cells[1], "source": "choco" }))
    }).collect()
}

#[tauri::command]
fn package_search(query: String, source: String) -> Vec<Value> {
    let query = query.trim();
    if query.is_empty() || query.len() > 120 || query.starts_with('-') || query.contains('\n') || query.contains('\r') {
        return Vec::new();
    }
    let wanted = |id: &str| source == "all" || source == id;
    let mut rows = Vec::new();
    if wanted("winget") { rows.extend(winget_search(query)); }
    if wanted("choco") { rows.extend(choco_search(query)); }
    rows.truncate(200);
    rows
}

#[tauri::command]
fn winget_source_update() -> Result<i32, String> {
    let output = Command::new("winget")
        .args(["source", "update", "--disable-interactivity"])
        .output()
        .map_err(|error| format!("winget.exe bulunamadı: {error}"))?;
    Ok(output.status.code().unwrap_or(1))
}

/// `winget show` çıktısındaki anahtar: değer satırlarını sade bir ayrıntı modeline çevirir.
fn parse_winget_show(text: &str) -> Value {
    let mut details = serde_json::Map::new();
    let mut description = String::new();
    for raw in text.lines() {
        let line = raw.trim();
        if line.is_empty() { continue; }
        let Some((key, value)) = line.split_once(':') else {
            if !description.is_empty() && raw.starts_with("  ") {
                description.push(' ');
                description.push_str(line);
            }
            continue;
        };
        let key = key.trim().to_lowercase();
        let value = value.trim();
        if value.is_empty() { continue; }
        let target = match key.as_str() {
            "publisher" | "yayıncı" => Some("publisher"),
            "description" | "açıklama" => { description = value.to_string(); Some("description") }
            "homepage" | "ana sayfa" | "package url" | "publisher url" => Some("homepage"),
            "installer url" | "installer download url" => Some("downloadUrl"),
            "installer type" => Some("installerType"),
            "download size" | "i̇ndirme boyutu" => Some("sizeText"),
            "version" | "sürüm" => Some("available"),
            "name" | "ad" => Some("name"),
            _ => None,
        };
        if let Some(target) = target {
            if target == "homepage" && details.contains_key("homepage") { continue; }
            details.insert(target.into(), json!(value));
        }
    }
    if !description.is_empty() {
        details.insert("description".into(), json!(description));
    }
    Value::Object(details)
}

fn parse_download_size(value: &str) -> Option<u64> {
    let cleaned = value.trim().replace(' ', "").replace(',', ".");
    let split = cleaned.find(|c: char| !c.is_ascii_digit() && c != '.')?;
    let amount: f64 = cleaned[..split].parse().ok()?;
    let factor = match cleaned[split..].to_uppercase().as_str() {
        "B" => 1f64,
        "KB" => 1024f64,
        "MB" => 1024f64 * 1024f64,
        "GB" => 1024f64 * 1024f64 * 1024f64,
        "TB" => 1024f64 * 1024f64 * 1024f64 * 1024f64,
        _ => return None,
    };
    Some((amount * factor) as u64)
}

/// Paket ayrıntıları: `winget show` + kimlik doğrulama; kimlik geçersizse ada göre aranır.
#[tauri::command]
fn package_details(pkg: Value) -> Result<Value, String> {
    let ident = pkg.get("ident").and_then(Value::as_str).unwrap_or("").trim().to_string();
    let name = pkg.get("name").and_then(Value::as_str).unwrap_or("").trim().to_string();
    let mut args: Vec<String> = vec!["show".into()];
    match validate_package_ident(&ident) {
        Ok(valid) => {
            args.extend(["--id".into(), valid, "--exact".into()]);
        }
        Err(_) => {
            if name.is_empty() || name.len() > 120 || name.starts_with('-') || name.contains(['\r', '\n']) {
                return Err("Paket kimliği veya adı geçersiz.".into());
            }
            args.extend(["--name".into(), name.clone()]);
        }
    }
    args.extend(["--accept-source-agreements".into(), "--disable-interactivity".into()]);
    let output = Command::new("winget").args(&args).output()
        .map_err(|error| format!("winget.exe bulunamadı: {error}"))?;
    let text = format!("{}{}", String::from_utf8_lossy(&output.stdout), String::from_utf8_lossy(&output.stderr));
    let parsed = parse_winget_show(&text);
    let get = |key: &str| parsed.get(key).and_then(Value::as_str).unwrap_or("").to_string();
    if !output.status.success() && get("publisher").is_empty() && get("description").is_empty() {
        return Err(format!("{} için paket ayrıntıları alınamadı (kod {}).", if name.is_empty() { &ident } else { &name }, output.status.code().unwrap_or(1)));
    }
    let size_text = get("sizeText");
    Ok(json!({
        "name": if get("name").is_empty() { name } else { get("name") },
        "ident": ident,
        "source": pkg.get("source").and_then(Value::as_str).unwrap_or("winget"),
        "version": pkg.get("version").and_then(Value::as_str).unwrap_or(""),
        "available": if pkg.get("available").and_then(Value::as_str).unwrap_or("").is_empty() { get("available") } else { pkg.get("available").and_then(Value::as_str).unwrap_or("").to_string() },
        "publisher": get("publisher"),
        "description": get("description"),
        "homepage": get("homepage"),
        "downloadUrl": get("downloadUrl"),
        "installerType": get("installerType"),
        "size": parse_download_size(&size_text),
    }))
}

// ---------- Kurulu uygulamalar ----------

/// Kayıt defterindeki uninstall anahtarlarını (64/32-bit + kullanıcı) okur.
/// POC kapsamı: ikon çıkarma ve klasör boyutu zenginleştirmesi ana uygulamada kalır.
const APPS_SCRIPT: &str = r#"
$ErrorActionPreference = 'SilentlyContinue'
$paths = @(
  'HKLM:\SOFTWARE\Microsoft\Windows\CurrentVersion\Uninstall\*',
  'HKLM:\SOFTWARE\WOW6432Node\Microsoft\Windows\CurrentVersion\Uninstall\*',
  'HKCU:\Software\Microsoft\Windows\CurrentVersion\Uninstall\*',
  'HKCU:\Software\WOW6432Node\Microsoft\Windows\CurrentVersion\Uninstall\*'
)
$seen = New-Object System.Collections.Generic.HashSet[string]
Get-ItemProperty $paths | Where-Object { $_.DisplayName -and $_.SystemComponent -ne 1 } | ForEach-Object {
  $name = [regex]::Replace([string]$_.DisplayName, '[^\x20-\x7E\xA0-\xFF\u0100-\uFFFF]', ' ').Trim()
  if (-not $name) { return }
  if (-not $seen.Add($name.ToLowerInvariant())) { return }
  [pscustomobject]@{
    name = $name
    version = [string]$_.DisplayVersion
    publisher = [string]$_.Publisher
    installLocation = [string]$_.InstallLocation
    uninstallString = [string]$_.UninstallString
    quietUninstallString = [string]$_.QuietUninstallString
    displayIcon = [string]$_.DisplayIcon
    size = [int64]$_.EstimatedSize * 1024
  }
} | ConvertTo-Json -Depth 3 -Compress
"#;

#[tauri::command]
fn apps_installed() -> Result<Value, String> {
    let text = run_powershell(APPS_SCRIPT)?;
    if text.trim().is_empty() {
        return Ok(json!([]));
    }
    let value: Value = serde_json::from_str(&text).map_err(|error| format!("JSON ayrıştırılamadı: {error}"))?;
    Ok(if value.is_array() { value } else { json!([value]) })
}

// ---------- Başlangıç öğeleri ----------

const STARTUP_SCRIPT: &str = r#"
$ErrorActionPreference = 'SilentlyContinue'
$items = New-Object System.Collections.ArrayList
$backup = 'HKCU:\Software\ParsSistemYoneticisi\StartupDisabled'
$disabled = @{}
if (Test-Path -LiteralPath $backup) {
  $bk = Get-ItemProperty -LiteralPath $backup
  foreach ($p in $bk.PSObject.Properties) {
    if ($p.Name -like 'PS*') { continue }
    try { $d = $p.Value | ConvertFrom-Json; $disabled[([string]$d.key).ToLowerInvariant()] = $d } catch { }
  }
}
function Get-LinkCommand([string]$file) {
  try {
    $sh = New-Object -ComObject WScript.Shell
    $lnk = $sh.CreateShortcut($file)
    $cmd = ([string]$lnk.TargetPath + ' ' + [string]$lnk.Arguments).Trim()
    if ($cmd) { return $cmd }
  } catch { }
  return $file
}
$registryKeys = @(
  @{ Path = 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Run'; Scope = 'user' },
  @{ Path = 'HKLM:\SOFTWARE\Microsoft\Windows\CurrentVersion\Run'; Scope = 'machine' },
  @{ Path = 'HKLM:\SOFTWARE\WOW6432Node\Microsoft\Windows\CurrentVersion\Run'; Scope = 'machine' },
  @{ Path = 'HKCU:\Software\Microsoft\Windows\CurrentVersion\RunOnce'; Scope = 'user' },
  @{ Path = 'HKLM:\SOFTWARE\Microsoft\Windows\CurrentVersion\RunOnce'; Scope = 'machine' }
)
foreach ($k in $registryKeys) {
  if (-not (Test-Path -LiteralPath $k.Path)) { continue }
  $regKey = Get-Item -LiteralPath $k.Path
  foreach ($name in $regKey.GetValueNames()) {
    if ([string]::IsNullOrWhiteSpace($name)) { continue }
    $value = [string]$regKey.GetValue($name)
    if ([string]::IsNullOrWhiteSpace($value)) { continue }
    $kind = 'String'
    try { $kind = $regKey.GetValueKind($name).ToString() } catch { }
    $id = 'reg|' + $k.Path + '|' + $name
    $folderName = ($k.Path -split '\\')[-1]
    [void]$items.Add([pscustomobject]@{
      id = $id; name = $name; command = $value; location = $folderName
      enabled = $true; kind = 'registry'; scope = $k.Scope
      sourcePath = $k.Path; valueName = $name; valueType = $kind
    })
  }
}
foreach ($entry in $disabled.Values) {
  if ([string]$entry.kind -ne 'registry') { continue }
  $key = [string]$entry.key
  $path = [string]$entry.path
  if ($key -eq ('reg|' + $path + '|' + [string]$entry.name)) {
    $already = $false
    foreach ($it in $items) { if ($it.id -eq $key) { $already = $true; break } }
    if (-not $already) {
      [void]$items.Add([pscustomobject]@{
        id = $key; name = [string]$entry.name; command = [string]$entry.value
        location = (($path -split '\\')[-1]); enabled = $false
        kind = 'registry'; scope = [string]$entry.scope
        sourcePath = $path; valueName = [string]$entry.name; valueType = [string]$entry.type
      })
    }
  }
}
$startupFolders = @(
  @{ Path = (Join-Path $env:APPDATA 'Microsoft\Windows\Start Menu\Programs\Startup'); Scope = 'user' },
  @{ Path = (Join-Path $env:ProgramData 'Microsoft\Windows\Start Menu\Programs\Startup'); Scope = 'machine' }
)
foreach ($f in $startupFolders) {
  if (-not (Test-Path -LiteralPath $f.Path)) { continue }
  foreach ($file in (Get-ChildItem -LiteralPath $f.Path -File)) {
    $isDisabled = $file.Extension -eq '.disabled'
    if (-not ($isDisabled -or $file.Extension -eq '.lnk')) { continue }
    $base = $file.Name
    if ($isDisabled) { $base = $base.Substring(0, $base.Length - 9) }
    $display = $base
    if ($display.EndsWith('.lnk')) { $display = $display.Substring(0, $display.Length - 4) }
    $command = Get-LinkCommand $file.FullName
    $id = 'folder|' + $f.Path + '|' + $file.Name
    [void]$items.Add([pscustomobject]@{
      id = $id; name = $display; command = $command
      location = 'Başlangıç klasörü'
      enabled = (-not $isDisabled); kind = 'folder'; scope = $f.Scope
      sourcePath = $f.Path; valueName = $file.Name; valueType = ''
    })
  }
}
$result = @($items)
$result | ConvertTo-Json -Depth 6 -Compress
"#;

#[tauri::command]
fn startup_list() -> Result<Value, String> {
    let text = run_powershell(STARTUP_SCRIPT)?;
    if text.trim().is_empty() {
        return Ok(json!([]));
    }
    let value: Value = serde_json::from_str(&text).map_err(|error| format!("JSON ayrıştırılamadı: {error}"))?;
    let rows = if value.is_array() { value.as_array().cloned().unwrap_or_default() } else { vec![value] };
    Ok(Value::Array(rows.into_iter()
        .filter(|row| !excluded_path(row.get("sourcePath").and_then(Value::as_str).unwrap_or("")))
        .collect()))
}

/// Başlangıç öğesini etkinleştirir/devre dışı bırakır. Özgün değer yedek anahtara yazılır.
#[tauri::command]
fn startup_set(app: tauri::AppHandle, item: Value, enabled: bool) -> Result<String, String> {
    fn field<'a>(item: &'a Value, name: &str) -> Result<&'a str, String> {
        item.get(name).and_then(Value::as_str).filter(|value| !value.is_empty())
            .ok_or_else(|| format!("Başlangıç öğesi alanı eksik: {name}"))
    }
    let id = field(&item, "id")?;
    let source_path = field(&item, "sourcePath")?;
    let value_name = field(&item, "valueName")?;
    let command = item.get("command").and_then(Value::as_str).unwrap_or("");
    let kind = field(&item, "kind")?;
    let scope = item.get("scope").and_then(Value::as_str).unwrap_or("user");
    let value_type = item.get("valueType").and_then(Value::as_str).unwrap_or("String");
    if excluded_path(source_path) {
        return Err("Bu öğe hariç tutulan bir klasörde; işlem yapılmadı.".into());
    }
    let hash = sha256_hex(id).chars().take(16).collect::<String>();
    let backup = "HKCU:\\Software\\ParsSistemYoneticisi\\StartupDisabled";
    let message = if enabled {
        "Başlangıç öğesi etkinleştirildi."
    } else {
        "Başlangıç öğesi devre dışı bırakıldı."
    };

    let script = if kind == "folder" {
        let folder = canonical_path(source_path);
        let folder_text = folder.display().to_string();
        let name_path = Path::new(value_name);
        if name_path.components().count() != 1 || value_name.contains(['\\', '/']) {
            return Err("Başlangıç klasörü dosya adı geçersiz.".into());
        }
        let target = if enabled {
            value_name.strip_suffix(".disabled").unwrap_or(value_name).to_string()
        } else if value_name.to_ascii_lowercase().ends_with(".disabled") {
            value_name.to_string()
        } else {
            format!("{value_name}.disabled")
        };
        format!(r#"
$ErrorActionPreference = 'Stop'
$startupFolders = @([Environment]::GetFolderPath('Startup'), [Environment]::GetFolderPath('CommonStartup')) | ForEach-Object {{ (Resolve-Path -LiteralPath $_).Path }}
$folder = {folder}
if ($startupFolders -notcontains $folder) {{ throw 'Başlangıç klasörü dışındaki dosyalar değiştirilemez.' }}
$from = Join-Path $folder {name}
$to = Join-Path $folder {target}
if (-not (Test-Path -LiteralPath $from)) {{ throw ('Dosya bulunamadı: ' + $from) }}
Rename-Item -LiteralPath $from -NewName ([System.IO.Path]::GetFileName($to))
@{{ ok = $true }} | ConvertTo-Json -Compress
"#, folder = ps_literal(&folder_text), name = ps_literal(value_name), target = ps_literal(&target))
    } else {
        let lower = source_path.to_lowercase();
        if !(lower.starts_with("hkcu:\\") || lower.starts_with("hklm:\\"))
            || !lower.contains("\\software\\microsoft\\windows\\currentversion\\run")
            || value_name.contains(['\\', '/'])
        {
            return Err("Yalnızca Run/RunOnce kayıt defteri öğeleri değiştirilebilir.".into());
        }
        let backup_lit = ps_literal(backup);
        let hash_lit = ps_literal(&hash);
        if enabled {
            format!(r#"
$ErrorActionPreference = 'Stop'
$backup = {backup}
$hash = {hash}
$raw = (Get-ItemProperty -LiteralPath $backup -Name $hash).$hash
$d = $raw | ConvertFrom-Json
$path = [string]$d.path
$name = [string]$d.name
$value = $d.value
$type = [string]$d.type
if ($type -eq 'Binary') {{ $value = [byte[]]@($value) }}
elseif ($type -eq 'MultiString') {{ $value = [string[]]@($value) }}
elseif ($type -eq 'DWord' -or $type -eq 'QWord') {{ $value = [int64]$value }}
if (-not ($path.ToLower().Contains('\software\microsoft\windows\currentversion\run'))) {{ throw 'Yalnızca Run/RunOnce öğeleri geri yüklenebilir.' }}
New-ItemProperty -LiteralPath $path -Name $name -Value $value -PropertyType $type -Force | Out-Null
Remove-ItemProperty -LiteralPath $backup -Name $hash -ErrorAction SilentlyContinue
@{{ ok = $true }} | ConvertTo-Json -Compress
"#, backup = backup_lit, hash = hash_lit)
        } else {
            let payload = json!({
                "key": id,
                "path": source_path,
                "name": value_name,
                "value": item.get("command").and_then(Value::as_str).unwrap_or(command),
                "type": value_type,
                "scope": scope,
                "kind": "registry",
            }).to_string();
            format!(r#"
$ErrorActionPreference = 'Stop'
$backup = {backup}
$hash = {hash}
$path = {path}
$name = {name}
$type = 'String'
$value = (Get-ItemProperty -LiteralPath $path -Name $name).$name
try {{ $regKey = Get-Item -LiteralPath $path; $type = $regKey.GetValueKind($name).ToString() }} catch {{ }}
$payload = {payload}
New-Item -Path $backup -Force | Out-Null
New-ItemProperty -LiteralPath $backup -Name $hash -Value $payload -PropertyType String -Force | Out-Null
Remove-ItemProperty -LiteralPath $path -Name $name
@{{ ok = $true }} | ConvertTo-Json -Compress
"#, backup = backup_lit, hash = hash_lit, path = ps_literal(source_path), name = ps_literal(value_name), payload = ps_literal(&payload))
        }
    };
    let text = run_powershell(&script)?;
    let result: Value = serde_json::from_str(&text).map_err(|error| format!("JSON ayrıştırılamadı: {error}"))?;
    if result.get("ok").and_then(Value::as_bool) != Some(true) {
        return Err("Başlangıç öğesi değiştirilemedi.".into());
    }
    emit_log(&app, "başlangıç", &format!("{}: {message}", item.get("name").and_then(Value::as_str).unwrap_or("")));
    Ok(message.into())
}

// ---------- Kayıt defteri temizliği ----------

/// Yalnızca izinli Uninstall/App Paths köklerinde, her bulgu için zorunlu `.reg` yedeği alarak siler.
const REGISTRY_DELETE_SCRIPT: &str = r#"
$ErrorActionPreference = 'SilentlyContinue'
$issues = Get-Content -Raw -LiteralPath __TEMP__ | ConvertFrom-Json
$results = New-Object System.Collections.Generic.List[object]
$allowed = @('uninstall', 'app-paths')
$allowedRoots = @(
  'SOFTWARE\Microsoft\Windows\CurrentVersion\Uninstall',
  'SOFTWARE\WOW6432Node\Microsoft\Windows\CurrentVersion\Uninstall',
  'Software\Microsoft\Windows\CurrentVersion\Uninstall',
  'SOFTWARE\Microsoft\Windows\CurrentVersion\App Paths',
  'SOFTWARE\WOW6432Node\Microsoft\Windows\CurrentVersion\App Paths',
  'Software\Microsoft\Windows\CurrentVersion\App Paths'
)
foreach ($issue in @($issues)) {
  $root = [string]$issue.rootPath
  $key = [string]$issue.key
  if (($allowed -notcontains [string]$issue.category) -or ($allowedRoots -notcontains $root) -or ($key -notmatch '^[A-Za-z0-9][A-Za-z0-9 _.\-()+,@%!#~]{0,254}$')) {
    $results.Add([pscustomobject]@{ issue = $issue; ok = $false; message = 'Bu bulgu izinli kök dışında; silinmedi.' })
    continue
  }
  if (-not $issue.fixable) {
    $results.Add([pscustomobject]@{ issue = $issue; ok = $false; message = 'Bu bulgu yalnızca rapor amaçlı; silinmedi.' })
    continue
  }
  $hiveShort = [string]$issue.hive
  if (($hiveShort -ne 'HKLM') -and ($hiveShort -ne 'HKCU')) {
    $results.Add([pscustomobject]@{ issue = $issue; ok = $false; message = 'Geçersiz kök; silinmedi.' })
    continue
  }
  $view = if ([int]$issue.view -eq 32) { [Microsoft.Win32.RegistryView]::Registry32 } else { [Microsoft.Win32.RegistryView]::Registry64 }
  $regView = if ([int]$issue.view -eq 32) { '32' } else { '64' }
  $fullPath = $hiveShort + '\' + $root + '\' + $key
  $safe = (([string]$issue.category) + '_' + ([string]$issue.label) + '_' + $key) -replace '[^A-Za-z0-9_.-]', '_'
  if ($safe.Length -gt 100) { $safe = $safe.Substring(0, 100) }
  $backupFolder = __BACKUP__
  New-Item -ItemType Directory -Force -Path $backupFolder | Out-Null
  $backup = Join-Path $backupFolder ($safe + '_' + (Get-Date -Format 'yyyyMMdd-HHmmss') + '_' + (Get-Random -Maximum 9999) + '.reg')
  $regArgs = @('export', $fullPath, $backup, '/y')
  if ($regView -eq '32') { $regArgs += '/reg:32' }
  & reg @regArgs | Out-Null
  if (-not (Test-Path -LiteralPath $backup)) {
    $results.Add([pscustomobject]@{ issue = $issue; ok = $false; message = 'Yedek alınamadı; silinmedi.' })
    continue
  }
  try {
    $hive = if ($hiveShort -eq 'HKLM') { [Microsoft.Win32.RegistryHive]::LocalMachine } else { [Microsoft.Win32.RegistryHive]::CurrentUser }
    $base = [Microsoft.Win32.RegistryKey]::OpenBaseKey($hive, $view)
    $parent = $base.OpenSubKey($root, $true)
    if (-not $parent) { throw 'Üst anahtar açılamadı.' }
    $parent.DeleteSubKey($key, $false)
    $parent.Close(); $base.Close()
    $results.Add([pscustomobject]@{ issue = $issue; ok = $true; message = ('Silindi. Yedek: ' + (Split-Path $backup -Leaf)) })
  } catch {
    $results.Add([pscustomobject]@{ issue = $issue; ok = $false; message = $_.Exception.Message })
  }
}
[pscustomobject]@{ results = @($results.ToArray()) } | ConvertTo-Json -Depth 5 -Compress
"#;

#[tauri::command]
fn registry_delete(issues: Vec<Value>) -> Result<Vec<Value>, String> {
    if issues.is_empty() { return Ok(Vec::new()); }
    let temp = std::env::temp_dir().join(format!("pars-reg-{}-{}.json", std::process::id(), now_seconds()));
    fs::write(&temp, serde_json::to_string(&issues).map_err(|error| error.to_string())?)
        .map_err(|error| error.to_string())?;
    let script = REGISTRY_DELETE_SCRIPT
        .replace("__TEMP__", &ps_literal(&temp.display().to_string()))
        .replace("__BACKUP__", &ps_literal(&registry_backup_path()));
    let result = run_powershell(&script);
    let _ = fs::remove_file(&temp);
    let text = result?;
    let value: Value = serde_json::from_str(&text).map_err(|error| format!("JSON ayrıştırılamadı: {error}"))?;
    match value.get("results") {
        Some(Value::Array(rows)) => Ok(rows.clone()),
        Some(row @ Value::Object(_)) => Ok(vec![row.clone()]),
        _ => Ok(Vec::new()),
    }
}

// ---------- Güvenlik duvarı yazma ----------

#[tauri::command]
fn firewall_set(id: String, enabled: bool) -> Result<String, String> {
    if id.trim().is_empty() || id.len() > 512 || id.contains(['\r', '\n']) {
        return Err("Kural kimliği geçersiz.".into());
    }
    let script = format!(
        "$ErrorActionPreference='Stop'\ntry {{\n  Set-NetFirewallRule -Name {name} -Enabled {state} -ErrorAction Stop\n  @{{ ok = $true; message = 'Kural güncellendi.' }} | ConvertTo-Json -Compress\n}} catch {{\n  @{{ ok = $false; message = ('Kural güncellenemedi: ' + $_.Exception.Message) }} | ConvertTo-Json -Compress\n}}",
        name = ps_literal(&id),
        state = if enabled { "True" } else { "False" },
    );
    let text = run_powershell(&script)?;
    let value: Value = serde_json::from_str(&text).map_err(|error| format!("JSON ayrıştırılamadı: {error}"))?;
    if value.get("ok").and_then(Value::as_bool) != Some(true) {
        return Err(value.get("message").and_then(Value::as_str).unwrap_or("Kural güncellenemedi.").to_string());
    }
    Ok(if enabled { "Kural etkinleştirildi.".into() } else { "Kural devre dışı bırakıldı.".into() })
}

#[tauri::command]
fn firewall_delete(id: String) -> Result<String, String> {
    if id.trim().is_empty() || id.len() > 512 || id.contains(['\r', '\n']) {
        return Err("Kural kimliği geçersiz.".into());
    }
    let folder = PathBuf::from(firewall_backup_path());
    fs::create_dir_all(&folder).map_err(|error| error.to_string())?;
    let safe: String = id.chars()
        .map(|c| if c.is_ascii_alphanumeric() || matches!(c, '_' | '.' | '-') { c } else { '_' })
        .take(80).collect();
    let safe = safe.trim_matches('_');
    let backup = folder.join(format!("{}-{}.json", if safe.is_empty() { "kural" } else { safe }, now_seconds()));
    let script = format!(r#"
$ErrorActionPreference = 'Stop'
try {{
  $rule = Get-NetFirewallRule -Name {name} -ErrorAction Stop
  $ports = @()
  $applications = @()
  try {{ $ports = @(Get-NetFirewallPortFilter -AssociatedNetFirewallRule $rule -ErrorAction Stop) }} catch {{ }}
  try {{ $applications = @(Get-NetFirewallApplicationFilter -AssociatedNetFirewallRule $rule -ErrorAction Stop) }} catch {{ }}
  $backupObject = [pscustomobject]@{{ rule = $rule; portFilters = @($ports); applicationFilters = @($applications); backedUpAt = [DateTime]::UtcNow.ToString('o') }}
  [System.IO.File]::WriteAllText({backup}, (ConvertTo-Json -InputObject $backupObject -Depth 10))
  if (-not [System.IO.File]::Exists({backup})) {{ throw 'Yedek dosyası doğrulanamadı.' }}
  Remove-NetFirewallRule -Name {name} -ErrorAction Stop
  @{{ ok = $true; message = 'Kural silindi.' }} | ConvertTo-Json -Compress
}} catch {{
  @{{ ok = $false; message = $_.Exception.Message }} | ConvertTo-Json -Compress
}}
"#, name = ps_literal(&id), backup = ps_literal(&backup.display().to_string()));
    let text = run_powershell(&script)?;
    let value: Value = serde_json::from_str(&text).map_err(|error| format!("JSON ayrıştırılamadı: {error}"))?;
    if value.get("ok").and_then(Value::as_bool) != Some(true) {
        return Err(format!("Kural silinemedi: {}", value.get("message").and_then(Value::as_str).unwrap_or("bilinmeyen hata")));
    }
    Ok(format!("Kural silindi. Yedek: {}", backup.file_name().map(|name| name.to_string_lossy().to_string()).unwrap_or_default()))
}

// ---------- Zamanlanmış görevler (yazma) ----------

#[tauri::command]
fn schedule_save(tasks: Vec<Value>) -> Result<Vec<Value>, String> {
    let path = app_data_dir().join("schedules.json");
    if let Some(dir) = path.parent() { fs::create_dir_all(dir).map_err(|error| error.to_string())?; }
    let temp = path.with_extension("json.tmp");
    fs::write(&temp, serde_json::to_string_pretty(&tasks).map_err(|error| error.to_string())?)
        .map_err(|error| error.to_string())?;
    fs::rename(&temp, &path).map_err(|error| error.to_string())?;
    Ok(tasks)
}

#[tauri::command]
fn schedule_run(app: tauri::AppHandle, task: Value) -> Result<Value, String> {
    let id = task.get("id").and_then(Value::as_str).unwrap_or("").to_string();
    let kind = task.get("kind").and_then(Value::as_str).unwrap_or("custom").to_string();
    let name = task.get("name").and_then(Value::as_str).unwrap_or(&id).to_string();
    let outcome: Result<String, String> = match kind.as_str() {
        "update-check" => {
            let found = updates_list("all".into());
            Ok(format!("{name} tamamlandı: {} güncelleme bulundu. Kurulum için onay gereklidir.", found.len()))
        }
        "package-backup" => package_export().map(|value| {
            value.get("message").and_then(Value::as_str).unwrap_or("Paket yedeği alındı.").to_string()
        }),
        _ => {
            let keys: &[&str] = match kind.as_str() {
                "daily-light" => &["user_temp", "internet_cache", "dns", "thumbnails"],
                "weekly-full" => &["user_temp", "windows_temp", "thumbnails", "error_reports", "internet_cache", "dns"],
                "monthly-deep" => &["user_temp", "windows_temp", "thumbnails", "windows_update", "error_reports", "internet_cache", "dns", "winget_cache"],
                _ => &["user_temp", "windows_temp", "thumbnails", "error_reports", "internet_cache", "dns"],
            };
            disk_clean(app.clone(), keys.iter().map(|key| key.to_string()).collect(), None)
                .map(|results| format!("{name} tamamlandı: {} temizlik hedefi işlendi.", results.len()))
        }
    };
    match outcome {
        Ok(message) => Ok(json!({ "taskId": id, "ran": true, "message": message })),
        Err(error) => Ok(json!({ "taskId": id, "ran": false, "message": format!("{name} çalıştırılamadı: {error}") })),
    }
}

// ---------- Profil uygulama ----------

#[tauri::command]
fn profile_apply(id: String, apply: bool) -> Result<Value, String> {
    let profiles = profile_list();
    let profile = profiles.into_iter()
        .find(|profile| profile.get("id").and_then(Value::as_str) == Some(id.as_str()))
        .ok_or("Bilinmeyen optimizasyon profili.")?;
    let title = profile.get("title").and_then(Value::as_str).unwrap_or(&id).to_string();
    let mut ids: Vec<String> = profile.get("tweakIds").and_then(Value::as_array)
        .map(|rows| rows.iter().filter_map(|row| row.as_str().map(String::from)).collect())
        .unwrap_or_default();
    if !apply { ids.reverse(); }
    let mut applied = Vec::new();
    let mut failed = Vec::new();
    let mut reboot = false;
    for tweak_id in ids {
        match tweaks_set(tweak_id.clone(), apply) {
            Ok(result) => {
                reboot = reboot || result.get("rebootRequired").and_then(Value::as_bool).unwrap_or(false);
                if result.get("ok").and_then(Value::as_bool) == Some(true) {
                    applied.push(tweak_id);
                } else {
                    failed.push(json!({
                        "id": tweak_id,
                        "message": result.get("message").and_then(Value::as_str).unwrap_or("Ayar uygulanamadı."),
                    }));
                }
            }
            Err(message) => failed.push(json!({ "id": tweak_id, "message": message })),
        }
    }
    let ok = failed.is_empty();
    Ok(json!({
        "id": id,
        "ok": ok,
        "applied": applied,
        "failed": failed,
        "backupPath": tweaks_backup_folder(),
        "rebootRequired": reboot,
        "message": if ok {
            format!("{title} profili {}: {} ayar.", if apply { "uygulandı" } else { "geri alındı" }, applied.len())
        } else {
            format!("{} ayar tamamlandı, {} ayar başarısız. Ayrıntıları inceleyin.", applied.len(), failed.len())
        },
    }))
}

// ---------- Gelişmiş başlangıç yazma ----------

/// Görev, servis veya AppInit/IFEO girdisini önce yedekleyerek açar/kapatır.
#[tauri::command]
fn autorun_set(item: Value, enabled: bool) -> Result<Value, String> {
    let category = item.get("category").and_then(Value::as_str).unwrap_or("");
    let name = item.get("name").and_then(Value::as_str).unwrap_or("");
    let id = item.get("id").and_then(Value::as_str).unwrap_or("");
    let state = item.get("state").and_then(Value::as_str).unwrap_or("");
    if name.is_empty() || id.is_empty() {
        return Err("Başlangıç girdisi eksik.".into());
    }
    let folder = app_data_dir().join("autoruns_backups");
    fs::create_dir_all(&folder).map_err(|error| error.to_string())?;
    let safe: String = id.chars().map(|c| if c.is_ascii_alphanumeric() || matches!(c, '_' | '.' | '-') { c } else { '_' }).take(100).collect();
    let extension = if category == "task" || category == "service" { "json" } else { "reg" };
    let backup = folder.join(format!("{safe}_{}.{extension}", now_seconds()));

    if category == "task" || category == "service" {
        fs::write(&backup, serde_json::to_string_pretty(&item).map_err(|error| error.to_string())?)
            .map_err(|error| error.to_string())?;
        let script = if category == "task" {
            let action = if enabled { "Enable-ScheduledTask" } else { "Disable-ScheduledTask" };
            let location = item.get("location").and_then(Value::as_str).unwrap_or("\\");
            format!(
                "$ErrorActionPreference = 'Stop'\n{action} -TaskName {name} -TaskPath {location} | Out-Null\n'AUTORUN_OK'",
                name = ps_literal(name), location = ps_literal(location),
            )
        } else {
            let mode = if enabled {
                if ["Automatic", "Manual", "AutomaticDelayedStart"].contains(&state) { state } else { "Automatic" }
            } else { "Disabled" };
            format!(
                "$ErrorActionPreference = 'Stop'\nSet-Service -Name {name} -StartupType {mode} -ErrorAction Stop\n'SERVICE_MODE=' + (Get-Service -Name {name}).StartType",
                name = ps_literal(name),
            )
        };
        let text = run_powershell(&script)?;
        let ok = text.contains("AUTORUN_OK") || text.contains("SERVICE_MODE=");
        return Ok(json!({
            "ok": ok,
            "enabled": enabled,
            "backupPath": backup.display().to_string(),
            "message": if ok { if enabled { "Etkinleştirildi." } else { "Devre dışı bırakıldı." } } else { "Komut başarısız." },
        }));
    }
    if category == "winlogon" || category == "wmi" {
        return Ok(json!({
            "ok": false,
            "enabled": item.get("enabled").and_then(Value::as_bool).unwrap_or(false),
            "backupPath": "",
            "message": "Bu girdi sistem açılışı için kritik olduğundan otomatik değiştirilmez. İnceleyip elle müdahale edin.",
        }));
    }
    let (key, reg_value) = if category == "appinit" {
        ("HKLM\\SOFTWARE\\Microsoft\\Windows NT\\CurrentVersion\\Windows".to_string(), "AppInit_DLLs")
    } else if category == "ifeo" {
        (format!("HKLM\\SOFTWARE\\Microsoft\\Windows NT\\CurrentVersion\\Image File Execution Options\\{name}"), "Debugger")
    } else {
        return Err("Bu girdi türü desteklenmiyor.".into());
    };
    if key.contains('\'') { return Err("Geçersiz kayıt yolu.".into()); }
    let value = if enabled { state } else { "" };
    let script = format!(
        "$ErrorActionPreference = 'Stop'\n& reg.exe export {key} {backup} /y | Out-Null\nif (-not (Test-Path -LiteralPath {backup})) {{ throw 'Yedek alınamadı; değişiklik yapılmadı.' }}\nSet-ItemProperty -Path {path} -Name {name} -Value {value} -Type String -ErrorAction Stop\n'REGISTRY_OK'",
        key = ps_literal(&key),
        backup = ps_literal(&backup.display().to_string()),
        path = ps_literal(&format!("Registry::HKEY_LOCAL_MACHINE\\{}", key.trim_start_matches("HKLM\\"))),
        name = ps_literal(reg_value),
        value = ps_literal(value),
    );
    let text = run_powershell(&script)?;
    let ok = text.contains("REGISTRY_OK");
    if !ok {
        let _ = fs::remove_file(&backup);
        return Ok(json!({ "ok": false, "enabled": item.get("enabled").and_then(Value::as_bool).unwrap_or(false), "backupPath": "", "message": text.chars().take(300).collect::<String>() }));
    }
    Ok(json!({
        "ok": true, "enabled": enabled, "backupPath": backup.display().to_string(),
        "message": if enabled { "Özgün değer geri yazıldı." } else { "Değer boşaltıldı; kayıt yedeği alındı." },
    }))
}

// ---------- Sağ tık menüsü ve kabuk eklentileri ----------

fn restart_explorer() -> bool {
    let kill = Command::new("cmd").args(["/c", "taskkill /f /im explorer.exe"]).output();
    let not_running = kill.as_ref().map(|output| {
        let text = format!("{}{}", String::from_utf8_lossy(&output.stdout), String::from_utf8_lossy(&output.stderr)).to_lowercase();
        text.contains("not found") || text.contains("bulunamadı") || text.contains("no process")
    }).unwrap_or(false);
    let start = Command::new("cmd").args(["/c", "start \"\" explorer.exe"]).output();
    start.map(|output| output.status.success()).unwrap_or(false)
        || kill.map(|output| output.status.success()).unwrap_or(false) && not_running
}

#[tauri::command]
fn context_menu_set(style: String) -> Result<Value, String> {
    if style != "windows10" && style != "windows11" {
        return Err("Geçersiz menü stili.".into());
    }
    let output = if style == "windows10" {
        Command::new("reg.exe").args(["add", "HKCU\\Software\\Classes\\CLSID\\{86ca1aa0-34aa-4e8b-a509-50c905bae2a2}\\InprocServer32", "/f", "/ve"]).output()
    } else {
        Command::new("reg.exe").args(["delete", "HKCU\\Software\\Classes\\CLSID\\{86ca1aa0-34aa-4e8b-a509-50c905bae2a2}", "/f"]).output()
    }.map_err(|error| error.to_string())?;
    let combined = format!("{}{}", String::from_utf8_lossy(&output.stdout), String::from_utf8_lossy(&output.stderr)).to_lowercase();
    let already_absent = style == "windows11" && (combined.contains("unable to find") || combined.contains("belirtilen kayıt defteri anahtarı"));
    if !output.status.success() && !already_absent {
        return Ok(json!({
            "style": style, "ok": false, "explorerRestarted": false,
            "message": combined.trim().chars().take(300).collect::<String>(),
        }));
    }
    let explorer_restarted = restart_explorer();
    let current = context_menu_status();
    let current_style = current.get("style").and_then(Value::as_str).unwrap_or("windows11").to_string();
    let ok = current_style == style;
    let label = if style == "windows10" { "Windows 10" } else { "Windows 11" };
    Ok(json!({
        "style": current_style,
        "ok": ok,
        "explorerRestarted": explorer_restarted,
        "message": if ok {
            if explorer_restarted { format!("{label} sağ tık menüsü etkin. Windows Gezgini yeniden başlatıldı.") }
            else { format!("{label} sağ tık menüsü etkin. Windows Gezgini yeniden başlatılamadı; oturumu kapatıp açın.") }
        } else { "Kayıt defteri değişikliği doğrulanamadı.".to_string() },
    }))
}

#[tauri::command]
fn shell_extension_set(id: String, enabled: bool) -> Result<Value, String> {
    let items = shell_ext_list()?;
    let item = items.as_array().and_then(|rows| rows.iter().find(|row| row.get("id").and_then(Value::as_str) == Some(id.as_str())))
        .cloned().ok_or("Kabuk eklentisi bulunamadı.")?;
    let get = |key: &str| item.get(key).and_then(Value::as_str).unwrap_or("").to_string();
    let strategy = get("strategy");
    if strategy == "unsupported" {
        return Ok(json!({ "ok": false, "enabled": item.get("enabled").and_then(Value::as_bool).unwrap_or(false), "backupPath": "", "explorerRestarted": false, "message": "Bu eklenti güvenli biçimde değiştirilemiyor." }));
    }
    let folder = if get("kind") == "shellex" { "shellex\\ContextMenuHandlers" } else { "shell" };
    let backup_folder = local_app_data().join("ParsSistemYoneticisi").join("registry_backups");
    fs::create_dir_all(&backup_folder).map_err(|error| error.to_string())?;
    let backup = backup_folder.join(format!("shellext_{}_{}.reg", id.replace(|c: char| !c.is_ascii_alphanumeric() && c != '.' && c != '_' && c != '-', "_"), now_seconds()));
    let script = format!(r#"
$ErrorActionPreference = 'Stop'
$id = {id}
$enabled = {enabled}
$clsid = {clsid}
$strategy = {strategy}
$root = {root}
$folder = {folder}
$name = {name}
$location = {location}
$backupPath = {backup}
$allowed = @('*', 'Directory', 'Directory\Background', 'Folder', 'Drive')
if ($allowed -notcontains $root) {{ throw 'Geçersiz kök.' }}
if ($name -notmatch '^[A-Za-z0-9 _.,+(){{}}*-]{{1,120}}$') {{ throw 'Geçersiz girdi adı.' }}
$identity = [Security.Principal.WindowsIdentity]::GetCurrent()
$principal = New-Object Security.Principal.WindowsPrincipal($identity)
$isAdmin = $principal.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)
$useUserKey = ($location -eq 'HKCU' -or -not $isAdmin)
if ($strategy -eq 'blocked' -or $useUserKey) {{ $targetBase = 'HKCU:\Software\Classes' }} else {{ $targetBase = 'HKLM:\SOFTWARE\Classes' }}
if ($strategy -eq 'blocked') {{
  $backupTarget = 'HKCU\Software\Microsoft\Windows\CurrentVersion\Shell Extensions'
}} else {{
  $relative = $root + '\' + $folder + '\' + $name
  $regBase = if ($targetBase.StartsWith('HKCU')) {{ 'HKCU\Software\Classes' }} else {{ 'HKLM\SOFTWARE\Classes' }}
  $backupTarget = $regBase + '\' + $relative
  if (-not (Test-Path -LiteralPath ($targetBase + '\' + $relative))) {{ $backupTarget = $regBase + '\' + $root + '\' + $folder }}
}}
& reg.exe export $backupTarget $backupPath /y | Out-Null
if ($LASTEXITCODE -ne 0 -or -not (Test-Path -LiteralPath $backupPath)) {{ throw 'Yedek alınamadı; kayıt defteri değiştirilmedi.' }}
if ($strategy -eq 'blocked') {{
  $blocked = 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Shell Extensions\Blocked'
  if (-not (Test-Path -LiteralPath $blocked)) {{ New-Item -Path $blocked -Force | Out-Null }}
  if ($enabled) {{ Remove-ItemProperty -LiteralPath $blocked -Name $clsid -ErrorAction SilentlyContinue }}
  else {{ New-ItemProperty -LiteralPath $blocked -Name $clsid -Value '1' -PropertyType String -Force | Out-Null }}
  $names = @((Get-Item -LiteralPath $blocked).GetValueNames())
  $nowEnabled = -not ($names -contains $clsid)
}} else {{
  $targetKey = $regBase + '\' + $relative
  if ($enabled) {{
    & reg.exe delete $targetKey /v ProgrammaticAccessOnly /f | Out-Null
    if ($LASTEXITCODE -ne 0 -and $LASTEXITCODE -ne 1) {{ throw 'ProgrammaticAccessOnly kaldırılamadı.' }}
  }} else {{
    & reg.exe add $targetKey /v ProgrammaticAccessOnly /t REG_SZ /d 1 /f | Out-Null
    if ($LASTEXITCODE -ne 0) {{ throw 'ProgrammaticAccessOnly yazılamadı.' }}
  }}
  & reg.exe query $targetKey /v ProgrammaticAccessOnly | Out-Null
  $nowEnabled = ($LASTEXITCODE -ne 0)
}}
[pscustomobject]@{{ ok = ($nowEnabled -eq $enabled); enabled = $nowEnabled; backupPath = $backupPath }} | ConvertTo-Json -Compress
"#,
        id = ps_literal(&id), enabled = if enabled { "$true" } else { "$false" },
        clsid = ps_literal(&get("clsid")), strategy = ps_literal(&strategy), root = ps_literal(&get("root")),
        folder = ps_literal(folder), name = ps_literal(&get("name")), location = ps_literal(&get("location")),
        backup = ps_literal(&backup.display().to_string()),
    );
    let text = run_powershell(&script)?;
    let value: Value = serde_json::from_str(&text).map_err(|error| format!("JSON ayrıştırılamadı: {error}"))?;
    let explorer_restarted = restart_explorer();
    let after = shell_ext_list().ok().and_then(|rows| rows.as_array().and_then(|rows| rows.iter().find(|row| row.get("id").and_then(Value::as_str) == Some(id.as_str())).cloned()));
    let after_enabled = after.as_ref().and_then(|row| row.get("enabled")).and_then(Value::as_bool).unwrap_or(!enabled);
    Ok(json!({
        "ok": value.get("ok").and_then(Value::as_bool).unwrap_or(false) && after_enabled == enabled,
        "enabled": after_enabled,
        "backupPath": value.get("backupPath").and_then(Value::as_str).unwrap_or(""),
        "explorerRestarted": explorer_restarted,
        "message": if after_enabled == enabled {
            if enabled { "Sağ tık eklentisi yeniden açıldı." } else { "Sağ tık eklentisi kapatıldı; Gezgin menüsünde görünmez." }
        } else { "Değişiklik doğrulanamadı; yedek dosyasını içe aktararak geri alabilirsiniz." },
    }))
}

// ---------- Yönetilen ilke dosyaları ----------

struct ManagedPolicyFix {
    id: &'static str,
    title: &'static str,
    description: &'static str,
    warning: &'static str,
    file_name: &'static str,
    keys: &'static [&'static str],
}

const MANAGED_POLICY_FIXES: &[ManagedPolicyFix] = &[
    ManagedPolicyFix {
        id: "windows",
        title: "Windows yönetim bildirimi",
        description: "Windows ayarlarındaki \"Kuruluşunuz tarafından yönetiliyor\" uyarısına yol açan ilke (policy) anahtarlarını kaldırır.",
        warning: "Kurumsal bir cihazda bu ilkeler yönetici tarafından konulmuş olabilir. Uygulama öncesi tüm anahtarların .reg yedeği alınır; yedek başarısız olursa hiçbir değişiklik yapılmaz.",
        file_name: "windows-managed-by-organization.reg",
        keys: &[
            "HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Policies\\Explorer",
            "HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Policies\\System",
            "HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Group Policy Objects",
            "HKCU\\Software\\Policies\\Microsoft\\Windows\\Control Panel\\Desktop",
            "HKCU\\Software\\Policies\\Microsoft\\Windows\\Explorer",
            "HKCU\\Software\\Policies\\Microsoft\\Windows\\System",
            "HKCU\\Software\\Policies\\Microsoft\\Windows\\Personalization",
            "HKLM\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\Policies\\Explorer",
            "HKLM\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\Policies\\System",
            "HKLM\\SOFTWARE\\Policies\\Microsoft\\Windows\\Control Panel\\Desktop",
            "HKLM\\SOFTWARE\\Policies\\Microsoft\\Windows\\Explorer",
            "HKLM\\SOFTWARE\\Policies\\Microsoft\\Windows\\System",
            "HKLM\\SOFTWARE\\Policies\\Microsoft\\Windows\\Personalization",
            "HKLM\\SOFTWARE\\Policies\\Microsoft\\Windows\\WindowsUpdate",
            "HKLM\\SOFTWARE\\Policies\\Microsoft\\Windows Defender",
            "HKCU\\Software\\Policies\\Microsoft\\Windows Defender",
        ],
    },
    ManagedPolicyFix {
        id: "browsers",
        title: "Tarayıcı yönetim bildirimi",
        description: "Chrome, Edge, Firefox, Brave, Opera, Vivaldi ve Yandex için \"Kuruluşunuz tarafından yönetiliyor\" uyarısına yol açan ilke anahtarlarını kaldırır.",
        warning: "Uyguladıktan sonra açık tarayıcıları kapatıp yeniden açın. Kurumsal ilkeler yeniden gelebilir; yedek dosyaları ile geri alınabilir.",
        file_name: "browsers-managed-by-organization.reg",
        keys: &[
            "HKCU\\SOFTWARE\\Policies\\Google\\Chrome",
            "HKLM\\SOFTWARE\\Policies\\Google\\Chrome",
            "HKCU\\SOFTWARE\\Policies\\Google\\Chromium",
            "HKLM\\SOFTWARE\\Policies\\Google\\Chromium",
            "HKCU\\SOFTWARE\\Policies\\Microsoft\\Edge",
            "HKLM\\SOFTWARE\\Policies\\Microsoft\\Edge",
            "HKCU\\SOFTWARE\\Policies\\Mozilla\\Firefox",
            "HKLM\\SOFTWARE\\Policies\\Mozilla\\Firefox",
            "HKCU\\SOFTWARE\\Policies\\BraveSoftware\\Brave",
            "HKLM\\SOFTWARE\\Policies\\BraveSoftware\\Brave",
            "HKCU\\SOFTWARE\\Policies\\Opera Software",
            "HKLM\\SOFTWARE\\Policies\\Opera Software",
            "HKCU\\SOFTWARE\\Policies\\Vivaldi",
            "HKLM\\SOFTWARE\\Policies\\Vivaldi",
            "HKCU\\SOFTWARE\\Policies\\Yandex",
            "HKLM\\SOFTWARE\\Policies\\Yandex",
        ],
    },
];

fn managed_policy(id: &str) -> Result<&'static ManagedPolicyFix, String> {
    MANAGED_POLICY_FIXES.iter().find(|fix| fix.id == id).ok_or_else(|| "Bilinmeyen .reg dosyası.".to_string())
}

fn managed_reg_content(fix: &ManagedPolicyFix) -> String {
    let mut lines = vec![
        "Windows Registry Editor Version 5.00".to_string(),
        String::new(),
        format!("; {}", fix.title),
        format!("; {}", fix.description),
        "; Uygulama oncesi .reg yedegi alinir; yedek basarisiz olursa degisiklik yapilmaz.".to_string(),
        String::new(),
    ];
    for key in fix.keys {
        lines.push(format!("[-{key}]"));
        lines.push(String::new());
    }
    format!("{}\r\n", lines.join("\r\n"))
}

fn managed_existing_keys(keys: &[&str]) -> Vec<Value> {
    let list = keys.iter().map(|key| ps_literal(key)).collect::<Vec<_>>().join(", ");
    let script = format!(r#"
$ErrorActionPreference = 'SilentlyContinue'
$keys = @({list})
$roots = @{{ 'HKCU' = [Microsoft.Win32.RegistryHive]::CurrentUser; 'HKLM' = [Microsoft.Win32.RegistryHive]::LocalMachine }}
$views = @(@{{ name = '64'; value = [Microsoft.Win32.RegistryView]::Registry64 }}, @{{ name = '32'; value = [Microsoft.Win32.RegistryView]::Registry32 }})
$found = New-Object System.Collections.Generic.List[object]
foreach ($entry in $keys) {{
  $parts = $entry -split '\\', 2
  if ($parts.Count -ne 2) {{ continue }}
  $hiveName = $parts[0]; $subKey = $parts[1]
  if (-not $roots.ContainsKey($hiveName)) {{ continue }}
  foreach ($view in $views) {{
    try {{
      $base = [Microsoft.Win32.RegistryKey]::OpenBaseKey($roots[$hiveName], $view.value)
      $key = $base.OpenSubKey($subKey)
      if ($null -ne $key) {{ $found.Add([pscustomobject]@{{ key = $entry; view = $view.name }}); $key.Close() }}
      $base.Close()
    }} catch {{ }}
  }}
}}
@{{ keys = @($found.ToArray()) }} | ConvertTo-Json -Depth 3 -Compress
"#);
    let text = match run_powershell(&script) { Ok(text) => text, Err(_) => return Vec::new() };
    let Ok(value) = serde_json::from_str::<Value>(&text) else { return Vec::new() };
    match value.get("keys") {
        Some(Value::Array(rows)) => rows.clone(),
        Some(row @ Value::Object(_)) => vec![row.clone()],
        _ => Vec::new(),
    }
}

#[tauri::command]
fn managed_policy_files() -> Vec<Value> {
    MANAGED_POLICY_FIXES.iter().map(|fix| json!({
        "id": fix.id, "title": fix.title, "description": fix.description, "warning": fix.warning,
        "fileName": fix.file_name, "keys": fix.keys, "content": managed_reg_content(fix), "bundled": false,
    })).collect()
}

#[tauri::command]
fn managed_policy_save(id: String) -> Result<Value, String> {
    let fix = managed_policy(&id)?;
    let documents = std::env::var("USERPROFILE").map(|home| PathBuf::from(home).join("Documents"))
        .unwrap_or_else(|_| app_data_dir());
    fs::create_dir_all(&documents).map_err(|error| error.to_string())?;
    let target = documents.join(fix.file_name);
    fs::write(&target, managed_reg_content(fix)).map_err(|error| format!("Dosya kaydedilemedi: {error}"))?;
    Ok(json!({ "ok": true, "message": format!("Dosya kaydedildi: {}", target.display()), "path": target.display().to_string() }))
}

#[tauri::command]
fn managed_policy_apply(id: String) -> Result<Value, String> {
    let fix = managed_policy(&id)?;
    let folder = PathBuf::from(registry_backup_path());
    fs::create_dir_all(&folder).map_err(|error| error.to_string())?;
    let targets = managed_existing_keys(fix.keys);
    if targets.is_empty() {
        return Ok(json!({
            "ok": true, "applied": false, "backupFolder": folder.display().to_string(), "backups": 0,
            "message": "Bu dosyadaki ilke anahtarları zaten yok; değişiklik gerekmedi.",
        }));
    }
    for target in &targets {
        let key = target.get("key").and_then(Value::as_str).unwrap_or("");
        let view = target.get("view").and_then(Value::as_str).unwrap_or("64");
        let full = key.replacen("HKCU\\", "HKEY_CURRENT_USER\\", 1).replacen("HKLM\\", "HKEY_LOCAL_MACHINE\\", 1);
        let safe: String = key.chars().map(|c| if c.is_ascii_alphanumeric() || matches!(c, '_' | '.' | '-') { c } else { '_' }).take(90).collect();
        let backup = folder.join(format!("managed_{id}_{view}_{safe}_{}.reg", now_seconds()));
        let output = Command::new("reg.exe")
            .args(["export", &full, &backup.display().to_string(), "/y"])
            .arg(if view == "32" { "/reg:32" } else { "/reg:64" })
            .output().map_err(|error| error.to_string())?;
        if !output.status.success() || !backup.exists() || fs::metadata(&backup).map(|meta| meta.len() == 0).unwrap_or(true) {
            return Ok(json!({
                "ok": false, "applied": false, "backupFolder": folder.display().to_string(), "backups": 0,
                "message": "Yedek alınamadı; hiçbir ilke anahtarı silinmedi. Yedek klasörünü kontrol edin.",
            }));
        }
    }
    let reg_file = std::env::temp_dir().join(format!("pars-managed-{id}-{}.reg", now_seconds()));
    fs::write(&reg_file, managed_reg_content(fix)).map_err(|error| error.to_string())?;
    let mut errors = Vec::new();
    for view in ["64", "32"] {
        let output = Command::new("reg.exe")
            .args(["import", &reg_file.display().to_string()])
            .arg(if view == "32" { "/reg:32" } else { "/reg:64" })
            .output().map_err(|error| error.to_string())?;
        if !output.status.success() {
            let detail = format!("{}{}", String::from_utf8_lossy(&output.stdout), String::from_utf8_lossy(&output.stderr));
            errors.push(format!("{view}-bit: {}", detail.trim()));
        }
    }
    let _ = fs::remove_file(&reg_file);
    let remaining = managed_existing_keys(fix.keys);
    if !remaining.is_empty() {
        return Ok(json!({
            "ok": false, "applied": true, "backupFolder": folder.display().to_string(), "backups": targets.len(),
            "message": format!("Bazı ilke anahtarları hâlâ mevcut ({}). {}", remaining.len(), errors.join(" ").chars().take(200).collect::<String>()),
        }));
    }
    Ok(json!({
        "ok": true, "applied": true, "backupFolder": folder.display().to_string(), "backups": targets.len(),
        "message": format!("İlke anahtarları kaldırıldı. {} anahtarın yedeği alındı.", targets.len()),
    }))
}

// ---------- Kurulum kuyrukları ve kaldırma ----------

fn cancelled_requests() -> &'static Mutex<std::collections::HashSet<String>> {
    static CANCELLED: std::sync::OnceLock<Mutex<std::collections::HashSet<String>>> = std::sync::OnceLock::new();
    CANCELLED.get_or_init(|| Mutex::new(std::collections::HashSet::new()))
}

fn is_cancelled(request_id: &Option<String>) -> bool {
    request_id.as_ref()
        .map(|id| cancelled_requests().lock().map(|set| set.contains(id)).unwrap_or(false))
        .unwrap_or(false)
}

fn run_winget(args: &[&str]) -> Result<i32, String> {
    let output = Command::new("winget").args(args).output()
        .map_err(|error| format!("winget.exe bulunamadı: {error}"))?;
    Ok(output.status.code().unwrap_or(1))
}

fn package_ident(pkg: &Value) -> Result<String, String> {
    validate_package_ident(pkg.get("ident").and_then(Value::as_str).unwrap_or(""))
}

fn reboot_code(code: i32) -> bool {
    matches!(code, 3010 | 1641) || matches!(code as u32, 0x8A15_0109 | 0x8A15_010B)
}

fn record_pending_restart(name: &str, ident: &str, source: &str, operation: &str, code: i32) {
    if !reboot_code(code) { return; }
    let path = app_data_dir().join("pending-restarts.json");
    let boot = current_boot_ms();
    let mut rules: Vec<Value> = fs::read_to_string(&path).ok()
        .and_then(|text| serde_json::from_str::<Value>(&text).ok())
        .and_then(|value| value.get("rules").and_then(Value::as_array).cloned())
        .unwrap_or_default();
    rules.retain(|rule| !(rule.get("ident").and_then(Value::as_str) == Some(ident)
        && rule.get("source").and_then(Value::as_str) == Some(source)
        && rule.get("operation").and_then(Value::as_str) == Some(operation)));
    let stamp = run_powershell("Get-Date -Format o").unwrap_or_default();
    rules.push(json!({
        "name": name.chars().take(512).collect::<String>(),
        "ident": ident.chars().take(256).collect::<String>(),
        "source": source, "operation": operation, "code": code,
        "recordedAt": stamp.trim(),
    }));
    let _ = fs::create_dir_all(app_data_dir());
    let _ = fs::write(&path, json!({ "version": 1, "bootTime": boot, "rules": rules }).to_string());
}

#[tauri::command]
fn winget_install(ident: String, silent: bool) -> Result<i32, String> {
    let ident = validate_package_ident(&ident)?;
    let mut args = vec!["install", "--id", &ident, "--exact", "--accept-source-agreements", "--accept-package-agreements", "--disable-interactivity", "--nowarn"];
    if silent { args.push("--silent"); }
    run_winget(&args)
}

#[tauri::command]
fn winget_upgrade(pkg: Value, silent: bool) -> Result<i32, String> {
    let ident = package_ident(&pkg)?;
    let mut args = vec!["upgrade", "--id", &ident, "--exact", "--accept-source-agreements", "--accept-package-agreements", "--disable-interactivity", "--nowarn"];
    if silent { args.push("--silent"); }
    run_winget(&args)
}

#[tauri::command]
fn winget_upgrade_all(silent: bool) -> Result<i32, String> {
    let mut args = vec!["upgrade", "--all", "--accept-source-agreements", "--accept-package-agreements", "--disable-interactivity", "--nowarn"];
    if silent { args.push("--silent"); }
    run_winget(&args)
}

#[tauri::command]
fn winget_uninstall(pkg: Value, silent: bool) -> Result<i32, String> {
    let ident = package_ident(&pkg)?;
    let mut args = vec!["uninstall", "--id", &ident, "--exact", "--accept-source-agreements", "--disable-interactivity", "--nowarn"];
    if silent { args.push("--silent"); }
    run_winget(&args)
}

#[tauri::command]
fn winget_download(ident: String) -> Result<Value, String> {
    let ident = validate_package_ident(&ident)?;
    let downloads = std::env::var("USERPROFILE").map(|home| PathBuf::from(home).join("Downloads"))
        .unwrap_or_else(|_| std::env::temp_dir());
    let code = run_winget(&["download", "--id", &ident, "--exact", "--accept-source-agreements", "--accept-package-agreements", "--disable-interactivity", "--nowarn", "--download-directory", &downloads.display().to_string()])?;
    Ok(if code == 0 {
        json!({ "ok": true, "message": format!("İndirme tamamlandı: {}", downloads.display()), "path": downloads.display().to_string() })
    } else {
        json!({ "ok": false, "message": "winget download bu sürümde desteklenmiyor olabilir; kurulum sekmesinden yükleyin." })
    })
}

/// Kurulu uygulamayı önce üreticinin kaldırıcısıyla, olmazsa winget ile kaldırır.
#[tauri::command]
fn uninstall_app(app: Value) -> Result<Value, String> {
    let name = app.get("name").and_then(Value::as_str).unwrap_or("").trim().to_string();
    let ident = app.get("ident").and_then(Value::as_str).unwrap_or("").trim().to_string();
    let location = app.get("installLocation").and_then(Value::as_str).unwrap_or("").trim().to_string();
    let installed = apps_installed().unwrap_or_else(|_| json!([]));
    let entry = installed.as_array().and_then(|rows| rows.iter().find(|row| {
        let row_ident = row.get("ident").and_then(Value::as_str).unwrap_or("");
        let row_name = row.get("name").and_then(Value::as_str).unwrap_or("");
        (!ident.is_empty() && row_ident.eq_ignore_ascii_case(&ident))
            || (ident.is_empty() && !name.is_empty() && row_name.eq_ignore_ascii_case(&name))
    })).cloned();
    if let Some(entry) = entry {
        let quiet = entry.get("quietUninstallString").and_then(Value::as_str).unwrap_or("").trim().to_string();
        let normal = entry.get("uninstallString").and_then(Value::as_str).unwrap_or("").trim().to_string();
        let (command, used_quiet) = if !quiet.is_empty() { (quiet, true) } else { (normal, false) };
        if !command.is_empty() && command.len() <= 4000 && !command.contains(['\r', '\n']) {
            let status = Command::new("cmd.exe").args(["/d", "/s", "/c", &command]).status()
                .map_err(|error| error.to_string())?;
            let code = status.code().unwrap_or(-1);
            return Ok(json!({
                "ok": status.success(), "code": code, "usedQuiet": used_quiet, "method": "uninstaller",
                "message": if status.success() { "Kaldırıcı çalıştırıldı.".to_string() } else { format!("Kaldırıcı {code} koduyla sonlandı.") },
            }));
        }
        if !location.is_empty() && !is_system_folder(&canonical_path(&location)) {
            // Kaldırıcı komutu yoksa yalnızca raporla; dosya silme bu kanalın işi değil.
        }
    }
    let Ok(ident) = validate_package_ident(&ident) else {
        return Ok(json!({ "ok": false, "code": -1, "usedQuiet": false, "method": "none", "message": "Kaldırma yöntemi bulunamadı." }));
    };
    let code = run_winget(&["uninstall", "--id", &ident, "--exact", "--accept-source-agreements", "--disable-interactivity", "--nowarn", "--silent"])?;
    Ok(json!({
        "ok": code == 0, "code": code, "usedQuiet": true, "method": "winget",
        "message": if code == 0 { "winget ile kaldırıldı.".to_string() } else { format!("winget {code} koduyla sonlandı.") },
    }))
}

fn install_one(item: &Value, silent: bool, operation: &str) -> Value {
    let name = item.get("name").and_then(Value::as_str).unwrap_or("").to_string();
    let ident = item.get("ident").and_then(Value::as_str).unwrap_or("").to_string();
    let source = item.get("source").and_then(Value::as_str).unwrap_or("winget").to_string();
    if source != "winget" {
        return json!({ "name": name, "ident": ident, "source": source, "ok": false, "code": -1,
            "message": "POC'ta yalnızca winget kurulum kuyruğu taşındı." });
    }
    let code = match validate_package_ident(&ident) {
        Ok(valid) => {
            let mut args = vec![operation, "--id", valid.as_str(), "--exact", "--accept-source-agreements", "--accept-package-agreements", "--disable-interactivity", "--nowarn"];
            if silent { args.push("--silent"); }
            run_winget(&args).unwrap_or(-1)
        }
        Err(_) => -1,
    };
    record_pending_restart(&name, &ident, &source, if operation == "upgrade" { "update" } else { "install" }, code);
    json!({
        "name": name, "ident": ident, "source": source, "ok": code == 0, "code": code,
        "message": if code == 0 { "Tamamlandı.".to_string() } else { format!("Kurulum {code} koduyla sonlandı.") },
    })
}

fn queue_with_progress(
    app: &tauri::AppHandle,
    items: Vec<Value>,
    silent: bool,
    request_id: Option<String>,
    operation: &str,
    event: &str,
) -> Vec<Value> {
    let request = request_id.clone().unwrap_or_default();
    let total = items.len();
    let mut results = Vec::new();
    for (index, item) in items.iter().enumerate() {
        if is_cancelled(&request_id) { break; }
        let name = item.get("name").and_then(Value::as_str).unwrap_or("").to_string();
        let source = item.get("source").and_then(Value::as_str).unwrap_or("winget").to_string();
        emit_log(app, "kurulum", &format!("Başlatılıyor: {name}"));
        let _ = app.emit(event, json!({
            "requestId": request, "index": index, "total": total, "name": name, "source": source,
            "percent": 0, "speed": "", "line": format!("Başlatılıyor: {name}"), "phase": "start",
        }));
        let result = install_one(item, silent, operation);
        let ok = result.get("ok").and_then(Value::as_bool).unwrap_or(false);
        let message = result.get("message").and_then(Value::as_str).unwrap_or("").to_string();
        emit_log(app, "kurulum", &format!("{name}: {message}"));
        let _ = app.emit(event, json!({
            "requestId": request, "index": index, "total": total, "name": name, "source": source,
            "percent": 100, "speed": "", "line": message, "phase": "done", "ok": ok,
        }));
        results.push(result);
    }
    results
}

#[tauri::command]
fn install_queue(app: tauri::AppHandle, items: Vec<Value>, silent: bool, request_id: Option<String>) -> Vec<Value> {
    queue_with_progress(&app, items, silent, request_id, "install", "install-progress")
}

#[tauri::command]
fn update_queue(app: tauri::AppHandle, items: Vec<Value>, silent: bool, request_id: Option<String>) -> Vec<Value> {
    let ignored: Vec<String> = ignored_updates_list().iter()
        .map(|rule| rule.get("ident").and_then(Value::as_str).unwrap_or("").to_lowercase())
        .filter(|ident| !ident.is_empty()).collect();
    let filtered: Vec<Value> = items.into_iter().filter(|item| {
        let ident = item.get("ident").and_then(Value::as_str).unwrap_or("").to_lowercase();
        !ignored.contains(&ident)
    }).collect();
    queue_with_progress(&app, filtered, silent, request_id, "upgrade", "update-queue-progress")
}

#[tauri::command]
fn install_cancel(request_id: String) {
    if let Ok(mut set) = cancelled_requests().lock() { set.insert(request_id); }
}

/// Birden çok uygulamanın artıklarını sırayla tarar; iptal isteği araya girerse durur.
#[tauri::command]
fn scan_leftovers_batch(targets: Vec<Value>, request_id: Option<String>) -> Vec<Value> {
    let mut results = Vec::new();
    for target in targets {
        if is_cancelled(&request_id) { break; }
        let name = target.get("name").and_then(Value::as_str).unwrap_or("");
        let ident = target.get("ident").and_then(Value::as_str).unwrap_or("");
        match apps_leftovers(name.to_string(), ident.to_string()) {
            Ok(mut rows) => results.append(&mut rows),
            Err(error) => results.push(json!({ "name": name, "ident": ident, "error": error })),
        }
    }
    results
}

#[tauri::command]
fn cancel_leftovers(request_id: String) {
    install_cancel(request_id);
}

#[tauri::command]
fn update_queue_cancel(request_id: String) {
    install_cancel(request_id);
}

#[tauri::command]
fn package_import(file_path: String, idents: Vec<String>) -> Result<Value, String> {
    let file = canonical_path(&file_path);
    let allowed = is_inside_path(&file, &PathBuf::from(package_backup_folder()));
    if !allowed || !file.is_file() {
        return Err("Yalnızca paket yedek klasöründeki dosyalar içe aktarılabilir.".into());
    }
    let entries = read_winget_export(&file)?;
    let wanted: std::collections::HashSet<String> = idents.into_iter().map(|ident| ident.to_lowercase()).collect();
    let mut lines = Vec::new();
    let mut ok_count = 0usize;
    let mut total = 0usize;
    for entry in entries {
        let ident = entry.get("PackageIdentifier").or_else(|| entry.get("Id")).and_then(Value::as_str).unwrap_or("");
        if ident.is_empty() || (!wanted.is_empty() && !wanted.contains(&ident.to_lowercase())) { continue; }
        total += 1;
        let code = validate_package_ident(ident).and_then(|valid| {
            run_winget(&["install", "--id", &valid, "--exact", "--accept-source-agreements", "--accept-package-agreements", "--disable-interactivity", "--nowarn", "--silent"])
        }).unwrap_or(-1);
        if code == 0 { ok_count += 1; }
        lines.push(format!("{ident}: {code}"));
    }
    Ok(json!({
        "total": total,
        "ok": total > 0 && ok_count == total,
        "lines": lines,
        "message": format!("{ok_count}/{total} paket kuruldu."),
    }))
}

// ---------- Dosya seçiciler ----------

static SESSION_FOLDERS: std::sync::OnceLock<Mutex<Vec<PathBuf>>> = std::sync::OnceLock::new();

fn remember_session_folder(path: &Path) {
    if let Ok(mut folders) = SESSION_FOLDERS.get_or_init(|| Mutex::new(Vec::new())).lock() {
        let normalized = canonical_path(&path.display().to_string());
        if !folders.iter().any(|folder| path_key(folder) == path_key(&normalized)) {
            folders.push(normalized);
        }
    }
}

fn run_powershell_sta(script: &str) -> Result<String, String> {
    let output = Command::new("powershell.exe")
        .args(["-NoProfile", "-Sta", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-Command", script])
        .output().map_err(|error| error.to_string())?;
    if !output.status.success() {
        return Err(String::from_utf8_lossy(&output.stderr).trim().chars().take(300).collect());
    }
    Ok(String::from_utf8_lossy(&output.stdout).trim().to_string())
}

const FOLDER_PICKER: &str = r#"
Add-Type -AssemblyName System.Windows.Forms
$dialog = New-Object System.Windows.Forms.FolderBrowserDialog
$dialog.Description = 'Klasör seçin'
$dialog.ShowNewFolderButton = $false
if ($dialog.ShowDialog() -eq [System.Windows.Forms.DialogResult]::OK) { $dialog.SelectedPath }
"#;

#[tauri::command]
fn pick_folders() -> Result<Vec<String>, String> {
    let selected = run_powershell_sta(FOLDER_PICKER)?;
    if selected.is_empty() { return Ok(Vec::new()); }
    remember_session_folder(Path::new(&selected));
    Ok(vec![selected])
}

#[tauri::command]
fn pick_scan_folders() -> Result<Vec<String>, String> {
    pick_folders()
}

#[tauri::command]
fn pick_package_list() -> Result<Vec<String>, String> {
    let script = r#"
Add-Type -AssemblyName System.Windows.Forms
$dialog = New-Object System.Windows.Forms.OpenFileDialog
$dialog.Filter = 'JSON (*.json)|*.json|Tüm dosyalar (*.*)|*.*'
$dialog.Multiselect = $false
if ($dialog.ShowDialog() -eq [System.Windows.Forms.DialogResult]::OK) { $dialog.FileName }
"#;
    let selected = run_powershell_sta(script)?;
    if selected.is_empty() { return Ok(Vec::new()); }
    if let Some(parent) = Path::new(&selected).parent() { remember_session_folder(parent); }
    Ok(vec![selected])
}

// ---------- Uygulama güncellemesi indirme/kurulum ----------

#[tauri::command]
fn app_update_download(info: Value) -> Result<Value, String> {
    let url = info.get("url").or_else(|| info.get("downloadUrl")).and_then(Value::as_str).unwrap_or("").trim();
    if !open_external_allowed(url) {
        return Err("Güncelleme adresi izin verilen HTTPS kaynaklarından değil.".into());
    }
    let file_name = info.get("fileName").and_then(Value::as_str).unwrap_or("").trim();
    let file_name = if file_name.is_empty() {
        url.rsplit('/').next().unwrap_or("update.exe").to_string()
    } else { file_name.replace(['\\', '/', ':'], "_") };
    let folder = PathBuf::from(app_update_folder());
    let target = folder.join(file_name.chars().take(180).collect::<String>());
    let script = format!(
        "$ErrorActionPreference='Stop'\nInvoke-WebRequest -Uri {url} -OutFile {target} -UseBasicParsing\n(Get-Item -LiteralPath {target}).Length",
        url = ps_literal(url), target = ps_literal(&target.display().to_string()),
    );
    match run_powershell(&script) {
        Ok(_) => Ok(json!({ "ok": true, "message": format!("Güncelleme indirildi: {}", target.display()), "path": target.display().to_string() })),
        Err(error) => Ok(json!({ "ok": false, "message": format!("İndirme başarısız: {error}") })),
    }
}

#[tauri::command]
fn app_update_install(file_path: String) -> Result<Value, String> {
    let file = canonical_path(&file_path);
    if !is_inside_path(&file, &PathBuf::from(app_update_folder())) || !file.is_file() {
        return Err("Yalnızca güncelleme klasöründeki kurulum dosyaları çalıştırılabilir.".into());
    }
    let extension = file.extension().map(|ext| ext.to_string_lossy().to_lowercase()).unwrap_or_default();
    if extension != "exe" && extension != "msi" {
        return Err("Yalnızca exe/msi güncelleme dosyaları kurulabilir.".into());
    }
    Command::new("cmd").args(["/C", "start", "", &file.display().to_string()]).spawn().map_err(|error| error.to_string())?;
    Ok(json!({ "ok": true, "restarting": false, "message": "Kurulum başlatıldı; uygulama kapanabilir." }))
}

// ---------- Gereksiz yazılım ----------
//
// Yalnızca katalogdaki Windows/OEM uygulamaları kaldırılabilir; kritik kabuk,
// başlat menüsü, arama ve mağaza paketleri hiçbir zaman listeye alınmaz.

const WINDOWS_APPS: &[&str] = &[
    "Microsoft.BingNews", "Microsoft.BingWeather", "Microsoft.BingSearch",
    "Microsoft.BingSports", "Microsoft.BingFinance", "Microsoft.BingTravel",
    "Microsoft.BingFoodAndDrink", "Microsoft.BingHealthAndFitness",
    "Microsoft.Copilot", "Microsoft.GetHelp", "Microsoft.Getstarted",
    "Microsoft.Microsoft3DViewer", "Microsoft.MicrosoftOfficeHub",
    "Microsoft.MicrosoftSolitaireCollection", "Microsoft.MicrosoftStickyNotes",
    "Microsoft.MixedReality.Portal", "Microsoft.People", "Microsoft.PowerAutomateDesktop",
    "Microsoft.SkypeApp", "Microsoft.Todos", "Microsoft.WindowsAlarms",
    "Microsoft.WindowsCamera", "Microsoft.WindowsCommunicationsApps",
    "Microsoft.WindowsFeedbackHub", "Microsoft.WindowsMaps",
    "Microsoft.WindowsSoundRecorder", "Microsoft.Xbox.TCUI", "Microsoft.XboxApp",
    "Microsoft.XboxGameOverlay", "Microsoft.XboxGamingOverlay",
    "Microsoft.XboxIdentityProvider", "Microsoft.XboxSpeechToTextOverlay",
    "Microsoft.YourPhone", "Microsoft.ZuneMusic", "Microsoft.ZuneVideo",
    "Clipchamp.Clipchamp",
];

const CRITICAL_APPS: &[&str] = &[
    "Microsoft.Windows.ShellExperienceHost", "Microsoft.Windows.StartMenuExperienceHost",
    "Microsoft.Windows.Search", "Microsoft.Windows.DesktopAppInstaller",
    "Microsoft.WindowsStore", "Microsoft.StorePurchaseApp", "Microsoft.AAD.BrokerPlugin",
];

const OEM_PUBLISHERS: &[&str] = &[
    "hewlett-packard", "hp inc", "dell inc", "dell technologies", "lenovo",
    "asus", "acer", "toshiba", "samsung electronics", "micro-star", "msi",
    "mcafee", "symantec", "nortonlifelock", "avast", "avg technologies",
    "wildtangent", "cyberlink", "cybersoft", "olivegarden", "packard bell",
    "gateway", "benq", "lg electronics", "panasonic", "razer",
];

const OEM_NAMES: &[&str] = &[
    "support assistant", "supportassist", "vantage", "live update",
    "mcafee", "norton", "symantec", "avast", "avg ", "wildtangent",
    "candy crush", "farmville", "bejeweled", "ebay", "olive garden",
];

const BLOATWARE_SCAN_SCRIPT: &str = r#"
$ErrorActionPreference = 'SilentlyContinue'
$items = New-Object System.Collections.Generic.List[object]
$prov = @{}
try { foreach ($p in (Get-AppxProvisionedPackage -Online)) { $prov[[string]$p.PackageName] = $true } } catch {}
try {
  $appx = Get-AppxPackage -AllUsers | Where-Object { -not $_.IsFramework -and -not $_.IsResourcePackage }
  foreach ($p in $appx) {
    $pn = [string]$p.Name
    $items.Add([pscustomobject]@{
      kind = 'windows-app'; id = [string]$p.PackageFullName; name = [string]$p.Name
      publisher = [string]$p.Publisher; version = [string]$p.Version
      packageName = $pn; packageFullName = [string]$p.PackageFullName
      provisioned = $prov.ContainsKey($pn); detail = ''
    })
  }
} catch {}
$path = 'SOFTWARE\Microsoft\Windows\CurrentVersion\Uninstall'
$seen = New-Object System.Collections.Generic.HashSet[string]
function Add-Oem($hive, $viewName, $prefix) {
  $view = if ($viewName -eq '32') { [Microsoft.Win32.RegistryView]::Registry32 } else { [Microsoft.Win32.RegistryView]::Registry64 }
  try {
    $base = [Microsoft.Win32.RegistryKey]::OpenBaseKey($hive, $view)
    $key = $base.OpenSubKey($path)
    if (-not $key) { return }
    foreach ($subName in $key.GetSubKeyNames()) {
      $sub = $key.OpenSubKey($subName)
      if (-not $sub) { continue }
      $name = [string]$sub.GetValue('DisplayName')
      if ([string]::IsNullOrWhiteSpace($name)) { continue }
      if ($sub.GetValue('SystemComponent') -eq 1) { continue }
      if (-not $seen.Add($name.ToLowerInvariant())) { continue }
      $items.Add([pscustomobject]@{
        kind = 'oem-app'; id = ($prefix + ':' + $subName); name = $name
        publisher = [string]$sub.GetValue('Publisher'); version = [string]$sub.GetValue('DisplayVersion')
        packageName = ''; packageFullName = ''; provisioned = $false
        detail = [string]$sub.GetValue('InstallLocation')
      })
    }
    $key.Close(); $base.Close()
  } catch {}
}
Add-Oem ([Microsoft.Win32.RegistryHive]::LocalMachine) '64' 'LM64'
Add-Oem ([Microsoft.Win32.RegistryHive]::LocalMachine) '32' 'LM32'
Add-Oem ([Microsoft.Win32.RegistryHive]::CurrentUser) '64' 'CU64'
$items | ConvertTo-Json -Depth 3 -Compress
"#;

fn bloatware_windows_allowed(package: &str) -> bool {
    if package.is_empty() || CRITICAL_APPS.contains(&package) { return false; }
    WINDOWS_APPS.iter().any(|prefix| package == *prefix || package.starts_with(&format!("{prefix}.")))
}

fn bloatware_oem_allowed(name: &str, publisher: &str) -> bool {
    let app = name.to_lowercase();
    let vendor = publisher.to_lowercase();
    OEM_PUBLISHERS.iter().any(|part| vendor.contains(part)) || OEM_NAMES.iter().any(|part| app.contains(part))
}

fn bloatware_field<'a>(row: &'a Value, name: &str) -> &'a str {
    row.get(name).and_then(Value::as_str).unwrap_or("")
}

fn bloatware_removable(row: &Value) -> bool {
    match bloatware_field(row, "kind") {
        "windows-app" => bloatware_windows_allowed(bloatware_field(row, "packageName")) && !bloatware_field(row, "packageFullName").is_empty(),
        "oem-app" => bloatware_oem_allowed(bloatware_field(row, "name"), bloatware_field(row, "publisher")),
        _ => false,
    }
}

#[tauri::command]
fn bloatware_scan() -> Result<Vec<Value>, String> {
    let text = run_powershell(BLOATWARE_SCAN_SCRIPT)?;
    if text.trim().is_empty() { return Ok(Vec::new()); }
    let value: Value = serde_json::from_str(&text).map_err(|error| format!("JSON ayrıştırılamadı: {error}"))?;
    let rows = match value { Value::Array(rows) => rows, other => vec![other] };
    let mut by_name: std::collections::HashMap<String, String> = std::collections::HashMap::new();
    for pkg in winget_list() {
        let name = pkg.get("name").and_then(Value::as_str).unwrap_or("").trim().to_lowercase();
        let ident = pkg.get("ident").and_then(Value::as_str).unwrap_or("");
        if !name.is_empty() && !ident.is_empty() && !by_name.contains_key(&name) {
            by_name.insert(name, ident.to_string());
        }
    }
    let mut items: Vec<Value> = rows.into_iter().filter(bloatware_removable).map(|row| {
        let windows = bloatware_field(&row, "kind") == "windows-app";
        let name = bloatware_field(&row, "name");
        let provisioned = row.get("provisioned").and_then(Value::as_bool).unwrap_or(false);
        json!({
            "id": bloatware_field(&row, "id"),
            "name": name,
            "publisher": bloatware_field(&row, "publisher"),
            "version": bloatware_field(&row, "version"),
            "kind": bloatware_field(&row, "kind"),
            "ident": by_name.get(&name.trim().to_lowercase()).cloned().unwrap_or_default(),
            "packageName": bloatware_field(&row, "packageName"),
            "packageFullName": bloatware_field(&row, "packageFullName"),
            "provisioned": provisioned,
            "detail": bloatware_field(&row, "detail"),
            "reason": if windows {
                if provisioned { "Windows ile gelir; yeni kullanıcılar için de kaldırılır." } else { "Windows ile birlikte yüklenmiştir." }
            } else { "Üretici veya ön yüklü üçüncü taraf yazılımı." },
        })
    }).collect();
    items.sort_by(|a, b| {
        let kind_a = a.get("kind").and_then(Value::as_str).unwrap_or("");
        let kind_b = b.get("kind").and_then(Value::as_str).unwrap_or("");
        if kind_a != kind_b { return if kind_a == "windows-app" { std::cmp::Ordering::Less } else { std::cmp::Ordering::Greater }; }
        a.get("name").and_then(Value::as_str).unwrap_or("").to_lowercase()
            .cmp(&b.get("name").and_then(Value::as_str).unwrap_or("").to_lowercase())
    });
    Ok(items)
}

#[tauri::command]
fn bloatware_remove(items: Vec<Value>) -> Vec<Value> {
    items.into_iter().map(|item| {
        let id = bloatware_field(&item, "id").to_string();
        if !bloatware_removable(&item) {
            return json!({ "id": id, "ok": false, "message": "Güvenli liste dışında; kaldırılmadı." });
        }
        if bloatware_field(&item, "kind") == "windows-app" {
            let package = bloatware_field(&item, "packageFullName");
            let name = bloatware_field(&item, "packageName");
            let valid = |text: &str| text.len() >= 3 && text.len() <= 300
                && text.chars().all(|c| c.is_ascii_alphanumeric() || matches!(c, '.' | '_' | '-'));
            if !valid(package) || !valid(name) {
                return json!({ "id": id, "ok": false, "message": "Geçersiz paket kimliği." });
            }
            let provisioned = item.get("provisioned").and_then(Value::as_bool).unwrap_or(false);
            let script = format!(
                "$ErrorActionPreference='Stop'\ntry {{\n  Remove-AppxPackage -Package {package} -ErrorAction Stop\n  {provision}\n  @{{ ok = $true; message = 'Kaldırıldı.' }} | ConvertTo-Json -Compress\n}} catch {{\n  @{{ ok = $false; message = $_.Exception.Message }} | ConvertTo-Json -Compress\n}}",
                package = ps_literal(package),
                provision = if provisioned {
                    format!("Remove-AppxProvisionedPackage -Online -PackageName {} -ErrorAction SilentlyContinue | Out-Null", ps_literal(name))
                } else { String::new() },
            );
            return match run_powershell(&script).ok().and_then(|text| serde_json::from_str::<Value>(&text).ok()) {
                Some(value) => json!({ "id": id, "ok": value.get("ok").and_then(Value::as_bool).unwrap_or(false), "message": value.get("message").and_then(Value::as_str).unwrap_or("PowerShell sonucu alınamadı.").chars().take(200).collect::<String>() }),
                None => json!({ "id": id, "ok": false, "message": "PowerShell sonucu alınamadı." }),
            };
        }
        let ident = bloatware_field(&item, "ident");
        let name = bloatware_field(&item, "name");
        let mut args: Vec<&str> = vec!["uninstall"];
        if validate_package_ident(ident).is_ok() {
            args.extend(["--id", ident, "--exact"]);
        } else if !name.is_empty() && name.len() <= 512 && !name.contains(['\r', '\n']) {
            args.extend(["--name", name, "--exact"]);
        } else {
            return json!({ "id": id, "ok": false, "message": "Geçersiz uygulama adı." });
        }
        args.extend(["--accept-source-agreements", "--disable-interactivity", "--nowarn", "--silent"]);
        match run_winget(&args) {
            Ok(0) => json!({ "id": id, "ok": true, "message": "Kaldırıldı." }),
            Ok(code) => json!({ "id": id, "ok": false, "message": format!("winget çıkış kodu {code}") }),
            Err(error) => json!({ "id": id, "ok": false, "message": error }),
        }
    }).collect()
}

// ---------- Artık silme ----------

/// Kaldırma artıklarını siler: kayıt girdileri için zorunlu `.reg` yedeği,
/// dosya/klasörler için geri dönüşüm kutusu veya kalıcı silme.
#[tauri::command]
fn delete_leftovers(items: Vec<Value>, mode: String) -> Vec<Value> {
    let mut results = Vec::new();
    for item in items {
        let path = item.get("path").and_then(Value::as_str).unwrap_or("").to_string();
        let kind = item.get("kind").and_then(Value::as_str).unwrap_or("file");
        if kind != "registry" {
            match file_delete(vec![path.clone()], Vec::new(), mode.clone()) {
                Ok(mut rows) if !rows.is_empty() => results.push(rows.remove(0)),
                _ => results.push(json!({ "path": path, "ok": false, "message": "Silme işlemi uygulanamadı." })),
            }
            continue;
        }
        let lower = path.to_lowercase();
        let allowed = (lower.starts_with("hklm\\") || lower.starts_with("hkcu\\"))
            && lower.contains("\\microsoft\\windows\\currentversion\\uninstall\\")
            && !path.contains("..") && !path.contains(['"', '\r', '\n']);
        if !allowed {
            results.push(json!({ "path": path, "ok": false, "message": "İzin verilmeyen kayıt anahtarı; silinmedi." }));
            continue;
        }
        let folder = PathBuf::from(registry_backup_path());
        let _ = fs::create_dir_all(&folder);
        let safe: String = path.chars().map(|c| if c.is_ascii_alphanumeric() || matches!(c, '_' | '.' | '-') { c } else { '_' }).take(100).collect();
        let backup = folder.join(format!("leftover_{safe}_{}.reg", now_seconds()));
        let exported = Command::new("reg.exe")
            .args(["export", &path, &backup.display().to_string(), "/y"])
            .output().map(|output| output.status.success()).unwrap_or(false);
        if !exported || !backup.exists() {
            results.push(json!({ "path": path, "ok": false, "message": "Yedek alınamadı; silinmedi." }));
            continue;
        }
        let deleted = Command::new("reg.exe").args(["delete", &path, "/f"]).output()
            .map(|output| output.status.success()).unwrap_or(false);
        results.push(json!({
            "path": path,
            "ok": deleted,
            "message": if deleted { "Kayıt anahtarı silindi; yedek alındı." } else { "Kayıt anahtarı silinemedi." },
        }));
    }
    results
}

// ---------- Sürücü yedeği ----------

/// Yüklü üçüncü taraf sürücüleri DISM ile uygulama veri klasörüne aktarır.
/// DISM yönetici izni ister; başarısızlık sahte başarıya çevrilmez.
#[tauri::command]
fn drivers_backup() -> Value {
    let folder = app_data_dir().join("driver_backups").join(now_seconds().to_string());
    if let Err(error) = fs::create_dir_all(&folder) {
        return json!({ "ok": false, "message": format!("Yedek klasörü oluşturulamadı: {error}") });
    }
    let destination = format!("/destination:{}", folder.display());
    let output = Command::new("dism.exe")
        .args(["/online", "/export-driver", &destination])
        .output();
    match output {
        Ok(output) => {
            let text = format!("{}{}", String::from_utf8_lossy(&output.stdout), String::from_utf8_lossy(&output.stderr));
            if !output.status.success() {
                return json!({
                    "ok": false,
                    "message": format!("Sürücü yedeği alınamadı (yönetici izni gerekebilir): {}", text.trim().chars().take(300).collect::<String>()),
                });
            }
            let count = fs::read_dir(&folder).map(|entries| entries.flatten().count()).unwrap_or(0);
            json!({ "ok": true, "message": format!("{count} sürücü klasörü yedeklendi."), "path": folder.display().to_string() })
        }
        Err(error) => json!({ "ok": false, "message": format!("DISM çalıştırılamadı: {error}") }),
    }
}

// ---------- Sürücü indirme/kurulum ----------

/// Windows Update sürücü güncellemelerini indirir; kurulum modunda önce zorunlu
/// DISM sürücü yedeği alınır ve yönetici izni yoksa hiçbir şey kurulmaz.
const DRIVER_ACTION_SCRIPT: &str = r#"
$ErrorActionPreference = 'SilentlyContinue'
$isAdmin = ([Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)
$mode = __MODE__
$destination = __DEST__
$ids = @(Get-Content -Raw -LiteralPath __IDS__ | ConvertFrom-Json)
$results = @()
if ($ids.Count -eq 0) {
  [pscustomobject]@{ results = @() } | ConvertTo-Json -Depth 4 -Compress
  exit
}
if ($mode -eq 'install' -and -not $isAdmin) {
  foreach ($id in $ids) {
    $results += [pscustomobject]@{ id = [string]$id; title = [string]$id; ok = $false; message = 'Yönetici izni gerekiyor. Uygulamayı yönetici olarak başlatın.'; rebootRequired = $false }
  }
  [pscustomobject]@{ results = @($results) } | ConvertTo-Json -Depth 4 -Compress
  exit
}
if ($mode -eq 'install') {
  try {
    New-Item -ItemType Directory -Force -Path $destination | Out-Null
    & dism /online /export-driver /destination:$destination | Out-Null
    if ($LASTEXITCODE -ne 0) { throw 'DISM yedekleme başarısız.' }
  } catch {
    foreach ($id in $ids) {
      $results += [pscustomobject]@{ id = [string]$id; title = [string]$id; ok = $false; message = 'Zorunlu sürücü yedeği alınamadı; kurulum yapılmadı.'; rebootRequired = $false }
    }
    [pscustomobject]@{ results = @($results) } | ConvertTo-Json -Depth 4 -Compress
    exit
  }
}
try {
  $session = New-Object -ComObject Microsoft.Update.Session
  $searcher = $session.CreateUpdateSearcher()
  $searcher.Online = $true
  $found = $searcher.Search("IsInstalled=0 and Type='Driver'")
  $wanted = @($found.Updates | Where-Object { $ids -contains [string]$_.Identity.UpdateID })
  foreach ($id in $ids) {
    if (-not ($wanted | Where-Object { [string]$_.Identity.UpdateID -eq $id })) {
      $results += [pscustomobject]@{ id = [string]$id; title = [string]$id; ok = $false; message = 'Güncelleme artık listede yok.'; rebootRequired = $false }
    }
  }
  if ($wanted.Count -gt 0) {
    $needDownload = @($wanted | Where-Object { -not $_.IsDownloaded })
    if ($needDownload.Count -gt 0) {
      $downloader = $session.CreateUpdateDownloader()
      $downloader.Updates = $needDownload
      $downloader.Download() | Out-Null
    }
    if ($mode -eq 'install') {
      $ready = @($wanted | Where-Object { $_.IsDownloaded })
      if ($ready.Count -gt 0) {
        $installer = $session.CreateUpdateInstaller()
        $installer.Updates = $ready
        $installResult = $installer.Install()
        $reboot = [bool]$installResult.RebootRequired
        $code = [int]$installResult.ResultCode
        foreach ($update in $ready) {
          $results += [pscustomobject]@{
            id = [string]$update.Identity.UpdateID
            title = [string]$update.Title
            ok = ($code -eq 0 -or $code -eq 2)
            message = if ($code -eq 0) { 'Kuruldu.' } elseif ($code -eq 2) { 'Uyarılarla kuruldu.' } else { ('Hata kodu: ' + $code) }
            rebootRequired = $reboot
          }
        }
      } else {
        foreach ($update in $wanted) {
          $results += [pscustomobject]@{ id = [string]$update.Identity.UpdateID; title = [string]$update.Title; ok = $false; message = 'İndirme tamamlanamadı.'; rebootRequired = $false }
        }
      }
    } else {
      foreach ($update in $wanted) {
        $results += [pscustomobject]@{
          id = [string]$update.Identity.UpdateID
          title = [string]$update.Title
          ok = [bool]$update.IsDownloaded
          message = if ($update.IsDownloaded) { 'İndirildi.' } else { 'İndirilemedi.' }
          rebootRequired = $false
        }
      }
    }
  }
} catch {
  $results += [pscustomobject]@{ id = ''; title = 'Windows Update'; ok = $false; message = $_.Exception.Message; rebootRequired = $false }
}
[pscustomobject]@{ results = @($results) } | ConvertTo-Json -Depth 4 -Compress
"#;

fn run_driver_action(mode: &str, ids: Vec<String>) -> Result<Vec<Value>, String> {
    if ids.is_empty() { return Ok(Vec::new()); }
    if mode != "download" && mode != "install" { return Err("Geçersiz sürücü işlemi.".into()); }
    let stamp = now_seconds();
    let id_file = std::env::temp_dir().join(format!("pars-drivers-{}-{stamp}.json", std::process::id()));
    fs::write(&id_file, serde_json::to_string(&ids).map_err(|error| error.to_string())?)
        .map_err(|error| error.to_string())?;
    let destination = local_app_data().join("ParsSistemYoneticisi").join("driver_backups").join(stamp.to_string());
    let script = DRIVER_ACTION_SCRIPT
        .replace("__MODE__", &ps_literal(mode))
        .replace("__DEST__", &ps_literal(&destination.display().to_string()))
        .replace("__IDS__", &ps_literal(&id_file.display().to_string()));
    let result = run_powershell(&script);
    let _ = fs::remove_file(&id_file);
    let text = result?;
    let value: Value = serde_json::from_str(&text).map_err(|error| format!("JSON ayrıştırılamadı: {error}"))?;
    Ok(match value.get("results") {
        Some(Value::Array(rows)) => rows.clone(),
        Some(row @ Value::Object(_)) => vec![row.clone()],
        _ => Vec::new(),
    })
}

#[tauri::command]
fn drivers_download(ids: Vec<String>) -> Result<Vec<Value>, String> {
    run_driver_action("download", ids)
}

#[tauri::command]
fn drivers_install(ids: Vec<String>, _backup: Option<bool>) -> Result<Vec<Value>, String> {
    // Kurulum modunda yedek zorunludur; arayüz parametresi bilinçli olarak yok sayılır.
    run_driver_action("install", ids)
}

// ---------- Ön koşullar ----------

/// Paket yöneticileri, PowerShell ve VC++ çalışma zamanını mevcut sistemden okur.
#[tauri::command]
fn prereq_scan() -> Vec<Value> {
    let managers = package_manager_status();
    let manager = |source: &str| managers.iter().find(|row| row.get("source").and_then(Value::as_str) == Some(source)).cloned();
    let row = |id: &str, name: &str, installed: bool, version: String, required: bool, installable: bool| json!({
        "id": id,
        "name": name,
        "description": format!("{name} paket yöneticisi."),
        "required": required,
        "installed": installed,
        "version": version,
        "installable": installable,
        "bundled": false,
        "message": if installed { "Kurulu.".to_string() } else { "Kurulu değil.".to_string() },
    });
    let mut items = Vec::new();
    for (id, name, required) in [("winget", "winget", true), ("choco", "Chocolatey", false), ("npm", "npm", false), ("scoop", "Scoop", false)] {
        let entry = manager(id);
        let installed = entry.as_ref().map(|row| row.get("available").and_then(Value::as_bool).unwrap_or(false)).unwrap_or(false);
        let version = entry.and_then(|row| row.get("version").and_then(Value::as_str).map(String::from)).unwrap_or_default();
        items.push(row(id, name, installed, version, required, false));
    }
    let ps_version = run_powershell("$PSVersionTable.PSVersion.ToString()").unwrap_or_default();
    items.push(row("powershell", "PowerShell", true, ps_version.trim().to_string(), true, false));
    let vc_installed = read_reg_value("HKLM", "SOFTWARE\\Microsoft\\VisualStudio\\14.0\\VC\\Runtimes\\x64", "Installed") == "1";
    let vc_version = read_reg_value("HKLM", "SOFTWARE\\Microsoft\\VisualStudio\\14.0\\VC\\Runtimes\\x64", "Version");
    items.push(row("vcredist", "Visual C++ Çalışma Zamanı", vc_installed, vc_version, false, false));
    items
}

/// POC'ta gömülü kurulum paketi yok; kurulu olmayan ön koşul için güvenli sonuç döner.
#[tauri::command]
fn prereq_install(id: String) -> Value {
    let installed = prereq_scan().into_iter()
        .find(|item| item.get("id").and_then(Value::as_str) == Some(id.as_str()))
        .map(|item| item.get("installed").and_then(Value::as_bool).unwrap_or(false))
        .unwrap_or(false);
    if installed {
        return json!({ "id": id, "ok": true, "message": "Ön koşul zaten kurulu." });
    }
    json!({ "id": id, "ok": false, "message": "Bu ön koşulun kurulum paketi Tauri POC'ta bulunmuyor; kurulum için resmi kaynağı kullanın." })
}

#[tauri::command]
fn prereq_auto_install() -> Vec<Value> {
    prereq_scan().into_iter()
        .filter(|item| item.get("installed").and_then(Value::as_bool) == Some(false))
        .map(|item| {
            let id = item.get("id").and_then(Value::as_str).unwrap_or("").to_string();
            prereq_install(id)
        })
        .collect()
}

// ---------- Malware karantinası ----------
//
// Yalnızca kullanıcıya yazılabilir konumlardaki tek dosyalar taşınır;
// sistem klasörleri, sembolik bağlantılar ve hariç tutulanlar korunur.

fn quarantine_folder() -> PathBuf { app_data_dir().join("quarantine") }
fn quarantine_manifest() -> PathBuf { quarantine_folder().join("index.json") }

fn iso_timestamp(seconds: u64) -> String {
    let days = (seconds / 86400) as i64;
    let rem = seconds % 86400;
    let z = days + 719468;
    let era = if z >= 0 { z } else { z - 146096 } / 146097;
    let doe = z - era * 146097;
    let yoe = (doe - doe / 1460 + doe / 36524 - doe / 146096) / 365;
    let y = yoe + era * 400;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let d = doy - (153 * mp + 2) / 5 + 1;
    let month = if mp < 10 { mp + 3 } else { mp - 9 };
    let year = if month <= 2 { y + 1 } else { y };
    format!("{year:04}-{month:02}-{d:02}T{:02}:{:02}:{:02}Z", rem / 3600, (rem % 3600) / 60, rem % 60)
}

fn unique_id() -> String {
    use std::sync::atomic::{AtomicU64, Ordering};
    static COUNTER: AtomicU64 = AtomicU64::new(0);
    let nanos = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH)
        .map(|duration| duration.as_nanos()).unwrap_or(0);
    format!("{nanos:x}-{:x}", COUNTER.fetch_add(1, Ordering::Relaxed))
}

fn user_roots() -> Vec<PathBuf> {
    let home = std::env::var("USERPROFILE").map(PathBuf::from).unwrap_or_default();
    let local = std::env::var("LOCALAPPDATA").map(PathBuf::from).unwrap_or_else(|_| home.join("AppData").join("Local"));
    let roaming = std::env::var("APPDATA").map(PathBuf::from).unwrap_or_else(|_| home.join("AppData").join("Roaming"));
    vec![
        std::env::temp_dir(), local.join("Temp"), roaming,
        home.join("Downloads"), home.join("Desktop"), home,
    ]
}

fn in_user_roots(target: &Path) -> bool {
    user_roots().iter().any(|root| {
        let root = absolute_normalized(root.clone());
        is_inside_path(target, &root) && path_key(target) != path_key(&root)
    })
}

fn stored_quarantine_file(stored: &str) -> Option<PathBuf> {
    let resolved = plain_path(&canonical_path(stored));
    if path_key(resolved.parent()?) != path_key(&plain_path(&canonical_path(&quarantine_folder().display().to_string()))) {
        return None;
    }
    let name = resolved.file_name()?.to_string_lossy().to_lowercase();
    if name == "index.json" || name.ends_with(".tmp") { return None; }
    let meta = fs::symlink_metadata(&resolved).ok()?;
    if meta.file_type().is_symlink() || !meta.is_file() { return None; }
    Some(resolved)
}

fn safe_quarantine_target(target: &str) -> Option<PathBuf> {
    let resolved = plain_path(&canonical_path(target));
    let meta = fs::symlink_metadata(&resolved).ok()?;
    if meta.file_type().is_symlink() || !meta.is_file() { return None; }
    if !in_user_roots(&resolved) || is_system_folder(&resolved) || excluded_path(&resolved.to_string_lossy()) {
        return None;
    }
    let folder = plain_path(&canonical_path(&quarantine_folder().display().to_string()));
    if is_inside_path(&resolved, &folder) { return None; }
    Some(resolved)
}

fn quarantine_required_str(item: &Value, name: &str) -> bool {
    item.get(name).and_then(Value::as_str).map(|value| !value.is_empty()).unwrap_or(false)
}

fn read_quarantine() -> Vec<Value> {
    let Ok(text) = fs::read_to_string(quarantine_manifest()) else { return Vec::new() };
    let Ok(value) = serde_json::from_str::<Value>(&text) else { return Vec::new() };
    if value.get("version").and_then(Value::as_u64) != Some(1) { return Vec::new(); }
    value.get("items").and_then(Value::as_array).map(|rows| rows.iter().filter(|item| {
        ["id", "path", "storedPath", "name", "findingId", "engine", "quarantinedAt"].iter().all(|field| quarantine_required_str(item, field))
            && item.get("size").and_then(Value::as_u64).is_some()
            && stored_quarantine_file(item.get("storedPath").and_then(Value::as_str).unwrap_or("")).is_some()
    }).take(200).cloned().collect()).unwrap_or_default()
}

fn write_quarantine(items: &[Value]) -> Result<(), String> {
    let folder = quarantine_folder();
    fs::create_dir_all(&folder).map_err(|error| error.to_string())?;
    let target = quarantine_manifest();
    let temp = target.with_extension("json.tmp");
    let body = json!({ "version": 1, "items": items.iter().take(200).collect::<Vec<_>>() }).to_string();
    fs::write(&temp, body).map_err(|error| error.to_string())?;
    fs::rename(&temp, &target).map_err(|error| error.to_string())
}

/// Farklı sürücüler arasında da çalışan, boyut doğrulamalı taşıma.
fn move_verified(source: &Path, destination: &Path) -> Result<(), String> {
    if fs::rename(source, destination).is_ok() { return Ok(()); }
    let size = fs::metadata(source).map_err(|error| error.to_string())?.len();
    fs::copy(source, destination).map_err(|error| error.to_string())?;
    if fs::metadata(destination).map(|meta| meta.len()).unwrap_or(0) != size {
        let _ = fs::remove_file(destination);
        return Err("Dosya kopyalanırken boyut doğrulanamadı.".into());
    }
    fs::remove_file(source).map_err(|error| error.to_string())
}

fn safe_file_name(name: &str) -> String {
    let base = Path::new(name).file_name().map(|name| name.to_string_lossy().to_string()).unwrap_or_default();
    let cleaned: String = base.chars().map(|c| if c.is_ascii_alphanumeric() || matches!(c, '.' | '_' | '-') { c } else { '_' }).collect();
    let tail: String = cleaned.chars().rev().take(120).collect::<String>().chars().rev().collect();
    if tail.is_empty() { "dosya".into() } else { tail }
}

#[tauri::command]
fn malware_quarantine(targets: Vec<Value>) -> Vec<Value> {
    let mut manifest = read_quarantine();
    let mut results = Vec::new();
    for target in targets {
        let path = target.get("path").and_then(Value::as_str).unwrap_or("").to_string();
        let Some(original) = safe_quarantine_target(&path) else {
            results.push(json!({ "path": path, "ok": false, "message": "Dosya bulunamadı, korumalı veya hariç tutuldu; atlandı." }));
            continue;
        };
        let original_text = original.display().to_string();
        if manifest.len() >= 200 || manifest.iter().any(|item| {
            item.get("path").and_then(Value::as_str).map(|existing| existing.eq_ignore_ascii_case(&original_text)).unwrap_or(false)
        }) {
            results.push(json!({ "path": original_text, "ok": false, "message": "Dosya zaten karantinada veya karantina dolu." }));
            continue;
        }
        let id = unique_id();
        let name = original.file_name().map(|name| name.to_string_lossy().to_string()).unwrap_or_default();
        let stored = quarantine_folder().join(format!("{id}-{}", safe_file_name(&name)));
        if let Err(error) = fs::create_dir_all(quarantine_folder()) {
            results.push(json!({ "path": original_text, "ok": false, "message": error.to_string() }));
            continue;
        }
        let size = fs::metadata(&original).map(|meta| meta.len()).unwrap_or(0);
        match move_verified(&original, &stored) {
            Ok(()) => {
                let item = json!({
                    "id": id,
                    "findingId": target.get("id").and_then(Value::as_str).unwrap_or(""),
                    "path": original_text,
                    "storedPath": stored.display().to_string(),
                    "name": name,
                    "engine": target.get("engine").and_then(Value::as_str).unwrap_or("signatures"),
                    "title": target.get("title").and_then(Value::as_str).unwrap_or(""),
                    "quarantinedAt": iso_timestamp(now_seconds()),
                    "size": size,
                });
                manifest.insert(0, item);
                match write_quarantine(&manifest) {
                    Ok(()) => results.push(json!({
                        "path": original_text, "ok": true, "storedPath": stored.display().to_string(),
                        "message": "Karantinaya alındı; özgün konumuna geri yüklenebilir.",
                    })),
                    Err(error) => {
                        manifest.remove(0);
                        let _ = move_verified(&stored, &original);
                        results.push(json!({ "path": original_text, "ok": false, "message": error.chars().take(160).collect::<String>() }));
                    }
                }
            }
            Err(error) => results.push(json!({ "path": original_text, "ok": false, "message": error.chars().take(160).collect::<String>() })),
        }
    }
    results
}

#[tauri::command]
fn malware_quarantine_list() -> Vec<Value> {
    let mut items = read_quarantine();
    items.sort_by(|a, b| {
        b.get("quarantinedAt").and_then(Value::as_str).unwrap_or("")
            .cmp(a.get("quarantinedAt").and_then(Value::as_str).unwrap_or(""))
    });
    items
}

#[tauri::command]
fn malware_quarantine_restore(ids: Vec<String>) -> Vec<Value> {
    let manifest = read_quarantine();
    let mut results = Vec::new();
    let mut remaining = Vec::new();
    for item in manifest {
        let id = item.get("id").and_then(Value::as_str).unwrap_or("");
        if !ids.iter().any(|wanted| wanted == id) { remaining.push(item); continue; }
        let stored = item.get("storedPath").and_then(Value::as_str).and_then(stored_quarantine_file);
        let original = PathBuf::from(item.get("path").and_then(Value::as_str).unwrap_or(""));
        let mut ok = false;
        let message = match stored {
            None => "Karantina kaydı bulunamadı.".to_string(),
            Some(_) if original.exists() => "Özgün konumda aynı adlı dosya var; geri yükleme atlandı.".to_string(),
            Some(_) if !original.parent().map(|parent| parent.exists()).unwrap_or(false) => "Özgün klasör artık yok; geri yükleme atlandı.".to_string(),
            Some(source) => match move_verified(&source, &original) {
                Ok(()) => { ok = true; "Özgün konumuna geri yüklendi.".to_string() }
                Err(error) => error.chars().take(160).collect(),
            },
        };
        if !ok { remaining.push(item); }
        results.push(json!({ "path": original.display().to_string(), "ok": ok, "message": message }));
    }
    if results.iter().any(|result| result.get("ok").and_then(Value::as_bool) == Some(true)) {
        let _ = write_quarantine(&remaining);
    }
    results
}

#[tauri::command]
fn malware_quarantine_delete(ids: Vec<String>) -> Vec<Value> {
    let manifest = read_quarantine();
    let mut results = Vec::new();
    let mut remaining = Vec::new();
    for item in manifest {
        let id = item.get("id").and_then(Value::as_str).unwrap_or("");
        if !ids.iter().any(|wanted| wanted == id) { remaining.push(item); continue; }
        let stored = item.get("storedPath").and_then(Value::as_str).and_then(stored_quarantine_file);
        let path = item.get("path").and_then(Value::as_str).unwrap_or("").to_string();
        let mut ok = false;
        let message = match stored {
            None => "Karantina kaydı bulunamadı.".to_string(),
            Some(source) => match fs::remove_file(&source) {
                Ok(()) => { ok = true; "Karantinadan kalıcı olarak silindi.".to_string() }
                Err(error) => error.to_string().chars().take(160).collect(),
            },
        };
        if !ok { remaining.push(item); }
        results.push(json!({ "path": path, "ok": ok, "message": message }));
    }
    if results.iter().any(|result| result.get("ok").and_then(Value::as_bool) == Some(true)) {
        let _ = write_quarantine(&remaining);
    }
    results
}

#[tauri::command]
fn malware_delete_files(targets: Vec<Value>) -> Vec<Value> {
    targets.into_iter().map(|target| {
        let path = target.get("path").and_then(Value::as_str).unwrap_or("").to_string();
        match safe_quarantine_target(&path) {
            None => json!({ "path": path, "ok": false, "message": "Dosya bulunamadı, korumalı veya hariç tutuldu; atlandı." }),
            Some(original) => match fs::remove_file(&original) {
                Ok(()) => json!({ "path": original.display().to_string(), "ok": true, "message": "Kalıcı olarak silindi." }),
                Err(error) => json!({ "path": original.display().to_string(), "ok": false, "message": error.to_string().chars().take(160).collect::<String>() }),
            },
        }
    }).collect()
}

#[tauri::command]
fn malware_export_report(content: String, format: String) -> Value {
    if content.len() > 10 * 1024 * 1024 {
        return json!({ "ok": false, "message": "Rapor çok büyük.", "path": "" });
    }
    let extension = match format.to_lowercase().as_str() {
        "csv" => "csv", "md" | "markdown" => "md", "txt" | "text" => "txt", _ => "json",
    };
    let documents = std::env::var("USERPROFILE").map(|home| PathBuf::from(home).join("Documents")).unwrap_or_else(|_| app_data_dir());
    if fs::create_dir_all(&documents).is_err() {
        return json!({ "ok": false, "message": "Belgeler klasörü oluşturulamadı.", "path": "" });
    }
    let target = documents.join(format!("kotu-amacli-yazilim-raporu-{}.{extension}", now_seconds()));
    match fs::write(&target, content) {
        Ok(()) => json!({ "ok": true, "message": format!("Rapor kaydedildi: {}", target.display()), "path": target.display().to_string() }),
        Err(error) => json!({ "ok": false, "message": format!("Rapor kaydedilemedi: {error}"), "path": "" }),
    }
}

// ---------- Disk temizleme hedefleri ----------

/// `*` destekli basit glob eşleştirici (dosya adı için).
pub(crate) fn glob_match(pattern: &str, name: &str) -> bool {
    let pattern = pattern.to_lowercase();
    let name = name.to_lowercase();
    match pattern.split_once('*') {
        Some((prefix, suffix)) => name.starts_with(prefix) && name.ends_with(suffix) && name.len() >= prefix.len() + suffix.len(),
        None => pattern == name,
    }
}

/// Bir klasörün toplam boyutunu ve dosya sayısını çıkarır; sembolik bağlantıları izlemez.
pub(crate) fn dir_stats(root: &Path, budget: &mut u64) -> (u64, u64) {
    let mut size = 0u64;
    let mut count = 0u64;
    let Ok(entries) = fs::read_dir(root) else { return (0, 0) };
    for entry in entries.flatten() {
        if *budget == 0 {
            break;
        }
        *budget -= 1;
        let Ok(meta) = entry.metadata() else { continue };
        if meta.file_type().is_symlink() {
            continue;
        }
        if meta.is_dir() {
            let (child_size, child_count) = dir_stats(&entry.path(), budget);
            size += child_size;
            count += child_count;
        } else if meta.is_file() {
            size += meta.len();
            count += 1;
        }
    }
    (size, count)
}

pub(crate) fn glob_files(pattern: &str) -> Vec<PathBuf> {
    let path = Path::new(pattern);
    let (Some(parent), Some(name)) = (path.parent(), path.file_name().and_then(|n| n.to_str())) else { return Vec::new() };
    let Ok(entries) = fs::read_dir(parent) else { return Vec::new() };
    entries.flatten()
        .filter(|entry| entry.path().is_file() && glob_match(name, &entry.file_name().to_string_lossy()))
        .map(|entry| entry.path())
        .collect()
}

struct CleanRule {
    key: &'static str,
    name: &'static str,
    description: &'static str,
    needs_admin: bool,
    action: &'static str,
    dirs: Vec<PathBuf>,
    files: Vec<PathBuf>,
}

pub(crate) fn cleanup_rules() -> Vec<CleanRule> {
    let home = std::env::var("USERPROFILE").unwrap_or_else(|_| "C:\\Users\\user".into());
    let local = std::env::var("LOCALAPPDATA").unwrap_or_else(|_| format!("{home}\\AppData\\Local"));
    let windows = std::env::var("WINDIR").unwrap_or_else(|_| "C:\\Windows".into());
    let program_data = std::env::var("PROGRAMDATA").unwrap_or_else(|_| "C:\\ProgramData".into());
    let temp = std::env::var("TEMP").unwrap_or_else(|_| format!("{local}\\Temp"));
    let explorer = format!("{local}\\Microsoft\\Windows\\Explorer");
    let rule = |key, name, description, needs_admin, action: &'static str, dirs: Vec<String>, files: Vec<String>| CleanRule {
        key, name, description, needs_admin, action,
        dirs: dirs.into_iter().map(PathBuf::from).collect(),
        files: files.into_iter().map(PathBuf::from).collect(),
    };
    vec![
        rule("user_temp", "Kullanıcı Geçici Dosyaları", "Uygulamaların oluşturduğu geçici dosyalar (%TEMP%).", false, "", vec![temp.clone()], vec![]),
        rule("windows_temp", "Windows Geçici Dosyaları", "Sistem genelindeki geçici dosyalar.", true, "", vec![format!("{windows}\\Temp")], vec![]),
        rule("thumbnails", "Küçük Resim Önbelleği", "Gezginin küçük resim/simge veritabanları.", false, "", vec![], vec![format!("{explorer}\\thumbcache_*.db"), format!("{explorer}\\iconcache_*.db")]),
        rule("windows_update", "Windows Update İndirmeleri", "İndirilen güncelleme kurulum dosyaları.", true, "", vec![format!("{windows}\\SoftwareDistribution\\Download")], vec![]),
        rule("error_reports", "Hata Raporları", "Windows Error Reporting kuyruğu ve arşivi.", false, "",
            vec![format!("{local}\\Microsoft\\Windows\\WER\\ReportQueue"), format!("{local}\\Microsoft\\Windows\\WER\\ReportArchive"),
                format!("{program_data}\\Microsoft\\Windows\\WER\\ReportQueue"), format!("{program_data}\\Microsoft\\Windows\\WER\\ReportArchive")], vec![]),
        rule("internet_cache", "İnternet Önbelleği", "WinINet geçici internet dosyaları.", false, "", vec![format!("{local}\\Microsoft\\Windows\\INetCache")], vec![]),
        rule("delivery_optimization", "Delivery Optimization Önbelleği", "Windows Update eşler arası indirme önbelleği.", true, "",
            vec![format!("{local}\\Microsoft\\Windows\\DeliveryOptimization"), format!("{windows}\\SoftwareDistribution\\DeliveryOptimization")], vec![]),
        rule("winget_cache", "winget Kurulum Önbelleği", "winget’in yeniden indirilebilir geçici kurulum dosyaları.", false, "",
            vec![format!("{temp}\\WinGet\\cache"), format!("{local}\\Microsoft\\WinGet\\Cache")], vec![]),
        rule("developer_cache", "Geliştirici Paket Önbellekleri", "npm, NuGet ve pip önbellekleri.", false, "",
            vec![format!("{local}\\npm-cache"), format!("{local}\\npm\\cache"), format!("{home}\\.nuget\\packages"), format!("{local}\\pip\\Cache")], vec![]),
        rule("dns", "DNS Önbelleği", "Çözülmüş alan adı kayıtlarını temizler.", false, "flushdns", vec![], vec![]),
        rule("recycle", "Geri Dönüşüm Kutusu", "Silinmiş dosyaları kalıcı olarak kaldırır.", false, "recycle", vec![], vec![]),
    ]
}

#[tauri::command]
fn disk_targets() -> Vec<Value> {
    cleanup_rules().into_iter().map(|rule| {
        let mut budget = 200_000u64;
        let mut size = 0u64;
        let mut count = 0u64;
        let mut available = false;
        for dir in &rule.dirs {
            if dir.exists() {
                available = true;
                let (dir_size, dir_count) = dir_stats(dir, &mut budget);
                size += dir_size;
                count += dir_count;
            }
        }
        for pattern in &rule.files {
            let matches = glob_files(&pattern.to_string_lossy());
            if !matches.is_empty() {
                available = true;
            }
            for file in matches {
                if let Ok(meta) = file.metadata() {
                    size += meta.len();
                    count += 1;
                }
            }
        }
        json!({
            "key": rule.key, "name": rule.name, "description": rule.description,
            "needsAdmin": rule.needs_admin, "action": rule.action,
            "available": available || !rule.action.is_empty(),
            "size": size, "count": count,
        })
    }).collect()
}

/// Sistem sürücüsüne ek olarak verilen sürücülerin kök Temp klasörlerini de tarar.
#[tauri::command]
fn disk_scan(drives: Option<Vec<String>>) -> Vec<Value> {
    let mut items = disk_targets();
    let system_drive = std::env::var("SystemDrive").unwrap_or_else(|_| "C:".into());
    let system_letter = system_drive.trim_end_matches(['\\', '/']).trim_end_matches(':').to_uppercase();
    for drive in drives.unwrap_or_default() {
        let letter = drive.trim_end_matches(['\\', '/']).trim_end_matches(':').to_uppercase();
        if letter.len() != 1 || letter == system_letter {
            continue;
        }
        let root = PathBuf::from(format!("{letter}:\\Temp"));
        if !root.exists() {
            continue;
        }
        let mut budget = 200_000u64;
        let (size, count) = dir_stats(&root, &mut budget);
        items.push(json!({
            "key": format!("drive_temp_{letter}"),
            "name": format!("{letter}: Temp"),
            "description": format!("{letter} sürücüsündeki kök Temp klasörü."),
            "needsAdmin": true, "action": "", "available": true, "size": size, "count": count,
        }));
    }
    items
}

/// Seçilen temizlik hedeflerini yürütür: klasör içeriklerini siler, özel eylemleri çalıştırır.
/// Sonuç her hedef için `CleanResult` biçimindedir; kısmi hatalar hedef bazında raporlanır.
#[tauri::command]
fn disk_clean(app: tauri::AppHandle, keys: Vec<String>, recycle_drives: Option<Vec<String>>) -> Result<Vec<Value>, String> {
    let selected: std::collections::HashSet<String> = keys.into_iter().collect();
    let mut results = Vec::new();
    for rule in cleanup_rules().into_iter().filter(|rule| selected.contains(rule.key)) {
        let mut freed = 0u64;
        let mut errors = 0u64;
        match rule.action {
            "flushdns" => {
                let output = Command::new("ipconfig").arg("/flushdns").output();
                if output.map(|out| !out.status.success()).unwrap_or(true) { errors += 1; }
            }
            "recycle" => {
                let mut script = String::from("Clear-RecycleBin -Force -ErrorAction SilentlyContinue\n");
                for drive in recycle_drives.clone().unwrap_or_default() {
                    let letter = drive.trim_end_matches(['\\', '/']).trim_end_matches(':').to_uppercase();
                    if letter.len() == 1 && letter.chars().all(|c| c.is_ascii_alphabetic()) {
                        script.push_str(&format!("Clear-RecycleBin -DriveLetter {letter} -Force -ErrorAction SilentlyContinue\n"));
                    }
                }
                let _ = run_powershell(&script);
            }
            _ => {
                for dir in &rule.dirs {
                    if !dir.exists() || dir.is_symlink() { continue; }
                    let Ok(entries) = fs::read_dir(dir) else { errors += 1; continue };
                    for entry in entries.flatten() {
                        let path = entry.path();
                        let Ok(file_type) = entry.file_type() else { continue };
                        let mut budget = 200_000u64;
                        let size = if file_type.is_dir() && !file_type.is_symlink() {
                            dir_stats(&path, &mut budget).0
                        } else {
                            entry.metadata().map(|meta| meta.len()).unwrap_or(0)
                        };
                        let outcome = if file_type.is_symlink() {
                            fs::remove_file(&path)
                        } else if file_type.is_dir() {
                            fs::remove_dir_all(&path)
                        } else {
                            fs::remove_file(&path)
                        };
                        match outcome {
                            Ok(()) => freed += size,
                            Err(_) => errors += 1,
                        }
                    }
                }
                for pattern in &rule.files {
                    for file in glob_files(&pattern.to_string_lossy()) {
                        if file.is_symlink() { continue; }
                        let size = file.metadata().map(|meta| meta.len()).unwrap_or(0);
                        match fs::remove_file(&file) {
                            Ok(()) => freed += size,
                            Err(_) => errors += 1,
                        }
                    }
                }
            }
        }
        let message = if errors == 0 {
            format!("{}: {:.1} MB temizlendi.", rule.name, freed as f64 / 1_048_576.0)
        } else {
            format!("{}: {} öğe silinemedi (yönetici izni gerekebilir).", rule.name, errors)
        };
        emit_log(&app, "disk", &message);
        results.push(json!({
            "key": rule.key,
            "name": rule.name,
            "ok": errors == 0,
            "freed": freed,
            "message": message,
        }));
    }
    Ok(results)
}

// ---------- Disk analizi ----------

const ANALYSIS_DEPTH: u32 = 3;
const ANALYSIS_MAX_NODES: u64 = 6000;

#[derive(Default)]
struct AnalysisState {
    extensions: std::collections::HashMap<String, (u64, u64)>,
    large: Vec<(String, u64)>,
    errors: Vec<String>,
    nodes: u64,
    folders: u64,
}

/// Bir klasörün toplam boyutunu ve dosya sayısını çıkarır (sembolik bağlantıları atlar).
pub(crate) fn walk_size(dir: &Path, depth: u32, state: &mut AnalysisState) -> (u64, u64) {
    if state.nodes >= ANALYSIS_MAX_NODES {
        return (0, 0);
    }
    state.nodes += 1;
    let mut size = 0u64;
    let mut files = 0u64;
    let Ok(entries) = fs::read_dir(dir) else {
        if state.errors.len() < 50 {
            state.errors.push(format!("{}: okunamadı", dir.display()));
        }
        return (0, 0);
    };
    for entry in entries.flatten() {
        let path = entry.path();
        let Ok(meta) = entry.metadata() else { continue };
        if meta.file_type().is_symlink() {
            continue;
        }
        if meta.is_file() {
            size += meta.len();
            files += 1;
            let extension = path.extension()
                .map(|ext| format!(".{}", ext.to_string_lossy().to_lowercase()))
                .unwrap_or_else(|| "(uzantısız)".to_string());
            let row = state.extensions.entry(extension).or_insert((0, 0));
            row.0 += meta.len();
            row.1 += 1;
            if meta.len() >= 20 * 1024 * 1024 && state.large.len() < 500 {
                state.large.push((path.display().to_string(), meta.len()));
            }
        } else if meta.is_dir() {
            state.folders += 1;
            let (child_size, child_files) = if depth < ANALYSIS_DEPTH {
                walk_size(&path, depth + 1, state)
            } else {
                let mut budget = 100_000u64;
                dir_stats(&path, &mut budget)
            };
            size += child_size;
            files += child_files;
        }
    }
    (size, files)
}

#[tauri::command]
fn analysis_scan(root: String) -> Result<Value, String> {
    let path = PathBuf::from(root.trim());
    if root.trim().is_empty() || !path.is_dir() {
        return Err("Geçerli bir klasör seçilmedi.".into());
    }
    let started = std::time::Instant::now();
    let mut state = AnalysisState::default();
    let (total, files) = walk_size(&path, 0, &mut state);

    let mut extensions: Vec<(String, u64, u64)> = state.extensions.into_iter().map(|(ext, (size, count))| (ext, size, count)).collect();
    extensions.sort_by(|a, b| b.1.cmp(&a.1));
    let mut large = state.large;
    large.sort_by(|a, b| b.1.cmp(&a.1));

    Ok(json!({
        "root": path.display().to_string(),
        "total": total,
        "files": files,
        "folders": state.folders,
        "topFiles": large.iter().take(60).map(|(p, s)| json!({ "path": p, "size": s })).collect::<Vec<_>>(),
        "extensions": extensions.iter().take(40).map(|(ext, size, count)| json!({ "extension": ext, "size": size, "files": count })).collect::<Vec<_>>(),
        "durationMs": started.elapsed().as_millis() as u64,
        "errors": state.errors,
    }))
}

// ---------- Dosya tarayıcı ----------

pub(crate) fn hash_file(file: &Path) -> std::io::Result<String> {
    let mut handle = fs::File::open(file)?;
    let mut hasher = Sha256::new();
    std::io::copy(&mut handle, &mut hasher)?;
    Ok(format!("{:x}", hasher.finalize()))
}

/// Seçilen köklerde yinelenen (SHA-256), büyük ve boş dosyaları tarar.
/// Sembolik bağlantılar izlenmez; tarama salt okunurdur.
#[tauri::command]
fn files_scan(roots: Vec<String>, min_size: Option<u64>, max_results: Option<u64>) -> Result<Value, String> {
    let started = std::time::Instant::now();
    let roots: Vec<PathBuf> = roots.into_iter().map(PathBuf::from).filter(|root| root.is_dir()).collect();
    let min_size = min_size.unwrap_or(1024 * 1024).clamp(1024, 1024 * 1024 * 1024);
    let max_results = max_results.unwrap_or(200_000).clamp(1000, 500_000);

    let mut by_size: std::collections::HashMap<u64, Vec<PathBuf>> = std::collections::HashMap::new();
    let mut large: Vec<(String, u64)> = Vec::new();
    let mut empty: Vec<(String, &'static str)> = Vec::new();
    let mut errors: Vec<String> = Vec::new();
    let mut scanned = 0u64;

    for root in &roots {
        let mut stack = vec![root.clone()];
        while let Some(dir) = stack.pop() {
            if scanned >= max_results {
                break;
            }
            let Ok(entries) = fs::read_dir(&dir) else {
                if errors.len() < 50 {
                    errors.push(format!("{}: okunamadı", dir.display()));
                }
                continue;
            };
            let mut children = 0u32;
            for entry in entries.flatten() {
                let path = entry.path();
                let Ok(meta) = entry.metadata() else { continue };
                if meta.file_type().is_symlink() || path.to_string_lossy().to_lowercase().ends_with(".disabled") {
                    continue;
                }
                children += 1;
                if meta.is_dir() {
                    stack.push(path);
                    continue;
                }
                if !meta.is_file() {
                    continue;
                }
                scanned += 1;
                if meta.len() == 0 {
                    if empty.len() < 500 {
                        empty.push((path.display().to_string(), "file"));
                    }
                    continue;
                }
                if meta.len() >= 20 * 1024 * 1024 && large.len() < 100 {
                    large.push((path.display().to_string(), meta.len()));
                }
                if meta.len() >= min_size {
                    by_size.entry(meta.len()).or_default().push(path);
                }
            }
            if children == 0 && dir != *root && empty.len() < 500 {
                empty.push((dir.display().to_string(), "folder"));
            }
        }
    }

    let mut duplicates: Vec<(String, u64, Vec<String>)> = Vec::new();
    let mut hashed = 0u32;
    for (size, candidates) in &by_size {
        if candidates.len() < 2 {
            continue;
        }
        let mut by_hash: std::collections::HashMap<String, Vec<String>> = std::collections::HashMap::new();
        for candidate in candidates {
            if hashed >= 20_000 {
                break;
            }
            match hash_file(candidate) {
                Ok(hash) => {
                    hashed += 1;
                    by_hash.entry(hash).or_default().push(candidate.display().to_string());
                }
                Err(error) => {
                    if errors.len() < 50 {
                        errors.push(format!("{}: {error}", candidate.display()));
                    }
                }
            }
        }
        for (hash, mut files) in by_hash {
            if files.len() < 2 {
                continue;
            }
            files.sort();
            duplicates.push((hash, *size, files));
        }
    }
    duplicates.sort_by(|a, b| (b.1 * (b.2.len() as u64 - 1)).cmp(&(a.1 * (a.2.len() as u64 - 1))));
    large.sort_by(|a, b| b.1.cmp(&a.1));
    empty.sort_by(|a, b| a.0.cmp(&b.0));
    let wasted: u64 = duplicates.iter().map(|(_, size, files)| size * (files.len() as u64 - 1)).sum();

    Ok(json!({
        "scanned": scanned,
        "duplicates": duplicates.iter().take(500).map(|(hash, size, files)| json!({ "hash": hash, "size": size, "files": files })).collect::<Vec<_>>(),
        "large": large.iter().take(100).map(|(p, s)| json!({ "path": p, "size": s })).collect::<Vec<_>>(),
        "empty": empty.iter().take(200).map(|(p, kind)| json!({ "path": p, "kind": kind, "size": 0 })).collect::<Vec<_>>(),
        "wasted": wasted,
        "durationMs": started.elapsed().as_millis() as u64,
        "errors": errors,
    }))
}

/// Tarama seçimlerini geri dönüşüm kutusuna veya kalıcı olarak siler.
/// Referans kökleri korunur; sistem klasörleri, hariç tutulanlar ve sembolik bağlantılar atlanır.
#[tauri::command]
fn file_delete(paths: Vec<String>, reference_roots: Vec<String>, mode: String) -> Result<Vec<Value>, String> {
    let references: Vec<PathBuf> = reference_roots.iter().map(|root| canonical_path(root)).collect();
    let recycle = mode != "permanent";
    let mut results = Vec::new();
    for item in paths {
        let target = plain_path(&canonical_path(&item));
        if references.iter().any(|root| is_inside_path(&target, root)) {
            results.push(json!({ "path": item, "ok": false, "message": "Referans klasör; atlandı." }));
            continue;
        }
        if target.parent().is_none() || is_system_folder(&target) || excluded_path(&target.to_string_lossy()) {
            results.push(json!({ "path": item, "ok": false, "message": "Korumalı veya hariç tutulan yol; atlandı." }));
            continue;
        }
        let meta = match fs::symlink_metadata(&target) {
            Ok(meta) => meta,
            Err(error) => {
                results.push(json!({ "path": item, "ok": false, "message": format!("Bulunamadı: {error}") }));
                continue;
            }
        };
        if meta.file_type().is_symlink() {
            results.push(json!({ "path": item, "ok": false, "message": "Sembolik bağlantı; atlandı." }));
            continue;
        }
        let outcome: Result<u64, String> = if recycle {
            let delete_call = if meta.is_dir() {
                format!("[Microsoft.VisualBasic.FileIO.FileSystem]::DeleteDirectory({path}, 'OnlyErrorDialogs', 'SendToRecycleBin')", path = ps_literal(&target.display().to_string()))
            } else {
                format!("[Microsoft.VisualBasic.FileIO.FileSystem]::DeleteFile({path}, 'OnlyErrorDialogs', 'SendToRecycleBin')", path = ps_literal(&target.display().to_string()))
            };
            let script = format!(
                "$ErrorActionPreference='Stop'\ntry {{\n  Add-Type -AssemblyName Microsoft.VisualBasic\n  {delete_call}\n  @{{ ok = $true }} | ConvertTo-Json -Compress\n}} catch {{\n  @{{ ok = $false; message = $_.Exception.Message }} | ConvertTo-Json -Compress\n}}",
            );
            match run_powershell(&script) {
                Ok(text) => match serde_json::from_str::<Value>(&text) {
                    Ok(value) if value.get("ok").and_then(Value::as_bool) == Some(true) => Ok(meta.len()),
                    Ok(value) => Err(value.get("message").and_then(Value::as_str).unwrap_or("Geri dönüşüm kutusuna taşınamadı.").to_string()),
                    Err(_) => Err("Geri dönüşüm kutusuna taşınamadı.".into()),
                },
                Err(error) => Err(error),
            }
        } else if meta.is_dir() {
            fs::remove_dir_all(&target).map(|()| 0).map_err(|error| error.to_string())
        } else {
            fs::remove_file(&target).map(|()| meta.len()).map_err(|error| error.to_string())
        };
        match outcome {
            Ok(freed) => results.push(json!({
                "path": item, "ok": true,
                "message": if recycle { "Geri dönüşüm kutusuna taşındı.".to_string() } else if freed >= 1024 { format!("{:.1} KB kalıcı silindi.", freed as f64 / 1024.0) } else { format!("{freed} bayt kalıcı silindi.") },
            })),
            Err(message) => results.push(json!({ "path": item, "ok": false, "message": message })),
        }
    }
    Ok(results)
}

// ---------- Sistem onarımı (tanılama) ----------

/// POC'ta yalnızca salt-okunur tanılamalar taşınır; onarım yazan türler reddedilir.
#[tauri::command]
fn repair_run(kind: String) -> Result<Value, String> {
    let drive = std::env::var("SystemDrive").unwrap_or_else(|_| "C:".into());
    let (program, args): (&str, Vec<String>) = match kind.as_str() {
        "dism-check" => ("DISM.exe", vec!["/Online".into(), "/Cleanup-Image".into(), "/CheckHealth".into()]),
        "dism-scan" => ("DISM.exe", vec!["/Online".into(), "/Cleanup-Image".into(), "/ScanHealth".into()]),
        "dism-analyze" => ("DISM.exe", vec!["/Online".into(), "/Cleanup-Image".into(), "/AnalyzeComponentStore".into()]),
        "sfc-verify" => ("cmd.exe", vec!["/d".into(), "/c".into(), "sfc /verifyonly".into()]),
        "chkdsk-scan" => ("chkdsk.exe", vec![drive, "/scan".into()]),
        _ => return Err("Bu onarım türü henüz Tauri POC'a taşınmadı (yalnızca salt-okunur tanılamalar).".into()),
    };
    let output = Command::new(program).args(&args).output().map_err(|error| error.to_string())?;
    let mut text = String::from_utf8_lossy(&output.stdout).to_string();
    text.push_str(&String::from_utf8_lossy(&output.stderr));
    Ok(json!({
        "kind": kind,
        "ok": output.status.success(),
        "code": output.status.code().unwrap_or(-1),
        "text": text.chars().take(20_000).collect::<String>(),
    }))
}

// ---------- Sürücü etiketleri ve izleyici penceresi ----------

const DRIVE_LABELS_SCRIPT: &str = r#"
$ErrorActionPreference = 'Stop'
$items = @(Get-CimInstance Win32_LogicalDisk -Filter 'DriveType=3' | ForEach-Object {
  [pscustomobject]@{ DeviceID = $_.DeviceID; VolumeName = $_.VolumeName; Caption = $_.Caption }
})
$items | ConvertTo-Json -Compress
"#;

#[tauri::command]
fn system_drive_labels() -> Result<Value, String> {
    let text = run_powershell(DRIVE_LABELS_SCRIPT)?;
    let value: Value = serde_json::from_str(&text).map_err(|error| format!("JSON ayrıştırılamadı: {error}"))?;
    let rows = match value {
        Value::Array(items) => items,
        other => vec![other],
    };
    let system_drive = std::env::var("SystemDrive").unwrap_or_else(|_| "C:".into()).to_uppercase();
    let mut labels = serde_json::Map::new();
    for row in rows {
        let device = row.get("DeviceID").and_then(Value::as_str).unwrap_or("");
        if device.is_empty() {
            continue;
        }
        let volume = row.get("VolumeName").and_then(Value::as_str).unwrap_or("");
        let caption = row.get("Caption").and_then(Value::as_str).unwrap_or("");
        let label = if !volume.is_empty() {
            volume.to_string()
        } else if device.eq_ignore_ascii_case(&system_drive) {
            "Windows".to_string()
        } else {
            caption.to_string()
        };
        labels.insert(device.to_string(), Value::String(label));
    }
    Ok(Value::Object(labels))
}

/// Her zaman üstte kalan küçük izleyici penceresini açar (varsa öne getirir).
#[tauri::command]
async fn window_monitor(app: tauri::AppHandle) -> Result<(), String> {
    use tauri::Manager;
    if let Some(existing) = app.get_webview_window("monitor") {
        existing.show().map_err(|error| error.to_string())?;
        existing.set_focus().map_err(|error| error.to_string())?;
        return Ok(());
    }
    tauri::WebviewWindowBuilder::new(&app, "monitor", tauri::WebviewUrl::App("index.html?view=monitor".into()))
        .title("Sistem izleyici")
        .inner_size(320.0, 230.0)
        .min_inner_size(260.0, 190.0)
        .always_on_top(true)
        .decorations(false)
        .resizable(true)
        .build()
        .map_err(|error| error.to_string())?;
    Ok(())
}

// ---------- winget listesi ve paket yedekleri ----------

/// winget export JSON'unu yedek girdilerine çevirir.
pub(crate) fn read_winget_export(file: &Path) -> Result<Vec<Value>, String> {
    let text = fs::read_to_string(file).map_err(|error| error.to_string())?;
    let data: Value = serde_json::from_str(&text).map_err(|error| error.to_string())?;
    let mut entries = Vec::new();
    if let Some(sources) = data.get("Sources").and_then(Value::as_array) {
        for source in sources {
            let source_name = source.get("SourceDetails")
                .and_then(|details| details.get("Identifier").or_else(|| details.get("Name")))
                .and_then(Value::as_str)
                .unwrap_or("winget")
                .to_string();
            for pkg in source.get("Packages").and_then(Value::as_array).into_iter().flatten() {
                let id = pkg.get("PackageIdentifier").and_then(Value::as_str).unwrap_or("").trim().to_string();
                if id.is_empty() {
                    continue;
                }
                let name = id.split('.').last().unwrap_or(&id).to_string();
                entries.push(json!({
                    "id": id, "name": name,
                    "version": pkg.get("Version").and_then(Value::as_str).unwrap_or("").trim(),
                    "source": source_name, "selected": true,
                }));
            }
        }
    }
    Ok(entries)
}

#[tauri::command]
fn package_read_backup(path: String) -> Result<Vec<Value>, String> {
    read_winget_export(&PathBuf::from(path))
}

/// Kurulu paketleri winget export ile yedekler; başarısızsa yarım dosya silinir.
#[tauri::command]
fn package_export() -> Result<Value, String> {
    let folder = app_data_dir().join("package_backups");
    fs::create_dir_all(&folder).map_err(|error| error.to_string())?;
    let stamp = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_secs()).unwrap_or(0);
    let target = folder.join(format!("paket-yedek-{stamp}.json"));
    let output = Command::new("winget")
        .args(["export", "-o", &target.display().to_string(), "--accept-source-agreements"])
        .output()
        .map_err(|error| error.to_string())?;
    if !output.status.success() {
        let _ = fs::remove_file(&target);
        return Err(format!("winget dışa aktarma başarısız: {}", String::from_utf8_lossy(&output.stderr).trim()));
    }
    let entries = read_winget_export(&target)?;
    if entries.is_empty() {
        let _ = fs::remove_file(&target);
        return Err("winget boş bir liste döndürdü; yedek oluşturulmadı.".into());
    }
    Ok(json!({ "ok": true, "path": target.display().to_string(), "count": entries.len(), "message": format!("{} paket yedeklendi.", entries.len()) }))
}

/// `winget pin list` tablosunu okur; "Blocking" türü pinleri işaretler.
#[tauri::command]
fn winget_pin_list() -> Vec<Value> {
    let Ok(text) = run_program("winget", &["pin", "list", "--disable-interactivity", "--nowarn"]) else { return Vec::new() };
    let lines: Vec<&str> = text.lines().collect();
    let Some(header_index) = lines.iter().position(|line| {
        let lower = line.to_lowercase();
        lower.contains("name") && lower.contains("id")
    }) else { return Vec::new() };
    let mut blocking = std::collections::HashMap::new();
    for line in &lines[header_index + 1..] {
        let is_block = line.to_lowercase().contains("block");
        for token in line.split_whitespace() {
            blocking.insert(token.to_string(), is_block);
        }
    }
    parse_winget_table(&text, false).into_iter().map(|row| {
        let ident = row.get("ident").and_then(Value::as_str).unwrap_or("").to_string();
        let is_blocking = *blocking.get(&ident).unwrap_or(&false);
        json!({
            "name": row.get("name").cloned().unwrap_or(Value::Null),
            "ident": ident,
            "version": row.get("version").cloned().unwrap_or(Value::Null),
            "pinnedVersion": row.get("version").cloned().unwrap_or(Value::Null),
            "blocking": is_blocking,
        })
    }).collect()
}

pub(crate) fn validate_package_ident(ident: &str) -> Result<String, String> {
    let value = ident.trim();
    if value.len() < 3 || value.len() > 128 || !value.chars().all(|c| c.is_ascii_alphanumeric() || ".-_+".contains(c)) {
        return Err("Geçersiz paket kimliği.".into());
    }
    Ok(value.to_string())
}

#[tauri::command]
fn winget_pin_add(ident: String) -> Result<Value, String> {
    let value = validate_package_ident(&ident)?;
    let output = Command::new("winget")
        .args(["pin", "add", "--id", &value, "--exact", "--blocking", "--accept-source-agreements", "--disable-interactivity", "--nowarn"])
        .output()
        .map_err(|error| error.to_string())?;
    if !output.status.success() {
        let detail = format!("{}{}", String::from_utf8_lossy(&output.stdout), String::from_utf8_lossy(&output.stderr));
        return Err(detail.trim().chars().take(400).collect());
    }
    Ok(json!({ "ok": true, "ident": value }))
}

#[tauri::command]
fn winget_pin_remove(ident: String) -> Result<Value, String> {
    let value = validate_package_ident(&ident)?;
    let output = Command::new("winget")
        .args(["pin", "remove", "--id", &value, "--exact", "--disable-interactivity", "--nowarn"])
        .output()
        .map_err(|error| error.to_string())?;
    if !output.status.success() {
        let detail = format!("{}{}", String::from_utf8_lossy(&output.stdout), String::from_utf8_lossy(&output.stderr));
        return Err(detail.trim().chars().take(400).collect());
    }
    Ok(json!({ "ok": true, "ident": value }))
}

#[tauri::command]
fn winget_list() -> Vec<Value> {
    match run_program("winget", &["list", "--disable-interactivity", "--nowarn", "--accept-source-agreements"]) {
        Ok(text) => parse_winget_table(&text, false),
        Err(_) => Vec::new(),
    }
}

/// package_backups klasöründeki JSON yedeklerini listeler.
#[tauri::command]
fn package_backup_list() -> Value {
    let folder = app_data_dir().join("package_backups");
    let mut items: Vec<Value> = Vec::new();
    if let Ok(entries) = fs::read_dir(&folder) {
        for entry in entries.flatten() {
            let path = entry.path();
            if !path.extension().map(|ext| ext.eq_ignore_ascii_case("json")).unwrap_or(false) {
                continue;
            }
            if let Ok(meta) = entry.metadata() {
                items.push(json!({
                    "name": entry.file_name().to_string_lossy(),
                    "path": path.display().to_string(),
                    "size": meta.len(),
                    "modified": meta.modified().ok().and_then(|time| time.duration_since(std::time::UNIX_EPOCH).ok()).map(|d| d.as_secs()).unwrap_or(0),
                }));
            }
        }
    }
    items.sort_by(|a, b| b["modified"].as_u64().unwrap_or(0).cmp(&a["modified"].as_u64().unwrap_or(0)));
    json!({ "folder": folder.display().to_string(), "items": items })
}

// ---------- Sistem ayarları (tweaks) ----------

#[tauri::command]
fn tweaks_list() -> Vec<Value> {
    TWEAKS.iter().map(|def| {
        let current = read_reg_value(def.hive, def.location, def.name);
        json!({
            "id": def.id, "title": def.title, "description": def.description, "category": def.category,
            "mode": "registry", "hive": def.hive, "location": def.location, "name": def.name,
            "value": def.value, "current": current,
            "applied": !current.is_empty() && current.eq_ignore_ascii_case(def.value),
            "admin": def.admin, "rebootRequired": false,
        })
    }).collect()
}

/// Ayarı uygular veya son yedekten geri yükler; yedek alınamazsa değişiklik yapılmaz.
#[tauri::command]
fn tweaks_set(id: String, apply: bool) -> Result<Value, String> {
    let def = TWEAKS.iter().find(|item| item.id == id).ok_or("Bilinmeyen ayar.")?;
    let backup_dir = app_data_dir().join("tweak_backups");
    fs::create_dir_all(&backup_dir).map_err(|error| error.to_string())?;
    let stamp = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_secs()).unwrap_or(0);
    let backup = backup_dir.join(format!("{}-{stamp}.reg", def.id));
    let key = format!("{}\\{}", def.hive, def.location);
    let _ = Command::new("reg.exe").args(["export", &key, &backup.display().to_string(), "/y"]).output();
    if !backup.exists() {
        return Err("Yedek alınamadı; ayar değiştirilmedi.".into());
    }
    let kind = match def.kind {
        "String" => "REG_SZ",
        "QWord" => "REG_QWORD",
        _ => "REG_DWORD",
    };
    let output = if apply {
        Command::new("reg.exe").args(["add", &key, "/v", def.name, "/t", kind, "/d", def.value, "/f"]).output()
    } else {
        Command::new("reg.exe").args(["import", &backup.display().to_string()]).output()
    }.map_err(|error| error.to_string())?;
    if !output.status.success() {
        return Err(String::from_utf8_lossy(&output.stderr).trim().to_string());
    }
    let current = read_reg_value(def.hive, def.location, def.name);
    Ok(json!({
        "id": def.id, "ok": true, "applied": apply, "current": current,
        "backupPath": backup.display().to_string(),
        "message": if apply { "Ayar uygulandı." } else { "Özgün ayar geri yüklendi." },
    }))
}

// ---------- Başlangıç süreleri ----------

const STARTUP_TIMINGS: &str = include_str!("startup-timings.ps1");

/// Komut veya işlem adından karşılaştırılabilir süreç anahtarı çıkarır.
pub(crate) fn process_key(value: &str) -> String {
    let text = value.trim();
    let token = if let Some(rest) = text.strip_prefix('"') {
        rest.split('"').next().unwrap_or(rest)
    } else {
        text.split_whitespace().next().unwrap_or(text)
    };
    let name = token.split(['\\', '/']).last().unwrap_or(token);
    name.trim_end_matches(".exe").to_lowercase()
}

/// Başlangıç öğelerini önyükleme sonrası ilk açılış saniyeleriyle eşleştirir.
#[tauri::command]
fn startup_timings() -> Result<Vec<Value>, String> {
    let items = startup_list()?;
    let text = run_powershell(STARTUP_TIMINGS)?;
    let value: Value = serde_json::from_str(&text).map_err(|error| format!("JSON ayrıştırılamadı: {error}"))?;
    let rows = match value.get("rows") {
        Some(Value::Array(items)) => items.clone(),
        Some(other) if !other.is_null() => vec![other.clone()],
        _ => Vec::new(),
    };
    let processes: Vec<(String, f64)> = rows.iter().map(|row| {
        (process_key(row.get("name").and_then(Value::as_str).unwrap_or("")), row.get("seconds").and_then(Value::as_f64).unwrap_or(0.0))
    }).collect();

    let mut matched: Vec<Value> = Vec::new();
    for item in items.as_array().into_iter().flatten() {
        let command = item.get("command").and_then(Value::as_str).unwrap_or("");
        let mut key = process_key(command);
        if key.is_empty() {
            key = process_key(item.get("name").and_then(Value::as_str).unwrap_or(""));
        }
        if key.is_empty() {
            continue;
        }
        if let Some(seconds) = processes.iter().filter(|(name, _)| *name == key).map(|(_, seconds)| *seconds).reduce(f64::min) {
            matched.push(json!({
                "name": item.get("name").cloned().unwrap_or(Value::Null),
                "processName": key,
                "seconds": seconds,
                "command": command,
            }));
        }
    }
    matched.sort_by(|a, b| a["seconds"].as_f64().unwrap_or(0.0).partial_cmp(&b["seconds"].as_f64().unwrap_or(0.0)).unwrap_or(std::cmp::Ordering::Equal));
    matched.truncate(10);
    Ok(matched)
}

// ---------- Kalıntı taraması (salt okunur) ----------

const LEFTOVER_QUERY: &str = r#"
$ErrorActionPreference = 'SilentlyContinue'
$name = __NAME__
$paths = @(
  'HKLM:\SOFTWARE\Microsoft\Windows\CurrentVersion\Uninstall\*',
  'HKLM:\SOFTWARE\WOW6432Node\Microsoft\Windows\CurrentVersion\Uninstall\*',
  'HKCU:\Software\Microsoft\Windows\CurrentVersion\Uninstall\*'
)
$found = Get-ItemProperty $paths | Where-Object { $_.DisplayName -and ($_.DisplayName -eq $name -or $_.DisplayName -like "*$name*") } | Select-Object -First 1
if ($found) {
  [pscustomobject]@{ name = [string]$found.DisplayName; installLocation = [string]$found.InstallLocation; displayIcon = [string]$found.DisplayIcon } | ConvertTo-Json -Compress
} else { '{}' }
"#;

pub(crate) fn is_system_folder(path: &Path) -> bool {
    let text = path.to_string_lossy().to_lowercase();
    let windows = std::env::var("WINDIR").unwrap_or_else(|_| "C:\\Windows".into()).to_lowercase();
    let trimmed = text.trim_end_matches('\\');
    text.starts_with(&windows) || trimmed == "c:" || trimmed == "d:"
}

/// Kurulu bir uygulamanın kurulum klasöründeki kalıntı adaylarını listeler; hiçbir şey silmez.
#[tauri::command]
fn apps_leftovers(name: String, ident: String) -> Result<Vec<Value>, String> {
    let safe_name = name.replace('\'', "''").chars().take(120).collect::<String>();
    let script = LEFTOVER_QUERY.replace("__NAME__", &format!("'{safe_name}'"));
    let text = run_powershell(&script)?;
    let entry: Value = serde_json::from_str(text.trim()).unwrap_or(json!({}));
    let mut items = Vec::new();
    if let Some(location) = entry.get("installLocation").and_then(Value::as_str).filter(|value| !value.trim().is_empty()) {
        let root = PathBuf::from(location.trim());
        if root.is_dir() && !is_system_folder(&root) {
            if let Ok(entries) = fs::read_dir(&root) {
                for entry in entries.flatten() {
                    let path = entry.path();
                    let Ok(meta) = entry.metadata() else { continue };
                    if meta.file_type().is_symlink() || is_system_folder(&path) {
                        continue;
                    }
                    let size = if meta.is_dir() {
                        let mut budget = 100_000u64;
                        dir_stats(&path, &mut budget).0
                    } else {
                        meta.len()
                    };
                    items.push(json!({
                        "path": path.display().to_string(),
                        "kind": if meta.is_dir() { "folder" } else { "file" },
                        "size": size,
                        "reason": format!("Kurulum klasörü kalıntısı ({ident})"),
                    }));
                }
            }
        }
    }
    items.sort_by(|a, b| b["size"].as_u64().unwrap_or(0).cmp(&a["size"].as_u64().unwrap_or(0)));
    Ok(items)
}

// ---------- Optimizasyon profilleri ----------

pub(crate) fn profile(id: &str, title: &str, icon: &str, description: &str, tweak_ids: &[&str]) -> Value {
    let known: std::collections::HashSet<&str> = TWEAKS.iter().map(|def| def.id).collect();
    json!({
        "id": id, "title": title, "icon": icon, "description": description,
        "tweakIds": tweak_ids.iter().filter(|tweak| known.contains(**tweak)).collect::<Vec<_>>(),
    })
}

#[tauri::command]
fn profile_list() -> Vec<Value> {
    vec![
        profile("competitive-gamer", "Rekabetçi Oyuncu", "Gamepad2", "Ağ gecikmesini azaltan ve oyun önceliğini artıran ayarlar; görsel efektler sadeleştirilir.",
            &["tcp-ack-frequency", "tcp-no-delay", "network-throttling-index", "ecn", "rsc", "dca", "dns-cache-ttl", "tcp-timestamps", "game-dvr", "hags", "mmcss", "power-plan", "visual-effects", "min-animate"]),
        profile("low-latency-network", "Düşük Gecikme Ağ", "Globe", "NIC güç yönetimi, SMB/NetBIOS, DNS önbelleği ve TCP ayarları üzerinde odaklanır.",
            &["tcp-ack-frequency", "tcp-no-delay", "network-throttling-index", "ecn", "rsc", "dns-cache-ttl", "nic-power-saving", "smb1", "netbios", "dca", "tcp-timestamps"]),
        profile("balanced", "Dengeli Optimizasyon", "Scale", "Güvenlik ve kullanılabilirliği koruyan orta düzey performans ayarları.",
            &["game-dvr", "mmcss", "storage-sense", "visual-effects", "fast-startup", "taskbar-search", "snap-assist", "recent-files", "feedback-frequency", "sysmain"]),
        profile("safe-privacy", "Güvenli Gizlilik", "Lock", "Telemetri, reklam kimliği, konum, Copilot/Recall ve gereksiz hizmetleri kapatır.",
            &["diagtrack", "advertising-id", "tailored-experiences", "activity-history", "web-search", "cortana", "copilot", "recall", "location", "feedback-frequency", "instrumentation", "remote-registry", "xbl-auth", "dmwappush"]),
    ]
}

// ---------- Kötü amaçlı yazılım taraması ----------

const MALWARE_PRELUDE: &str = include_str!("malware/prelude.ps1");
const MALWARE_ENGINES: &[(&str, &str)] = &[
    ("signatures", include_str!("malware/signatures.ps1")),
    ("heuristics", include_str!("malware/heuristics.ps1")),
    ("scripts", include_str!("malware/scripts.ps1")),
    ("integrity", include_str!("malware/integrity.ps1")),
    ("persistence", include_str!("malware/persistence.ps1")),
    ("defender", include_str!("malware/defender.ps1")),
    ("hosts", include_str!("malware/hosts.ps1")),
    ("browser", include_str!("malware/browser.ps1")),
];

/// Çıktıdaki ilk JSON değerini ayıklar; PowerShell'in ek metinlerini yok sayar.
pub(crate) fn extract_json(text: &str) -> Result<Value, String> {
    let start = text.find(|c| c == '{' || c == '[').ok_or("PowerShell JSON döndürmedi.")?;
    let mut stream = serde_json::Deserializer::from_str(&text[start..]).into_iter::<Value>();
    stream.next().ok_or_else(|| "PowerShell JSON çıktısı eksik.".to_string())?.map_err(|error| error.to_string())
}

/// Motor betiğini zaman aşımıyla çalıştırır; çıktı dosyaya yazılır (boru tıkanması olmaz).
pub(crate) fn run_engine_script(engine: &str, script: &str, timeout: Duration) -> Result<String, String> {
    let stamp = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_millis()).unwrap_or(0);
    let file = std::env::temp_dir().join(format!("pars-malware-{engine}-{}-{stamp}.ps1", std::process::id()));
    let output_file = file.with_extension("out");
    fs::write(&file, format!("\u{FEFF}$ProgressPreference = 'SilentlyContinue'\n[Console]::OutputEncoding = [System.Text.Encoding]::UTF8\n{MALWARE_PRELUDE}\n{script}"))
        .map_err(|error| error.to_string())?;
    let stdout = fs::File::create(&output_file).map_err(|error| error.to_string())?;
    let child = Command::new("powershell.exe")
        .args(["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-File"])
        .arg(&file)
        .stdout(stdout)
        .stderr(std::process::Stdio::null())
        .spawn();
    let result = match child {
        Ok(mut child) => {
            let started = std::time::Instant::now();
            loop {
                match child.try_wait() {
                    Ok(Some(_)) => break Ok(()),
                    Ok(None) if started.elapsed() > timeout => {
                        let _ = child.kill();
                        break Err("zaman aşımı".to_string());
                    }
                    Ok(None) => std::thread::sleep(Duration::from_millis(100)),
                    Err(error) => break Err(error.to_string()),
                }
            }
        }
        Err(error) => Err(error.to_string()),
    };
    let text = fs::read_to_string(&output_file).unwrap_or_default();
    let _ = fs::remove_file(&file);
    let _ = fs::remove_file(&output_file);
    result.map(|_| text)
}

fn malware_cancelled() -> &'static Mutex<std::collections::HashSet<String>> {
    static CANCELLED: std::sync::OnceLock<Mutex<std::collections::HashSet<String>>> = std::sync::OnceLock::new();
    CANCELLED.get_or_init(|| Mutex::new(std::collections::HashSet::new()))
}

/// Çalışan taramayı motorlar arasında durdurur; o an çalışan motor kendi zaman aşımıyla biter.
#[tauri::command]
fn cancel_malware_scan(request_id: String) {
    if let Ok(mut set) = malware_cancelled().lock() { set.insert(request_id); }
}

fn malware_is_cancelled(request_id: &Option<String>) -> bool {
    request_id.as_ref()
        .map(|id| malware_cancelled().lock().map(|set| set.contains(id)).unwrap_or(false))
        .unwrap_or(false)
}

/// Seçilen motorlarla salt-okunur kötü amaçlı yazılım denetimi yapar.
#[tauri::command]
fn malware_scan(engines: Vec<String>, request_id: Option<String>) -> Result<Value, String> {
    if let Some(id) = &request_id {
        if let Ok(mut set) = malware_cancelled().lock() { set.remove(id); }
    }
    let selected: Vec<&(&str, &str)> = MALWARE_ENGINES.iter()
        .filter(|(id, _)| engines.is_empty() || engines.iter().any(|engine| engine == id))
        .collect();
    let started = std::time::Instant::now();
    let mut findings: Vec<Value> = Vec::new();
    let mut scanned = serde_json::Map::new();
    for (id, script) in selected {
        if malware_is_cancelled(&request_id) { break; }
        let mut count = 0u64;
        match run_engine_script(id, script, Duration::from_secs(30)).and_then(|text| extract_json(&text)) {
            Ok(value) => {
                let items = match &value {
                    Value::Array(items) => {
                        count = items.len() as u64;
                        items.clone()
                    }
                    Value::Object(record) => {
                        count = record.get("scanned").and_then(Value::as_u64).unwrap_or(0);
                        record.get("findings").and_then(Value::as_array).cloned().unwrap_or_default()
                    }
                    _ => Vec::new(),
                };
                for mut entry in items {
                    if entry.is_object() && entry.get("engine").is_none() {
                        entry["engine"] = json!(id);
                    }
                    findings.push(entry);
                }
            }
            Err(error) => findings.push(json!({
                "id": format!("{id}-engine-error"), "engine": id, "severity": "info",
                "title": "Tarama motoru tamamlanamadı", "detail": error,
            })),
        }
        scanned.insert(id.to_string(), json!(count));
    }
    Ok(json!({
        "findings": findings,
        "scanned": scanned,
        "durationMs": started.elapsed().as_millis() as u64,
    }))
}

// ---------- Kabuk eklentileri ----------

const SHELL_EXT_SCAN: &str = include_str!("shell-ext-scan.ps1");

/// Sağ tık menüsü eklentilerini kayıt defterinden listeler (salt okunur).
#[tauri::command]
fn shell_ext_list() -> Result<Value, String> {
    let text = run_powershell(SHELL_EXT_SCAN)?;
    if text.trim().is_empty() {
        return Ok(json!([]));
    }
    let value: Value = serde_json::from_str(&text).map_err(|error| format!("JSON ayrıştırılamadı: {error}"))?;
    Ok(if value.is_array() { value } else { json!([value]) })
}

// ---------- Sürücü taraması ----------

const DRIVERS_SCAN: &str = include_str!("drivers-scan.ps1");

/// Kurulu sürücüleri ve Windows Update'teki sürücü güncellemelerini tarar (salt okunur).
#[tauri::command]
fn drivers_scan() -> Result<Value, String> {
    let text = run_powershell(DRIVERS_SCAN)?;
    serde_json::from_str(&text).map_err(|error| format!("JSON ayrıştırılamadı: {error}"))
}

// ---------- Kayıt defteri taraması ----------

const REGISTRY_SCAN: &str = include_str!("registry-scan.ps1");
const REG_SCAN_SCOPES: &[&str] = &["uninstall", "app-paths", "com-shell", "com-hijack", "file-assoc", "service", "shared-dll", "font", "odbc"];

/// Mevcut PowerShell tarama betiğini seçilen kapsamlarla çalıştırır (salt okunur).
#[tauri::command]
fn registry_scan(state: tauri::State<RegistryState>, scopes: Option<Vec<String>>) -> Result<Value, String> {
    let selected: Vec<&str> = match scopes {
        Some(list) if !list.is_empty() => REG_SCAN_SCOPES.iter().copied().filter(|scope| list.iter().any(|item| item == scope)).collect(),
        _ => REG_SCAN_SCOPES.to_vec(),
    };
    let scopes_json = serde_json::to_string(&selected).map_err(|error| error.to_string())?;
    let script = REGISTRY_SCAN.replace("__SCOPES__", &scopes_json);
    let text = run_powershell(&script)?;
    let result: Value = serde_json::from_str(&text).map_err(|error| format!("JSON ayrıştırılamadı: {error}"))?;
    if let Ok(mut last) = state.0.lock() {
        *last = Some(result.clone());
    }
    Ok(result)
}

/// Son tarama raporunu JSON veya CSV olarak uygulama veri klasörüne yazar.
#[tauri::command]
fn registry_export(state: tauri::State<RegistryState>, format: String) -> Result<Value, String> {
    let last = state.0.lock().map_err(|error| error.to_string())?.clone().ok_or("Önce bir tarama yapın.")?;
    let issues = last.get("issues").and_then(Value::as_array).cloned().unwrap_or_default();
    let folder = app_data_dir().join("reports");
    fs::create_dir_all(&folder).map_err(|error| error.to_string())?;
    let stamp = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_secs()).unwrap_or(0);
    if format == "csv" {
        let mut lines = vec!["kategori;risk;ad;kok;anahtar;deger;oneri".to_string()];
        for issue in &issues {
            let cell = |key: &str| issue.get(key).and_then(Value::as_str).unwrap_or("").replace([';', '\n', '\r'], " ");
            lines.push(format!("{};{};{};{};{};{};{}",
                cell("category"), cell("risk"), cell("name"), cell("label"), cell("key"), cell("valueName"), cell("recommendation")));
        }
        let file = folder.join(format!("kayit-defteri-{stamp}.csv"));
        fs::write(&file, lines.join("\r\n")).map_err(|error| error.to_string())?;
        Ok(json!({ "ok": true, "path": file.display().to_string(), "message": "CSV raporu kaydedildi." }))
    } else {
        let file = folder.join(format!("kayit-defteri-{stamp}.json"));
        fs::write(&file, serde_json::to_string_pretty(&last).map_err(|error| error.to_string())?).map_err(|error| error.to_string())?;
        Ok(json!({ "ok": true, "path": file.display().to_string(), "message": "JSON raporu kaydedildi." }))
    }
}

// ---------- Güvenlik duvarı ----------

/// Etkin gelen izin kurallarını denetler; geniş kapsam, programsız kural ve
/// var olmayan program yolu risk olarak işaretlenir. Kural değiştirilmez.
const FIREWALL_SCRIPT: &str = r#"
$ErrorActionPreference = 'SilentlyContinue'
$appMap = @{}
Get-NetFirewallApplicationFilter | ForEach-Object { $appMap[[string]$_.InstanceID] = [string]$_.Program }
$addrMap = @{}
Get-NetFirewallAddressFilter | ForEach-Object { $key = [string]$_.InstanceID; if (-not $addrMap.ContainsKey($key)) { $addrMap[$key] = (@($_.RemoteAddress) -join ',') } }
$rows = foreach ($rule in (Get-NetFirewallRule -Direction Inbound -Enabled True -Action Allow)) {
  $key = [string]$rule.InstanceID
  $program = [Environment]::ExpandEnvironmentVariables([string]$appMap[$key])
  $remote = [string]$addrMap[$key]
  $risk = 'info'
  $reasons = @()
  if ($remote -match '(?i)^any$|0\.0\.0\.0/0|::/0') { $risk = 'medium'; $reasons += 'Geniş uzak kapsam' }
  if (-not $program) { if ($risk -eq 'info') { $risk = 'medium' }; $reasons += 'Program belirtilmemiş' }
  elseif (-not (Test-Path -LiteralPath $program)) { $risk = 'critical'; $reasons += 'Program yolu yok' }
  [pscustomobject]@{
    name = [string]$rule.DisplayName
    program = $program
    remote = $remote
    risk = $risk
    reason = ($reasons -join '; ')
  }
}
@($rows | Where-Object { $_.risk -ne 'info' } | Select-Object -First 300) | ConvertTo-Json -Compress
"#;

#[tauri::command]
fn firewall_scan() -> Result<Value, String> {
    let text = run_powershell(FIREWALL_SCRIPT)?;
    if text.trim().is_empty() {
        return Ok(json!([]));
    }
    let value: Value = serde_json::from_str(&text).map_err(|error| format!("JSON ayrıştırılamadı: {error}"))?;
    Ok(if value.is_array() { value } else { json!([value]) })
}

// ---------- Yok sayılan güncellemeler ----------

pub(crate) fn toggle_ignored(rule: Value, add: bool) -> Result<Vec<Value>, String> {
    let file = app_data_dir().join("ignored-updates.json");
    let mut data: Value = fs::read_to_string(&file)
        .ok()
        .and_then(|text| serde_json::from_str(&text).ok())
        .unwrap_or(json!({ "version": 1, "rules": [] }));
    let ident = rule.get("ident").and_then(Value::as_str).unwrap_or("").trim().to_lowercase();
    let source = rule.get("source").and_then(Value::as_str).unwrap_or("").trim().to_lowercase();
    if ident.is_empty() || source.is_empty() {
        return Err("Geçersiz kural.".into());
    }
    let available = rule.get("available").and_then(Value::as_str).unwrap_or("").to_string();
    let mut rules = data.get("rules").and_then(Value::as_array).cloned().unwrap_or_default();
    rules.retain(|item| {
        !(item.get("ident").and_then(Value::as_str).unwrap_or("").eq_ignore_ascii_case(&ident)
            && item.get("source").and_then(Value::as_str).unwrap_or("").eq_ignore_ascii_case(&source)
            && item.get("available").and_then(Value::as_str).unwrap_or("") == available)
    });
    if add {
        rules.push(json!({
            "name": rule.get("name").and_then(Value::as_str).unwrap_or(&ident),
            "ident": ident, "source": source, "available": available,
            "ignoredAt": now_seconds().to_string(),
        }));
    }
    data["rules"] = Value::Array(rules.clone());
    fs::create_dir_all(app_data_dir()).map_err(|error| error.to_string())?;
    fs::write(&file, serde_json::to_string_pretty(&data).map_err(|error| error.to_string())?).map_err(|error| error.to_string())?;
    Ok(rules)
}

#[tauri::command]
fn updates_ignore(rule: Value) -> Result<Vec<Value>, String> {
    toggle_ignored(rule, true)
}

#[tauri::command]
fn updates_unignore(rule: Value) -> Result<Vec<Value>, String> {
    toggle_ignored(rule, false)
}

// ---------- Gizlilik ayarları ----------

struct PrivacyDef {
    id: &'static str,
    title: &'static str,
    description: &'static str,
    category: &'static str,
    hive: &'static str,
    location: &'static str,
    name: &'static str,
    value: &'static str,
}

const PRIVACY_DEFS: &[PrivacyDef] = &[
    PrivacyDef { id: "telemetry", title: "Telemetriyi en aza indir", description: "Windows tanılama verisi gönderimini temel düzeye çeker (HKLM ilke ayarı, yönetici gerektirir).", category: "telemetry", hive: "HKLM", location: "SOFTWARE\\Policies\\Microsoft\\Windows\\DataCollection", name: "AllowTelemetry", value: "1" },
    PrivacyDef { id: "advertising", title: "Reklam kimliğini kapat", description: "Uygulamaların kişiselleştirilmiş reklam için reklam kimliğini kullanmasını engeller.", category: "privacy", hive: "HKCU", location: "Software\\Microsoft\\Windows\\CurrentVersion\\AdvertisingInfo", name: "Enabled", value: "0" },
    PrivacyDef { id: "web-search", title: "Arama önerilerini kapat", description: "Başlat menüsü aramasında web sonuçlarını ve Bing önerilerini gizler.", category: "privacy", hive: "HKCU", location: "Software\\Microsoft\\Windows\\CurrentVersion\\Search", name: "BingSearchEnabled", value: "0" },
    PrivacyDef { id: "widgets", title: "Widget panelini kapat", description: "Windows 11 görev çubuğundaki Widgets/Haberler düğmesini gizler.", category: "interface", hive: "HKCU", location: "Software\\Microsoft\\Windows\\CurrentVersion\\Explorer\\Advanced", name: "TaskbarDa", value: "0" },
    PrivacyDef { id: "news", title: "Haber ve ilgi alanlarını kapat", description: "Görev çubuğundaki haber akışını devre dışı bırakır.", category: "interface", hive: "HKCU", location: "Software\\Microsoft\\Windows\\CurrentVersion\\Explorer\\Advanced", name: "ShowNewsAndInterests", value: "0" },
    PrivacyDef { id: "extensions", title: "Dosya uzantılarını göster", description: "Bilinen dosya türlerinin uzantılarını gizlemeyi kaldırır; zararlı çift uzantıları görünür kılar.", category: "interface", hive: "HKCU", location: "Software\\Microsoft\\Windows\\CurrentVersion\\Explorer\\Advanced", name: "HideFileExt", value: "0" },
    PrivacyDef { id: "hidden", title: "Gizli dosyaları göster", description: "Gizli dosya ve klasörleri Gezgin’de görünür yapar.", category: "interface", hive: "HKCU", location: "Software\\Microsoft\\Windows\\CurrentVersion\\Explorer\\Advanced", name: "Hidden", value: "1" },
];

pub(crate) fn read_reg_value(hive: &str, location: &str, name: &str) -> String {
    let key = format!("{hive}\\{location}");
    let Ok(output) = Command::new("reg.exe").args(["query", &key, "/v", name]).output() else { return String::new() };
    if !output.status.success() {
        return String::new();
    }
    let text = String::from_utf8_lossy(&output.stdout);
    for line in text.lines() {
        let trimmed = line.trim();
        if !trimmed.starts_with(name) {
            continue;
        }
        let rest = trimmed[name.len()..].trim_start();
        let data = rest.split_whitespace().skip(1).collect::<Vec<_>>().join(" ");
        if rest.starts_with("REG_DWORD") {
            if let Some(hex) = data.strip_prefix("0x") {
                return u64::from_str_radix(hex, 16).map(|value| value.to_string()).unwrap_or_default();
            }
        }
        return data;
    }
    String::new()
}

#[tauri::command]
fn privacy_list() -> Vec<Value> {
    PRIVACY_DEFS.iter().map(|def| {
        let current = read_reg_value(def.hive, def.location, def.name);
        json!({
            "id": def.id, "title": def.title, "description": def.description, "category": def.category,
            "hive": def.hive, "location": def.location, "name": def.name, "value": def.value,
            "current": current,
            "applied": !current.is_empty() && current.eq_ignore_ascii_case(def.value),
        })
    }).collect()
}

// ---------- Uygulama güncelleme kontrolü ----------

const UPDATE_SOURCE: &str = "https://pars-sistem-yonetici.github.io/pars-sistem-yoneticisi/downloads";

pub(crate) fn clean_version(value: &str) -> String {
    let text = value.trim().trim_start_matches(['v', 'V']);
    let mut out = String::new();
    let mut dots = 0;
    for c in text.chars() {
        if c.is_ascii_digit() {
            out.push(c);
        } else if c == '.' && dots < 2 {
            out.push('.');
            dots += 1;
        } else {
            break;
        }
    }
    out.trim_end_matches('.').to_string()
}

pub(crate) fn version_parts(value: &str) -> [u64; 3] {
    let mut parts = [0u64; 3];
    for (index, part) in clean_version(value).split('.').take(3).enumerate() {
        parts[index] = part.parse().unwrap_or(0);
    }
    parts
}

pub(crate) fn compare_versions(left: &str, right: &str) -> std::cmp::Ordering {
    version_parts(left).cmp(&version_parts(right))
}

/// Varsayılan güncelleme kaynağındaki manifesti okuyup sürümü karşılaştırır (salt okunur).
#[tauri::command]
fn update_check() -> Result<Value, String> {
    let url = format!("{UPDATE_SOURCE}/latest.json");
    let script = format!("$ProgressPreference='SilentlyContinue'; Invoke-RestMethod -Uri '{url}' -UseBasicParsing | ConvertTo-Json -Compress");
    let text = run_powershell(&script)?;
    let manifest: Value = serde_json::from_str(&text).map_err(|error| format!("Güncelleme bildirimi geçersiz: {error}"))?;
    let version = clean_version(manifest.get("version").and_then(Value::as_str).unwrap_or(""));
    if version.is_empty() {
        return Err("Güncelleme bildiriminde geçerli sürüm yok.".into());
    }
    let current = env!("CARGO_PKG_VERSION");
    let available = compare_versions(&version, current).is_gt();
    Ok(json!({
        "available": available,
        "currentVersion": current,
        "latestVersion": version,
        "notes": manifest.get("notes").and_then(Value::as_str).unwrap_or(""),
        "message": if available { format!("{current} -> {version}") } else { format!("Güncel sürüm: {current}") },
    }))
}

/// Electron tarafındaki `externalUrl` doğrulayıcısıyla aynı HTTPS allowlist'i.
pub(crate) fn open_external_allowed(url: &str) -> bool {
    let Some(rest) = url.strip_prefix("https://") else { return false };
    let authority = rest.split(['/', '?', '#']).next().unwrap_or("");
    let host = authority.rsplit('@').next().unwrap_or("")
        .split(':').next().unwrap_or("")
        .trim_matches(['[', ']']).to_ascii_lowercase();
    [
        "github.com", "www.github.com", "buymeacoffee.com", "www.buymeacoffee.com",
        "pars-sistem-yonetici.github.io",
    ].contains(&host.as_str())
}

#[tauri::command]
fn open_external(url: String) -> Result<(), String> {
    let trimmed = url.trim();
    if trimmed.len() > 2048 { return Err("Adres çok uzun.".into()); }
    if !open_external_allowed(trimmed) {
        return Err("Yalnızca uygulamaya ait HTTPS bağlantıları açılabilir.".into());
    }
    // `start` ilk tırnaklı değişkeni başlık sanır; boş başlık verip URL'yi tırnaklıyoruz.
    let quoted = format!("\"{}\"", trimmed.replace('"', "%22"));
    Command::new("cmd").args(["/C", "start", "", &quoted]).spawn().map_err(|e| e.to_string())?;
    Ok(())
}

pub(crate) fn open_path_allowed(path: &Path) -> bool {
    let local = std::env::var("LOCALAPPDATA")
        .map(PathBuf::from).unwrap_or_else(|_| app_data_dir().join("..").join("Local"));
    let downloads = std::env::var("USERPROFILE")
        .map(|home| PathBuf::from(home).join("Downloads"))
        .unwrap_or_else(|_| app_data_dir().join("Downloads"));
    let allowed = [
        app_data_dir(),
        downloads,
        local.join("ParsSistemYoneticisi"),
        std::env::temp_dir(),
    ];
    let denied = [
        std::env::var("SystemRoot").map(PathBuf::from).unwrap_or_else(|_| PathBuf::from("C:\\Windows")),
        std::env::var("ProgramFiles").map(PathBuf::from).unwrap_or_else(|_| PathBuf::from("C:\\Program Files")),
        std::env::var("ProgramFiles(x86)").map(PathBuf::from).unwrap_or_else(|_| PathBuf::from("C:\\Program Files (x86)")),
    ];
    if path.parent().is_none() { return false; }
    if denied.iter().any(|root| is_inside_path(path, root)) { return false; }
    if allowed.iter().any(|root| is_inside_path(path, root)) { return true; }
    SESSION_FOLDERS.get()
        .map(|folders| folders.lock().map(|folders| folders.iter().any(|root| is_inside_path(path, root))).unwrap_or(false))
        .unwrap_or(false)
}

#[tauri::command]
fn open_path(path: String) -> Result<(), String> {
    let trimmed = path.trim();
    if trimmed.is_empty() || trimmed.len() > 4096 { return Err("Yol geçersiz.".into()); }
    let target = plain_path(&canonical_path(trimmed));
    if !open_path_allowed(&target) {
        return Err("Bu yol açma izni verilen klasörlerde değil.".into());
    }
    if target.is_dir() {
        Command::new("explorer.exe").arg(&target).spawn().map_err(|e| e.to_string())?;
    } else {
        Command::new("explorer.exe").arg("/select,").arg(&target).spawn().map_err(|e| e.to_string())?;
    }
    Ok(())
}

#[tauri::command]
fn app_update_folder() -> String {
    let dir = app_data_dir().join("updates");
    let _ = fs::create_dir_all(&dir);
    dir.display().to_string()
}

/// En yeni meta dosyasındaki özgün değeri döner.
pub(crate) fn latest_original(folder: &Path, id: &str) -> Option<String> {
    let prefix = format!("{id}-");
    let mut files: Vec<PathBuf> = fs::read_dir(folder).ok()?.flatten()
        .map(|entry| entry.path())
        .filter(|path| {
            let name = path.file_name().map(|name| name.to_string_lossy().to_string()).unwrap_or_default();
            name.starts_with(&prefix) && name.ends_with(".json")
        })
        .collect();
    files.sort();
    let text = fs::read_to_string(files.pop()?).ok()?;
    let value: Value = serde_json::from_str(&text).ok()?;
    Some(value.get("original").and_then(Value::as_str).unwrap_or("").to_string())
}

/// Gizlilik ayarını uygular veya özgün değeri geri yazar; yedek alınamazsa değişiklik yapılmaz.
#[tauri::command]
fn privacy_set(id: String, apply: bool) -> Result<Value, String> {
    let def = PRIVACY_DEFS.iter().find(|item| item.id == id).ok_or("Bilinmeyen gizlilik ayarı.")?;
    let backup_dir = app_data_dir().join("privacy_backups");
    fs::create_dir_all(&backup_dir).map_err(|error| error.to_string())?;
    let stamp = now_seconds();
    let backup = backup_dir.join(format!("{}-{stamp}.reg", def.id));
    let meta_file = backup_dir.join(format!("{}-{stamp}.json", def.id));
    let key = format!("{}\\{}", def.hive, def.location);
    let _ = Command::new("reg.exe").args(["export", &key, &backup.display().to_string(), "/y"]).output();
    if !backup.exists() {
        return Err("Yedek alınamadı; ayar değiştirilmedi.".into());
    }
    let output = if apply {
        let original = read_reg_value(def.hive, def.location, def.name);
        fs::write(&meta_file, json!({ "hive": def.hive, "location": def.location, "name": def.name, "original": original }).to_string())
            .map_err(|error| error.to_string())?;
        let numeric = !def.value.is_empty() && def.value.chars().all(|c| c.is_ascii_digit());
        let kind = if numeric { "REG_DWORD" } else { "REG_SZ" };
        Command::new("reg.exe").args(["add", &key, "/v", def.name, "/t", kind, "/d", def.value, "/f"]).output()
    } else {
        // Anahtar başka süreçlerce açıkken tüm anahtarı içe aktarmak başarısız olur;
        // özgün değer tek tek geri yazılır.
        let original = latest_original(&backup_dir, def.id).ok_or("Geri alınacak özgün değer bulunamadı.")?;
        if original.is_empty() {
            Command::new("reg.exe").args(["delete", &key, "/v", def.name, "/f"]).output()
        } else {
            let kind = if original.chars().all(|c| c.is_ascii_digit()) { "REG_DWORD" } else { "REG_SZ" };
            Command::new("reg.exe").args(["add", &key, "/v", def.name, "/t", kind, "/d", &original, "/f"]).output()
        }
    }.map_err(|error| error.to_string())?;
    if !output.status.success() {
        return Err(String::from_utf8_lossy(&output.stderr).trim().to_string());
    }
    let current = read_reg_value(def.hive, def.location, def.name);
    Ok(json!({
        "id": def.id, "ok": true, "applied": apply, "current": current,
        "backupPath": backup.display().to_string(),
        "message": if apply { "Ayar uygulandı." } else { "Özgün ayar geri yüklendi." },
    }))
}

// ---------- Yerel API sunucusu (yalnızca 127.0.0.1) ----------

/// Son kayıt defteri taramasının sonucu; rapor dışa aktarmada kullanılır.
#[derive(Default)]
struct RegistryState(Mutex<Option<Value>>);

#[derive(Default)]
struct ApiState {
    stop: Arc<AtomicBool>,
    handle: Mutex<Option<std::thread::JoinHandle<()>>>,
}

pub(crate) fn now_seconds() -> u64 {
    std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_secs()).unwrap_or(0)
}

pub(crate) fn handle_http(stream: &mut std::net::TcpStream) {
    let mut buffer = [0u8; 2048];
    let Ok(read) = stream.read(&mut buffer) else { return };
    let request = String::from_utf8_lossy(&buffer[..read]);
    let path = request.lines().next().and_then(|line| line.split_whitespace().nth(1)).unwrap_or("/");
    let (status, body) = match path {
        "/api/health" => ("200 OK", json!({
            "ok": true, "platform": "windows", "version": env!("CARGO_PKG_VERSION"), "timestamp": now_seconds(),
        }).to_string()),
        "/api/power-plans" => ("200 OK", json!({ "plans": power_plans().unwrap_or_default() }).to_string()),
        "/api/apps" => ("200 OK", match apps_installed() {
            Ok(value) => json!({ "apps": value }).to_string(),
            Err(error) => json!({ "error": error }).to_string(),
        }),
        "/api/updates" => ("200 OK", json!({ "updates": updates_list("all".to_string()) }).to_string()),
        _ => ("404 Not Found", json!({ "error": "not found" }).to_string()),
    };
    let response = format!(
        "HTTP/1.1 {status}\r\nContent-Type: application/json; charset=utf-8\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}",
        body.as_bytes().len(),
    );
    let _ = stream.write_all(response.as_bytes());
}

#[tauri::command]
fn api_server_start(state: tauri::State<ApiState>, port: u16) -> Result<String, String> {
    let mut handle = state.handle.lock().map_err(|error| error.to_string())?;
    if handle.is_some() {
        return Ok("API sunucusu zaten çalışıyor.".into());
    }
    let listener = TcpListener::bind(("127.0.0.1", port)).map_err(|error| error.to_string())?;
    listener.set_nonblocking(true).map_err(|error| error.to_string())?;
    state.stop.store(false, Ordering::Relaxed);
    let stop = state.stop.clone();
    *handle = Some(std::thread::spawn(move || {
        while !stop.load(Ordering::Relaxed) {
            match listener.accept() {
                Ok((mut stream, _)) => handle_http(&mut stream),
                Err(error) if error.kind() == std::io::ErrorKind::WouldBlock => std::thread::sleep(Duration::from_millis(150)),
                Err(_) => break,
            }
        }
    }));
    Ok(format!("API sunucusu 127.0.0.1:{port} üzerinde başladı."))
}

#[tauri::command]
fn api_server_stop(state: tauri::State<ApiState>) -> String {
    state.stop.store(true, Ordering::Relaxed);
    if let Ok(mut handle) = state.handle.lock() {
        if let Some(thread) = handle.take() {
            let _ = thread.join();
        }
    }
    "API sunucusu durduruldu.".into()
}

#[tauri::command]
fn api_server_status(state: tauri::State<ApiState>) -> Value {
    let running = state.handle.lock().map(|handle| handle.is_some()).unwrap_or(false);
    json!({ "ok": true, "running": running })
}

// ---------- Pencere ve sağ tık menüsü ----------

#[tauri::command]
fn window_is_maximized(window: tauri::Window) -> Result<bool, String> {
    window.is_maximized().map_err(|error| error.to_string())
}

#[tauri::command]
fn window_action(window: tauri::Window, action: String) -> Result<(), String> {
    match action.as_str() {
        "minimize" => window.minimize(),
        "maximize" => {
            if window.is_maximized().unwrap_or(false) { window.unmaximize() } else { window.maximize() }
        }
        "close" => window.close(),
        "close-to-tray" => window.hide(),
        _ => return Err("Bilinmeyen pencere işlemi.".into()),
    }.map_err(|error| error.to_string())
}

/// Windows 10 klasik menüsü etkinse InprocServer32 anahtarı vardır.
#[tauri::command]
fn context_menu_status() -> Value {
    let key = "HKCU\\Software\\Classes\\CLSID\\{86ca1aa0-34aa-4e8b-a509-50c905bae2a2}\\InprocServer32";
    let exists = Command::new("reg.exe").args(["query", key]).output().map(|out| out.status.success()).unwrap_or(false);
    json!({ "style": if exists { "windows10" } else { "windows11" }, "detected": true })
}

// ---------- DNS ve çökme raporları ----------

#[tauri::command]
fn dns_providers() -> Vec<Value> {
    vec![
        json!({ "id": "cloudflare", "name": "Cloudflare", "primary": "1.1.1.1", "secondary": "1.0.0.1" }),
        json!({ "id": "google", "name": "Google", "primary": "8.8.8.8", "secondary": "8.8.4.4" }),
        json!({ "id": "quad9", "name": "Quad9", "primary": "9.9.9.9", "secondary": "149.112.112.112" }),
        json!({ "id": "adguard", "name": "AdGuard", "primary": "94.140.14.14", "secondary": "94.140.15.15" }),
        json!({ "id": "opendns", "name": "OpenDNS", "primary": "208.67.222.222", "secondary": "208.67.220.220" }),
    ]
}

const DNS_PROVIDER_DATA: &[(&str, &str, &str, &str)] = &[
    ("cloudflare", "Cloudflare", "1.1.1.1", "1.0.0.1"),
    ("google", "Google", "8.8.8.8", "8.8.4.4"),
    ("quad9", "Quad9", "9.9.9.9", "149.112.112.112"),
    ("adguard", "AdGuard", "94.140.14.14", "94.140.15.15"),
    ("opendns", "OpenDNS", "208.67.222.222", "208.67.220.220"),
];

/// nslookup çıktısındaki "14 ms" benzeri gecikmeyi çeker.
pub(crate) fn parse_latency(text: &str) -> Option<u64> {
    let lower = text.to_lowercase();
    let index = lower.find("ms")?;
    let prefix = lower[..index].trim_end();
    let digits: String = prefix.chars().rev().take_while(|c| c.is_ascii_digit()).collect::<String>().chars().rev().collect();
    digits.parse().ok()
}

/// Her sağlayıcıyı iki kez nslookup ile ölçer; en düşük gecikmeyi raporlar. Salt okunur.
#[tauri::command]
fn dns_benchmark() -> Value {
    let sample_host = "example.com";
    let mut rows = Vec::new();
    for (id, name, primary, secondary) in DNS_PROVIDER_DATA {
        let mut samples: Vec<u64> = Vec::new();
        for _ in 0..2 {
            if let Ok(output) = Command::new("nslookup.exe")
                .args(["-timeout=2", "-retry=0", sample_host, primary])
                .output()
            {
                let text = format!("{}{}", String::from_utf8_lossy(&output.stdout), String::from_utf8_lossy(&output.stderr));
                if let Some(ms) = parse_latency(&text) {
                    samples.push(ms);
                }
            }
        }
        rows.push(json!({
            "id": id, "name": name, "primary": primary, "secondary": secondary,
            "latencyMs": samples.iter().min().copied(),
            "ok": !samples.is_empty(),
        }));
    }
    json!({ "rows": rows, "sample": sample_host })
}

const DNS_CURRENT_SCRIPT: &str = r#"
$ErrorActionPreference = 'SilentlyContinue'
$items = @()
foreach ($adapter in (Get-NetAdapter -ErrorAction SilentlyContinue | Where-Object { $_.Status -eq 'Up' })) {
  $addresses = @(Get-DnsClientServerAddress -InterfaceIndex $adapter.InterfaceIndex -AddressFamily IPv4 -ErrorAction SilentlyContinue | Select-Object -ExpandProperty ServerAddresses)
  $items += [pscustomobject]@{ name = [string]$adapter.Name; index = [int]$adapter.InterfaceIndex; servers = @($addresses | Where-Object { $_ }) }
}
[pscustomobject]@{ adapters = @($items) } | ConvertTo-Json -Depth 5 -Compress
"#;

#[tauri::command]
fn dns_current() -> Result<Value, String> {
    let text = run_powershell(DNS_CURRENT_SCRIPT)?;
    let value: Value = serde_json::from_str(&text).map_err(|error| format!("JSON ayrıştırılamadı: {error}"))?;
    let adapters = match value.get("adapters") {
        Some(Value::Array(items)) => items.clone(),
        Some(other) if !other.is_null() => vec![other.clone()],
        _ => Vec::new(),
    };
    Ok(json!({
        "adapters": adapters,
        "message": if adapters.is_empty() { "Etkin ağ bağdaştırıcısı bulunamadı.".to_string() } else { format!("{} etkin bağdaştırıcı bulundu.", adapters.len()) },
    }))
}

/// DNS değişikliğinden önce zorunlu kayıt defteri yedeği alır; başarısızsa değişiklik yapılmaz.
pub(crate) fn dns_mandatory_backup(stamp: &str) -> Result<String, String> {
    const BACKUP_KEY: &str = "SYSTEM\\CurrentControlSet\\Services\\Tcpip\\Parameters\\Interfaces";
    let folder = app_data_dir().join("dns_backups");
    fs::create_dir_all(&folder).map_err(|error| error.to_string())?;
    let file = folder.join(format!("interfaces_{stamp}.reg"));
    let output = Command::new("reg.exe")
        .args(["export", BACKUP_KEY, &file.display().to_string(), "/y"])
        .output()
        .map_err(|error| error.to_string())?;
    if !output.status.success() || !file.exists() || fs::metadata(&file).map(|m| m.len() < 20).unwrap_or(true) {
        return Err("DNS arabirim kayıt defteri yedeği alınamadı; değişiklik yapılmadı.".into());
    }
    Ok(file.display().to_string())
}

/// Sağlayıcı uygular veya DHCP'ye döndürür. Yedek ve önceki değerler kaydedilir.
pub(crate) fn dns_change(provider: Option<(&str, &str, &str, &str)>, label: &str) -> Result<Value, String> {
    let stamp = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_millis()).unwrap_or(0).to_string();
    let current = dns_current()?;
    let previous = current.get("adapters").and_then(Value::as_array).map(|adapters| {
        adapters.iter()
            .filter_map(|adapter| adapter.get("servers").and_then(Value::as_array))
            .flat_map(|servers| servers.iter().cloned())
            .collect::<Vec<_>>()
    }).unwrap_or_default();
    let backup_path = dns_mandatory_backup(&stamp)?;
    let folder = app_data_dir().join("dns_backups");
    fs::write(
        folder.join(format!("{label}_{stamp}.json")),
        json!({ "at": stamp, "adapters": current.get("adapters"), "provider": provider.map(|(id, _, primary, secondary)| json!({ "id": id, "primary": primary, "secondary": secondary })) }).to_string(),
    ).map_err(|error| error.to_string())?;

    let (addresses, action, id, name) = match provider {
        Some((id, name, primary, secondary)) => (
            format!("@('{primary}','{secondary}')"),
            "Set-DnsClientServerAddress -InterfaceIndex $idx -ServerAddresses $addresses -ErrorAction Stop".to_string(),
            id, name,
        ),
        None => (
            "@()".to_string(),
            "Set-DnsClientServerAddress -InterfaceIndex $idx -ResetServerAddresses -ErrorAction Stop".to_string(),
            "dhcp", "DHCP",
        ),
    };
    let script = format!(r#"
$ErrorActionPreference = 'Stop'
$addresses = {addresses}
$indexes = @(Get-NetAdapter -ErrorAction SilentlyContinue | Where-Object {{ $_.Status -eq 'Up' }} | ForEach-Object {{ [int]$_.InterfaceIndex }})
if ($indexes.Count -eq 0) {{ throw 'Etkin ağ bağdaştırıcısı bulunamadı.' }}
foreach ($idx in $indexes) {{
  {action}
  Write-Output ('DNS: ' + $idx)
}}
'DNS_OK'
"#);
    let text = run_powershell(&script)?;
    if !text.contains("DNS_OK") {
        return Err(text.trim().chars().take(300).collect());
    }
    let count = current.get("adapters").and_then(Value::as_array).map(|v| v.len()).unwrap_or(0);
    Ok(json!({
        "ok": true,
        "id": id,
        "backupPath": backup_path,
        "previous": previous,
        "message": if provider.is_some() {
            format!("{name} DNS sunucuları {count} bağdaştırıcıya uygulandı.")
        } else {
            "DNS sunucuları DHCP'den alınacak şekilde sıfırlandı.".to_string()
        },
    }))
}

#[tauri::command]
fn dns_switch(app: tauri::AppHandle, id: String) -> Result<Value, String> {
    let provider = DNS_PROVIDER_DATA.iter().find(|(item, _, _, _)| *item == id)
        .copied().ok_or("Bilinmeyen DNS sağlayıcısı.")?;
    let result = dns_change(Some(provider), "switch")?;
    emit_log(&app, "dns", result.get("message").and_then(Value::as_str).unwrap_or("DNS değiştirildi."));
    Ok(result)
}

#[tauri::command]
fn dns_reset(app: tauri::AppHandle) -> Result<Value, String> {
    let result = dns_change(None, "reset")?;
    emit_log(&app, "dns", result.get("message").and_then(Value::as_str).unwrap_or("DNS sıfırlandı."));
    Ok(result)
}

/// Çökme raporu klasöründeki JSON dosyalarını siler.
#[tauri::command]
fn crash_reports_delete_all() -> Value {
    let folder = app_data_dir().join("crash-reports");
    let mut deleted = 0u32;
    if let Ok(entries) = fs::read_dir(&folder) {
        for entry in entries.flatten() {
            let path = entry.path();
            if path.extension().map(|ext| ext.eq_ignore_ascii_case("json")).unwrap_or(false) && fs::remove_file(&path).is_ok() {
                deleted += 1;
            }
        }
    }
    json!({ "ok": true, "message": format!("{deleted} rapor silindi.") })
}

/// Kimliği verilen tek çökme raporunu siler.
#[tauri::command]
fn crash_reports_delete(id: String) -> Value {
    let folder = app_data_dir().join("crash-reports");
    let Ok(entries) = fs::read_dir(&folder) else {
        return json!({ "ok": false, "message": "Çökme raporu klasörü bulunamadı." });
    };
    for entry in entries.flatten() {
        let path = entry.path();
        if !path.extension().map(|ext| ext.eq_ignore_ascii_case("json")).unwrap_or(false) { continue; }
        let matches = fs::read_to_string(&path).ok()
            .and_then(|text| serde_json::from_str::<Value>(&text).ok())
            .and_then(|value| value.get("id").and_then(Value::as_str).map(|value| value == id))
            .unwrap_or(false);
        if matches {
            return match fs::remove_file(&path) {
                Ok(()) => json!({ "ok": true, "message": "Rapor silindi." }),
                Err(error) => json!({ "ok": false, "message": error.to_string() }),
            };
        }
    }
    json!({ "ok": false, "message": "Çökme raporu bulunamadı." })
}

/// Aynı veri klasöründeki çökme raporlarını (JSON) en yeniden eskiye döner.
#[tauri::command]
fn crash_reports_list() -> Vec<Value> {
    let Ok(entries) = fs::read_dir(app_data_dir().join("crash-reports")) else { return Vec::new() };
    let mut reports: Vec<Value> = entries.flatten()
        .filter(|entry| entry.path().extension().map(|ext| ext == "json").unwrap_or(false))
        .filter_map(|entry| fs::read_to_string(entry.path()).ok())
        .filter_map(|text| serde_json::from_str::<Value>(&text).ok())
        .collect();
    reports.sort_by(|a, b| b.get("timestamp").and_then(Value::as_str).unwrap_or("").cmp(a.get("timestamp").and_then(Value::as_str).unwrap_or("")));
    reports
}

// ---------- Yedek ve veri yolları ----------

pub(crate) fn local_app_data() -> PathBuf {
    PathBuf::from(std::env::var("LOCALAPPDATA").unwrap_or_else(|_| "C:\\Users\\user\\AppData\\Local".into()))
}

#[tauri::command]
fn registry_backup_path() -> String {
    local_app_data().join("ParsSistemYoneticisi").join("registry_backups").display().to_string()
}

#[tauri::command]
fn firewall_backup_path() -> String {
    local_app_data().join("ParsSistemYoneticisi").join("firewall_backups").display().to_string()
}

#[tauri::command]
fn repair_backup_folder() -> String {
    app_data_dir().join("repair_backups").display().to_string()
}

#[tauri::command]
fn locale_folder() -> String {
    app_data_dir().join("translations").display().to_string()
}

#[tauri::command]
fn package_backup_folder() -> String {
    app_data_dir().join("package_backups").display().to_string()
}

#[tauri::command]
fn tweaks_backup_folder() -> String {
    let dir = app_data_dir().join("tweak_backups");
    let _ = fs::create_dir_all(&dir);
    dir.display().to_string()
}

/// Dil sözlüğü: Türkçe kaynak metin olduğu için boş; diğer diller translations/<kod>.json.
#[tauri::command]
fn locale_dictionary(language: String) -> Value {
    if language == "tr" {
        return json!({});
    }
    let file = app_data_dir().join("translations").join(format!("{language}.json"));
    fs::read_to_string(file)
        .ok()
        .and_then(|text| serde_json::from_str::<Value>(&text).ok())
        .unwrap_or(json!({}))
}

/// Yerleşik diller + translations klasöründeki gerçek çeviri dosyaları.
#[tauri::command]
fn locale_list() -> Vec<String> {
    let mut codes: std::collections::BTreeSet<String> = ["tr", "en"].iter().map(|code| code.to_string()).collect();
    if let Ok(entries) = fs::read_dir(app_data_dir().join("translations")) {
        for entry in entries.flatten() {
            let name = entry.file_name().to_string_lossy().to_string();
            if let Some(code) = name.strip_suffix(".json") {
                codes.insert(code.to_string());
            }
        }
    }
    codes.into_iter().collect()
}

#[tauri::command]
fn cleanup_log_path() -> String {
    local_app_data().join("ParsSistemYoneticisi").join("logs").join("disk-cleanup.jsonl").display().to_string()
}

// ---------- Zamanlanmış görevler ----------

/// Ana uygulamayla aynı veri klasörü (geçiş sırasında ayarlar korunur).
pub(crate) fn app_data_dir() -> PathBuf {
    let base = std::env::var("APPDATA").unwrap_or_else(|_| ".".into());
    PathBuf::from(base).join("pars-sistem-yoneticisi-ts")
}

#[tauri::command]
fn schedule_list() -> Vec<Value> {
    let Ok(text) = fs::read_to_string(app_data_dir().join("schedules.json")) else { return Vec::new() };
    let Ok(value) = serde_json::from_str::<Value>(&text) else { return Vec::new() };
    value.as_array().cloned().unwrap_or_default()
}

/// Geçerli önyükleme zamanı (ms); kayıtlı yeniden başlatma kuralları buna göre tazelenir.
fn current_boot_ms() -> u64 {
    let now = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH)
        .map(|duration| duration.as_millis() as u64).unwrap_or(0);
    let ticks = run_powershell("[Environment]::TickCount64").ok()
        .and_then(|text| text.trim().parse::<u64>().ok())
        .unwrap_or(0);
    now.saturating_sub(ticks)
}

/// Yeniden başlatma bekleyen kurulum/güncelleme kayıtları (aynı önyüklemeye ait olanlar).
#[tauri::command]
fn pending_restarts() -> Vec<Value> {
    const TOLERANCE_MS: u64 = 3 * 60 * 1000;
    let path = app_data_dir().join("pending-restarts.json");
    let Ok(text) = fs::read_to_string(&path) else { return Vec::new() };
    let Ok(value) = serde_json::from_str::<Value>(&text) else { return Vec::new() };
    let stored_boot = value.get("bootTime").and_then(Value::as_u64).unwrap_or(0);
    let current = current_boot_ms();
    if stored_boot == 0 || current.abs_diff(stored_boot) > TOLERANCE_MS {
        return Vec::new();
    }
    value.get("rules").and_then(Value::as_array).cloned().unwrap_or_default().into_iter().filter(|rule| {
        rule.get("name").and_then(Value::as_str).is_some()
            && rule.get("ident").and_then(Value::as_str).is_some()
            && rule.get("source").and_then(Value::as_str).is_some()
            && matches!(rule.get("operation").and_then(Value::as_str), Some("install" | "update" | "uninstall"))
            && rule.get("code").and_then(Value::as_i64).is_some()
            && rule.get("recordedAt").and_then(Value::as_str).is_some()
    }).collect()
}

/// Yok sayılan güncelleme kuralları (aynı veri klasöründeki ignored-updates.json).
#[tauri::command]
fn ignored_updates_list() -> Vec<Value> {
    let Ok(text) = fs::read_to_string(app_data_dir().join("ignored-updates.json")) else { return Vec::new() };
    let Ok(value) = serde_json::from_str::<Value>(&text) else { return Vec::new() };
    value.get("rules").and_then(Value::as_array).cloned().unwrap_or_default()
}

// ---------- Gerçek arayüz penceresi ----------

/// Gerçek React arayüzünü ayrı pencerede açar (window.api adaptörü enjekte edilmiş).
#[tauri::command]
async fn window_real_ui(app: tauri::AppHandle) -> Result<(), String> {
    if let Some(existing) = app.get_webview_window("real-ui") {
        existing.show().map_err(|error| error.to_string())?;
        existing.set_focus().map_err(|error| error.to_string())?;
        return Ok(());
    }
    tauri::WebviewWindowBuilder::new(&app, "real-ui", tauri::WebviewUrl::App("real/index.html".into()))
        .title("Pars Sistem Yöneticisi - Gerçek arayüz")
        .inner_size(1280.0, 820.0)
        .min_inner_size(1020.0, 640.0)
        .build()
        .map_err(|error| error.to_string())?;
    Ok(())
}

// ---------- Tepsi simgesi ----------

pub(crate) fn build_tray(app: &tauri::AppHandle) -> tauri::Result<()> {
    let show = MenuItem::with_id(app, "show", "Pencereyi göster", true, None::<&str>)?;
    let monitor = MenuItem::with_id(app, "monitor", "Sistem izleyici", true, None::<&str>)?;
    let quit = MenuItem::with_id(app, "quit", "Çıkış", true, None::<&str>)?;
    let menu = Menu::with_items(app, &[&show, &monitor, &quit])?;
    let icon = tauri::image::Image::from_bytes(include_bytes!("../icons/tray.png"))?;
    TrayIconBuilder::with_id("main-tray")
        .icon(icon)
        .tooltip("Pars Sistem Yöneticisi")
        .menu(&menu)
        .show_menu_on_left_click(false)
        .on_menu_event(|app, event| match event.id.as_ref() {
            "show" => {
                if let Some(window) = app.get_webview_window("main") {
                    let _ = window.show();
                    let _ = window.set_focus();
                }
            }
            "monitor" => {
                let handle = app.clone();
                tauri::async_runtime::spawn(async move { let _ = window_monitor(handle).await; });
            }
            "quit" => app.exit(0),
            _ => {}
        })
        .on_tray_icon_event(|tray, event| {
            if matches!(event, TrayIconEvent::DoubleClick { .. }) {
                let app = tray.app_handle();
                if let Some(window) = app.get_webview_window("main") {
                    let _ = window.show();
                    let _ = window.set_focus();
                }
            }
        })
        .build(app)?;
    Ok(())
}

#[tauri::command]
fn tray_set_update_count(app: tauri::AppHandle, count: u32) -> Value {
    let label = if count > 0 {
        format!("Pars Sistem Yöneticisi - {count} güncelleme")
    } else {
        "Pars Sistem Yöneticisi".to_string()
    };
    match app.tray_by_id("main-tray") {
        Some(tray) => {
            let ok = tray.set_tooltip(Some(&label)).is_ok();
            json!({ "ok": ok, "tray": true, "label": label })
        }
        None => json!({ "ok": false, "tray": false, "label": label }),
    }
}

pub(crate) fn main() {
    tauri::Builder::default()
        .plugin(tauri_plugin_updater::Builder::new().build())
        .invoke_handler(tauri::generate_handler![
            power_plans,
            power_set,
            list_processes,
            system_snapshot,
            settings_get,
            settings_set,
            system_drives,
            updates_list,
            package_manager_status,
            package_search,
            package_details,
            winget_source_update,
            winget_install,
            winget_upgrade,
            winget_upgrade_all,
            winget_uninstall,
            winget_download,
            uninstall_app,
            install_queue,
            update_queue,
            install_cancel,
            update_queue_cancel,
            scan_leftovers_batch,
            cancel_leftovers,
            package_import,
            pick_folders,
            pick_scan_folders,
            pick_package_list,
            app_update_download,
            app_update_install,
            network_speed,
            pending_restarts,
            apps_installed,
            startup_list,
            startup_set,
            disk_targets,
            disk_scan,
            disk_clean,
            analysis_scan,
            files_scan,
            file_delete,
            repair_run,
            schedule_list,
            schedule_save,
            schedule_run,
            ignored_updates_list,
            updates_ignore,
            updates_unignore,
            registry_backup_path,
            firewall_backup_path,
            repair_backup_folder,
            locale_folder,
            dns_providers,
            dns_current,
            dns_benchmark,
            dns_switch,
            dns_reset,
            crash_reports_list,
            crash_reports_delete,
            crash_reports_delete_all,
            locale_list,
            locale_dictionary,
            package_backup_folder,
            prereq_scan,
            prereq_install,
            prereq_auto_install,
            tweaks_backup_folder,
            cleanup_log_path,
            open_external,
            open_path,
            app_update_folder,
            window_is_maximized,
            window_action,
            context_menu_status,
            context_menu_set,
            shell_extension_set,
            managed_policy_files,
            managed_policy_save,
            managed_policy_apply,
            autorun_set,
            winget_version,
            update_check,
            api_server_start,
            api_server_stop,
            api_server_status,
            privacy_list,
            privacy_set,
            firewall_scan,
            firewall_set,
            firewall_delete,
            system_drive_labels,
            window_monitor,
            registry_scan,
            registry_export,
            registry_delete,
            drivers_scan,
            drivers_backup,
            drivers_download,
            drivers_install,
            bloatware_scan,
            bloatware_remove,
            shell_ext_list,
            malware_scan,
            cancel_malware_scan,
            delete_leftovers,
            malware_quarantine,
            malware_quarantine_list,
            malware_quarantine_restore,
            malware_quarantine_delete,
            malware_delete_files,
            malware_export_report,
            tweaks_list,
            tweaks_set,
            profile_list,
            profile_apply,
            startup_timings,
            apps_leftovers,
            winget_pin_list,
            winget_pin_add,
            winget_pin_remove,
            winget_list,
            package_backup_list,
            package_read_backup,
            package_export,
            tray_set_update_count,
            window_real_ui
        ])
        .setup(|app| {
            build_tray(app.handle())?;
            Ok(())
        })
        .manage(ApiState::default())
        .manage(RegistryState::default())
        .run(tauri::generate_context!())
        .expect("Tauri uygulaması başlatılamadı");
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn yerellestirilmis_guc_plani_ayristirilir() {
        let output = concat!(
            "Existing Power Schemes (* Active)\r\n",
            "-----------------------------------\r\n",
            "Power Scheme GUID: 381b4222-f694-41f0-9685-ff5bb260df2e  (Dengeli) *\r\n",
            "Power Scheme GUID: 8c5e7fda-e8bf-4a96-9a85-a6e23a8c635c  (Yüksek performans)\r\n",
        );
        let plans = parse_power_plans(output);
        assert_eq!(plans.len(), 2);
        assert_eq!(plans[0]["guid"], "381b4222-f694-41f0-9685-ff5bb260df2e");
        assert_eq!(plans[0]["name"], "Dengeli");
        assert_eq!(plans[0]["active"], true);
        assert_eq!(plans[1]["active"], false);
    }

    #[test]
    fn winget_uyari_satirlari_ayiklanir() {
        assert!(is_notice_row(&["2 packages found.", "", "", "", ""]));
        assert!(is_notice_row(&["2 upgrades available.", "", "", "", ""]));
        assert!(is_notice_row(&["No package found matching input criteria.", "", "", "", ""]));
        assert!(!is_notice_row(&["7-Zip", "7zip.7zip", "26.06", "", "winget"]));
    }

    #[test]
    fn surum_karsilastirma() {
        assert_eq!(clean_version("v3.2.0"), "3.2.0");
        assert_eq!(clean_version("3.2"), "3.2");
        assert!(compare_versions("3.2.0", "3.1.9").is_gt());
        assert!(compare_versions("3.2", "3.2.0").is_eq());
        assert!(compare_versions("2.9.9", "3.0.0").is_lt());
    }

    #[test]
    fn nslookup_gecikmesi_ayristirilir() {
        assert_eq!(parse_latency("Yanıt süresi: 14 ms"), Some(14));
        assert_eq!(parse_latency("Response time: 8ms"), Some(8));
        assert_eq!(parse_latency("No response from server"), None);
    }

    #[test]
    fn glob_eslesmesi() {
        assert!(glob_match("thumbcache_*.db", "thumbcache_96.db"));
        assert!(glob_match("thumbcache_*.db", "THUMBCACHE_32.DB"));
        assert!(!glob_match("thumbcache_*.db", "iconcache_32.db"));
        assert!(glob_match("abc", "abc"));
        assert!(!glob_match("abc", "abcd"));
    }

    #[test]
    fn disk_analizi_boyut_ve_uzanti() {
        let dir = std::env::temp_dir().join(format!("pars-analysis-test-{}", std::process::id()));
        fs::create_dir_all(dir.join("alt")).unwrap();
        fs::write(dir.join("a.txt"), vec![0u8; 2048]).unwrap();
        fs::write(dir.join("alt").join("b.log"), vec![0u8; 1024]).unwrap();
        let mut state = AnalysisState::default();
        let (total, files) = walk_size(&dir, 0, &mut state);
        assert_eq!(total, 3072);
        assert_eq!(files, 2);
        assert_eq!(state.extensions.get(".txt").copied(), Some((2048, 1)));
        assert_eq!(state.extensions.get(".log").copied(), Some((1024, 1)));
        fs::remove_dir_all(&dir).ok();
    }

    #[test]
    fn harici_baglanti_allowlisti() {
        assert!(open_external_allowed("https://github.com/pars-sistem-yonetici"));
        assert!(open_external_allowed("https://pars-sistem-yonetici.github.io/x?y=1"));
        assert!(!open_external_allowed("http://github.com/pars-sistem-yonetici"));
        assert!(!open_external_allowed("https://evil.example.com/"));
        assert!(!open_external_allowed("https://github.com.evil.example.com/"));
        assert!(!open_external_allowed("file:///C:/Windows/System32/calc.exe"));
    }

    #[test]
    fn winget_show_ayristirilir() {
        let text = concat!(
            "Found 7-Zip [7zip.7zip]\r\n",
            "Version: 26.06\r\n",
            "Publisher: Igor Pavlov\r\n",
            "Description: 7-Zip is a file archiver.\r\n",
            "Homepage: https://www.7-zip.org\r\n",
            "Installer Url: https://example.com/7zip.msi\r\n",
            "Installer Type: msi\r\n",
            "Download Size: 1.52 MB\r\n",
        );
        let details = parse_winget_show(text);
        assert_eq!(details["publisher"], "Igor Pavlov");
        assert_eq!(details["available"], "26.06");
        assert_eq!(details["downloadUrl"], "https://example.com/7zip.msi");
        assert_eq!(parse_download_size(&details["sizeText"].as_str().unwrap().to_string()), Some(1593835));
    }

    #[test]
    fn indirme_boyutu_birimleri() {
        assert_eq!(parse_download_size("512 B"), Some(512));
        assert_eq!(parse_download_size("2 MB"), Some(2 * 1024 * 1024));
        assert_eq!(parse_download_size("1,5 GB"), Some((1.5 * 1024f64 * 1024f64 * 1024f64) as u64));
        assert_eq!(parse_download_size("bilinmiyor"), None);
    }

    #[test]
    fn acilabilir_yollar_sinirlanir() {
        let data = app_data_dir();
        assert!(open_path_allowed(&data.join("registry_backups")));
        let windows = PathBuf::from(std::env::var("SystemRoot").unwrap_or_else(|_| "C:\\Windows".into()));
        assert!(!open_path_allowed(&windows));
        assert!(!open_path_allowed(&PathBuf::from("C:\\")));
    }

    #[test]
    fn ps_literal_kacis_yapar() {
        assert_eq!(ps_literal("a'b"), "'a''b'");
        assert_eq!(ps_literal("C:\\Temp"), "'C:\\Temp'");
    }
}
