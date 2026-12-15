# Tauri POC

Electron'dan Tauri'ye geçiş denemesi. Mevcut uygulamadan bağımsızdır; ana Electron akışını etkilemez.

## Durum: çalışıyor ✅

Rust komutları ve yeni arayüz WebView2 üzerinde uçtan uca doğrulandı:

| Kontrol | Sonuç |
| --- | --- |
| `power_plans` (powercfg ayrıştırma) | 1 plan, aktif: "Dengeli" |
| `list_processes` (PowerShell köprüsü) | 250 işlem |
| `system_snapshot` | CPU %19 · RAM %60,4 · 6,2 / 15,7 GB boş |
| `system_drives` | C: ve D: sürücüleri, boş/dolu alan |
| `settings_get` / `settings_set` | Tema tercihi kalıcı olarak saklanıp geri okundu |
| `updates_list` | 18 güncelleme (winget) listelendi |
| `package_manager_status` | 9 yönetici problandı (Bun hariç hepsi mevcut) |
| `package_search` | "7zip" araması 40 sonuç döndürdü |
| `apps_installed` | 82 kurulu uygulama (7-Zip, Git, HMS Core…) |
| `startup_list` | 6 başlangıç öğesi (OneDrive, SecurityHealth…) |
| `disk_targets` | 11 temizlik hedefi ve gerçek boyutları (geçici dosyalar ~1007 MB) |
| `analysis_scan` | D:\tauri-poc tarandı: 821,8 KB · 15 dosya · 6 klasör |
| `files_scan` | 15 dosya, 1 yinelenen grup (119,1 KB kazanılabilir) |
| `schedule_list` | 4 zamanlanmış görev (aynı veri klasöründen) |
| `repair_run('dism-check')` | Komut çalıştı; yükseltilmiş oturum olmadığı için kod 740 (yönetici izni) |
| `registry_backup_path`, `firewall_backup_path`, `repair_backup_folder`, `locale_folder` | Doğru yollar döndü |
| `ignored_updates_list` | 0 kural (dosya yok) |
| `dns_current`, `dns_providers` | Wi-Fi: 8.8.8.8, 195.175.39.39… · 5 sağlayıcı |
| `crash_reports_list` | 0 rapor |
| `locale_list` | en, tr |
| `cleanup_log_path` | %LOCALAPPDATA%\ParsSistemYoneticisi\logs\disk-cleanup.jsonl |
| `window_is_maximized`, `window_action` | false → maximize → true |
| `context_menu_status` | style: windows11 |
| `winget_version` | v1.30.320 |
| `api_server_start/stop/status` | 127.0.0.1:18765'te başladı; `/api/health` ve `/api/power-plans` yanıtladı; 404 ve durdurma doğrulandı |
| `privacy_list` | 7 ayar; Widgets uygulanmış, diğerleri değil (mevcut kayıt değerlerine göre) |
| `firewall_scan` | 180 gelen kural risk olarak işaretlendi (geniş kapsam / programsız) |
| `system_drive_labels` | C: ve D: etiketleri sürücü listesinde gösterildi |
| `window_monitor` | İkinci pencere açıldı: CPU %36 · RAM %75 · 3,9 GB boş; kapatma çalıştı |
| `registry_scan` | Kısmi: 77 bulgu/296 anahtar · Tam (9 kapsam): 94 bulgu/2403 anahtar · uzun betik geçici dosyadan çalıştı |
| `drivers_scan` | 220 kurulu sürücü · 0 sürücü güncellemesi · ~40 sn |
| `shell_ext_list` | 73 kabuk eklentisi (MPC-HC, Git GUI…) · ~30 sn |
| `malware_scan` | 8 motor tam tarama: 9 bulgu · persistence 596, signatures 97 nesne · 18 sn |
| `tweaks_list` | 49 kayıt ayarı; 10'u uygulanmış · boş konum yok · ~19 sn |
| `winget_list` | 211 kurulu paket · ~14 sn |
| `package_backup_list` | 0 yedek · %APPDATA%\pars-sistem-yoneticisi-ts\package_backups |
| `profile_list` | 4 profil · katalogla filtrelenmiş 11/7/9/10 ayar |
| `package_export` / `package_read_backup` | 63 paket yedeklendi ve geri okundu (7zip.7zip, Anomaly.OpenCode.Desktop…) |
| `startup_timings` | Eşleşen öğe: 0 - betik yalnızca önyüklemeden sonraki ilk 2 saatte başlayan süreçleri kapsıyor (Electron sürümüyle aynı davranış) |
| `tray_set_update_count` | Tepsi simgesi oluştu; ipucu "5 güncelleme" → "Pars Sistem Yöneticisi" olarak güncellendi |
| `winget_pin_list` | 0 pin (bu makinede sabitlenmiş paket yok) |
| `apps_leftovers` | 7-Zip için 15 kalıntı adayı · ~5,9 MB (salt-okunur) |
| `power_set` | Mevcut plana ayarlandı; geçersiz GUID reddedildi |
| `package_backup_folder`, `locale_dictionary` | Doğru yol; tr/xx sözlüğü boş döndü |
| `disk_scan` | 12 hedef · ~4,09 GB · D:\Temp dahil edildi |
| `crash_reports_delete_all` | 0 rapor silindi (rapor yoktu) |
| `registry_export` | 94 bulgu için JSON (58 KB) ve CSV (13 KB) raporu yazıldı |
| `dns_benchmark` | Dış DNS bu ortamda engelli (tüm sağlayıcılar yanıtsız); gecikme ayrıştırıcısı birim testli |
| `updates_ignore` / `updates_unignore` | Kural eklendi (1) ve kaldırıldı (0); dosya eski hâline döndü |
| `update_check` | Canlı manifest okundu: 3.2.0 → "Güncel sürüm: 3.2.0" |
| Gerçek React arayüzü | Adaptörle Tauri penceresinde açıldı; 27 sekme gezildi, **0 sorunlu sekme** |
| NSIS paketleme | `Pars Sistem Yoneticisi POC_3.2.0_x64-setup.exe` üretildi: **4,76 MB** |
| `privacy_set` | HideFileExt: 1 → 0 (uygula) → 1 (geri al); kayıt defteri doğrulandı |
| `winget_pin_add` / `winget_pin_remove` | 7zip.7zip: 0 → 1 → 0 pin; geçersiz kimlik reddedildi |
| `cargo test` | 6/6 (güç planı, glob, disk analizi, winget uyarı satırları, nslookup gecikmesi, sürüm karşılaştırma) |
| `cargo test` | 3/3 geçti (güç planı, glob, disk analizi) |
| Birim testi (`parse_power_plans`) | `cargo test` ile çalıştırılabilir |

