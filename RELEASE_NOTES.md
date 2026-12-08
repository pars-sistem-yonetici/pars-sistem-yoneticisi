# Pars Sistem Yöneticisi 2.0.6

Bu sürümde kaldırma sonrası otomatik kalıntı taraması, kalıcı yeniden başlatma takibi, güncelleme yok sayma, paket ayrıntıları, başarısız işlemleri yeniden deneme, toplu iptal ve tepsi güncelleme sayacı eklendi. Disk Temizleme artık tarama sonucunun toplam boyutunu gösteriyor. 6 yeni paket kaynağı (MacPorts, pip, uv, Bun, .NET Tool, PSGallery) desteklendi. POSIX salt-okunur çekirdek değişmedi.

## Bu sürümde

- **winget denetimi:** NSIS kurulumu `winget`'i denetler; eksikse Microsoft'un resmi WinGet.Client modülüyle sessizce onarır. Chocolatey, Scoop, Node.js, Visual C++ gibi araçlar kurulum paketine gömülmez; uygulama yalnızca sistemde kurulu olan paket yöneticilerini kullanır. Hata durumunda uygulama kurulumu tamamlanır ve "Gerekli bileşenler" panelinden yeniden denenebilir.
- **Üretici kaldırıcı tabanlı kalıntı temizleme:** Kaldırma işlemi biter bitmez kurulum klasörü ve kayıt defteri anahtarı taranır. Genel sistem kökleri, korumalı yollar, sembolik bağlantılar ve hariç tutulan uzantılar atlanır. Silme, seçim ve açık onayla yapılır; kalıcı silme ayrı onay penceresiyle korunur.
- **Bekleyen yeniden başlatmalar:** Kurulum, güncelleme ve kaldırma sonrası `3010`/`1641` ve winget yeniden başlatma kodları kalıcı kayda yazılır. Anasayfadaki kart, gerçek sistem yeniden başlatmasına kadar kayıtları korur; uygulamanın yeniden açılması kayıtları silmez.
- **Güncellemeleri yok sayma:** Bir paketin tüm güncellemeleri veya yalnızca belirli bir hedef sürüm yok sayılabilir. Yok sayılanlar listesi kaynak, kimlik ve sürümle birlikte gösterilir ve geri eklemeye izin verir. Bu davranış winget pin'inden bağımsızdır.
- **Paket ayrıntıları:** Güncelleme tablosu, arama sonuçları ve kütüphane kartlarından `winget show` tabanlı yayıncı, açıklama, kaynak, kurucu türü, indirme boyutu, ana sayfa ve indirme adresi görüntülenir.
- **Dayanıklı kuyruklar:** Başarısız güncelleme ve kurulum öğeleri tek düğmeyle yeniden denenir. İlerleme çubuğundaki "Tümünü iptal et" hem kurulum hem güncelleme kuyruğunu durdurur. Tepsi simgesi güncelleme sayısını gösterir; menüden Güncellemeler sekmesine gidilir.
- **Disk Temizleme toplamı:** Tarama tamamlandığında bulunan toplam boyut ve seçili kategorilerin toplamı gösterilir.
- **Yeni paket kaynakları:** MacPorts (macOS), pip, uv, Bun, .NET Tool, PSGallery (Windows/macOS/Linux) desteği eklendi. Arama ve güncelleme taramaları artık tüm kaynaklarda paralel çalışır.
- **Güvenlik modeli korundu:** Yönetici onayı, açık kullanıcı onayı, zorunlu yedek/geri yükleme noktası ve salt-okunur tarama varsayılanı değişmedi. `updates:ignore`, `updates:unignore` ve diğer yeni yazma kanalları macOS/Linux'ta `UNSUPPORTED_ON_POSIX` ile reddedilir. Telemetri, uzak komut ve CLI/headless mod yoktur.
- **Katalog:** 297 uygulama ve doğrulanmış winget kimlikleri değişmeden korunur.

## Platform kapsamı

- **Windows 10/11 x64:** Tam kapsam; winget tabanlı yazılım yönetimi, 297 uygulamalık kütüphane, üretici kaldırıcıları, otomatik kalıntı taraması, yeniden başlatma takibi, güncelleme yok sayma, sürüm sabitleme, zamanlı bakım ve onaylı/yedekli sistem değişiklikleri.
- **macOS 13+ · arm64/x64:** Salt-okunur çekirdek ve POSIX Denetimi paneli. İmzasız dağıtım nedeniyle Gatekeeper uyarısı normaldir.
- **Linux x64:** Salt-okunur çekirdek, apt/dnf/pacman/flatpak/snap arama-listeleme ve POSIX Denetimi paneli. AppImage ve `.deb` paketleri sunulur.

## Doğrulama

- `npm run build` başarılı; TypeScript (renderer + main) ve Vite derlemesi tamamlandı.
- Yeni özellik smoke testi 15/15 geçti: sürüm bazlı ve paket bazlı yok sayma, yok sayılanı geri ekleme, kalıcı yeniden başlatma kaydı ve tekilleştirme, sıfır kodun kaydedilmemesi, winget yeniden başlatma HRESULT tanıması, `winget show` yayıncı/ana sayfa/indirme adresi/kurucu türü/boyut ayrıştırması.
- POSIX IPC smoke testleri macOS ve Linux workflow'larında çalışır; `updates:ignore` ve `updates:unignore` dahil tüm yazma kanallarının reddedildiğini doğrular.
- macOS özetleri `SHA256SUMS-macOS.txt`, Linux özetleri `SHA256SUMS-Linux.txt` dosyasındadır; Windows özetleri aşağıdaki tabloda yer alır.

## İndirme

[Release sayfası](https://github.com/pars-sistem-yonetici/pars-sistem-yoneticisi/releases/tag/2.0.6) üzerinden Windows kurulum/portable, macOS `arm64`/`x64` DMG/ZIP ve Linux AppImage/deb dosyalarını indirebilirsiniz.

| Windows dosyası | Boyut | SHA-256 |
| --- | --- | --- |
| `Pars.Sistem.Yoneticisi.Setup.2.0.6.exe` | 85528473 bayt | `3acd8cc0ab08f0584848258ea1b8e732564137e34794043629d563eadeb4d965` |
| `ParsSistemYoneticisi-Portable.exe` | 85314250 bayt | `4a604003c4493d111596f3f42f972e173b13c4f840d4a7180870b58bf2ae099a` |

> İmzasız dağıtım olduğu için SmartScreen ve Gatekeeper uyarıları çıkabilir. İndirmeden önce release içindeki SHA-256 özetleriyle dosya bütünlüğünü doğrulayın.
