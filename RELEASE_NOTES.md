# Pars Sistem Yöneticisi 2.0.7

Bu sürüm, 2.0.7 üzerinde yapılan kapsamlı hata taramasının sonuçlarını içerir: güvenlik açıkları, bir CLI hatası, yanlış çalışan bir silme akışı ve Yapılandırma sekmesinin düzeni. Ayrıca 2.0.7 ile gelen 15 yeni özellik bu sürümde kullanılabilir durumdadır.

## Düzeltmeler

- **Güç planı güvenliği:** Güç planı değiştirme işlemi artık GUID biçimi doğrulanmış argümanlarla `powercfg.exe` çağırır; kabuk komutu birleştirmesi kaldırıldı. Yalnızca Windows'ta çalışır ve POSIX'te reddedilir.
- **Yerel API sunucusu:** Yazma yapan `POST /api/power-set` uç noktası kaldırıldı. API artık yalnızca `127.0.0.1` üzerinde okuma uç noktaları sunar (`/api/health`, `/api/updates`, `/api/apps`, `/api/power-plans`). Sürüm bilgisi uygulama sürümünden okunur.
- **Çökme raporları:** Rapor silme kimliği doğrulanır; yalnızca güvenli dosya adları kabul edilir. Silme işlemi artık tek kez yapılır ve sonuç mesajı doğru gösterilir.
- **Komut satırı arayüzü:** `--cli --update-all` artık doğru çalışır; önceden pencere açıp CLI komutunu yok sayıyordu. Yardım metni komutun yalnızca güncellemeleri listelediğini belirtir.
- **Yapılandırma sekmesi:** Sağ tık menüsü ve hata ayıklama sekmeleri tek "Yapılandırma" grubunda birleştirildi.

## Bu sürümle gelen özellikler

- Klavye kısayolları, işlem geri alma, bildirim geçmişi ve kopyalama düğmeleri
- Yazı tipi ölçeği ve otomatik tema
- Sistem sağlık puanı ve HTML rapor dışa aktarma
- Ayarları dışa ve içe aktarma
- Zamanlanmış otomatik tarama
- İşlem yöneticisi ve güç planı sekmeleri
- Komut satırı arayüzü, yerel API sunucusu ve çökme raporlayıcı
- Uygulama Kütüphanesi'nden 297 uygulama; 16 paket kaynağı (WinGet, Scoop, Chocolatey, Homebrew, MacPorts, APT, DNF, Pacman, Flatpak, Snap, pip, uv, npm, Bun, .NET Tool, PowerShell Gallery)

## Güvenlik modeli

Yönetici onayı, açık kullanıcı onayı, zorunlu geri yükleme noktası ve salt-okunur tarama varsayılanı değişmedi. Geri yükleme noktası oluşturulamazsa kullanıcıya devam etme onayı sorulur. macOS ve Linux'ta yazma kanalları ve self-update kapalıdır.

## Platform kapsamı

- **Windows 10/11 x64:** Tam kapsam; kurulum (Setup) ve taşınabilir (Portable) sürüm.
- **macOS 13+ arm64/x64:** Salt-okunur çekirdek ve POSIX Denetimi paneli. İmzasız dağıtım nedeniyle Gatekeeper uyarısı normaldir.
- **Linux x64:** Salt-okunur çekirdek, apt/dnf/pacman/flatpak/snap arama-listeleme ve POSIX Denetimi paneli. AppImage ve `.deb` paketleri sunulur.

## Doğrulama

- TypeScript ve Vite derlemesi başarılı.
- Windows kurulum ve taşınabilir paketleri üretildi; SHA-256 özetleri `SHA256SUMS-Windows.txt` dosyasındadır.
