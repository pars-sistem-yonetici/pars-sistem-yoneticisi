# Pars Sistem Yöneticisi 2.0.10 — macOS

2.0.4 macOS için salt-okunur çekirdeği ve **POSIX Denetimi** panelini korur. Bu sürümde Windows’a eklenen otomatik kalıntı taraması, bekleyen yeniden başlatma takibi, güncelleme yok sayma, paket ayrıntıları ve kuyruk yeniden deneme akışları macOS’te yazma kanallarını açmaz; ilgili IPC kanalları reddedilir. **Açık Mod** ve **Fluent Amber** temaları korunur; Windows’a özgü sürüm sabitleme, özel paket listesi seçimi, geri yükleme noktası ve winget önbellek temizlemesi macOS’e taşınmamıştır. Genel “Latest” etiketi birleşik release’dedir.

## Bu sürümde

- **POSIX Denetimi:** LaunchAgents/LaunchDaemons/StartupItems, `launchctl list`, `lsof` ile kurulu ağ bağlantıları, `ps` ile tarayıcı süreçleri, `defaults`/`sysctl`/`sshd_config` gizlilik ayarları, `codesign --verify --deep --strict` imza kontrolleri, önbellek/günlük boyutları ve `~/.Trash` metadata’sı salt-okunur raporlanır.
- **Salt-okunur malware denetimi:** signatures, heuristics, scripts, integrity, persistence, hosts ve browser motorları sürer; Defender motoru macOS’te gösterilmez.
- **Paket tarama:** Homebrew (`brew outdated --json=v2`) ve npm; kurulum/güncelleme/kaldırma komutları çalıştırılmaz.
- **Windows’a özgü sekmeler:** Kayıt defteri, UAC, kabuk menüsü, hizmet, güvenlik duvarı, sürücü ve zamanlama sekmeleri gizlidir ve IPC katmanında reddedilir. 2.0.0’da eklenen pin ekleme/kaldırma ve özel liste seçme kanalları da POSIX’te açıkça reddedilir; smoke testleri bu reddi doğrular.
- **Fluent Amber teması:** Açık Mod ile birlikte macOS’te de kullanılabilir; tercih `settings.json` içinde saklanır. Eski `default` / `auto` ayarları Açık Mod’a normalize edilir; sistemin koyu modu arka planı değiştirmez.
- **Self-update kapalıdır:** Uygulama kendisini macOS’te güncellemez.

## İndirme

- `.dmg` — uygulamayı Sürükle & Bırak ile kurun.
- `.zip` — elle açıp `Pars Sistem Yoneticisi.app` dosyasını istediğiniz yere kopyalayın.
- `SHA256SUMS-macOS.txt` — birleşik release’deki macOS dosya özetlerini doğrulamak için.

Paketler **imzalanmamıştır** ve noterlemeye gönderilmemiştir. macOS Gatekeeper ilk açılışta uyarı gösterebilir: `Sistem Ayarları → Gizlilik ve Güvenlik → Yine de aç` yolunu kullanabilirsiniz. App Store dağıtımı yoktur.

## Güvenlik notları

- Yeni denetim paneli yalnızca okuma yapar: ayar değiştirmez, dosya silmez, süreç kapatmaz, paket kurmaz.
- Tüm komutlar kabuksuz argüman dizileriyle, timeout ve çıktı sınırıyla çalıştırılır; sudo kullanılmaz.
- Sembolik bağlantılar izlenmez; kullanıcı hariç tutmaları ve sistem yolları korunur.

## Bilinen sınırlar

- İmzasız paket nedeniyle Gatekeeper uyarısı normaldir.
- CPU yüzdesi macOS yük ortalamasından tahmin edilir; Windows performans sayacıyla birebir aynı değildir.
- POSIX Denetimi deneyseldir; bazı bölümler yetki veya araç yoksa `Kullanılamıyor` olarak işaretlenir.
