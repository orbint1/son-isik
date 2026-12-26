# Son Işık

Yağmurlu, karanlık bir gecede geçen, tarayıcıda çalışan birinci şahıs zombi hayatta kalma oyunu.
Tek sayfalık, tamamen statik bir projedir: harici görsel, ses veya CDN kullanmaz. Tüm modeller,
dokular ve sesler kod tarafından çalışma anında üretilir.

## Özellikler

- Yaklaşık 80 × 80 m'lik harita: kasaba sokakları, 4 bina + kulübe, kanal, park, otopark, orman, kamp ateşi ve varil ateşi, terk edilmiş arabalar, sokak lambaları.
- Birinci şahıs kontrolleri, el tabancası (12 mermilik şarjör, şarjör değiştirme) ve yakın dövüş bıçağı.
- Üç zombi türü: **Avcı** (yürüyen), **Koşucu** (2. dalgadan itibaren), **Kaba Kuvvet** (3. dalgadan itibaren, 270 can).
- Sonsuz dalga sistemi: her dalgada düşman sayısı ve hızı artar; mermi ve can bırakan ganimetler düşer.
- Prosedürel PBR dokular, aşınmış arazi, yansımalı ve dalgalanan su (kanal + su birikintileri), emissive ışıklar, hacimsel ışık huzmeleri, duman, yağmur, kıvılcım/kan/toz parçacıkları, kan lekeleri, iz ve toz efektleri.
- Özel renk düzenleme hattı (ACES ton eşleme, soğuk gölge / sıcak ışık, vinyet, film greni) ve isteğe bağlı hareket bulanıklığı.
- Web Audio ile sıfırdan sentezlenen tüm ses efektleri.
- Üç grafik kalitesi (Düşük / Orta / Yüksek); mobilde hareket bulanıklığı varsayılan olarak kapalıdır.
- PC ve mobil kontrol desteği; mobilde sol sanal çubuk, sağ tarafta bakış sürükleme, ATEŞ / BIÇAK / ŞARJÖR düğmeleri.
- Ana menü, ayarlar (ses, fare hassasiyeti, grafik kalitesi, hareket bulanıklığı), duraklatma, ölüm ve yeniden başlatma ekranı, en yüksek puan kaydı (`localStorage`).

## Gereksinimler

- Node.js 20.19+ veya 22.12+ (Vite 8 için gerekli)
- npm

## Kurulum ve Çalıştırma

```bash
npm install
npm run dev
```

Geliştirme sunucusu `http://localhost:3000` adresinde açılır (telefondan aynı ağdaki bilgisayara bağlanmak için `http://<bilgisayar-ip>:3000`).

Üretim derlemesi:

```bash
npm run build     # önce tsc --noEmit, sonra vite build -> dist/
npm run preview   # dist/ klasörünü http://localhost:4173 adresinde sunar
```

Tip denetimi tek başına: `npm run typecheck`.

Derleme çıktısı (`dist/`) tamamen statiktir; `index.html`, `assets/` altındaki JS/CSS dosyalarını göreli yollarla (`./assets/...`) yükler. Bu yüzden hem alan adı kökünde hem de bir alt klasörde çalışır. Oyun indirildikten sonra internet bağlantısı olmadan da açılır (harici istek yoktur).

## Kontroller

### PC

| Tuş / Fare | İşlev |
| --- | --- |
| W A S D | Hareket |
| Fare | Bakış (oyuna tıklayınca imleç kilitlenir) |
| Sol tık | Ateş et (basılı tutunca seri atış) |
| R | Şarjör değiştir |
| F veya sağ tık | Bıçakla yakın dövüş |
| Shift | Koş |
| Esc | Duraklat / imleç kilidini bırak |

Şarjör boşalınca silah otomatik olarak dolar.

### Mobil

- Sol alttaki sanal çubuk: hareket.
- Ekranın sağ yarısında parmağını sürükle: bakış.
- **ATEŞ**: ateş et (basılı tutunca seri atış).
- **BIÇAK**: yakın dövüş.
- **ŞARJÖR**: şarjör değiştir.

Dokunmatik cihaz otomatik algılanır (`?mobile=1` / `?mobile=0` ile zorlanabilir). Masaüstünde mobil düğmeler görünmez. Telefonda yatay tutmak önerilir.