## Araç zinciri (bu makinede)

- Rust: `D:\rust` (GNU araç zinciri, MSVC gerekmez) · MinGW: `D:\mingw\mingw64`
- Derleme çıktısı: `D:\rust\target`
- WebView2 çalışma zamanı sistemde kurulu.
- `windres` Türkçe karakterli yollarda çalışmadığı için POC ASCII bir yola kopyalanarak derlenir.

## Derleme ve çalıştırma

```powershell
# 1) Projeyi ASCII bir yola kopyala (windres sınırı)
robocopy tauri-poc D:\tauri-poc /MIR

# 2) Ortam
$env:RUSTUP_HOME='D:\rust\rustup'; $env:CARGO_HOME='D:\rust\cargo'
$env:PATH="D:\mingw\mingw64\bin;D:\rust\cargo\bin;$env:PATH"
$env:CARGO_TARGET_DIR='D:\rust\target'

# 3) Derle
cargo build --manifest-path D:\tauri-poc\src-tauri\Cargo.toml

# 4) Çalıştır (arayüzde hata ayıklama için CDP portu)
$env:WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS='--remote-debugging-port=9444'
D:\rust\target\debug\pars-tauri-poc.exe
```

## Güncelleyici ve imzalama

- İmzalama anahtarı: `D:\rust\updater.key` (genel anahtar `tauri.conf.json` → `plugins.updater.pubkey` içinde). Anahtar ve parola depoya **girmez**; POC parolası `pars-poc`.
- İmzalı paket üretimi:

```powershell
$env:TAURI_SIGNING_PRIVATE_KEY='D:\rust\updater.key'
$env:TAURI_SIGNING_PRIVATE_KEY_PASSWORD='pars-poc'
npx @tauri-apps/cli@2 build
```

- Çıktı: NSIS kurulumu (**6,25 MB**) + `..._x64-setup.exe.sig` imzası.
- Yayın için uç nokta `https://pars-sistem-yonetici.github.io/pars-sistem-yoneticisi/updates/latest.json`. Bu dosya Tauri biçiminde olmalıdır:

```json
{
  "version": "3.3.0",
  "notes": "Sürüm notları",
  "pub_date": "2026-12-15T12:00:00Z",
  "platforms": {
    "windows-x86_64": {
      "signature": "<.sig dosyasının içeriği>",
      "url": "https://github.com/pars-sistem-yonetici/pars-sistem-yoneticisi/releases/download/<sürüm>/<kurulum>.exe"
    }
  }
}
```

- Kod imzalama (Authenticode) sertifikası olmadığından SmartScreen uyarısı sürer; Tauri güncelleme imzası ayrı bir bütünlük katmanıdır.

## Kapsam

- Rust komutları: `power_plans`, `list_processes`, `system_snapshot`
- Yeni arayüz: `ui/` (vanilla HTML/CSS/JS, `window.__TAURI__.core.invoke`)
- Henüz taşınmayanlar: gerçek `window.api` sözleşmesi, güncelleyici, paketleme ve diğer tüm servisler.
## Tek komutla derleme

`robocopy /MIR` kaynak kopyas�n� D:'ye e�itlerken depoda olmayan �retilmi� `ui\real` klas�r�n� silebilir; bu y�zden her derlemeden �nce ger�ek aray�z yeniden haz�rlanmal�d�r. `tauri-poc/scripts/build.ps1` bunu otomatik yapar:

```powershell
powershell -File tauri-poc\scripts\build.ps1          # geli�tirme derlemesi
powershell -File tauri-poc\scripts\build.ps1 -Test    # birim testleri
powershell -File tauri-poc\scripts\build.ps1 -Package # imzal� NSIS kurulumu
```
| `winget_pin_add` / `winget_pin_remove` | 7zip.7zip: 0 � 1 � 0 pin; ge�ersiz kimlik reddedildi |
| adapt�r k�pr�leri | `open_external`, `open_path`, `winget_pin_add/remove`, `privacy_set`, `startup_list`, `disk_targets`, `drivers_scan`, API sunucusu; 6 sekme duman testinde hata yok |
