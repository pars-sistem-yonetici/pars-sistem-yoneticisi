<a id="turkce"></a>


# 🇹🇷 Pars Sistem Yöneticisi (TypeScript / Electron)


Windows, macOS ve Linux için sistem bakım ve yazılım yöneticisi paneli. Windows’ta winget tabanlı
yazma özellikleri; macOS ve Linux’ta salt-okunur çekirdek. Mevcut Python uygulamasının
TypeScript + Electron + React karşılığıdır; eski `YazilimYoneticisi/` klasörüne dokunulmaz.


[![Son sürüm](https://img.shields.io/github/v/release/pars-sistem-yonetici/pars-sistem-yoneticisi?label=s%C3%BCr%C3%BCm&style=for-the-badge)](https://github.com/pars-sistem-yonetici/pars-sistem-yoneticisi/releases/latest)
[![İndirmeler](https://img.shields.io/github/downloads/pars-sistem-yonetici/pars-sistem-yoneticisi/total?label=indirme&style=for-the-badge)](https://github.com/pars-sistem-yonetici/pars-sistem-yoneticisi/releases)
[![Lisans](https://img.shields.io/badge/lisans-MIT-gold?style=for-the-badge)](LICENSE)
[![Windows](https://img.shields.io/badge/Windows-10%2F11--x64-blue?style=for-the-badge)](https://pars-sistem-yonetici.github.io/pars-sistem-yoneticisi/download.html)
[![macOS](https://img.shields.io/badge/macOS-13%2B--arm64%20%7C%20x64-blue?style=for-the-badge)](https://pars-sistem-yonetici.github.io/pars-sistem-yoneticisi/download.html)
[![Linux](https://img.shields.io/badge/Linux-x64--AppImage%20%7C%20deb-orange?style=for-the-badge)](https://pars-sistem-yonetici.github.io/pars-sistem-yoneticisi/download.html)


**Dil / Language:** [🇹🇷 Türkçe](#turkce) · [🇬🇧 English](#english)


## 🆕 1.8.0 birleşik sürümü


- **Tek release, üç platform:** Windows kurulum/portable `.exe`, macOS `arm64`/`x64` `.dmg` + `.zip` ve Linux `x64` AppImage + `.deb` aynı [1.8.0 release’inde](https://github.com/pars-sistem-yonetici/pars-sistem-yoneticisi/releases/tag/1.8.0) toplanır. Bu release GitHub **Latest** olur; önceki sürümler geçmiş olarak korunur.
- **POSIX Denetimi:** macOS/Linux denetimleri için salt-okunur bir denetim paneli eklendi. Başlangıç öğeleri, hizmetler, ağ bağlantıları, tarayıcı süreçleri, gizlilik ayarları, imza/ClamAV kontrolleri, temizlik adayları ve çöp kutusu metadata’sı tek panelde raporlanır; ayar değiştirilmez, dosya silinmez, süreç kapatılmaz.
- **Fluent Amber teması:** Grafit zemin, kehribar vurgu ve yoğun veri düzeniyle dördüncü tema eklendi. `default`, `windows11` ve `auto` temaları korundu; **Ayarlar → Tema** üzerinden geçiş yapılabilir.
- **Kapsam sınırı:** macOS ve Linux’ta yazma işlemleri, self-update, bulut/daemon modu, telemetri ve uzak komut kapalıdır. Windows’ta yönetici onayı, açık kullanıcı onayı ve zorunlu yedek modeli değişmedi.
- **Doğrulama:** SHA-256 özetleri release içindeki `SHA256SUMS-macOS.txt` ve `SHA256SUMS-Linux.txt` dosyalarında yayımlanır; Windows özetleri sürüm notlarındaki tabloda yer alır.


Arayüzde özel pencere çerçevesi, sistem tepsisi simgesi, tek örnek davranışı ve anasayfa durum kartları korunur. Ayrıntılar için [RELEASE_NOTES.md](RELEASE_NOTES.md) dosyasına bakın.


## 🆕 1.3.0 yenilikleri


- **Uygulama ikonları tamamlandı:** 249 uygulamanın 35 mevcut ikonu denetlendi; 127 uygulamaya yeni ikon eklendi, 7 bozuk favicon düzeltildi. Kütüphane kartlarında eksik veya hatalı logo kalmadı.
- **Doğrulanmış ikon kaynakları:** 155 uygulama Simple Icons vektör logosu (`16.38.1` sabit sürüm), 6 uygulama doğrulanmış doğrudan URL, 1 uygulama yerel SVG kullanıyor. Toplam 162 açık ikon ve 87 çalışan favicon yedeği var; tüm adresler HTTP 200 doğrulandı.
- **Kapsamlı tarama:** Geçersiz marka slug’ı 0, bozuk doğrudan ikon 0, bozuk favicon 0. PotPlayer’ın bağlantı sıfırlayan favicon adresi çalışan bir servisle değiştirildi.
- **Yenilenen ekran görüntüleri:** Tanıtım sitesi, README, Wiki ve GitHub Releases aynı 1.3.0 görsellerini kullanıyor; kütüphane ekranı yenilenen ikonları gösteriyor.
