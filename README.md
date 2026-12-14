# Ebeveyn paneli (PWA)

Bağımlılıksız statik site: `index.html`, `app.js`, `app.css`, `config.js`, `data.json`, `sw.js`, `manifest.webmanifest`, ikonlar.

- `data.json` → `python tools/build_content.py` ile üretilir (müfredat, hazır içerik, yıllık planlar).
- `config.js` → Supabase adresi + anon anahtar (herkese açık olabilir; erişimi RLS korur).
- Android'de kurulum için HTTPS ile yayınlanmalı; Chrome'da açıp ⋮ → "Ana ekrana ekle".
- Yerelde deneme: `python -m http.server 8080` (bu klasörde) → http://localhost:8080

Özellikler: Özet (son görülme, bugünkü süre, görev durumu, son testler), Program (haftalık/aylık, görev ekle/düzenle/taşı/sil,
yıllık plandan oluştur, geçen haftayı kopyala), Rapor (7/30/90 gün, ders/konu başarısı, zayıf konular → tekrar görevi), Kontrol.

Bildirimler: uygulama açıkken/arka plandayken dakikada bir kontrol edip telefon bildirimi gösterir.
Uygulama tamamen kapalıyken bildirim için sunucu taraflı Web Push (Edge Function + VAPID) gerekir – sonraki adım.

Gerekli göç: `supabase/migrations/0002_presence.sql` (son görülme).
