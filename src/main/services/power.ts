import { execFile } from 'child_process';
import type { PowerPlan } from '../../shared/types';
import { powershellJson } from '../util';

const POWER_GUID = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i;

/** powercfg'i asenkron çalıştırır; ana süreç bekleme sırasında bloklanmaz. */
function powercfg(args: string[]): Promise<string> {
  return new Promise((resolve, reject) => {
    execFile(
      'powercfg.exe',
      args,
      {
        encoding: 'utf8',
        maxBuffer: 1024 * 1024,
        timeout: 15_000,
        windowsHide: true,
      },
      (error, stdout) => {
        if (error) reject(error);
        else resolve(String(stdout ?? ''));
      },
    );
  });
}

/**
 * `powercfg /list` çıktısını ayrıştırır. Başlık ve plan adı yerelleştirilebilir,
 * ancak satır biçimi korunur:
 *   Power Scheme GUID: 381b4222-f694-41f0-9685-ff5bb260df2e  (Dengeli) *
 * Aktif plan satır sonundaki `*` ile işaretlenir.
 */
export function parsePowerPlans(output: string): PowerPlan[] {
  const plans: PowerPlan[] = [];
  for (const line of output.split(/\r?\n/)) {
    if (!line.includes('GUID')) continue;
    const guid = line.match(POWER_GUID)?.[0];
    if (!guid) continue;
    const name = line.match(/\(([^)]+)\)/)?.[1]?.trim() || guid;
    plans.push({ guid: guid.toLowerCase(), name, active: /\*\s*$/.test(line) });
  }
  return plans;
}

/**
 * Yerelleştirilmiş plan adlarını bozmadan okur: powercfg çıktısı konsol kod
 * sayfasında yazılabiliyor, CIM ise Unicode JSON döner.
 */
const PLANS_SCRIPT = `
$ErrorActionPreference = 'SilentlyContinue'
Get-CimInstance -Namespace 'root\\cimv2\\power' -ClassName Win32_PowerPlan | ForEach-Object {
  [pscustomobject]@{
    guid = ([string]$_.InstanceID).Split('{')[-1].TrimEnd('}')
    name = [string]$_.ElementName
    active = [bool]$_.IsActive
  }
} | ConvertTo-Json -Compress
`;

interface PlanRow {
  guid?: string;
  name?: string;
  active?: boolean;
}

async function listPlansFromCim(): Promise<PowerPlan[]> {
  const result = await powershellJson<PlanRow | PlanRow[]>(PLANS_SCRIPT, undefined, 20_000);
  const rows = Array.isArray(result) ? result : result ? [result] : [];
  const seen = new Set<string>();
  const plans: PowerPlan[] = [];
  for (const row of rows) {
    const guid = String(row.guid || '')
      .trim()
      .toLowerCase();
    if (!POWER_GUID.test(guid) || seen.has(guid)) continue;
    seen.add(guid);
    plans.push({ guid, name: String(row.name || '').trim() || guid, active: row.active === true });
  }
  return plans;
}

export async function listPowerPlans(): Promise<PowerPlan[]> {
  try {
    const plans = await listPlansFromCim();
    if (plans.length) return plans;
  } catch {
    // CIM okunamazsa powercfg çıktısına düşülür (adlar ASCII olmayabilir).
  }
  try {
    return parsePowerPlans(await powercfg(['/list']));
  } catch {
    return [];
  }
}

export async function setPowerPlan(guid: string): Promise<{ ok: boolean; message: string }> {
  try {
    await powercfg(['/setactive', guid]);
    return { ok: true, message: 'Güç planı değiştirildi' };
  } catch (error) {
    return { ok: false, message: (error as Error).message };
  }
}
