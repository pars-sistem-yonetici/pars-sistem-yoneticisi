# Pars Sistem Yöneticisi 3.2.6

Bu sürüm disk bilgisi kartının dayanıklılığını artırır.

## Düzeltmeler

- **Disk bilgisi:** Ana sayfadaki disk kartı artık tek bir alt çağrı başarısız olduğunda boşalmıyor. Sürücü listesi, birim etiketleri ve her sürücünün anlık görüntüsü bağımsız denetleniyor; hiçbiri alınamazsa sistem sürücüsünün anlık görüntüsü gösteriliyor ve önceki değerler korunuyor.
- Etiket sorgusu başarısız olsa bile sürücü kartları yüklenmeye devam ediyor.

## Doğrulama

- `npm test`: 14/14 geçti.
- Canlı kontrol: iki sürücü kartı (C:\, D:\) hatasız yüklendi.
- Windows kurulum ve taşınabilir paketleri üretildi; SHA-256 özetleri `SHA256SUMS-Windows.txt` dosyasındadır.
