# Pars Sistem Yöneticisi 2.0.1

Disk Temizleme’de kategoriler artık sabit ve sayfa açılır açılmaz görünür; Koyu Mod ve Sistem teması seçenekleri kaldırıldı. 2.0.0’daki sürüm sabitleme, zamanlı bakım, özel paket listesi, winget önbelleği ve geri yükleme noktası özellikleri korundu. POSIX salt-okunur çekirdek değişmedi.

## Bu sürümde

- **Sabit disk kategorileri:** Disk Temizleme sayfası açıldığında tüm kategoriler anında listelenir. **Tara** yalnızca boyut ve dosya sayılarını günceller; kategori listesini değiştirmez. Seçim değiştiğinde inceleme/özet görünümü aynı kaynaktan anında güncellenir.
- **Tema sadeleştirmesi:** Tema menüsünden **Koyu Mod** ve **Sistem** (otomatik) seçenekleri kaldırıldı; **Açık Mod** ve **Fluent Amber** kalır. Eski `default` / `auto` kayıtları açılışta Açık Mod’a normalize edilir; sistemin koyu modu artık pencere arka planını değiştirmez.
- **2.0.0 özellikleri korundu:** winget sürüm sabitleme, güncelleme denetimi ve haftalık paket yedeği planları, özel paket listesi içe aktarma, winget kurulum önbelleği temizleme, değişiklik öncesi geri yükleme noktası ve kaldırma hatalarının giderilmesi sürüyor.
- **Güvenlik modeli korundu:** Yönetici onayı, açık kullanıcı onayı, zorunlu yedek, salt-okunur tarama varsayılanı ve POSIX’te read-only çekirdek aynı. macOS/Linux’ta yazma kanalları ve self-update kapalıdır. Telemetri, uzak komut ve CLI/headless mod yoktur.

## Platform kapsamı

- **Windows 10/11 x64:** Tam kapsam; winget tabanlı yazılım yönetimi, sürüm sabitleme, zamanlı bakım ve onaylı/yedekli sistem değişiklikleri.
- **macOS 13+ · arm64/x64:** Salt-okunur çekirdek ve POSIX Denetimi paneli. İmzasız dağıtım nedeniyle Gatekeeper uyarısı normaldir.
- **Linux x64:** Salt-okunur çekirdek, apt/dnf/pacman/flatpak/snap arama-listeleme ve POSIX Denetimi paneli. AppImage ve `.deb` paketleri sunulur.

## Doğrulama

- `npm run build` başarılı; TypeScript ve Vite derlemesi tamamlandı.
- POSIX IPC smoke testleri macOS ve Linux workflow’lerinde çalışır; tüm yazma kanallarının reddedildiğini doğrular.
- macOS özetleri `SHA256SUMS-macOS.txt`, Linux özetleri `SHA256SUMS-Linux.txt` dosyasındadır; Windows özetleri aşağıdaki tabloda yer alır.

## İndirme

[Release sayfası]({{RELEASE_URL}}) üzerinden Windows kurulum/portable, macOS `arm64`/`x64` DMG/ZIP ve Linux AppImage/deb dosyalarını indirebilirsiniz.

| Windows dosyası | Boyut | SHA-256 |
| --- | --- | --- |
| `Pars.Sistem.Yoneticisi.Setup.2.0.1.exe` | {{SETUP_SIZE}} bayt | `{{SETUP_SHA256}}` |
| `ParsSistemYoneticisi-Portable.exe` | {{PORTABLE_SIZE}} bayt | `{{PORTABLE_SHA256}}` |

> İmzasız dağıtım olduğu için SmartScreen ve Gatekeeper uyarıları çıkabilir. İndirmeden önce release içindeki SHA-256 özetleriyle dosya bütünlüğünü doğrulayın.
