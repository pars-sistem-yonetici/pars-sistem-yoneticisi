# Pars Sistem Yöneticisi 3.2.3

Bu sürüm winget kurulum hatalarını giderir.

## Düzeltmeler

- **winget kurulumu:** Kurulum ve güncelleme komutları artık açıkça `--source winget` kullanır; taze kurulumlarda msstore kaynağının bayat sertifikası kurulumu engelleyemez.
- **Okunabilir hata:** Kurulum başarısız olduğunda yalnızca sayı yerine nedeni gösterilir. Örneğin `0x8A15005E` için “winget kaynak sertifikası doğrulanamadı” açıklaması ve `winget source reset --force` önerisi görünür; diğer kodlar `Çıkış kodu X (0xXXXXXXXX)` biçiminde onaltılık değerle raporlanır.

## Doğrulama

- `npm test`: 14/14 geçti.
- Windows kurulum ve taşınabilir paketleri üretildi; SHA-256 özetleri `SHA256SUMS-Windows.txt` dosyasındadır.