## Ayarlar

Ana menüdeki **AYARLAR** bölümünden ses yüksekliği, fare hassasiyeti, grafik kalitesi ve hareket bulanıklığı değiştirilebilir. Seçimler `localStorage` içinde saklanır.

- **Düşük**: gölgeler, hacimsel ışık, renk düzenleme (vinyet ve film greni dahil) ve hareket bulanıklığı kapalıdır; lambalar gölgesiz yanar, çözünürlük ölçeği %85'tir, aynı anda en fazla 13 zombi olur.
- **Orta**: renk düzenleme açık; 1024'lük gölge haritası, 6 dinamik ışık, 950 yağmur damlası, en fazla 15 eşzamanlı zombi (mobil varsayılanı).
- **Yüksek**: tüm efektler açık; 2048'lik gölge haritası, 9 dinamik ışık, 1500 yağmur damlası, en fazla 21 eşzamanlı zombi (masaüstü varsayılanı).

## Cloudflare Pages ile Yayınlama

1. Bu depoyu GitHub'a gönderin (depo: `son-isik`).
2. Cloudflare panosunda **Workers & Pages → Create → Pages → Connect to Git** yolunu izleyin ve `son-isik` deposunu seçin.
3. Build ayarları:
   - **Framework preset**: `None` (veya `Vite`)
   - **Build command**: `npm run build`
   - **Build output directory**: `dist`
   - **Root directory**: boş bırakın
4. **Environment variables** altına `NODE_VERSION` = `22` ekleyin (Vite 8, Node 20.19+ / 22.12+ ister).
5. **Save and Deploy** düğmesine basın. Yayın her `git push` sonrasında otomatik yenilenir.

Yönlendirme (routing) kuralı gerekmez; oyun tek bir `index.html` ve statik dosyalardan oluşur. Aynı `dist/` klasörü GitHub Pages, Netlify veya herhangi bir statik sunucuya da olduğu gibi yüklenebilir.

## Proje Yapısı

```
index.html          Menü, HUD, duraklatma/ölüm ekranları, mobil kontroller (tek sayfa)
src/style.css       Tüm arayüz ve mobil düzen stilleri
src/main.ts         Oyun döngüsü, oyuncu/silah, girdi (PC + dokunmatik), HUD, dalgalar, menüler
src/world.ts        Arazi, yollar, binalar, kanal, su birikintileri, lambalar, ateşler, ağaçlar, ışık havuzu
src/zombies.ts      Zombi modeli, yapay zekâ, vuruş testleri, ZombieManager
src/props.ts        Model üreticileri: pencereler, tabelalar, lambalar, arabalar, ağaçlar, kayalar
src/water.ts        Su gölgelendiricisi, kanal, su birikintileri, hacimsel ışık huzmesi
src/textures.ts     Prosedürel doku üreticileri (tuğla, beton, asfalt, ahşap, cam içi, gökyüzü vb.)
src/materials.ts    Paylaşılan PBR malzemeleri
src/effects.ts      Parçacık havuzları, kan lekeleri, izler, yağmur, duman
src/postfx.ts       Renk düzenleme + hareket bulanıklığı işlem hattı (WebGL render target)
src/audio.ts        Web Audio ile sentezlenen ses efektleri
src/geo.ts / core.ts / rng.ts   Geometri yardımcıları, tipler ve tohumlu rastgele sayı üreteci
vite.config.ts      base: './', çıktı klasörü dist
```

## Teknik Notlar ve Bilinen Sınırlamalar

- Harici varlık yoktur; ilk yüklemeden sonra ağ isteği yapılmaz.
- Gerçek GPU performansı bu depoda ölçülmedi (testler yazılım tabanlı render ile yapıldı). Mobilde takılma olursa **AYARLAR → Grafik Kalitesi → Düşük** seçilmelidir.
- Ses tarayıcı politikası gereği ilk tıklamadan sonra başlar.
- Masaüstünde oyuna ilk tıklama imleci kilitler (pointer lock); fareyle bakış ve ateş bu kilit açıkken çalışır. Kilit herhangi bir nedenle kalkarsa (Esc, pencere değiştirme) oyun duraklatılır.
- Kayıtlar yalnızca tarayıcının `localStorage` alanında tutulur; hesap veya sunucu yoktur.
