#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod tweak_catalog;

use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use tweak_catalog::TWEAKS;
use sha2::{Digest, Sha256};
use std::fs;
use tauri::menu::{Menu, MenuItem};
use tauri::tray::{TrayIconBuilder, TrayIconEvent};
use tauri::Manager;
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
$rows = New-Object System.Collections.Generic.List[object]
$sources = @(
  @{ path = 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Run'; location = 'HKCU Run' },
  @{ path = 'HKCU:\Software\Microsoft\Windows\CurrentVersion\RunOnce'; location = 'HKCU RunOnce' },
  @{ path = 'HKLM:\Software\Microsoft\Windows\CurrentVersion\Run'; location = 'HKLM Run' },
  @{ path = 'HKLM:\Software\Microsoft\Windows\CurrentVersion\RunOnce'; location = 'HKLM RunOnce' },
  @{ path = 'HKLM:\Software\WOW6432Node\Microsoft\Windows\CurrentVersion\Run'; location = 'HKLM Run (32-bit)' }
)
foreach ($source in $sources) {
  $props = Get-ItemProperty -Path $source.path -ErrorAction SilentlyContinue
  if (-not $props) { continue }
  foreach ($prop in $props.PSObject.Properties) {
    if ($prop.Name -like 'PS*') { continue }
    $rows.Add([pscustomobject]@{ name = $prop.Name; command = [string]$prop.Value; location = $source.location; kind = 'registry' })
  }
}
foreach ($folder in @([Environment]::GetFolderPath('Startup'), [Environment]::GetFolderPath('CommonStartup'))) {
  Get-ChildItem -LiteralPath $folder -File -ErrorAction SilentlyContinue | ForEach-Object {
    $rows.Add([pscustomobject]@{ name = $_.BaseName; command = $_.FullName; location = $folder; kind = 'folder' })
  }
}
$rows | ConvertTo-Json -Compress
"#;

#[tauri::command]
fn startup_list() -> Result<Value, String> {
    let text = run_powershell(STARTUP_SCRIPT)?;
    if text.trim().is_empty() {
        return Ok(json!([]));
    }
    let value: Value = serde_json::from_str(&text).map_err(|error| format!("JSON ayrıştırılamadı: {error}"))?;
    Ok(if value.is_array() { value } else { json!([value]) })
}

/// Başlangıç öğesini etkinleştirir/devre dışı bırakır. Özgün değer yedek anahtara yazılır.
#[tauri::command]
fn startup_set(item: Value, enabled: bool) -> Result<String, String> {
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
'@{{ ok = $true }}' | ConvertFrom-Json | ConvertTo-Json -Compress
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
'@{{ ok = $true }}' | ConvertFrom-Json | ConvertTo-Json -Compress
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
'@{{ ok = $true }}' | ConvertFrom-Json | ConvertTo-Json -Compress
"#, backup = backup_lit, hash = hash_lit, path = ps_literal(source_path), name = ps_literal(value_name), payload = ps_literal(&payload))
        }
    };
    let text = run_powershell(&script)?;
    let result: Value = serde_json::from_str(&text).map_err(|error| format!("JSON ayrıştırılamadı: {error}"))?;
    if result.get("ok").and_then(Value::as_bool) != Some(true) {
        return Err("Başlangıç öğesi değiştirilemedi.".into());
    }
    Ok(message.into())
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

/// Seçilen motorlarla salt-okunur kötü amaçlı yazılım denetimi yapar.
#[tauri::command]
fn malware_scan(engines: Vec<String>) -> Result<Value, String> {
    let selected: Vec<&(&str, &str)> = MALWARE_ENGINES.iter()
        .filter(|(id, _)| engines.is_empty() || engines.iter().any(|engine| engine == id))
        .collect();
    let started = std::time::Instant::now();
    let mut findings: Vec<Value> = Vec::new();
    let mut scanned = serde_json::Map::new();
    for (id, script) in selected {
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
    allowed.iter().any(|root| is_inside_path(path, root))
}

#[tauri::command]
fn open_path(path: String) -> Result<(), String> {
    let trimmed = path.trim();
    if trimmed.is_empty() || trimmed.len() > 4096 { return Err("Yol geçersiz.".into()); }
    let target = canonical_path(trimmed);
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
fn dns_switch(id: String) -> Result<Value, String> {
    let provider = DNS_PROVIDER_DATA.iter().find(|(item, _, _, _)| *item == id)
        .copied().ok_or("Bilinmeyen DNS sağlayıcısı.")?;
    dns_change(Some(provider), "switch")
}

#[tauri::command]
fn dns_reset() -> Result<Value, String> {
    dns_change(None, "reset")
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
            apps_installed,
            startup_list,
            startup_set,
            disk_targets,
            disk_scan,
            analysis_scan,
            files_scan,
            repair_run,
            schedule_list,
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
            crash_reports_delete_all,
            locale_list,
            locale_dictionary,
            package_backup_folder,
            cleanup_log_path,
            open_external,
            open_path,
            app_update_folder,
            window_is_maximized,
            window_action,
            context_menu_status,
            winget_version,
            update_check,
            api_server_start,
            api_server_stop,
            api_server_status,
            privacy_list,
            privacy_set,
            firewall_scan,
            system_drive_labels,
            window_monitor,
            registry_scan,
            registry_export,
            drivers_scan,
            shell_ext_list,
            malware_scan,
            tweaks_list,
            tweaks_set,
            profile_list,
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
}
