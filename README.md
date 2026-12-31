<a id="turkce"></a>

# Pars Sistem Yöneticisi

Windows 10/11 için sistem bakımı ve yazılım yönetimi paneli. winget tabanlı yazma özellikleri,
zorunlu yedek ve açık onay modeliyle sunulur.

[![Son sürüm](https://img.shields.io/github/v/release/pars-sistem-yonetici/pars-sistem-yoneticisi?label=s%C3%BCr%C3%BCm&style=for-the-badge)](https://github.com/pars-sistem-yonetici/pars-sistem-yoneticisi/releases/latest)
[![İndirmeler](https://img.shields.io/github/downloads/pars-sistem-yonetici/pars-sistem-yoneticisi/total?label=indirme&style=for-the-badge)](https://github.com/pars-sistem-yonetici/pars-sistem-yoneticisi/releases)
[![Lisans](https://img.shields.io/badge/lisans-MIT-gold?style=for-the-badge)](LICENSE)

**Dil / Language:** [🇹🇷 Türkçe](#turkce) · [🇬🇧 English](#english)

## ⬇️ İndirme

Son paketler [GitHub Releases](https://github.com/pars-sistem-yonetici/pars-sistem-yoneticisi/releases/latest)
sayfasında ve [indirme portalında](https://pars-sistem-yonetici.github.io/pars-sistem-yoneticisi/download.html) toplanır.

| Platform | Paket |
| --- | --- |
| Windows 10/11 x64 | Kurulum (`Pars.Sistem.Yoneticisi.Setup.*.exe`) ve taşınabilir (`ParsSistemYoneticisi-Portable.exe`) |

- **Doğrulama:** SHA-256 özetleri [indirme sayfasında](https://pars-sistem-yonetici.github.io/pars-sistem-yoneticisi/download.html) ve release içindeki `SHA256SUMS-Windows.txt` dosyasında yer alır.
- **Güncelleme:** Uygulama kendi güncellemesini denetler, SHA-512 ile doğrular ve onayınızla kurar.
- **winget:** Katalog onayından sonra tek satır kurulum:

  ```powershell
  winget install --id ParsSistemYonetici.ParsSistemYoneticisi --exact
  ```

  Manifest taslağı `winget/` klasöründedir.

> Paketler imzasızdır; Windows SmartScreen uyarısı görülebilir. Özet doğrulaması dosya bütünlüğünü kontrol eder.

## 🧩 Ne yapar?

| Grup | Özellikler |
| --- | --- |
| **Yazılım yönetimi** | Güncelleme taraması (winget, Chocolatey, npm, Scoop ve daha fazlası), kurulu uygulama yönetimi, paket yedeği/geri yükleme, 297 uygulamalık kütüphane, uygulama arama |
| **Sistem bakımı** | Disk temizleme, dosya tarayıcı, disk analizi, sistem onarımı, sürücüler, başlangıç ve zamanlı görev yönetimi, zamanlanmış bakım |
| **Güvenlik** | Güvenlik duvarı denetimi, sekiz motorlu kötü amaçlı yazılım taraması, kayıt defteri denetimi |
| **Kişiselleştirme** | Sistem ayarları, optimizasyon profilleri, DNS karşılaştırma, gizlilik ayarları, sağ tık menüsü |
| **Yapılandırma** | Tema ve dil, hariç tutulan klasörler, gerekli bileşenler, yedek klasörleri, güncelleme kaynağı |

Sekmeler sol menüde **Genel**, **Yazılım Yönetimi**, **Sistem Bakımı**, **Güvenlik**, **Kişiselleştirme**
ve **Yapılandırma** gruplarında toplanır. Ayrıntılı kullanım kılavuzu
[GitHub Wiki](https://github.com/pars-sistem-yonetici/pars-sistem-yoneticisi/wiki) sayfasındadır.

## 🖥️ Platform kapsamı

- **Windows 10/11 x64:** Tek hedef platform. Yönetici olarak çalışır; yazma işlemleri açık onay, geri yükleme noktası ve zorunlu yedek ile yapılır.

## 🔐 Güvenlik yaklaşımı

- Renderer'dan gelen tüm IPC argümanları ana süreçte şemalarla doğrulanır; eksik, yanlış tipli veya sınır dışı istekler servislere ulaşmadan reddedilir.
- Yıkıcı işlemler (kaldırma, silme, kayıt defteri, güvenlik duvarı) açık onay ister; yedek alınamazsa işlem yapılmaz. Silme varsayılan olarak Geri Dönüşüm Kutusu'na yapılır.
- Kalıntı, disk temizleme, kötü amaçlı yazılım ve güvenlik duvarı taramaları hariç tutulan klasörleri, korumalı sistem yollarını ve sembolik bağlantıları atlar.
- PowerShell betiklerine gömülen değerler tek tırnaklı literal olarak kaçışlanır; komutlar kabuk yerine argüman dizileriyle çalıştırılır.
- Güncellemeler SHA-512 ile doğrulanır; özet veya boyut uyuşmazsa indirme iptal edilir.
- Harici bağlantılar yalnızca izinli HTTPS adreslerine açılır.

## 🖼️ Ekran görüntüleri

| Anasayfa | Kurulu Uygulamalar |
| --- | --- |
| ![Anasayfa](website/assets/screen-home.png) | ![Kurulu uygulamalar](website/assets/screen-apps.png) |
| ![Güncellemeler](website/assets/screen-updates.png) | ![Uygulama Kütüphanesi](website/assets/screen-library.png) |

## 🛠️ Geliştirme

```powershell
npm install
npm run dev         # Vite + Electron geliştirme modu
npm run build       # TypeScript + Vite derlemesi
npm run dist        # release/ içine NSIS + portable exe
npm run publish     # publish/updates içine latest.json + setup exe
```

Node.js 20+ gerekir. Windows 10 (1809+) / 11 ve güncel App Installer (winget) önerilir.

```
src/main/        Electron ana süreç, IPC, PowerShell/winget servisleri
src/renderer/    React arayüzü
src/shared/      Tipler, i18n ve uygulama kataloğu
build/           İkonlar, önkoşullar, NSIS betikleri, gömülü manifest
scripts/         Yayın, site ve sürüm yardımcı betikleri
website/         Tanıtım sitesi kaynağı
docs/            GitHub Pages çıktısı (CI üretir)
release/         Derlenen paketler (depoya eklenmez)
```

### Sürüm yükseltme

Sürüm numarasını elle yazmayın; tek komutla tüm kaynaklarda güncelleyin:

```powershell
npm run bump -- 2.0.8
node scripts/bump-version.js 2.0.8 --check   # yalnızca kontrol
```

Ardından `RELEASE_NOTES.md` içeriğini gözden geçirip GitHub → Actions → **Sürüm yayınla** workflow'unu çalıştırın.

### Güncelleme bildirimi biçimi

Uygulama, yapılandırılmış güncelleme kaynağındaki `latest.json` dosyasını okur:

```json
{
  "version": "3.2.10",
  "notes": "Yeni özellikler ve düzeltmeler",
  "fileName": "Pars Sistem Yoneticisi Setup 3.2.10.exe",
  "sha512": "<exe dosyasının SHA-512 özeti>",
  "size": 83631421,
  "url": "Pars Sistem Yoneticisi Setup 3.2.10.exe"
}
```

`url` bildirim dosyasına göreli olabilir; verilmezse `fileName` kullanılır. `npm run publish` bu dosyayı
üretir (`--notes`, `--notes-file`, `--out`, `--embed`, `--website` seçenekleriyle). Varsayılan kaynak
projenin Pages adresindeki `downloads/latest.json` dosyasıdır.

## 🌐 Tanıtım sitesi

`website/` klasörü grafit/altın paletli statik siteyi içerir; yayınlanan site `docs/` üzerinden GitHub
Pages ile sunulur. `docs/` ve `website/` CI tarafından eşitlenir, elle düzenlenmez. Windows yayını
`.github/workflows/release.yml` ile manuel başlatılır.

## ☕ Destek ve lisans

Gönüllü destek: [Buy me a coffee](https://buymeacoffee.com/parssistemyonetici). İndirme, güncelleme ve
temel özellikler her zaman ücretsizdir.

Proje **MIT Lisansı** ile dağıtılır. Copyright (c) 2026 Pars Sistem Yöneticisi. Ayrıntılar
[`LICENSE`](LICENSE) dosyasındadır. Üçüncü taraf bileşenler kendi lisanslarına tabidir.

---

<a id="english"></a>

# 🇬🇧 Pars System Manager

A system-maintenance and software-management panel for Windows 10/11. winget-based write features
are offered with mandatory backups and explicit consent.

**Language / Dil:** [🇹🇷 Türkçe](#turkce) · [🇬🇧 English](#english)

## ⬇️ Download

Get the current packages from [GitHub Releases](https://github.com/pars-sistem-yonetici/pars-sistem-yoneticisi/releases/latest)
or the [download portal](https://pars-sistem-yonetici.github.io/pars-sistem-yoneticisi/download.html).

| Platform | Package |
| --- | --- |
| Windows 10/11 x64 | Installer (`Pars.Sistem.Yoneticisi.Setup.*.exe`) and portable (`ParsSistemYoneticisi-Portable.exe`) |

SHA-256 checksums are listed on the download page and in the release's `SHA256SUMS-Windows.txt` file.
Packages are unsigned, so a SmartScreen warning may appear; checksum verification confirms file integrity.

## 🧩 What it does

- **Software management:** update scanning across winget, Chocolatey, npm, Scoop and more, installed-app
  management, package backup/restore, a 297-app library and app search.
- **System maintenance:** disk cleanup, file scanner, disk analysis, system repair, drivers, startup and
  scheduled-task management, scheduled maintenance.
- **Security:** firewall audit, an eight-engine malware scan, registry audit.
- **Personalization:** system settings, optimization profiles, DNS comparison, privacy settings, context menu.
- **Configuration:** theme and language, exclusions, required components, backup folders, update source.

## 🖥️ Platform scope

- **Windows 10/11 x64:** The only target platform. Runs elevated; write actions require explicit
  consent, a restore point and mandatory backups.

## 🔐 Security approach

- Every IPC argument from the renderer is schema-validated in the main process; missing, mistyped or
  out-of-range requests are rejected before reaching services.
- Destructive actions require explicit approval; if a backup cannot be created, the action is not
  performed. Deletion defaults to the Recycle Bin.
- Scans skip excluded folders, protected system paths and symbolic links. Values embedded in PowerShell
  scripts are escaped as single-quoted literals, and commands run as argument arrays rather than through
  a shell.
- Updates are verified with SHA-512; a checksum or size mismatch cancels the download. External links
  open only on allowlisted HTTPS addresses.

## 🛠️ Development

```powershell
npm install
npm run dev         # Vite + Electron development
npm run build       # TypeScript + Vite build
npm run dist        # NSIS + portable exe into release/
npm run publish     # latest.json + setup exe into publish/updates
```

Node.js 20+ is required. See the Turkish section above for the source layout, the version-bump
workflow (`npm run bump -- <x.y.z>`) and the update-manifest format.

## ☕ Support and license

Voluntary support: [Buy me a coffee](https://buymeacoffee.com/parssistemyonetici). Downloads, updates and
core features are always free.

The project is distributed under the **MIT License**. Copyright (c) 2026 Pars Sistem Yöneticisi. See
[`LICENSE`](LICENSE). Third-party components are subject to their own licenses.
