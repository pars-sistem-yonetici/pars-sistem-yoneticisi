# Pars Sistem Yöneticisi 3.1.0

Bu sürüm paket yönetimini genişletir, otomatik testleri ekler ve uygulama paketini küçültür.

## Yenilikler

- **.NET Tool ve PSGallery güncellemeleri:** Güncellemeler sekmesinde bu kaynaklardan gelen paketler artık listelenir ve uygulama içinden güncellenebilir.
- **İşlem Yöneticisi:** PID, işlem adı, komut satırı ve kullanıcı üzerinden arama; PID/İşlem/CPU/Bellek sütunlarına göre sıralama; görünen/toplam sayaç; sekme açılışında otomatik yükleme.

## Kalite ve performans

- **Otomatik testler:** `npm test` ile çalışan 9 test (katalog tutarlılığı, güç planı ayrıştırma, Choco/npm/Scoop güncelleme ayrıştırma, winget sürüm kontrolü, IPC doğrulayıcıları). Push ve PR'larda çalışan GitHub Actions test workflow'u eklendi.
- **Daha küçük ana paket:** Modül bazlı chunk bölünmesiyle ana uygulama paketi 605 kB'tan 205 kB'a indi; katalog, i18n, ikonlar ve React ayrı paketlere ayrıldı.

## Düzeltmeler

- dotnet tablosunun yerelleştirilmiş başlığı sahte paket olarak görünmüyor.
- PSGallery listelemesi hata verdiğinde boş listeyle devam ediyor.
- Paket yöneticisi hata mesajları, kabuk başlatılamadığında anlamlı hatayı koruyor.

## Doğrulama

- `npm test`: 9/9 geçti.
- TypeScript ve Vite derlemesi başarılı.
- Windows kurulum ve taşınabilir paketleri üretildi; SHA-256 özetleri `SHA256SUMS-Windows.txt` dosyasındadır.
