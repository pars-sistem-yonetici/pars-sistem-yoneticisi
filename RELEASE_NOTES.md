# Pars Sistem Yöneticisi 2.0.0

Sürüm sabitleme, zamanlı bakım, özel paket listesi içe aktarma, winget önbellek temizleme ve değişiklik öncesi geri yükleme noktası eklendi; kaldırma hataları giderildi. POSIX salt-okunur çekirdek korundu.

## Bu sürümde

- **Sürüm sabitleme:** Güncellemeler sekmesindeki **Sürüm sabitleme** kartı winget pin listesini gösterir; kimlik girilerek paket mevcut sürümünde sabitlenir veya sabitleme kaldırılır. Her iki işlem de açık onay ister; sabitlenen paketler winget güncellemelerinde atlanır.
- **Zamanlı bakım:** Dört temizlik planına ek olarak **Güncelleme denetimi** ve **Haftalık paket yedeği** planları eklendi. Güncelleme taraması saat/gün ayarında çalışır ve kurulum yapmaz; paket yedeği seçilen günde alınır ve eski yedekler saklama sınırına göre azaltılır. Görevler uygulama açıkken çalışır.
- **Özel paket listesi:** Yazılım Yedeği sekmesinden **Liste dosyası seç** ile bir JSON listesi okunabilir; dosya yalnızca dosya seçme penceresinden veya uygulamanın yedek klasöründen kabul edilir. İşaretlenen kimlikler `winget import` ile kurulur; program verileri yedeklenmez.
- **winget önbelleği:** Disk Temizleme’ye yeniden indirilebilir **winget Kurulum Önbelleği** kategorisi eklendi. Yalnızca geçici önbellek klasörleri taranır; `Links` ve `Packages` klasörlerine dokunulmaz. Aylık derin temizlik planı bu kategoriyi de içerir.
- **Geri yükleme noktası:** Ayarlar’daki **Değişiklik öncesi geri yükleme noktası** varsayılan olarak açıktır. Kaldırma, güncelleme ve sürücü kurulumundan önce Sistem Koruması noktası denenir; oluşturulamazsa işlem iptal edilir. Kapatırsanız yalnızca mevcut yedekler kullanılır.
- **Kaldırma düzeltmesi:** Kayıt defterinden gelen ve kimliği boş olan uygulamalar artık reddedilmez; winget bu uygulamaları `--name --exact` ile arayıp kaldırır. Tekil ve toplu kaldırmada açık onay ve daha anlaşılır hata mesajı gösterilir.
- **Yedek saklama sınırı:** Yeni paket listesi yedeğinden sonra tutulacak dosya sayısı Ayarlar’dan 1–50 arasında ayarlanabilir (varsayılan 10); eski yedekler otomatik silinir.
- **Güvenlik modeli korundu:** Yönetici onayı, açık kullanıcı onayı, zorunlu yedek, salt-okunur tarama varsayılanı ve POSIX’te read-only çekirdek aynı. Yeni sabitleme ve dosya seçme IPC kanalları macOS/Linux’ta reddedilir; self-update kapalıdır. Telemetri, uzak komut ve CLI/headless mod yoktur.

## Platform kapsamı

- **Windows 10/11 x64:** Tam kapsam; winget tabanlı yazılım yönetimi, sürüm sabitleme, zamanlı bakım ve onaylı/yedekli sistem değişiklikleri.
- **macOS 13+ · arm64/x64:** Salt-okunur çekirdek ve POSIX Denetimi paneli. İmzasız dağıtım nedeniyle Gatekeeper uyarısı normaldir.
- **Linux x64:** Salt-okunur çekirdek, apt/dnf/pacman/flatpak/snap arama-listeleme ve POSIX Denetimi paneli. AppImage ve `.deb` paketleri sunulur.

## Doğrulama

- `npm run build` başarılı; TypeScript ve Vite derlemesi tamamlandı.
- POSIX IPC smoke testleri macOS ve Linux workflow’lerinde çalışır; yeni yazma kanalları dahil tüm yazma kanallarının reddedildiğini doğrular.
- macOS özetleri `SHA256SUMS-macOS.txt`, Linux özetleri `SHA256SUMS-Linux.txt` dosyasındadır; Windows özetleri aşağıdaki tabloda yer alır.

## İndirme

[Release sayfası]({{RELEASE_URL}}) üzerinden Windows kurulum/portable, macOS `arm64`/`x64` DMG/ZIP ve Linux AppImage/deb dosyalarını indirebilirsiniz.

| Windows dosyası | Boyut | SHA-256 |
| --- | --- | --- |
| `Pars.Sistem.Yoneticisi.Setup.2.0.0.exe` | {{SETUP_SIZE}} bayt | `{{SETUP_SHA256}}` |
| `ParsSistemYoneticisi-Portable.exe` | {{PORTABLE_SIZE}} bayt | `{{PORTABLE_SHA256}}` |

> İmzasız dağıtım olduğu için SmartScreen ve Gatekeeper uyarıları çıkabilir. İndirmeden önce release içindeki SHA-256 özetleriyle dosya bütünlüğünü doğrulayın.
