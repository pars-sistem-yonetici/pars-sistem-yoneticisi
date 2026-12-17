# Pars Sistem Yöneticisi 3.2.2

Bu sürüm arayüz ve pencere düzeltmeleri içerir.

## Arayüz

- **Uygulama Kütüphanesi:** Bilgisayarda kurulu olan uygulamalar artık yeşil vurgulu kart ve “kurulu” rozetiyle gösterilir. Eşleşme winget kimliğine ek olarak uygulama adından da yapılır (“7-Zip 26.06 (x64)” ~ “7-Zip”).

## Pencere

- Çerçevesiz pencerede Windows vurgu rengiyle çizilen kenarlık kaldırıldı. Bu mod pencere gölgesini ve kenarlardan sürükleyerek boyutlandırmayı devre dışı bırakır; büyütme düğmesi çalışmaya devam eder.

## Doğrulama

- `npm test`: 14/14 geçti.
- 27 sekmeli arayüz, 25 salt-okunur API kanalı ve izleyici penceresi taraması: 0 hata, 0 konsol hatası.
- Windows kurulum ve taşınabilir paketleri üretildi; SHA-256 özetleri `SHA256SUMS-Windows.txt` dosyasındadır.
