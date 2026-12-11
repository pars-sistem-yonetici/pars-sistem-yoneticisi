# Pars Sistem Yöneticisi 3.2.0

Bu sürüm arayüzü baştan sona yeniler: yeni kabuk, ortak bileşen kütüphanesi, komut paleti, tema modu ve aksan rengi.

## Arayüz

- **Yeni kabuk:** Fluent Graphite tasarım dili - sade kenar çubuğu, aktif sekme göstergesi, ince pencere çubuğu; renk, boşluk, yarıçap ve hareket için semantik token katmanı.
- **Komut paleti:** `Ctrl+K` ile sekmeler arasında arama; ok tuşları, Enter ve Escape ile klavye kullanımı.
- **Ortak bileşenler:** buton, girdi, kart, tablo (yapışkan başlık), rozet, çip, modal, bildirim ve iskelet yükleme için tek stil.
- **Sayfalar:** Anasayfa yeniden düzenlendi (sağlık hero kartı, iki sütunlu alt bölüm); Güncellemeler sayfasında başlık deseni ve içerik sırası; Ayarlar'a başlık deseni.
- **Tema ve aksan:** Açık / Koyu / Sistem teması ve 5 aksan rengi (Amber, Mavi, Yeşil, Mor, Gül). "Sistem" işletim sisteminin tercihini canlı izler.
- **Erişilebilirlik:** içeriğe atla bağlantısı, sıralanabilir tablo başlıklarında `aria-sort`, komut paleti kapanınca odağın geri verilmesi, görünür odak halkaları ve hareket azaltma desteği.

## Doğrulama

- `npm test`: 9/9 geçti.
- 27 sekmeli arayüz duman testi: 0 hatalı sekme, 0 konsol hatası.
- Komut paleti ve tema/aksan testleri geçti.
- Windows kurulum ve taşınabilir paketleri üretildi; SHA-256 özetleri `SHA256SUMS-Windows.txt` dosyasındadır.
