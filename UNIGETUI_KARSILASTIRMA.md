# UniGetUI ↔ Pars Sistem Yöneticisi karşılaştırması

**İnceleme tarihi:** 5 Aralık 2026  
**Karşılaştırılan ürünler:**

- **UniGetUI:** `Devolutions/UniGetUI` — `main` dalındaki README ve `docs/CLI.md`, `docs/IPC.md`, `docs/PORTABLE.md`; en güncel release `v2026.3.6` (2 Aralık 2026).
- **Pars Sistem Yöneticisi:** yayımlanmış `2.0.2` ve yerelde hazırlanan Geek tarzı kaldırma + Disk Temizleme toplam alan özeti.

## 1. Kısa sonuç

UniGetUI, çok sayıda paket yöneticisini tek arayüzde birleştiren, paket işlemlerine ve otomasyona odaklanan uzman bir **paket yönetimi platformu**. Pars Sistem Yöneticisi ise paket yönetimine ek olarak disk temizleme, kayıt defteri, kalıntı temizleme, güvenlik taraması, sistem onarımı ve yedekleme sunan daha geniş bir **Windows bakım paketi**.

UniGetUI’nin belirgin üstünlükleri:

- Daha fazla paket yöneticisi ve gerçek çapraz platform yazma desteği
- Paket bazında kurulum seçenekleri ve sürüm/mimari/konum seçimi
- Otomatik güncelleme ve paket bazında güncelleme yok sayma kuralları
- Zengin paket bundle’ları ve GitHub Gist ile bulut yedeği
- Büyük işlem geçmişi, yeniden deneme/sıralama ve bekleyen yeniden başlatma takibi
- CLI, TUI, headless çalışma ve token korumalı yerel otomasyon API’si
- Agent Skills, Git Repositories, Xcode ve Devolutions Agent entegrasyonları
- NativeAOT, ARM64 ve daha geniş dağıtım seçenekleri

Bizim belirgin üstünlüklerimiz:

- Disk Temizleme ve toplam/selected alan özeti
- Geek tarzı üretici kaldırıcısı + otomatik kalıntı taraması ve onaylı temizleme
- Kayıt defteri analizi ve zorunlu `.reg` yedekleriyle sınırlı düzeltme
- Kötü amaçlı yazılım tarama/karantina akışı
- Başlangıç, hizmetler, güvenlik duvarı, gizlilik, sistem onarımı ve sürücü bakımı
- Dosya yinelenen/büyük/boş dosya analizi ve disk alanı haritası
- Zorunlu yedek/geri yükleme noktası ve macOS/Linux’ta bilinçli salt-okunur çekirdek
- Telemetri, uzak komut ve headless servis bulunmaması

## 2. Temel fark tablosu

