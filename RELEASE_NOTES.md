# Pars Sistem Yöneticisi 2.1.0

Bu sürüm, uzun PowerShell betiklerinin başlatılamamasına neden olan hatayı düzeltir.

## Düzeltmeler

- **Kayıt defteri taraması:** "Tara" düğmesi, tarama betiğini Windows komut satırı sınırı (32 KB) nedeniyle başlatamıyordu (`ENAMETOOLONG`). Betik artık sınır aşıldığında UTF-8 BOM'lu geçici bir dosya üzerinden çalıştırılıyor ve iş bitince siliniyor.
- **Genel etki:** Aynı düzeltme malware taraması gibi uzun PowerShell betikleri kullanan tüm işlemleri kapsar; kısa betikler eskisi gibi doğrudan çalışır.

## Doğrulama

- Kayıt defteri taraması gerçek sistemde çalıştırıldı: 2392 anahtar tarandı, 85 bulgu, geçerli JSON çıktısı.
- Kısa betik yolu ve Türkçe karakter çıktısı ayrıca test edildi.
- TypeScript ve Vite derlemesi başarılı.
- Windows kurulum ve taşınabilir paketleri üretildi; SHA-256 özetleri `SHA256SUMS-Windows.txt` dosyasındadır.
