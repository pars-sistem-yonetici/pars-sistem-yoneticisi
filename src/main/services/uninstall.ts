import fs from 'fs';
import os from 'os';
import path from 'path';
import type { AppUninstallResult, InstalledAppRef } from '../../shared/types';
import { m, mf } from '../i18n-main';
import { expandVars, LogFn, powershellJson, psLiteral, runPowerShell } from '../util';
import { isRebootCode, recordPendingRestart } from './pending-restart';

interface UninstallCandidate {
  name: string;
  version: string;
  location: string;
  uninstall: string;
  quiet: string;
  hive: string;
  key: string;
  view: number;
}

interface Invocation {
  file: string;
  args: string;
  workdir: string;
}

/** Kaldırma komutlarındaki satır sonu gibi kontrol karakterlerini temizler. */
function clean(value: string | undefined): string {
  // eslint-disable-next-line no-control-regex -- bilinçli: kontrol karakterlerini temizler
  return (value || '').replace(/[\u0000-\u001F]/g, ' ').trim();
}

function normalizePath(value: string): string {
  return clean(value).toLowerCase().replace(/\//g, '\\').replace(/\\+$/, '');
}

function pathScore(appLocation: string, candidateLocation: string): number {
  const left = normalizePath(appLocation);
  const right = normalizePath(candidateLocation);
  if (!left || !right) return 0;
  if (left === right) return 4;
  if (left.startsWith(`${right}\\`) || right.startsWith(`${left}\\`)) return 2;
  return 0;
}

function pickCandidate(items: UninstallCandidate[], app: InstalledAppRef): UninstallCandidate | null {
  let best: UninstallCandidate | null = null;
  let bestScore = -1;
  for (const item of items) {
    if (!clean(item.uninstall) && !clean(item.quiet)) continue;
    const version = clean(app.version).toLowerCase();
    const itemVersion = clean(item.version).toLowerCase();
    const score = pathScore(app.installLocation, item.location) + (version && itemVersion === version ? 2 : 0);
    if (score > bestScore) {
      best = item;
      bestScore = score;
    }
  }
  return best;
}

/** "C:\\Path\\unins000.exe" /S veya MsiExec.exe /X{GUID} biçimini dosya + argümana ayırır. */
function parseInvocation(command: string): Invocation | null {
  const text = clean(command);
  if (!text) return null;

  let file = '';
  let args = '';
  const quoted = text.match(/^"([^"]+)"\s*([\s\S]*)$/);
  if (quoted) {
    file = quoted[1];
    args = quoted[2];
  } else {
    const executable = text.match(/^(.+?\.(?:exe|com|bat|cmd|msi))(?=\s|$)(?:\s+([\s\S]*))?$/i);
    if (executable) {
      file = executable[1];
      args = executable[2] || '';
    } else {
      const first = text.match(/^(\S+)\s*([\s\S]*)$/);
      if (!first) return null;
      file = first[1];
      args = first[2] || '';
    }
  }

  file = expandVars(clean(file));
  args = clean(args);
  if (!file) return null;
  return { file, args, workdir: '' };
}