| Alan | UniGetUI | Pars Sistem Yöneticisi | Yorum |
| --- | --- | --- | --- |
| Ana odak | Paket yöneticilerini birleştirme | Paket yönetimi + sistem bakımı | Ürün kapsamları farklı |
| Windows paket kaynakları | WinGet, Scoop, Chocolatey, Windows PowerShell, PowerShell 7, npm, Bun, pip, uv, Cargo, .NET Tool, vcpkg | winget, Chocolatey, npm, Scoop | UniGetUI çok daha geniş |
| macOS/Linux yazma | Homebrew, MacPorts, APT, DNF, Pacman, Flatpak, Snap, AUR ve diğerleriyle kurulum/güncelleme/kaldırma | Bilinçli olarak kapalı; arama/listeleme salt okunur | Bizim güvenlik tercihimiz |
| Paket keşfi | Tüm yöneticilerde dinamik arama ve ayrıntı | 297 doğrulanmış katalog + winget arama | UniGetUI daha dinamik |
| Paket ayrıntıları | Yayıncı, doğrudan indirme URL’si, boyut, sürümler ve yönetici bazlı metadata | Katalog ad/açıklama/ikon ve temel paket bilgisi | Ayrıntı paneli geliştirilebilir |
| Paket bazlı kurulum seçenekleri | Sürüm, mimari, konum, scope, etkileşim, elevated, özel anahtarlar; seçenekleri sonraki güncellemelerde saklama | Genel `silentInstall` ayarı | UniGetUI belirgin şekilde ileride |
| Güncelleme politikası | Otomatik güncelleme, paket bazında ignore/skip, otomatik güncellenecek alt küme | Pin listesi, zamanlı tarama ve elle güncelleme | Bizde otomatik kurulum yok |
| Yeniden başlatma | Paket ve işlem bazında kalıcı pending-restart takibi | Kaldırıcı kodunda yeniden başlatma mesajı | Kalıcı liste eklenebilir |
| Bundle / paket listeleri | `.ubundle`, JSON/YAML/XML, özel kurulum parametreleriyle içe/dışa aktarma ve paylaşım bağlantıları | winget JSON export/import, 1–50 yerel yedek | UniGetUI daha esnek |
| Bulut yedeği | Secret GitHub Gist ile eşitleme | Yok | İsteğe bağlı eklenebilir |
| İşlem geçmişi | Son 1.000 işlem, işlem başına 5.000 log satırı; retry/reorder/cancel | Temel işlem listesi ve temizlik günlüğü | UniGetUI daha güçlü |
| Otomasyon | CLI, interaktif TUI, headless, named-pipe/Unix socket veya localhost TCP üzerinde token’lı HTTP API | Bilinçli olarak yok; yalnızca iç Electron IPC | Ürün hedefine bağlı |
| Tepsi | Güncelleme ve kurulu paket işlemleri | Pencereyi gösterme/çıkış | Güncelleme sayısı eklenebilir |
| Ek entegrasyonlar | Agent Skills/Plugins, Git Repositories, Xcode, Devolutions Agent broker | Sürücüler dahili; bu entegrasyonlar yok | Kapsam genişletme tercihi |
| Teknoloji | C# / Avalonia / NativeAOT | TypeScript / Electron / React | UniGetUI başlangıç/bellek avantajı |
| Dağıtım | Store, installer, ZIP, DMG, tar.gz, DEB, RPM; Windows/macOS/Linux x64+ARM64 | Setup/portable exe, DMG/ZIP, AppImage/DEB; ağırlıklı x64 | Dağıtım kapsamı genişletilebilir |
| Kurumsal uzaktan işlem | Devolutions Agent broker ve grant modeliyle mümkün | Uzak komut yok | Bizde saldırı yüzeyi daha küçük |

## 3. UniGetUI’nin bizden farklı yaptığı önemli işler

### 3.1 Paketi yalnızca “kur” demeden önce ayrıntılı biçimde tanıtıyor

UniGetUI dinamik paket arama, paket detayları, doğrudan indirme adresi, yayıncı, indirme boyutu ve kurulabilir sürümler sunuyor. Bizim kütüphanemiz küratörlü ve kurulumu güvenli biçimde sade tutuyor; ancak kullanıcıya karar vermesi için daha az metadata gösteriyor.

**Bize uygulanabilecek:** Katalog veya Uygulama Ara satırında yayıncı, paket kimliği, kaynak, mevcut sürüm, homepage ve varsa indirme boyutunu gösteren bir detay paneli.

### 3.2 Paket bazında kalıcı kurulum tercihleri saklıyor

UniGetUI’de sürüm, mimari, kurulum konumu, scope, etkileşimli/sessiz mod ve özel anahtarlar paket bazında ayarlanabiliyor; bu tercihler sonraki güncellemelerde de kullanılıyor. Bizde yalnızca genel sessiz kurulum anahtarı var.

**Bize uygulanabilecek:** İlk aşamada yalnızca winget için sürüm, mimari ve scope gibi sınırlı alanlar. Özel komut satırı anahtarlarını serbest metin olarak açmak yerine bilinen seçeneklerle sınırlamak güvenli olur.

### 3.3 Güncellemeyi yalnızca bulmakla kalmıyor, politika uyguluyor

