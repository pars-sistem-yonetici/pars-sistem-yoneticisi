# Electron → Tauri Geçiş Haritası

**Durum:** Gerçek React arayüzü, `window.api` adaptörü üzerinden Tauri penceresinde açılıyor (27 menü öğesi, konsol hatası yok).

## Mimari kararlar

- **Arayüz kalır:** mevcut React arayüzü (App.tsx) korunur; `window.api` nesnesi Electron preload yerine Tauri `invoke` çağrılarıyla sağlanır.
- **Rust çekirdek:** her IPC kanalı bir Tauri komutuna karşılık gelir; Rust komutları `src-tauri/src` altında alan bazlı modüllere ayrılır.
- **PowerShell köprüsü:** kayıt defteri, winget, DISM, güvenlik duvarı gibi işler Rust'tan `Command` ile PowerShell/reg.exe çağrılarak yürütülür (Node gerekmez).
- **Geçiş sırasında Electron çalışmaya devam eder:** her alan taşındıkça Tauri tarafında eşlik testi yapılır, sonra Electron kaldırılır.

## Kanal durumu

| Alan | Tauri durumu |
| --- | --- |
| `window:is-maximized`, `window:action` (küçült/büyüt/kapat) | ✅ POC |
| `window:monitor` (yüzen izleyici penceresi) | ✅ POC |
| `system:snapshot`, `system:drives` | ✅ POC |
| `system:drive-labels` | ✅ POC |
| `power:plans` | ✅ POC |
| `power:set` (GUID doğrulamalı) | ✅ POC |
| `process:list` | ✅ POC |
| `settings:get`, `settings:set` | ✅ POC |
| `updates:list` (winget/choco/npm/scoop/pip taraması) | ✅ POC |
| `updates:ignored` (yok sayılan kurallar) | ✅ POC |
| `updates:ignore`, `updates:unignore` | ✅ POC (ekle-kaldır turu) |
| `package-manager:status` | ✅ POC |
| `package:search` (winget + choco) | ✅ POC |
| `winget:version`, `winget:list` (211 paket), `winget:pin-list` | ✅ POC |
| `winget:pin-add`, `winget:pin-remove` | ✅ POC |
| `winget:install/upgrade/uninstall`, diğer kaynakların kurulum/kaldırma kanalları | ⏳ |
| `apps:installed` (kayıt defteri taraması) | ✅ POC |
| `apps:leftovers` (salt-okunur tarama) | ✅ POC |
| `apps:uninstall`, kalıntı silme kanalları | ⏳ |
| `package:backup-list`, `package:export`, `package:read-backup` | ✅ POC |
| `package:backup-folder` | ✅ POC |
| `package:import`, `package:pick-list` | ⏳ |
| `startup:list` (Run anahtarları + Başlangıç klasörleri) | ✅ POC |
| `startup:timings` (başlangıç öğeleriyle eşleştirme) | ✅ POC |
| `startup:set`, `autoruns:*` | ⏳ |
| `firewall:scan`, `firewall:backup-path` | ✅ POC |
| `firewall:set`, `firewall:delete` | ⏳ |
| `malware:scan` (8 motor, zaman aşımlı) | ✅ POC |
| `malware:cancel/export`, karantina kanalları | ⏳ |
| `disk:targets` (boyut taraması) | ✅ POC |
| `analysis:scan` (disk analizi, ağaç yürüyüşü) | ✅ POC |
| `files:scan` (yinelenen/büyük/boş dosya taraması) | ✅ POC |
| `disk:cleanup-log-path` | ✅ POC |
| `disk:scan` | ✅ POC |
| `disk:clean`, `files:delete` | ⏳ |
| `repair:run` (salt-okunur tanılamalar) | 🟡 POC (DISM yönetici izni ister) |
| `drivers:scan` | ✅ POC |
| `repair:*` yazma türleri, `drivers:download/install/backup` | ⏳ |
| `registry:scan` (9 kapsam, uzun betik), `registry:backup-path` | ✅ POC |
| `registry:export` (JSON/CSV rapor) | ✅ POC |
| `registry:delete` | ⏳ |
| `schedule:list` (aynı veri klasöründen) | ✅ POC |
| `schedule:save`, `schedule:run`, zamanlayıcı | ⏳ |
| `dns:providers`, `dns:current` | ✅ POC |
| `privacy:list` | ✅ POC |
| `tweaks:list` (49 kayıt ayarı), `tweaks:set` | 🟡 POC (24 komut tabanlı ayar ve profiller katalog dışında; yazma yolu testte çalıştırılmadı) |
| `profile:list` (kataloğa göre filtrelenmiş) | ✅ POC |
| `dns:benchmark` (gecikme ölçümü) | ✅ POC (dış DNS bu ortamda engelli; ayrıştırıcı birim testli) |
| `privacy:set` (yedekli uygula/geri al) | ✅ POC |
| `profile:apply`, `dns:switch`, `dns:reset` | ⏳ |
| `contextMenu:status` | ✅ POC |
| `shell-ext:list` | ✅ POC |
| `contextMenu:set`, `shell-ext:set`, `managedPolicy:*` | ⏳ |
| `update:check` (manifest + sürüm karşılaştırma) | ✅ POC |
| `update:download`, `update:install`, `update:folder` | ⏳ |
| `crash-reports:list`, `locale:list`, `locale:folder` | ✅ POC |
| `api-server:start`, `api-server:stop`, `api-server:status` | ✅ POC |
| `locale:dictionary` | ✅ POC |
| `crash-reports:delete-all` | ✅ POC |
| `crash-reports:delete` | ⏳ |
| `install:queue`, `update:queue` ve iptal kanalları | ⏳ |
| `tray:set-update-count` (tepsi simgesi + ipucu) | ✅ POC |
| Paketleme: Tauri NSIS kurulumu | ✅ POC (4,76 MB - Electron ~85 MB) |

