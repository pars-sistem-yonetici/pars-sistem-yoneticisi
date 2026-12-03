# Pars Sistem Yöneticisi 2.0.2

Uygulama Kütüphanesi Patch My PC’nin yayımladığı uygulama listesi esas alınarak 249’dan 297 kayda genişletildi. Kaldırma akışı artık komutu arayüzden almak yerine üreticinin kayıt defterindeki kaldırıcısını ana süreçte yeniden okuyup çalıştırıyor. POSIX salt-okunur çekirdek değişmedi.

## Bu sürümde

- **48 yeni uygulama:** Sistem araçları, güvenlik, tarayıcı, iletişim, verimlilik, medya/tasarım, geliştirme ve oyun kategorilerine BleachBit, PeaZip, BCUninstaller, AdwCleaner, Cryptomator, Opera GX, TeamSpeak, PDF24 Creator, CopyQ, Ditto, OpenOffice, Claude, Cyberduck, darktable, GitHub CLI, FreeCAD, Python 3.14, Node.js 24, DOSBox ve diğer popüler uygulamalar eklendi.
- **Doğrulanmış paket kimlikleri:** Eklenen tüm winget kimlikleri `winget show --id ... --exact` ile doğrulandı. Katalogda yinelenen `source:ident` anahtarı, geçersiz kategori veya eksik İngilizce ad/açıklama çevirisi bulunmuyor; mevcut kitlerin tamamı çözülmeye devam ediyor.
- **Üretici kaldırıcıları:** Kaldırma komutu renderer’dan alınmaz; ana süreç ilgili kayıt defteri girdisindeki `UninstallString` ve `QuietUninstallString` değerlerini yeniden okur. Sessiz kaldırma açıksa sessiz komut tercih edilir. Üretici kaldırıcısı yoksa winget yedek yol kullanılır; kaldırıcı başarısızsa hata bildirilir.
- **Arayüz temizliği:** Üst çubuktaki “önerilen eksik” sayacı kaldırıldı. Katalog arama, kategori/kaynak filtreleri, seçim listesi ve kurulum akışı aynı yapıyı korur.
- **Güvenlik modeli korundu:** Yönetici onayı, açık kullanıcı onayı, zorunlu yedek, salt-okunur tarama varsayılanı ve POSIX’te read-only çekirdek aynı. macOS/Linux’ta yazma kanalları ve self-update kapalıdır. Telemetri, uzak komut ve CLI/headless mod yoktur.

## Platform kapsamı

- **Windows 10/11 x64:** Tam kapsam; winget tabanlı yazılım yönetimi, genişletilmiş uygulama kütüphanesi, üretici kaldırıcıları, sürüm sabitleme, zamanlı bakım ve onaylı/yedekli sistem değişiklikleri.
- **macOS 13+ · arm64/x64:** Salt-okunur çekirdek ve POSIX Denetimi paneli. İmzasız dağıtım nedeniyle Gatekeeper uyarısı normaldir.
- **Linux x64:** Salt-okunur çekirdek, apt/dnf/pacman/flatpak/snap arama-listeleme ve POSIX Denetimi paneli. AppImage ve `.deb` paketleri sunulur.

## Doğrulama

- `npm run build` başarılı; TypeScript ve Vite derlemesi tamamlandı.
- Katalogdaki 297 kaydın tamamı kurulum doğrulayıcısından geçti; 48 yeni winget kimliği paket kaynağında doğrulandı.
- Üretici kaldırıcısı için servis ve IPC smoke testleri geçti; renderer’dan gönderilen fazladan komut alanları yok sayıldı ve geçersiz girdiler reddedildi.
- POSIX IPC smoke testleri macOS ve Linux workflow’lerinde çalışır; tüm yazma kanallarının reddedildiğini doğrular.
- macOS özetleri `SHA256SUMS-macOS.txt`, Linux özetleri `SHA256SUMS-Linux.txt` dosyasındadır; Windows özetleri aşağıdaki tabloda yer alır.

## İndirme

[Release sayfası]({{RELEASE_URL}}) üzerinden Windows kurulum/portable, macOS `arm64`/`x64` DMG/ZIP ve Linux AppImage/deb dosyalarını indirebilirsiniz.

| Windows dosyası | Boyut | SHA-256 |
| --- | --- | --- |
| `Pars.Sistem.Yoneticisi.Setup.2.0.2.exe` | {{SETUP_SIZE}} bayt | `{{SETUP_SHA256}}` |
| `ParsSistemYoneticisi-Portable.exe` | {{PORTABLE_SIZE}} bayt | `{{PORTABLE_SHA256}}` |

> İmzasız dağıtım olduğu için SmartScreen ve Gatekeeper uyarıları çıkabilir. İndirmeden önce release içindeki SHA-256 özetleriyle dosya bütünlüğünü doğrulayın.
