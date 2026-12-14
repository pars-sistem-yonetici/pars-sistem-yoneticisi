#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::fs;
use std::path::PathBuf;
use std::process::Command;

#[derive(Serialize, Deserialize, Clone)]
#[serde(default)]
struct Settings {
    language: String,
    theme: String,
}

impl Default for Settings {
    fn default() -> Self {
        Self { language: "tr".into(), theme: "dark".into() }
    }
}

fn settings_path() -> PathBuf {
    let base = std::env::var("APPDATA").unwrap_or_else(|_| ".".into());
    PathBuf::from(base).join("pars-tauri-poc").join("settings.json")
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

/// `powercfg /list` çıktısını ayrıştırır: "Power Scheme GUID: <guid>  (Ad) *"
fn parse_power_plans(output: &str) -> Vec<Value> {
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

const SNAPSHOT_SCRIPT: &str = r#"
$ErrorActionPreference = 'SilentlyContinue'
$os = Get-CimInstance Win32_OperatingSystem
$cpu = 0.0
try { $cpu = [double]((Get-CimInstance Win32_Processor | Measure-Object -Property LoadPercentage -Average).Average) } catch { }
[pscustomobject]@{
  cpu = [math]::Round($cpu, 1)
  ram = [math]::Round(($os.TotalVisibleMemorySize - $os.FreePhysicalMemory) * 100 / $os.TotalVisibleMemorySize, 1)
  freeGb = [math]::Round($os.FreePhysicalMemory / 1MB, 1)
  totalGb = [math]::Round($os.TotalVisibleMemorySize / 1MB, 1)
} | ConvertTo-Json -Compress
"#;

fn run_powershell(script: &str) -> Result<String, String> {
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

fn run_program(command: &str, args: &[&str]) -> Result<String, String> {
    let output = Command::new(command).args(args).output().map_err(|error| error.to_string())?;
    Ok(String::from_utf8_lossy(&output.stdout).to_string())
}

/// .cmd/.bat dosyaları CreateProcess ile başlatılamaz; cmd.exe üzerinden çağrılır.
fn run_cmd_line(line: &str) -> Result<String, String> {
    run_program("cmd.exe", &["/d", "/s", "/c", line])
}

fn has_update(available: &str) -> bool {
    let value = available.trim().to_lowercase();
    !value.is_empty() && !matches!(value.as_str(), "unknown" | "n/a" | "-")
}

fn is_notice_row(cells: &[&str]) -> bool {
    let text = cells.join(" ").split_whitespace().collect::<Vec<_>>().join(" ").to_lowercase();
    if text.is_empty() {
        return false;
    }
    text.contains("package(s) have version numbers that cannot be determined")
        || text.contains("include-unknown")
        || text.starts_with("upgrades available")
        || (text.chars().next().is_some_and(|c| c.is_ascii_digit()) && text.contains("package(s)"))
}

/// `winget list --upgrade-available` tablo çıktısını ayrıştırır (başlık yerelleştirilebilir).
fn parse_winget_table(text: &str) -> Vec<Value> {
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
    let mut positions: Vec<(String, usize)> = Vec::new();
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
        positions.push((header[start..cursor].to_lowercase(), start));
    }
    let labels = ["name", "id", "version", "available", "source"];
    let starts: Vec<usize> = labels.iter().filter_map(|label| positions.iter().find(|(word, _)| word == label).map(|(_, start)| *start)).collect();
    if !positions.iter().any(|(word, _)| word == "name") || !positions.iter().any(|(word, _)| word == "id") || !positions.iter().any(|(word, _)| word == "version") {
        return Vec::new();
    }
    let spans: Vec<(usize, Option<usize>)> = starts.iter().enumerate().map(|(index, start)| (*start, starts.get(index + 1).copied())).collect();
    let mut rows = Vec::new();
    for line in lines.iter().skip(header_index + 2) {
        if line.trim().is_empty() || line.trim().chars().all(|c| c == '-') {
            continue;
        }
        let mut cells: Vec<&str> = spans.iter().map(|(start, end)| line.get(*start..end.unwrap_or(line.len())).unwrap_or("").trim()).collect();
        while cells.len() < 5 {
            cells.push("");
        }
        let (name, ident, version, available, source) = (cells[0], cells[1], cells[2], cells[3], cells[4]);
        if name.is_empty() || ident.is_empty() || !has_update(available) || is_notice_row(&[name, ident, version, available, source]) {
            continue;
        }
        rows.push(json!({ "name": name, "ident": ident, "version": version, "available": available, "source": if source.is_empty() { "winget" } else { source } }));
    }
    rows
}

fn winget_updates() -> Vec<Value> {
    let base = ["list", "--disable-interactivity", "--nowarn", "--accept-source-agreements", "--upgrade-available"];
    if let Ok(text) = run_program("winget", &base) {
        parse_winget_table(&text)
    } else {
        Vec::new()
    }
}

fn choco_updates() -> Vec<Value> {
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

fn npm_updates() -> Vec<Value> {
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

fn scoop_updates() -> Vec<Value> {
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

fn pip_updates() -> Vec<Value> {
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

fn main() {
    tauri::Builder::default()
        .invoke_handler(tauri::generate_handler![
            power_plans,
            list_processes,
            system_snapshot,
            settings_get,
            settings_set,
            system_drives,
            updates_list
        ])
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
}
