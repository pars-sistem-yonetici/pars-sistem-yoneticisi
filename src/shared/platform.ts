import { MALWARE_ENGINE_IDS, TAB_IDS } from './types';
import type { PackageSource, PlatformCapabilities, PlatformKind } from './types';

/** Uygulama yalnızca Windows için derlenir; platform algılama kaldırıldı. */
export const PLATFORM: PlatformKind = 'windows';

/** Ana süreç ve renderer'da kullanılabilen Windows paket kaynakları. */
const WINDOWS_SOURCES: readonly PackageSource[] = [
  'winget', 'choco', 'npm', 'scoop', 'pip', 'uv', 'bun', 'dotnet', 'psgallery',
];

export function getCapabilities(): PlatformCapabilities {
  return {
    kind: 'windows',
    label: 'Windows',
    tabs: TAB_IDS,
    packageSources: WINDOWS_SOURCES,
    malwareEngines: MALWARE_ENGINE_IDS,
  };
}

export const CAPABILITIES: PlatformCapabilities = getCapabilities();
