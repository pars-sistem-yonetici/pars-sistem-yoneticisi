# Pars Sistem Yöneticisi 2.0.9

Bu sürüm, 2.0.8 sonrasında yapılan hata taramasının düzeltmelerini içerir.

## Düzeltmeler

- **Güncellemeler sekmesi:** Artık yalnızca uygulama içinden güncellenebilen paket kaynakları listelenir: winget, Chocolatey, npm, Scoop ve Homebrew. pip, uv, Bun, .NET Tool, PowerShell Gallery, MacPorts ve Linux dağıtım kaynakları güncelleme listesinden ve kaynak seçiciden çıkarıldı; bu paketler artık "güncelleme var" diye görünüp başarısız olmuyor.
- **İngilizce arayüz:** Eksik kalan 67 çeviri tamamlandı; İngilizce seçiliyken bu metinler artık Türkçe görünmüyor.
- **Sistem raporu:** HTML rapora yazılan malware tarama sayısı ve kayıt defteri özeti güncel değerlerden üretiliyor.

## Güvenlik modeli

Yönetici onayı, açık kullanıcı onayı, zorunlu geri yükleme noktası ve salt-okunur tarama varsayılanı değişmedi. macOS ve Linux'ta yazma kanalları ve self-update kapalıdır.

## Platform kapsamı

- **Windows 10/11 x64:** Tam kapsam; kurulum (Setup) ve taşınabilir (Portable) sürüm.
- **macOS 13+ arm64/x64:** Salt-okunur çekirdek ve POSIX Denetimi paneli. İmzasız dağıtım nedeniyle Gatekeeper uyarısı normaldir.
- **Linux x64:** Salt-okunur çekirdek ve POSIX Denetimi paneli; AppImage ve `.deb`.

## Doğrulama

- TypeScript ve Vite derlemesi başarılı.
- Oxlint (React, promise ve Node eklentileriyle) hata bildirmedi.
- İngilizce sözlük kapsamı otomatik kontrolle doğrulandı: eksik anahtar 0.
- Windows kurulum ve taşınabilir paketleri üretildi; SHA-256 özetleri `SHA256SUMS-Windows.txt` dosyasındadır.
