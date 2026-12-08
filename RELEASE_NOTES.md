# Pars Sistem Yöneticisi 2.0.10

Bu sürüm, 2.0.9 sonrasında yapılan ölü kod temizliğini içerir; kullanıcıya yönelik davranış değişikliği yoktur.

## Temizlik

- Kullanılmayan **12 export** ve bunlara bağlı yardımcı fonksiyonlar/sabitler kaldırıldı (7 dosyada yaklaşık 150 satır).
- Kaynak dosya erişilebilirliği, asset ve script kullanımı tarandı: kullanılmayan öğe kalmadı.
- Güncellemeler sekmesi yalnızca uygulama içinden güncellenebilen kaynakları (winget, Chocolatey, npm, Scoop, Homebrew) listeler.

## Doğrulama

- TypeScript ve Vite derlemesi başarılı.
- `npm audit`: 0 güvenlik açığı.
- Windows kurulum ve taşınabilir paketleri üretildi; SHA-256 özetleri `SHA256SUMS-Windows.txt` dosyasındadır.
