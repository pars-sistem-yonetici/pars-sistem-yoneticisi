# Pars Sistem Yöneticisi 3.2.10

Bu sürüm disk taraması ve kayıt defteri düzeltmelerini içerir.

## Düzeltmeler

- **Disk taraması:** Tek sürücülü makinelerde (ör. yeni formatlanmış PC) “PowerShell JSON döndürmedi” hatası giderildi. Sürücü listesi artık PowerShell yerine yerel numaralandırmayla alınır; boş sürücüler atlanır.
- **Kayıt defteri seçimi:** Aynı anahtar için birden çok bulgu aynı seçim anahtarını paylaştığından tek tik birden fazla satırı seçiyordu; anahtar artık hive ve nedeni de içeriyor (tek tik = tek satır).
- **Kayıt defteri açıklaması:** Kaç bulgunun yedekli silmeye uygun olduğu yazılır; uygun girdi yoksa tiklerin neden devre dışı olduğu açıklanır.
- **Kaldırma hataları:** Edge gibi Windows bileşenleri kaldırılamadığında (kod 93) kaldırıcının kendini koruduğunu açıklayan mesaj gösterilir.

## Doğrulama

- `npm test`: 14/14 geçti.
- Disk taraması canlı doğrulandı: 13 temizlik hedefi tarandı.
- Windows kurulum ve taşınabilir paketleri üretildi; SHA-256 özetleri `SHA256SUMS-Windows.txt` dosyasındadır.
