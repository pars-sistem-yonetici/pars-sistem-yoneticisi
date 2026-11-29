# Pars Sistem Yöneticisi 1.9.0

Canlı güncelleme indirme göstergesi, hazır uygulama kitleri ve daha sıkı güncelleme kaynağı doğrulaması eklendi. Windows davranışı ve POSIX salt-okunur çekirdek korundu.

## Bu sürümde

- **Canlı indirme göstergesi:** Uygulama güncellemesi indirilirken üst çubukta ve Ayarlar › Uygulama güncelleyici kartında yüzde, indirilen/toplam boyut ve ilerleme çubuğu gösterilir. İlerleme olayları en çok 100 ms’de bir iletilir; %100 her zaman bildirilir.
- **Hazır kitler:** Oyun, Ofis, Güvenlik, Geliştirme, Medya ve Sistem kitleri eklendi. Bir kit seçildiğinde katalogdaki eksik uygulamalar sağdaki seçim listesine eklenir; kurulum yine açık onayınıza bağlıdır.
- **Güvenli güncelleme kaynağı:** Manifest ve binary indirmelerinde HTTPS zorunluluğu, yönlendirme/host doğrulaması, dosya boyutu ve SHA-512 doğrulaması, sürüm ile release etiketi tutarlılığı ve özel/bozuk kaynakta resmi kaynağa tek seferlik güvenli düşüş eklendi.
- **Güvenlik sertleştirmesi:** Kayıt defteri silme işleminde izinli kök ve anahtar biçimi sınırı, sürücü kurulumunda zorunlu yedek, kalıntı silmede sembolik bağlantı ve gerçek yol kontrolü, POSIX smoke testine güncelleme kanallarının red testleri eklendi.
- **Çeviri ve yayın akışı:** Eksik kalan onarım/kategori metinlerinin İngilizce karşılıkları tamamlandı. Yayın script’leri sabit özetler yerine gerçek platform çıktılarını okuyor; macOS/Linux release’leri tek “Latest” etiketinde birleşiyor.
- **Güvenlik modeli korundu:** Yönetici onayı, açık kullanıcı onayı, zorunlu yedek, salt-okunur tarama varsayılanı ve POSIX’te read-only çekirdek aynı. macOS/Linux’ta yazma işlemleri ve self-update kapalı; telemetri, uzak komut ve CLI/headless mod yok.

## Platform kapsamı

- **Windows 10/11 x64:** Tam kapsam; winget tabanlı yazılım yönetimi ve onaylı/yedekli sistem değişiklikleri.
- **macOS 13+ · arm64/x64:** Salt-okunur çekirdek ve POSIX Denetimi paneli. İmzasız dağıtım nedeniyle Gatekeeper uyarısı normaldir.
- **Linux x64:** Salt-okunur çekirdek, apt/dnf/pacman/flatpak/snap arama-listeleme ve POSIX Denetimi paneli. AppImage ve `.deb` paketleri sunulur.

## Doğrulama

- `npm run build` başarılı; TypeScript ve Vite derlemesi tamamlandı.
- POSIX IPC smoke testleri macOS ve Linux workflow’lerinde çalışır; yazma kanallarının reddedildiğini doğrular.
- macOS özetleri `SHA256SUMS-macOS.txt`, Linux özetleri `SHA256SUMS-Linux.txt` dosyasındadır; Windows özetleri aşağıdaki tabloda yer alır.

## İndirme

[Release sayfası]({{RELEASE_URL}}) üzerinden Windows kurulum/portable, macOS `arm64`/`x64` DMG/ZIP ve Linux AppImage/deb dosyalarını indirebilirsiniz.

| Windows dosyası | Boyut | SHA-256 |
| --- | --- | --- |
| `Pars.Sistem.Yoneticisi.Setup.1.8.0.exe` | {{SETUP_SIZE}} bayt | `{{SETUP_SHA256}}` |
| `ParsSistemYoneticisi-Portable.exe` | {{PORTABLE_SIZE}} bayt | `{{PORTABLE_SHA256}}` |

> İmzasız dağıtım olduğu için SmartScreen ve Gatekeeper uyarıları çıkabilir. İndirmeden önce release içindeki SHA-256 özetleriyle dosya bütünlüğünü doğrulayın.
