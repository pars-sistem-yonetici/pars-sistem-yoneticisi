# Pars Sistem Yöneticisi 3.2.1

Bu sürüm güvenlik sertleştirmesi ve performans iyileştirmeleri içerir.

## Güvenlik

- **Electron 45 ve electron-builder 26:** Bilinen bağımlılık açıkları kapatıldı (kritik açık kalmadı).
- **Sandbox:** Arayüz süreci `sandbox: true` ile çalışır; preload tek dosyaya paketlendi.
- **Pencere koruması:** Dış bağlantılar yalnızca izinli HTTPS adresleri için ve varsayılan tarayıcıda açılır; uygulama içi gezinme engellenir.

## Performans

- **Sistem anlık görüntüsü** yerel Node API'lerine taşındı: her 15 saniyede bir çalışan 3-4 saniyelik PowerShell çağrısı yerine ~200 ms'lik yerel ölçüm.
- **Disk analizi, dosya taraması ve temizlik hedefi taramaları** async dosya sistemiyle çalışır; uzun taramalar sırasında ana süreç artık kilitlenmiyor.
- **Zamanlayıcılar** üst üste binmiyor, pencere gizliyken duruyor ve ölçüm aralıkları büyütüldü.
- **Arayüz:** İşlem satırları ve avatarlar memoize edildi, uzun tablolar için boyama izolasyonu eklendi.
- **Açılış:** Ağır güncelleme ve uygulama taramaları ilk çizimden sonra başlıyor.

## Doğrulama

- `npm test`: 14/14 geçti.
- 25 salt-okunur API kanalı, 27 sekme ve izleyici penceresi: 0 hata, 0 konsol hatası.
- Windows kurulum ve taşınabilir paketleri üretildi; SHA-256 özetleri `SHA256SUMS-Windows.txt` dosyasındadır.