function prepareInvocation(command: string, silent: boolean): Invocation | null {
  const parsed = parseInvocation(command);
  if (!parsed) return null;

  const base = path.basename(parsed.file).toLowerCase();
  const systemRoot = process.env.SystemRoot || 'C:\\Windows';
  const msiexec = path.join(systemRoot, 'System32', 'msiexec.exe');

  if (base === 'msiexec' || base === 'msiexec.exe') {
    let args = parsed.args.replace(/(^|\s)\/I(?=\s|\{)/gi, '$1/X');
    if (silent && /\/(?:x|i)(?=\s|\{)/i.test(args) && !/\/q[a-z0-9]*/i.test(args)) args = `${args} /qn`.trim();
    return { file: msiexec, args, workdir: path.dirname(msiexec) };
  }

  if (/\.msi$/i.test(parsed.file)) {
    return {
      file: msiexec,
      args: `/x "${parsed.file}"${silent ? ' /qn' : ''}`,
      workdir: path.dirname(msiexec),
    };
  }

  let workdir = '';
  try {
    workdir = path.isAbsolute(parsed.file) ? path.dirname(parsed.file) : '';
  } catch {
    workdir = '';
  }
  return { ...parsed, workdir };
}

async function findCandidates(app: InstalledAppRef): Promise<UninstallCandidate[]> {
  const script = String.raw`
$ErrorActionPreference = 'SilentlyContinue'
$name = ${psLiteral(app.name)}
$uninstallPath = 'SOFTWARE\Microsoft\Windows\CurrentVersion\Uninstall'
$items = New-Object System.Collections.Generic.List[object]
$views = @(
  @{ Hive = [Microsoft.Win32.RegistryHive]::LocalMachine; Label = 'HKLM'; View = [Microsoft.Win32.RegistryView]::Registry64; ViewNumber = 64 },
  @{ Hive = [Microsoft.Win32.RegistryHive]::LocalMachine; Label = 'HKLM'; View = [Microsoft.Win32.RegistryView]::Registry32; ViewNumber = 32 },
  @{ Hive = [Microsoft.Win32.RegistryHive]::CurrentUser; Label = 'HKCU'; View = [Microsoft.Win32.RegistryView]::Registry64; ViewNumber = 64 },
  @{ Hive = [Microsoft.Win32.RegistryHive]::CurrentUser; Label = 'HKCU'; View = [Microsoft.Win32.RegistryView]::Registry32; ViewNumber = 32 }
)

foreach ($entry in $views) {
  try {
    $base = [Microsoft.Win32.RegistryKey]::OpenBaseKey($entry.Hive, $entry.View)
    $parent = $base.OpenSubKey($uninstallPath)
    if (-not $parent) { $base.Close(); continue }
    foreach ($keyName in $parent.GetSubKeyNames()) {
      $sub = $parent.OpenSubKey($keyName)
      if (-not $sub) { continue }
      $display = [string]$sub.GetValue('DisplayName')
      if (-not [string]::IsNullOrWhiteSpace($display) -and
          [string]::Equals($display.Trim(), $name.Trim(), [System.StringComparison]::OrdinalIgnoreCase)) {
        $items.Add([pscustomobject]@{
          name = $display
          version = [string]$sub.GetValue('DisplayVersion')
          location = [string]$sub.GetValue('InstallLocation')
          uninstall = [string]$sub.GetValue('UninstallString')
          quiet = [string]$sub.GetValue('QuietUninstallString')
          hive = $entry.Label
          key = $keyName
          view = $entry.ViewNumber
        })
      }
      $sub.Close()
    }
    $parent.Close(); $base.Close()
  } catch { }
}

[pscustomobject]@{ items = @($items.ToArray()) } | ConvertTo-Json -Depth 3 -Compress
`;
  const parsed = await powershellJson<{ items?: UninstallCandidate[] | UninstallCandidate }>(script, undefined, 60_000);
  if (Array.isArray(parsed.items)) return parsed.items;
  return parsed.items ? [parsed.items] : [];
}

function activeCode(code: number): boolean {
  return code === 0 || code === 3010 || code === 1641;
}

/** Kaldırıcı çıkış kodları için kullanıcıya yol gösteren kısa açıklama. */
function codeHint(code: number): string {
  if (code === 93) {
    return m(
      ' Kaldırıcı, başka bir uygulamadan kaldırılmayı reddetti; Microsoft Edge gibi Windows bileşenleri kendini korur. Windows Ayarlar → Uygulamalar üzerinden deneyin.',
      ' The uninstaller refused removal from another app; Windows components like Microsoft Edge protect themselves. Try Windows Settings → Apps.',
    );
  }
  return '';
}

export async function uninstall(app: InstalledAppRef, silent: boolean, onLine?: LogFn): Promise<AppUninstallResult> {
  let candidates: UninstallCandidate[];
  try {
    candidates = await findCandidates(app);
  } catch (error) {
    return {
      ok: false,
      code: -1,
      method: 'none',
      usedQuiet: false,
      message: mf('{name} için kaldırma bilgisi okunamadı: {message}', 'Could not read uninstall information for {name}: {message}', {
        name: app.name,
        message: (error as Error).message,
      }),
    };
  }

  const candidate = pickCandidate(candidates, app);
  if (!candidate) {
    return {
      ok: false,
      code: -1,
      method: 'none',
      usedQuiet: false,
      message: mf('{name} için program kaldırıcısı bulunamadı.', 'No uninstaller was found for {name}.', { name: app.name }),
    };
  }

  const quiet = clean(candidate.quiet);
  const normal = clean(candidate.uninstall);
  const useQuiet = silent && Boolean(quiet);
  const command = useQuiet ? quiet : normal || quiet;
  const invocation = prepareInvocation(command, silent);
  if (!invocation) {
    return {
      ok: false,
      code: -1,
      method: 'uninstaller',
      usedQuiet: useQuiet,
      message: mf('{name} için kaldırma komutu okunamadı.', 'The uninstall command for {name} could not be read.', { name: app.name }),
    };
  }

  onLine?.(mf('{name}: {command}', '{name}: {command}', { name: app.name, command }));

  const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'pars-uninstall-'));
  const resultFile = path.join(temp, 'result.json');
  const script = String.raw`
$ErrorActionPreference = 'Stop'
$file = ${psLiteral(invocation.file)}
$arguments = ${psLiteral(invocation.args)}
$workdir = ${psLiteral(invocation.workdir)}
$resultFile = ${psLiteral(resultFile)}

function Write-Result([bool]$ok, [int]$code, [string]$message) {
  $json = [pscustomobject]@{ ok = $ok; code = $code; message = $message } | ConvertTo-Json -Compress
  [System.IO.File]::WriteAllText($resultFile, $json, (New-Object System.Text.UTF8Encoding($false)))
}

try {
  $params = @{ FilePath = $file; Wait = $true; PassThru = $true; ErrorAction = 'Stop' }
  if ($arguments) { $params.ArgumentList = $arguments }
  if ($workdir -and (Test-Path -LiteralPath $workdir -PathType Container)) { $params.WorkingDirectory = $workdir }
  $process = Start-Process @params
  $code = 0
  if ($process -and $null -ne $process.ExitCode) { $code = [int]$process.ExitCode }
  Write-Result $true $code ''
} catch {
  Write-Result $false -1 $_.Exception.Message
}
`;

  try {
    await runPowerShell(script, onLine, 30 * 60 * 1000);
    if (!fs.existsSync(resultFile)) {
      return {
        ok: false,
        code: -1,
        method: 'uninstaller',
        usedQuiet: useQuiet,
        message: mf('{name} kaldırıcısı sonuç döndürmedi.', 'The uninstaller for {name} did not return a result.', { name: app.name }),
      };
    }
    const raw = JSON.parse(fs.readFileSync(resultFile, 'utf8')) as { ok: boolean; code: number; message: string };
    if (!raw.ok) {
      return {
        ok: false,
        code: raw.code,
        method: 'uninstaller',
        usedQuiet: useQuiet,
        message: mf('{name} kaldırılamadı: {message}', '{name} could not be removed: {message}', {
          name: app.name,
          message: raw.message || m('bilinmeyen hata', 'unknown error'),
        }),
      };
    }
    if (!activeCode(raw.code)) {
      return {
        ok: false,
        code: raw.code,
        method: 'uninstaller',
        usedQuiet: useQuiet,
        message:
          mf('{name} kaldırılamadı (kod {code}).', '{name} could not be removed (code {code}).', {
            name: app.name,
            code: raw.code,
          }) + codeHint(raw.code),
      };
    }
    const reboot = isRebootCode(raw.code);
    if (reboot) {
      recordPendingRestart({ name: app.name, ident: app.ident, source: 'registry', operation: 'uninstall', code: raw.code });
    }
    return {
      ok: true,
      code: raw.code,
      method: 'uninstaller',
      usedQuiet: useQuiet,
      message: reboot
        ? mf(
            '{name} kaldırıldı; değişikliklerin tamamlanması için yeniden başlatma gerekebilir.',
            '{name} was removed; a restart may be required to finish.',
            { name: app.name },
          )
        : mf('{name} kaldırıldı.', '{name} was removed.', { name: app.name }),
    };
  } catch (error) {
    return {
      ok: false,
      code: -1,
      method: 'uninstaller',
      usedQuiet: useQuiet,
      message: mf('{name} kaldırılamadı: {message}', '{name} could not be removed: {message}', {
        name: app.name,
        message: (error as Error).message,
      }),
    };
  } finally {
    try {
      fs.rmSync(temp, { recursive: true, force: true });
    } catch {
      /* geçici klasör kalabilir */
    }
  }
}