✅ = POC'da gerçek veriyle çalıştığı doğrulandı · 🟡 = kısmen (yetki veya kapsam sınırı) · ⏳ = sıradaki taşımalar

## Önerilen sıra

1. Ayarlar + sistem + pencere (POC'ta büyük ölçüde hazır).
2. Güncelleme taraması ve paket yöneticileri (düz okuma kanalları).
3. Kurulu uygulamalar, kaldırma, yedekleme.
4. Kayıt defteri, başlangıç, güvenlik duvarı, sürücüler (yazma işlemleri - yedek zorunluluğu korunur).
5. Tweak/DNS/gizlilik profilleri.
6. Kuyruklar, güncelleyici, tepsi, API sunucusu.
7. Paketleme (Tauri NSIS) ve Electron'un kaldırılması.

## Yazma kanalları (son tur)

- ✅ `startupList` (tam StartupItem sözleşmesi), `startupSet` (gerçek Run değeriyle true→false→true doğrulandı), `autorunSet`
- ✅ `dnsSwitch`, `dnsReset` (zorunlu `.reg` yedeği; DHCP sıfırlama)
- ✅ `registryDelete` (izinli kökler + bulgu başına zorunlu yedek; gerçek test anahtarı silindi), `registryExportReport`
- ✅ `firewallSet`, `firewallDelete` (yedek zorunlu)
- ✅ `scheduleSave`, `scheduleRun` (update-check gerçek veriyle çalıştı)
- ✅ `profileApply`, `tweaksBackupFolder`
- ✅ `diskClean`, `fileDelete` (referans kök koruması; geri dönüşüm kutusu doğrulandı)
- ✅ `contextMenuSet`, `shellExtensionSet`, `managedPolicyFiles/Save/Apply`
- ✅ `wingetInstall/Upgrade/UpgradeAll/Uninstall/Download`, `installQueue`, `updateQueue` (+iptal), `uninstallApp`, `packageImport`, `pickFolders/ScanFolders/PackageList`
- ✅ `appUpdateDownload`, `appUpdateInstall` (yalnızca güncelleme klasörü)
- ✅ `malwareQuarantine/List/Restore/Delete`, `malwareDeleteFiles`, `malwareExportReport` (al→listele→geri yükle→sil doğrulandı)
- ✅ `scanLeftoversBatch`, `cancelLeftovers`
- ✅ `networkSpeed`, `packageDetails`, `pendingRestarts`, `wingetSourceUpdate`
- ⏳ Hâlâ eksik: `bloatwareScan/Remove`, `prereqScan/Install/AutoInstall`, `driversDownload/Install/Backup`, canlı olay akışları (`onLog`, ilerleme abonelikleri)
