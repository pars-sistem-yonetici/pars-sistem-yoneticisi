# Pars Sistem Yöneticisi 2.0.3

UniGetUI karşılaştırmasındaki uygun iyileştirmeler uygulandı: kaldırma sonrası otomatik kalıntı taraması, kalıcı yeniden başlatma takibi, güncelleme yok sayma, paket ayrıntıları, başarısız işlemleri yeniden deneme, toplu iptal ve tepsi güncelleme sayacı. Disk Temizleme artık tarama sonucunun toplam boyutunu gösteriyor. POSIX salt-okunur çekirdek değişmedi.

## Bu sürümde

- **Geek tarzı kaldırma:** Üretici kaldırıcısı çalıştırıldıktan sonra kalıntı taraması sorulmadan açılır; dosya ve kayıt defteri kalıntıları tek listede toplanır. Silme yine seçim ve açık onay ister; kalıcı silme ayrı onay penceresiyle korunur.
- **Daha isabetli kalıntı taraması:** Kaldırılan uygulamanın kayıt defterindeki `installLocation` değeri doğrudan taranır. Genel sistem kökleri, korumalı yollar, sembolik bağlantılar ve hariç tutulan uzantılar atlanır. Üretici kaldırıcısı `3010`/`1641` kodlarıyla biterse işlem başarılı sayılır.
- **Bekleyen yeniden başlatmalar:** Kurulum, güncelleme ve kaldırma sonrası `3010`/`1641` ve winget yeniden başlatma kodları kalıcı kayda yazılır. Anasayfadaki kart, gerçek sistem yeniden başlatmasına kadar kayıtları korur; uygulamanın yeniden açılması kayıtları silmez.
- **Güncellemeleri yok sayma:** Bir paketin tüm güncellemeleri veya yalnızca belirli bir hedef sürüm yok sayılabilir. Yok sayılanlar listesi kaynak, kimlik ve sürümle birlikte gösterilir ve geri eklemeye izin verir. Bu davranış winget pin’inden bağımsızdır.
- **Paket ayrıntıları:** Güncelleme tablosu, arama sonuçları ve kütüphane kartlarından `winget show` tabanlı yayıncı, açıklama, kaynak, kurucu türü, indirme boyutu, ana sayfa ve indirme adresi görüntülenir.
- **Dayanıklı kuyruklar:** Başarısız güncelleme ve kurulum öğeleri tek düğmeyle yeniden denenir. İlerleme çubuğundaki “Tümünü iptal et” hem kurulum hem güncelleme kuyruğunu durdurur. Tepsi simgesi güncelleme sayısını gösterir; menüden Güncellemeler sekmesine gidilir.
- **Disk Temizleme toplamı:** Tarama tamamlandığında bulunan toplam boyut ve seçili kategorilerin toplamı gösterilir.
- **Güvenlik modeli korundu:** Yönetici onayı, açık kullanıcı onayı, zorunlu yedek/geri yükleme noktası ve salt-okunur tarama varsayılanı değişmedi. `updates:ignore`, `updates:unignore` ve diğer yeni yazma kanalları macOS/Linux’ta `UNSUPPORTED_ON_POSIX` ile reddedilir. Telemetri, uzak komut ve CLI/headless mod yoktur.
- **Katalog:** 297 uygulama ve doğrulanmış winget kimlikleri değişmeden korunur.

## Platform kapsamı

- **Windows 10/11 x64:** Tam kapsam; winget tabanlı yazılım yönetimi, 297 uygulamalık kütüphane, üretici kaldırıcıları, otomatik kalıntı taraması, yeniden başlatma takibi, güncelleme yok sayma, sürüm sabitleme, zamanlı bakım ve onaylı/yedekli sistem değişiklikleri.
- **macOS 13+ · arm64/x64:** Salt-okunur çekirdek ve POSIX Denetimi paneli. İmzasız dağıtım nedeniyle Gatekeeper uyarısı normaldir.
- **Linux x64:** Salt-okunur çekirdek, apt/dnf/pacman/flatpak/snap arama-listeleme ve POSIX Denetimi paneli. AppImage ve `.deb` paketleri sunulur.

## Doğrulama

- `npm run build` başarılı; TypeScript (renderer + main) ve Vite derlemesi tamamlandı.
- Yeni özellik smoke testi 15/15 geçti: sürüm bazlı ve paket bazlı yok sayma, yok sayılanı geri ekleme, kalıcı yeniden başlatma kaydı ve tekilleştirme, sıfır kodun kaydedilmemesi, winget yeniden başlatma HRESULT tanıması, `winget show` yayıncı/ana sayfa/indirme adresi/kurucu türü/boyut ayrıştırması.
- POSIX IPC smoke testleri macOS ve Linux workflow’lerinde çalışır; `updates:ignore` ve `updates:unignore` dahil tüm yazma kanallarının reddedildiğini doğrular.
- macOS özetleri `SHA256SUMS-macOS.txt`, Linux özetleri `SHA256SUMS-Linux.txt` dosyasındadır; Windows özetleri aşağıdaki tabloda yer alır.

## İndirme

[Release sayfası]({{RELEASE_URL}}) üzerinden Windows kurulum/portable, macOS `arm64`/`x64` DMG/ZIP ve Linux AppImage/deb dosyalarını indirebilirsiniz.

| Windows dosyası | Boyut | SHA-256 |
| --- | --- | --- |
| `Pars.Sistem.Yoneticisi.Setup.2.0.3.exe` | {{SETUP_SIZE}} bayt | `{{SETUP_SHA256}}` |
| `ParsSistemYoneticisi-Portable.exe` | {{PORTABLE_SIZE}} bayt | `{{PORTABLE_SHA256}}` |

> İmzasız dağıtım olduğu için SmartScreen ve Gatekeeper uyarıları çıkabilir. İndirmeden önce release içindeki SHA-256 özetleriyle dosya bütünlüğünü doğrulayın.
