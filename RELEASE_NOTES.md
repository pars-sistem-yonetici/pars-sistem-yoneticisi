# Pars Sistem Yöneticisi 2.1.1

Bu sürüm, Uygulama Kütüphanesi'nin seçim ve filtre alanlarını iyileştirir.

## Arayüz

- **Seçilen uygulamalar paneli:** Artık kütüphanenin altında. Seçim yapıldığında alta yapışarak kaydırma sırasında görünür kalır; "Yükle" düğmesine her zaman ulaşılabilir. Boşken içeriği kaplamaz.
- **Simgeler:** Seçilen uygulamalar listesinde her uygulamanın simgesi (yüklenemezse baş harf rozeti) gösterilir.
- **Kompakt filtreler:** Paket yöneticisi ve kategori alanları sadeleştirildi; durum metinleri kaldırıldı, düğmeler küçültülüp tek satırda kaydırılabilir hale getirildi.

## Güvenlik modeli

Yönetici onayı, açık kullanıcı onayı, zorunlu geri yükleme noktası ve salt-okunur tarama varsayılanı değişmedi. macOS ve Linux'ta yazma kanalları ve self-update kapalıdır.

## Doğrulama

- Uygulamadaki 27 sekme uçtan uca açıldı; konsol hatası veya yakalanmamış istisna yok.
- Güç planı listesi, İşlem Yöneticisi, kayıt defteri taraması ve güncelleme taraması uygulama içinde gerçek sistem verileriyle doğrulandı.
- TypeScript ve Vite derlemesi başarılı.
- Windows kurulum ve taşınabilir paketleri üretildi; SHA-256 özetleri `SHA256SUMS-Windows.txt` dosyasındadır.
