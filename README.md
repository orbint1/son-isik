# Son Işık

Tarayıcıda çalışan tek oyunculu, düşük poligonlu açık dünya hayatta kalma oyunu.

## Oynanış
- WASD ile hareket, Shift sprint, Ctrl eğil.
- Fare ile bak, sol tık ateş, sağ tık yakın dövüş.
- E/Q/H: ye / iç / ilaç kullan.
- R: şarjör değiştir. Esc: duraklat.
- Zombiler çevrede pusuda; koşma ve ateş sesi onları çeker.
- Can, açlık ve susuzluk barları hayatta kalmak için yönetilmeli.
- XP ile seviye atlanır; en iyi seviye kaydı saklanır.

## Çalıştırma
```bash
npm install
npm run dev
```

## Derleme
```bash
npm run build
```

## Notlar
- Tüm sesler Web Audio ile üretildir, harici dosya/CDN yok.
- `base: './'` ve `wrangler.jsonc` korunur.
