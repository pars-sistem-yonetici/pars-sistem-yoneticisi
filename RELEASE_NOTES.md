# Pars Sistem Yöneticisi 3.2.8

Bu sürüm arayüz ince ayarlarını içerir.

## Arayüz

- **Sekme daraltma düğmesi:** Yuvarlak enstrüman kontrolüne dönüştürüldü; kenar çubuğu yumuşak genişleyip daralıyor ve ok 180° dönüyor (hareket azaltma tercihine saygılı).
- **Üst çubuk hizası:** Sağ üstteki güncelleme bilgisi, arama düğmesi ve sayaç aynı eksene hizalandı; indirme durumu bloğu üst çubuğu artık büyütmüyor.
- **CPU yüzdesi:** Sistem ölçüm formülü doğrulandı ve tutarlı hâle getirildi.

## Doğrulama

- `npm test`: 14/14 geçti.
- Üst çubuk hizası CDP ile ölçüldü (arama düğmesi ve sayaç aynı merkezde).
- Windows kurulum ve taşınabilir paketleri üretildi; SHA-256 özetleri `SHA256SUMS-Windows.txt` dosyasındadır.