UniGetUI paketleri otomatik güncelleyebiliyor, belirli sürümleri atlayabiliyor, paketi tamamen yok sayabiliyor ve yalnızca seçilen paketleri otomatik güncelleyebiliyor. Publisher güncellemeyi reddettiğinde bunu ayrı bir durum olarak bildiriyor.

Bizde pinleme var; zamanlı güncelleme kontrolü kurulum yapmıyor ve güncelleme kullanıcı onayıyla çalışıyor.

**Bize uygulanabilecek:** Pin’e ek olarak “bu sürümü atla”, “bu paketi güncelleme listesinde gösterme” ve publisher `UpgradeBehavior: deny` durumunu açıklama. Otomatik güncelleme varsayılan kapalı ve ayrı onaylı olabilir.

### 3.4 Yeniden başlatma gereksinimini kalıcı izliyor

UniGetUI `3010`, `1641` ve ilgili WinGet kodlarında paketi ve işlemi pending-restart olarak kaydediyor; kayıt uygulama kapanıp açılsa bile gerçek yeniden başlatmaya kadar duruyor.

Bizim yerel değişikliğimiz bu kodları başarı kabul edip kalıntı taramasını açıyor; ancak kalıcı bir yeniden başlatma listemiz yok.

**Bize uygulanabilecek:** Ayarlar veya Anasayfa’da “Yeniden başlatma bekleyen paketler” kartı ve ilgili işlem kaydı.

### 3.5 Bundle ve yedekleri kurulum parametreleriyle taşıyor

UniGetUI bundle’ları paketlerin kurulum seçeneklerini de içeriyor; farklı formatlarda içe/dışa aktarılabiliyor ve paylaşım bağlantıları üretilebiliyor. Secret GitHub Gist yedeği yeni makineye geçişi kolaylaştırıyor.

Bizim yedeklerimiz winget JSON ve saklama sınırıyla sade.

**Bize uygulanabilecek:** Mevcut JSON yedeğine opsiyonel paket tercihleri alanı eklemek. Bulut senkronu istersek token’ı Windows Credential Manager’da tutmak ve Gist içeriğini kullanıcıya önizletmek gerekir.

### 3.6 Operasyon yönetimi daha gelişmiş

UniGetUI uzun süreli işlem geçmişi, ayrıntılı loglar, yeniden deneme, kuyrukta öne/sona alma ve toplu iptal sunuyor.

**Bize uygulanabilecek:** Mevcut işlem listesine başarısız işlemi yeniden dene, kuyruğu iptal et ve işlem logunu görüntüleme/kopyalama.

### 3.7 CLI, TUI ve yerel otomasyon API’si sunuyor

UniGetUI `uniget` CLI, interaktif TUI ve `--headless` modu sunuyor. API varsayılan olarak named-pipe/Unix socket kullanıyor; TCP yalnızca localhost ve token ile çalışıyor. Secure settings özel yönetici yolu ve işlem öncesi/sonrası komut gibi riskli özellikleri ayrıca koruyor.

Bizde bilinçli olarak CLI/headless/uzak komut yok; Electron IPC yalnızca uygulama içi.

**Değerlendirme:** Bu özellik güçlü ama ürün yönünü değiştirir. Eklenirse yalnızca opt-in, localhost/named-pipe, oturum token’ı ve ayrı izin modeliyle sınırlı bir okuma API’siyle başlanmalı. Yazma komutları ilk aşamada açılmamalı.

### 3.8 Uzantı ve kurumsal entegrasyonları var

UniGetUI Agent Skills/Plugins, Git Repositories, macOS Xcode ve Devolutions Agent broker sunuyor. Agent ile envanter raporlama ve grant ile paket işlemleri yapılabiliyor.

Bizim sürücü yönetimimiz dahili; bu entegrasyonların karşılığı yok.

**Değerlendirme:** Agent Skills veya uzaktan broker şu an bizim sade ve yerel güvenlik modelimiz için gerekli değil. Sürücü ve paket yönetimini iyileştirmek daha yüksek getiri sağlar.

### 3.9 Dağıtım ve çalışma zamanı daha geniş

