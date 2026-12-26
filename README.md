# Son Işık

Tek oyunculu, çevrimdışı oynanabilir bir hayatta kalma FPS'si. Tarayıcıda çalışır; kurulum veya sunucu gerektirmez.

## Oynanış

- **Hareket:** WASD (mobİlde sanal joystick)
- **Bakış:** Fare (mobİlde sürükle)
- **Ateş:** Sol tık / dokunma
- **Yakın dövüş:** V
- **Şarjör değiştir:** R
- **Yemek / Su / İlaç:** mobilde hızlı düğmeler; masaüstünde envanter otomatik
- **Duraklat:** ESC (mobİlde)

## Sistemler

- Can, açlık ve susuzluk barları
- Dalgalar halinde gelen zombiler (walker, runner, brute)
- Kaynak toplama: yiyecek, su, ilaç, mermi
- XP/seviye sistemi: zombi öldürme, eşya toplama, gece atlatma ile XP; seviye arttıkça max can artar
- Gece/gündüz döngüsü, gece zombileri güçlenir
- Ses: prosedürel (Web Audio)
- Grafik kalitesi ayarı (düşük/orta/yüksek) ve hareket bulanıklığı
- Mobil dokunmatik kontroller

## Çalıştırma

```bash
npm install
npm run dev
```

Tarayıcıda `http://localhost:5173` açılır.

## Derleme

```bash
npm run build
```

Çıktı `dist/` klasörüne yazılır.

## Teknoloji

- Vite + TypeScript + Three.js
- Modüler yapı: `src/*.ts`
- Harici CDN yok; tüm varlıklar prosedürel üretilir
- `base: './'` ile göreceli yollar; GitHub Pages / Cloudflare Pages uyumlu

## Kayıt

Ayarlar `localStorage` (`son-isik-settings-v1`) içinde, en iyi seviye kaydı `son-isik-best-level` içinde saklanır.

## Lisans

© 2026 OrBint. Tüm hakları saklıdır.
