# Pars Sistem Yöneticisi 3.2.7

Bu sürüm yeni arayüz tasarımını ve kitaplık iyileştirmelerini içerir.

## Arayüz

- **Yeni tasarım sistemi (Ember Instrument):** Sıcak grafit/kağıt zeminler, tek sinyal turuncusu, Bahnschrift + Cascadia tipografisi, kare kontroller, ince çizgili paneller ve LED segmentli ölçüm çubukları. Açık ve koyu tema birlikte yenilendi.
- **Uygulama Kütüphanesi:** Kurulu uygulamalar listede gösterilmez; kurulum tamamlanınca otomatik olarak listeden düşer. Hazır kitler kurulu uygulamaları atlar.

## Düzeltmeler

- **CPU yüzdesi:** Windows'ta kernel süresi boşta kalma süresini de kapsadığı için değer şişiyordu; hesap düzeltildi.

## Doğrulama

- `npm test`: 14/14 geçti.
- Açık/koyu tema ekran görüntüleriyle görsel kontrol; kütüphanede kurulu kart sayısı 0 (302 kart) doğrulandı.
- Windows kurulum ve taşınabilir paketleri üretildi; SHA-256 özetleri `SHA256SUMS-Windows.txt` dosyasındadır.