UniGetUI NativeAOT kullanıyor; Windows/macOS/Linux x64 ve ARM64 paketleri, Microsoft Store, RPM ve tar.gz sunuyor. Bizim Electron paketlerimiz daha büyük ve ağırlıklı olarak x64.

**Bize uygulanabilecek:** Windows ARM64 ve Linux ARM64 derlemesi, gerekirse RPM/tar.gz. Electron’dan NativeAOT’ya geçmek maliyetli bir yeniden yazım olur; yalnızca paket boyutu için önerilmez.

## 4. Güvenlik açısından fark

UniGetUI’nin otomasyon, özel yönetici yolları, işlem öncesi/sonrası komutlar ve Agent broker gibi güçlü yetenekleri daha geniş bir yetki yüzeyi oluşturuyor. Bunları token, secure settings, localhost ve grant modeliyle sınırlandırıyor.

Bizim modelimiz daha kısıtlı:

- Yazma işlemlerinde açık kullanıcı onayı
- Değişiklikten önce yedek/geri yükleme noktası
- Kayıt silmede zorunlu `.reg` yedeği
- Korumalı yollar ve sembolik bağlantı kontrolleri
- POSIX’te salt-okunur çekirdek
- Telemetri, uzak komut, CLI/headless servis yok

Bu nedenle UniGetUI’nin her özelliğini doğrudan kopyalamak bizim ürün ilkelerimizle uyumlu olmaz.

## 5. Öncelikli özellik önerileri

### Kısa vadeli — düşük/orta maliyet, yüksek getiri

1. **Paket detay paneli:** yayıncı, kimlik, kaynak, sürüm, homepage ve mevcut metadata.
2. **Güncelleme yok sayma:** paket tamamını veya belirli sürümü listeden çıkarma.
3. **Bekleyen yeniden başlatmalar:** paket/işlem bazında kalıcı kayıt ve uyarı.
4. **İşlem yeniden deneme ve toplu iptal:** başarısız kurulum/güncelleme/kaldırma için.
5. **Tepside güncelleme sayısı:** tıklayınca Güncellemeler sekmesini açma.
6. **Disk Temizleme toplamı:** yerelde hazırlanan toplam ve seçili alan özetinin yayınlanması.

### Orta vadeli

1. **Sınırlı paket bazlı kurulum seçenekleri:** winget sürüm, mimari ve scope; serbest komut metni olmadan.
2. **Daha zengin yedek formatı:** mevcut JSON’a paket tercihleri ve şema sürümü.
3. **Operasyon geçmişi:** kalıcı son işlemler, log görüntüleme, yeniden dene ve sıralama.
4. **ARM64 paketleri:** Windows ve Linux için CI matrisi.
5. **Ek kaynaklar:** pip, uv, Bun ve .NET Tool; her biri ayrı doğrulama ve smoke testiyle.

### Uzun vadeli / yalnızca ürün kararıyla

- Token’lı, yalnızca yerel ve başlangıçta salt-okunur otomasyon API’si
- Secret Gist ile açık onaylı yedek eşitleme
- Otomatik güncelleme politikası (varsayılan kapalı ve paket bazlı)
- CLI/TUI/headless mod

### Şimdilik önerilmeyenler

- Uzaktan paket işlemi/broker
- Serbest işlem öncesi/sonrası komut çalıştırma
- POSIX yazma kanallarını açma
- Kaldırıcı olmadan zorla dosya/kayıt silme
- Agent Skills/plugin ekosistemi

## 6. Kaynaklar

- [Devolutions/UniGetUI deposu](https://github.com/Devolutions/UniGetUI)
- [UniGetUI README](https://raw.githubusercontent.com/Devolutions/UniGetUI/main/README.md)
- [CLI referansı](https://github.com/Devolutions/UniGetUI/blob/main/docs/CLI.md)
- [Yerel IPC/API referansı](https://github.com/Devolutions/UniGetUI/blob/main/docs/IPC.md)
- [Portable mode](https://github.com/Devolutions/UniGetUI/blob/main/docs/PORTABLE.md)
- [UniGetUI v2026.3.6 release](https://github.com/Devolutions/UniGetUI/releases/tag/v2026.3.6)
