# Pars Sistem Yöneticisi 3.0.0

Windows 10/11 x64 için yeni sürüm: kütüphane arayüzü iyileştirmeleri ve pip güncellemeleri.

## Öne çıkanlar

- **Windows-only (kırıcı değişiklik):** Uygulama artık yalnızca Windows 10/11 x64 için derlenir ve yayınlanır.
- **pip güncellemeleri:** Güncellemeler sekmesinde pip paketleri yeniden listelenir ve artık uygulanabilir (`pip install --upgrade`).
- **Daha küçük ilk yükleme:** React ve ikon bağımlılıkları ayrı paketlere bölündü (ana paket 661 → 611 kB).

## Güvenlik modeli

Yönetici onayı, açık kullanıcı onayı, zorunlu geri yükleme noktası, yedeksiz işlem yapılmaması ve IPC şema doğrulaması değişmedi.

## Doğrulama

- TypeScript ve Vite derlemesi başarılı.
- Uygulama içinde 27 sekme açıldı; konsol hatası veya yakalanmamış istisna yok.
- Güç planı, işlem listesi, kayıt defteri taraması, güncelleme taraması ve pip güncelleme listesi gerçek sistem verileriyle doğrulandı.
- Windows kurulum ve taşınabilir paketleri üretildi; SHA-256 özetleri `SHA256SUMS-Windows.txt` dosyasındadır.
