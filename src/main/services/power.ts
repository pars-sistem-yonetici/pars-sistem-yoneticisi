import { execFileSync } from 'child_process';
import { getCapabilities } from '../../shared/platform';
import type { PowerPlan } from '../../shared/types';

const POWER_GUID = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i;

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

export function listPowerPlans(): PowerPlan[] {
  if (getCapabilities().kind !== 'windows') return [];
  try {
    const output = execFileSync('powercfg.exe', ['/list'], {
      encoding: 'utf8', maxBuffer: 1024 * 1024, timeout: 15_000, windowsHide: true,
    });
    return parsePowerPlans(output);
  } catch {
    return [];
  }
}

export function setPowerPlan(guid: string): { ok: boolean; message: string } {
  if (getCapabilities().kind !== 'windows') return { ok: false, message: 'Yalnızca Windows' };
  try {
    execFileSync('powercfg.exe', ['/setactive', guid], {
      encoding: 'utf8', maxBuffer: 1024 * 1024, timeout: 15_000, windowsHide: true,
    });
    return { ok: true, message: 'Güç planı değiştirildi' };
  } catch (error) {
    return { ok: false, message: (error as Error).message };
  }
}
