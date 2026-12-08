# Pars Sistem Yöneticisi 2.0.8

Bu sürüm, 2.0.7 sonrasında yapılan hata taramasında bulunan iki işlevsel hatayı düzeltir: güç planı listesi ve İşlem Yöneticisi verileri.

## Düzeltmeler

- **Güç planları:** `powercfg /list` çıktısı artık doğru ayrıştırılıyor. Plan adı, GUID ve aktif plan işareti doğru okunur; yerelleştirilmiş Windows çıktısı da desteklenir. Önceden liste boş ad ve yanlış GUID gösteriyor, "Aktifleştir" düğmesi hata veriyordu. Uygulama ve yerel API sunucusu (`/api/power-plans`) artık aynı ayrıştırmayı kullanır.
- **İşlem Yöneticisi:** CPU yüzdesi artık gerçek performans sayaçlarından hesaplanır (önceden sabit 0 gösteriliyordu), bellek çalışma kümesinden okunur; komut satırı ve kullanıcı bilgisi doldurulur (kullanıcı alanı için yönetici yetkisi gerekir).

## Güvenlik modeli

Yönetici onayı, açık kullanıcı onayı, zorunlu geri yükleme noktası ve salt-okunur tarama varsayılanı değişmedi. macOS ve Linux'ta yazma kanalları ve self-update kapalıdır.

## Platform kapsamı

- **Windows 10/11 x64:** Tam kapsam; kurulum (Setup) ve taşınabilir (Portable) sürüm.
- **macOS 13+ arm64/x64:** Salt-okunur çekirdek ve POSIX Denetimi paneli. İmzasız dağıtım nedeniyle Gatekeeper uyarısı normaldir.
- **Linux x64:** Salt-okunur çekirdek ve POSIX Denetimi paneli; AppImage ve `.deb`.

## Doğrulama

- TypeScript ve Vite derlemesi başarılı.
- Güç planı ayrıştırması gerçek `powercfg /list` çıktısıyla, işlem listesi canlı sistem verisiyle doğrulandı.
- Windows kurulum ve taşınabilir paketleri üretildi; SHA-256 özetleri `SHA256SUMS-Windows.txt` dosyasındadır.
