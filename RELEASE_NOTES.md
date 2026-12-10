# Pars Sistem Yöneticisi 3.0.0

Bu sürüm uygulamayı **Windows 10/11'e özgüler**: macOS ve Linux portu tamamen kaldırıldı.

## Öne çıkanlar

- **Windows-only (kırıcı değişiklik):** macOS ve Linux desteği kaldırıldı. Uygulama artık yalnızca Windows 10/11 x64 için derlenir ve yayınlanır. Çok platformlu son sürüm (2.1.1) Release'te geçmiş olarak kalır.
- **pip güncellemeleri:** Güncellemeler sekmesinde pip paketleri yeniden listelenir ve artık uygulanabilir (`pip install --upgrade`). Önceden görünüp güncellenemiyorlardı.
- **Daha küçük ilk yükleme:** React ve ikon bağımlılıkları ayrı paketlere bölündü (ana paket 661 → 611 kB).

## Kaldırılanlar

- POSIX Denetimi paneli ile macOS/Linux sistem ve kötü amaçlı yazılım servisleri
- Homebrew, MacPorts ve Linux paket yöneticisi kaynakları
- macOS/Linux derleme hedefleri, release workflow'ları ve platforma özel betikler

## Güvenlik modeli

Yönetici onayı, açık kullanıcı onayı, zorunlu geri yükleme noktası, yedeksiz işlem yapılmaması ve IPC şema doğrulaması değişmedi.

## Doğrulama

- TypeScript ve Vite derlemesi başarılı.
- Uygulama içinde 27 sekme açıldı; konsol hatası veya yakalanmamış istisna yok.
- Güç planı, işlem listesi, kayıt defteri taraması, güncelleme taraması ve pip güncelleme listesi gerçek sistem verileriyle doğrulandı.
- Windows kurulum ve taşınabilir paketleri üretildi; SHA-256 özetleri `SHA256SUMS-Windows.txt` dosyasındadır.
