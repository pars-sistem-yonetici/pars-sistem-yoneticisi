import { powershellJson } from '../util';

/**
 * Windows performans sayaçlarından toplam alınan baytı okur.
 * Hız, ardışık iki örnek arasındaki farktan hesaplanır; böylece her çağrı 1 sn uyumaz.
 */
const TOTAL_SCRIPT = String.raw`
$ErrorActionPreference = 'SilentlyContinue'
$stats = Get-NetAdapterStatistics
$total = 0.0
if ($stats) { $total = [double](($stats | Measure-Object -Property ReceivedBytes -Sum).Sum) }
@{ bytes = $total } | ConvertTo-Json -Compress
`;

let lastSample: { bytes: number; at: number } | null = null;

export async function networkSpeed(): Promise<number> {
  try {
    const result = await powershellJson<{ bytes?: number }>(TOTAL_SCRIPT, undefined, 10_000);
    const bytes = Number(result?.bytes);
    const now = Date.now();
    const previous = lastSample;
    lastSample = Number.isFinite(bytes) ? { bytes, at: now } : null;
    if (!previous || !Number.isFinite(bytes) || bytes < previous.bytes || now <= previous.at) return 0;
    const value = (bytes - previous.bytes) / ((now - previous.at) / 1000);
    return Number.isFinite(value) && value > 0 ? Math.round(value) : 0;
  } catch {
    return 0;
  }
}
