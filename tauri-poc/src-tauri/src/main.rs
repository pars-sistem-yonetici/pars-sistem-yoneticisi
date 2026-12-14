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

fn main() {
    tauri::Builder::default()
        .invoke_handler(tauri::generate_handler![
            power_plans,
            list_processes,
            system_snapshot,
            settings_get,
            settings_set,
            system_drives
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
