# Pars Sistem Yöneticisi 3.2.5

Bu sürüm macOS/Linux kalıntılarını temizler ve kısayol açıklamasını düzeltir.

## Düzeltmeler

- **Kısayol açıklaması:** Masaüstü ve Başlat menüsü kısayollarında eski sürümlerden kalan “Windows, macOS ve Linux için sistem bakım…” açıklaması kurulum sırasında güncellenir. `keepShortcuts` mekanizması var olan kısayolu yeniden oluşturmadığı için açıklama eski kalabiliyordu.
- **Çeviri temizliği:** POSIX/macOS döneminden kalan kullanılmayan çeviri anahtarları kaldırıldı.

## Doğrulama

- `npm test`: 14/14 geçti.
- Windows kurulum ve taşınabilir paketleri üretildi; SHA-256 özetleri `SHA256SUMS-Windows.txt` dosyasındadır.
