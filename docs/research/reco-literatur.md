# HackerTune öneri sistemi: literatür ve açık kaynak taraması

*11 Ara 2026. Kapsam: tek ağır kullanıcılı, ~6.600 videoluk, öğrenme odaklı bir video önericisi için ne okunmalı, ne alınmalı, ne loglanmalı.*

**Doğrulama notu.** Aşağıdaki iddiaların çoğu makalenin kendi metninden (PDF → metin, grep) ya da reponun kendi dosyasından okundu; bunlar ✅ ile işaretli. Yalnızca özet/ikincil kaynaktan gelenler ⚠️, hiç doğrulanamayanlar ❓. Ölçek ve küçük veri üzerine "ne beklenir" yorumları **bizim yargımız**, literatür bulgusu değil.

---

## 0. Kısa özet (TL;DR)

1. **Endüstride en güçlü sinyaller, kullanıcının aynı öğe/kanal/konuyla geçmişi ve "gösterildi ama izlenmedi" sayısıdır.** YouTube 2016 bunu açıkça yazıyor ve "hangi havuz aday gösterdi" bilgisini de feature olarak ekliyor ✅. Bizim 8 havuz yapımız doğrudan feature olur.
2. **Herkes çok-amaçlı tahmin + elle ayarlanmış ağırlıklı toplam kullanıyor** (YouTube 2019, X 2023/2026, Meta Explore, TikTok sızıntısı). Negatif aksiyonların ağırlığı pozitiflerden onlarca kat büyük ✅.
3. **Ham izleme süresi kötü bir etiket**: uzun videoya yanlı (D2Q), ilk saniyelerde gürültülü (D2Co), tamamlamada kesik (CWM) ✅. 10–60 dk videolar için öneri: *tekil izlenen segment kapsamı*, süre kovası içinde quantile'a çevrilmiş, açık geri bildirimle düzeltilmiş kademeli etiket.
4. **Aynı kartlar sorunu** literatürde "churn" ve "impression discounting" adıyla çözülmüş: impression frekansı feature'ı + görülmüş öğeyi filtreleme ✅. **CGP Grey sorunu** için X'in 2026 kodu birebir reçete veriyor: aynı yazarın her ek gönderisi ×0,5, taban 0,25 ✅.
5. **LightGBM lambdarank + init_score (global öncül) + monotone kısıtlar + TreeSHAP** tek kullanıcı için gerçekçi ilk model. Gain importance tutarsız, SHAP kullanılmalı ✅.
6. **Tek kullanıcıyla değerlendirme**: zaman bölmeli NDCG + slotların küçük bir kısmını rastgele vererek IPS/replay + iki sıralayıcıyı karıştıran **interleaving**.
7. **Öğrenme odaklı optimizasyon** için doğrudan hazır bir endüstri sistemi yok. En yakın yapı taşları: YouTube'un anketle "valued watchtime" ölçmesi ✅, seyrek anketi tahminle doldurma (Christakopoulou) ⚠️, öğrenme ilerlemesini ödül alan bandit (ZPDES) ✅, tutarsız tercih kuramı (Kleinberg) ✅.
8. **LLM kullanıcı simülatörleri** (RecAgent, Agent4Rec) hata ayıklama için faydalı ama değerlendirme ölçütü olarak güvenilmez ⚠️.

---

## 1. Endüstriyel video önericileri: ne buldular?

### 1.1 YouTube, Covington ve ark. 2016 (RecSys) ✅

- **En önemli sinyaller:** "kullanıcının öğeyle ve benzer öğelerle geçmiş etkileşimi". Örnek olarak *bu kanaldan kaç video izledi* ve *bu konuda en son ne zaman izledi* veriliyor. Bunların "farklı öğelere iyi genellendiği" yazıyor.
- **Aday kaynağı feature olarak:** "hangi kaynaklar bu adayı aday gösterdi, hangi skoru verdiler?" Bunun "kritik" olduğu belirtiliyor. → Bizim havuz adı ve havuz içi skoru doğrudan feature olmalı.
- **Impression frekansı:** "Kullanıcıya yakın zamanda önerilmiş ama izlenmemişse model bunu bir sonraki sayfa yüklemesinde doğal olarak aşağı iter." Amaç *churn*, yani ardışık isteklerin aynı listeyi döndürmemesi.
- **Example age:** Eğitim örneğinin yaşı feature olarak veriliyor, sunumda 0 (ya da hafif negatif) yapılıyor. Böylece model tazeliğe olan talebi öğreniyor.
- **Etiket:** Ranking, izleme süresiyle ağırlıklı lojistik regresyonla yapılıyor: tıklanan impression'ın ağırlığı izleme süresi, tıklanmayanınki 1. Gerekçesi: "CTR'ye göre sıralama, kullanıcının bitirmediği aldatıcı videoları (clickbait) öne çıkarır."

### 1.2 YouTube, Zhao ve ark. 2019, "Recommending What Video to Watch Next" (RecSys) ✅

- İki hedef ailesi var: **engagement** (tıklama, izleme süresi) ve **satisfaction** (beğeni, dismiss, puan). Bunlar MMoE ile çok görevli öğreniliyor.
- Görev çıktıları "ağırlıklı çarpım" biçiminde birleştiriliyor ve "ağırlıklar elle ayarlanıyor".
- **Position bias için shallow tower:** Pozisyon (cihazla çaprazlanmış) ayrı küçük bir kulede öğrenilip ana logit'e ekleniyor. Eğitimde %10 feature dropout uygulanıyor, sunumda pozisyon "eksik" sayılıyor.

### 1.3 YouTube, resmi blog 2021 (Goodrow) ⚠️ (ikincil özetle doğrulandı)

- Saat 2012'de sinyal olarak eklenmiş, çünkü "tıklama izlendiği anlamına gelmiyor".
- **Valued watchtime:** İzleyiciye 1–5 yıldız anketi soruluyor ve yalnızca 4–5 yıldızlı izlemeler sayılıyor. Anket her videoda sorulmadığı için eksik yanıtlar modelle tahmin ediliyor.

### 1.4 TikTok / ByteDance

- **Monolith** (arXiv 2209.07663, ORSUM@RecSys 2022) ✅: Bir altyapı makalesi. Çakışmasız embedding tablosunu ve gerçek zamanlı online eğitimi anlatıyor. **Ranking feature'ı ya da ağırlık yayımlanmamış.** Bizim ölçekte işe yarar tek dersi, geri bildirimin modele dakikalar içinde yansıması gerektiği.
- **"TikTok Algo 101" sızıntısı** (NYT, Ara 2021) ⚠️❓: Basına yansıyan kaba formül *P_like·V_like + P_comment·V_comment + E_playtime·V_playtime + P_play·V_play*. TikTok belgenin gerçek olduğunu doğrulamış, ama belgenin kendisi yayımlanmadı ve formül basitleştirilmiş. Belgede "user value, long-term user value, creator value, platform value" hedefleri de geçiyormuş. Bu bilgi yalnızca haber kaynaklarından okundu.

### 1.5 Kuaishou ✅

- **KuaiRec** (CIKM 2022): 1.411 kullanıcı × 3.327 videoluk *neredeyse tamamen gözlenmiş* matris. Kayıp veri olmadan değerlendirme yapmaya olanak verir.
- **KuaiRand** (CIKM 2022): İki hafta boyunca normal akışa **rastgele videolar** eklenmiş. Tıklama, beğeni, nefret, izleme süresi dahil 12 tür geri bildirim içeriyor. Yansız (unbiased) değerlendirme için kullanılabilir.
- İzleme süresi üzerine çalışmalar (D2Q, TPM, CREAD) ve kullanıcının geri dönmesini (retention) RL ile optimize eden RLUR (WWW 2023) var. Ayrıntılar §2'de.

### 1.6 X / Twitter ✅

**2023 heavy ranker** (`the-algorithm-ml`, AGPL-3.0). Skor, tahmin edilen olasılıkların ağırlıklı toplamı:

| Aksiyon | Ağırlık |
|---|---|
| fav (beğeni) | 0,5 |
| retweet | 1,0 |
| reply | 13,5 |
| good profile click | 12,0 |
| video playback ≥%50 | 0,005 |
| reply engaged by author | 75,0 |
| good click / v2 | 11,0 / 10,0 |
| negative feedback | −74,0 |
| report | −369,0 |

**2026 For You algoritması** (`xai-org/x-algorithm`, Apache-2.0, Ocak 2026'da açıldı, Ekim 2026'ya kadar güncellendi). Bizim için en doğrudan kopyalanabilir kaynak:

- Skor yine Σ wᵢ·P(aksiyonᵢ). Repo varsayılanlarından örnekler: favorite 0,708, reply 5, share-via-copy-link 20, follow author 4, dwell 0,05, not interested −55,72, mute −58,8, block −31,2, report −234, *not dwelled* −0,02. ⚠️ Bunlar repodaki varsayılan değerler. README "report, like'tan 468 kat ağır" dediğine göre canlıdaki değerler farklı olabilir.
- README'nin açık uyarısı: ağırlıklar **tahmin edilen olasılığı** çarpar, ham sayıları değil. Ağırlıklar aksiyonun değerini ve ağdaki tipik sıklığını birlikte yansıtır.
- **Author Diversity:** Bir yazarın ilkinden sonraki her gönderisi azalan bir çarpanla çarpılır. Repo varsayılanı `decay=0,5`, `floor=0,25`.
- **PreviouslySeenPostsFilter / PreviouslyServedPostsFilter:** Daha önce gösterilen ve oturumda zaten servis edilen öğeler elenir.
- **Diğer düzeltmeler:** Takip edilmeyen hesaplara indirim (OON ×0,75), az gösterilmiş yazarlara "new author boost" ve en sonda **DPP** ile yeniden sıralama.

### 1.7 Meta / Instagram Explore (system card) ✅

- Huni üç aşamalı: retrieval (≤1.500) → erken ranking (top 100) → geç ranking (çok görevli, çok etiketli ağ).
- Tahmin edilen olaylardan bazıları:
  - >5 sn bakma
  - videonun >%95'ini izleme
  - "aynı uzunluktaki reels izleyenlerin %95'inden fazla izleme" (süreye göre normalize edilmiş tamamlama)
  - <3 sn izleme (negatif)
  - "Not Interested", kaydetme, paylaşma
- Tahminlerin nasıl birleştirildiği **yayımlanmamış**.

### 1.8 Ortak ders

| Bulgu | Kim | Bize çevirisi |
|---|---|---|
| Kullanıcı×kanal/konu geçmişi en güçlü feature | YouTube 2016 | Kanal ve konu bazlı sayaçlar ve son izlemeden bu yana geçen süre |
| Aday kaynağı feature'dır | YouTube 2016 | `pool`, `pool_score` |
| Gösterildi ama izlenmedi → aşağı it | YouTube 2016, X 2026 | `n_impressions_7g`, `son_impression_saat` |
| Çok hedef + elle ayarlanmış birleştirme | YouTube 2019, X, Meta | Ayrı modeller (izleme, beğeni, gizleme) + ağırlıklı toplam |
| Negatifler çok ağır | X 2023/2026 | hide/dislike ağırlığı beğeninin ≥50 katı |
| Süreye göre normalize tamamlama | Meta, Kuaishou | Süre kovası içinde quantile |
| Yazar başına azalan çarpan | X 2026 | Kanal başına ×0,5, taban 0,25 |

---

## 2. İzleme süresi, tamamlama ve süre yanlılığı

| Yöntem | Kaynak | Fikir | Durum |
|---|---|---|---|
| Ağırlıklı LR | Covington 2016 | E[izleme süresi] ≈ izleme süresiyle ağırlıklandırılmış odds | ✅ |
| **D2Q** | Zhan ve ark., KDD 2022 (Kuaishou) | Süre bir confounder. Veri süre gruplarına bölünüyor ve grup içi izleme-süresi **quantile**'ı tahmin ediliyor. Çok fazla grup açmak grup başına örnek sayısını düşürüp hatayı artırıyor | ✅ |
| **D2Co** | Zhao ve ark., RecSys 2023 | İzleme süresi = ilgi + süre yanlılığı + **gürültülü izleme** (kişi beğenip beğenmediğine karar verene kadar izliyor). Bunlar süreye göre GMM ile ayrıştırılıyor | ✅ |
| **CWM / counterfactual watch time** | Zhao ve ark., KDD 2024 | Tam izlenen kayıtlar eşit ilgi demek değil, çünkü video "kısa olduğu için" kesilmiş. Video yeterince uzun olsaydı izlenecek süre modelleniyor | ✅ |
| **TPM** | Lin ve ark., KDD 2023 (Kuaishou) | İzleme süresi sıralı bir değişken. Ağaç biçiminde ilerleyen sınıflandırmalarla tahmin ediliyor ("yarısını izledi mi → tamamını izledi mi") | ✅ |
| **CREAD** | Sun ve ark., AAAI 2024 (Kuaishou) | Süre kovalara ayrılıyor, kova sınırları hata-uyarlamalı seçiliyor, sonra çoklu sınıflandırmayla tahmin ediliyor | ✅ |
| Skip | Instagram (<3 sn), X (*not dwelled*) | Erken terk ayrı bir negatif hedef olarak modelleniyor | ✅ |
| Replay / yeniden izleme | — | Replay'i sinyal olarak kullanan hakemli bir makale **bulamadık**. Yalnızca segment düzeyinde skip modelleyen ön baskılar var (arXiv 2504.04237, 2504.03107) | ❓ |

**Kısa ve uzun video farkı.** Literatürün neredeyse tamamı kısa videodan (Kuaishou/TikTok, saniyeler–dakikalar) geliyor. 10–60 dk eğitim videosunda durum farklı:

- Kullanıcı videoyu bölerek, arka planda ve hızlandırarak izliyor.
- %100 tamamlama nadir ve anlamı daha güçlü.
- "Tek oturumda izlenen süre", videonun toplamda ne kadarının izlendiğini olduğundan düşük gösteriyor.

**Bizim için etiket önerisi (yargı):**

1. **`kapsam` = tüm oturumlarda en az bir kez oynatılan tekil 5 sn segment sayısı / toplam segment.** Birden çok oturuma yayılan izlemeyi birleştirir ve ileri sarmayı izleme saymaz.
2. **Süre kovası içi quantile (D2Q fikri):** Örneğin <10, 10–20, 20–40, >40 dk kovaları ve ortak bir ECDF. Veri az olduğu için az sayıda kova seçilir.
3. **Gürültü eşiği (D2Co fikri):** `kapsam < %5` ya da <60 sn izlenip bırakılan oturum *negatif*, "denedi beğenmedi" demek. 60 sn ile %25 arası *belirsiz* sayılır ve düşük ağırlık alır.
4. **Kademeli etiket (lambdarank için 0–4):**

   | Etiket | Koşul |
   |---|---|
   | 0 | Gösterildi, tıklanmadı. Ya da gizlendi/dislike (ayrıca negatif model) |
   | 1 | Tıklandı, erken terk edildi |
   | 2 | Orta kapsam |
   | 3 | Kovada üst quantile ya da kapsam ≥ %70 |
   | 4 | Etiket 3 + öğrenme sinyali (like, watch-later'dan dönüş, sohbet, altyazıyla izleme, segment tekrarı) ya da anketle "öğrendim" |

5. Etiket 1 ile 2 arasındaki **terk pozisyonu** ayrı bir regresyon hedefi olabilir. "Neden bıraktı" analizi için kullanışlı.

---

## 3. Örtük geri bildirimin güvenilirliği

| Davranış | Yön | Güven | Not / kaynak |
|---|---|---|---|
| Görünür impression + tıklanmama | zayıf − | düşük–orta | Yalnız gerçekten görüldüyse (≥%50 görünür, ≥1 sn) ve pozisyon düzeltmesiyle. Tekrarlayan tıklanmama daha güçlü (Covington ✅). Görülmeyen öğe "beğenilmedi" değil, "maruz kalınmadı" (ExpoMF, Liang 2016 ✅) |
| Tıklama | zayıf + | düşük | Clickbait. Tek başına etiket olmamalı (Covington, YouTube blog) |
| Erken terk (<60 sn) | − | orta | Instagram "<3 sn izleme" ve X "not dwelled" negatif hedef ✅. Uzun videoda eşik daha yüksek olmalı (yargı) |
| Kapsam / tamamlama | + | yüksek | Süreye göre normalize edilmeli (§2) |
| İleri sarma | segment düzeyinde − | orta | İçerik ya da tempo şikâyeti olabilir, konu şikâyeti olmak zorunda değil. Konu skorunu düşürmemeli |
| Geri sarma / segment tekrarı | + (ilgi), aynı zamanda "zor yer" | ❓ | Literatür zayıf. Öğrenme bağlamında "zorlandı" sinyali olabilir, bunu ayrı loglayıp kendimiz analiz edeceğiz |
| Hız 1,5–2× | belirsiz | ❓ | Bilinen konu ya da sabırsızlık olabilir. Feature olarak kullanılmalı, etiket olarak değil |
| Ekran kapalı dinleme | + ama farklı tür | orta | Podcast tipi tüketim. `audio_mode` bayrağıyla ayrı tutulmalı, kapsam etiketine karıştırılmamalı |
| Like | güçlü + | yüksek | Seyrek. Satisfaction hedefi (Zhao 2019) |
| Dislike / gizle / "ilgilenmiyorum" | güçlü − | yüksek | X'te −30 ile −234 arası ağırlık ✅. YouTube "not-to-recommend" kaybı ve tepki ölçümü (Wang ve ark. RecSys 2023 ✅) |
| Watch later | niyet + | orta | Tüketim değil. Sonradan izlendi mi diye ayrıca bakılmalı |
| Arama | konu niyeti + | yüksek | Konu profiline yazılmalı |
| Altyazı, video sohbeti, not | öğrenme + | ❓ (yargı) | Öğrenme etiketine katkı verir |

**Gürültüyü temizleme:** ADT (Wang ve ark., WSDM 2021 ✅). Erken epoch'larda kaybı büyük çıkan pozitif örnekler gürültülü kabul ediliyor ve kırpılıyor ya da ağırlığı düşürülüyor.

**Pozisyon yanlılığı:**

- Pozisyonu (ve grid satır/sütununu, cihazı) feature olarak verip sunumda sabitlemek. Shallow tower yaklaşımı (Zhao 2019 ✅).
- LightGBM'de `Dataset(position=...)` ile unbiased lambdarank kullanmak (dokümanda var ✅).
- Propensity'yi küçük rastgele müdahalelerle ölçmek: rastgele bir öğeyi üst sıraya almak. Joachims ve ark. WSDM 2017 ✅ bu yöntemi tam rastgele sıralamaya göre daha az zararlı diye öneriyor. Müdahalesiz yol için Agarwal ve ark. WSDM 2019 var ⚠️.

---

## 4. GBDT / LightGBM ile ranking

**Algoritma.** LambdaMART = LambdaRank gradyanları + MART ağaçları (Burges 2010, MSR-TR-2010-82). LightGBM'de bunun karşılığı `objective=lambdarank` (ya da daha hızlı `rank_xendcg`). Varsayılan `label_gain` 0, 1, 3, 7, 15… dizisi. `lambdarank_truncation_level` NDCG@k'nin biraz üstünde tutulmalı ✅. Sorgu (group) birimi = **tek bir feed isteği** (request_id).

**Küçük veri (yüzlerce ile birkaç bin etiketli impression) için gerçekçi beklenti (yargı):**

- **Model yapısı:**
  - 20–40 feature, `num_leaves` 7–15, `min_data_in_leaf` ≥ 20 (varsayılan 20 ✅), güçlü L2 ve erken durdurma.
  - Bu ölçekte GBDT çoğu zaman lojistik regresyonu yalnızca biraz geçer. **Her zaman bir LR baseline'ı tutulmalı.**
- **Global öncülü dahil etmek:** Katalog kalitesi, HN skoru ve embedding benzerliğinden elle kurulmuş mevcut skor `init_score` olarak verilir ✅. Model böylece yalnızca **kişisel düzeltmeyi (residual)** öğrenir. Veri azken bu, öncülü feature olarak vermekten daha kararlıdır.
- **Monotone kısıtlar ✅:**

  | Feature | Yön |
  |---|---|
  | kalite skoru | ↑ |
  | konu benzerliği | ↑ |
  | n_impressions_tıklanmadan | ↓ |
  | gizlenen-kanal | ↓ |

  Az veride saçma kuralları engeller ve yorumlamayı kolaylaştırır.
- **Çoklu kullanıcı:** Diğer birkaç kullanıcının verisi `user_id` feature'ı olmadan eklenebilir, ama Tuna'nın satırlarına daha yüksek ağırlık verilmeli.

**Yorumlama.**

- **Gain importance tutarsız.** Lundberg ve ark. (Nature MI 2020 / arXiv 1905.04610 ✅): modeli bir feature'a daha çok bağımlı hale getirdiğinizde bile o feature'ın gain değeri düşebiliyor.
- **TreeSHAP** (`pred_contrib=True`, LightGBM'de yerleşik ✅) hem global önem hem kart başına açıklama verir. Kartın "neden" satırı doğrudan SHAP'ın en büyük 2 katkısından üretilebilir.
- **Etkileşimler** için SHAP interaction values ve bağımlılık grafikleri kullanılabilir. Örnek: "süre × saat", "kanal_izleme_sayısı × kapsam".

**Çevrimdışı değerlendirme.**

| Yöntem | Ne zaman | Not |
|---|---|---|
| Zaman bölmeli NDCG@10 / Recall@k | Her model değişikliğinde | Son 2 haftayı tut. Rastgele bölme veri sızdırır |
| Replay / IPS | Rastgele slot verisi biriktikçe | Li ve ark. WSDM 2011 ✅: kayıt politikası rastgele olduğunda tarafsız. Her sayfada 1–2 slotu ε-rastgele ver ve propensity'yi logla. Open Bandit Pipeline (Apache-2.0) OPE tahmincilerini hazır sunuyor |
| Interleaving (team-draft) | Canlı karşılaştırma | Chapelle ve ark. TOIS 2012 ✅. Netflix'in A/B'ye göre çok daha az kullanıcıyla aynı farkı yakaladığını bildirdiği yazı (2017) ❓: sayfa 403 verdi, rakam doğrulanamadı. Tek kullanıcı için A/B imkânsız, interleaving ise mümkün |
| Haftalık 1 soruluk anket | Kuzey yıldızı | §6 |

---

## 5. Çeşitlilik, keşif ve tekrar önleme

| Teknik | Kaynak | Bizim kullanımımız |
|---|---|---|
| Impression discounting | Lee ve ark., KDD 2014 (LinkedIn) ⚠️ | Tıklanmadan gösterim sayısına göre lineer, ters, üstel ya da karesel azalma öğrenilir. Bizde başlangıç: ×0,7^n, 3. gösterimden sonra 7 gün dinlendirme |
| Churn feature'ı | Covington 2016 ✅ | `n_impressions`, `son_gösterim` |
| Görülmüş/servis edilmiş filtresi | X 2026 ✅ | Aynı oturumda tekrar yok. Son 24 saatte ≥2 kez tıklanmadan gösterildiyse çıkar |
| Kanal başına azalan çarpan | X 2026 (0,5 / 0,25) ✅ | **CGP Grey düzeltmesi.** Sayfada kanalın k'ıncı kartı ×0,5^(k−1), en az 0,25. Ayrıca sayfa başına en çok 2 kart |
| MMR | Carbonell & Goldstein, SIGIR 1998 | λ·skor − (1−λ)·max embedding benzerliği. 10 satır kod, ilk adım için yeterli |
| DPP | Wilhelm ve ark., CIKM 2018 (YouTube ana sayfa, canlıda kısa ve uzun vadede engagement artışı) ⚠️. Hızlı greedy MAP için Chen ve ark., NeurIPS 2018 | MMR'den sonra. X 2026 de son adımda DPP kullanıyor ✅ |
| Calibrated recommendations | Steck, RecSys 2018 (Netflix) ⚠️ | Liste konu dağılımı q, kullanıcının konu dağılımı p'ye KL ile yaklaştırılır. Submodüler greedy yeniden sıralama. **Konu tabanlı ilgi** isteğine birebir uyar: p kanal yerine konu etiketlerinden hesaplanır |
| Bandit (LinUCB / Thompson) | Li ve ark. WWW 2010; Chapelle & Li NeurIPS 2011 | Explore modu: kol = konu ya da alan. Ödül = öğrenme etiketi (≥3). Thompson için Beta(α, β) konu başına |
| Açıklamalı bandit | McInerney ve ark., RecSys 2018 (Spotify "Bart") ⚠️ | Açıklama metni ("Hiç bakmadığın alan: kristalografi") de bir kol olabilir |

**Explore modu önerisi (yargı):**

1. Konu ağacında kullanıcının **hiç ya da az dokunduğu** alanları aday kümesi olarak al.
2. Aday kümesini kalite ≥ 7 ve level = beginner ile filtrele.
3. Alanlar üzerinde Thompson sampling yap.
4. Ödül olarak öğrenme etiketini kullan. Böylece "ilgi çekmeyen ama kaliteli" alanlar hızla soğur, tutanlar ana feed'e geçer.

---

## 6. Öğrenme ve fayda odaklı öneri

| Kaynak | Ana fikir | Bizim için |
|---|---|---|
| Kleinberg, Mullainathan, Raghavan, EC 2022 (arXiv 2202.11776) ✅ | Kullanıcının o anki seçimleri gerçekten istediğiyle tutarsız olabilir (anlık ve düşüncesiz seçim). Engagement'a göre optimize etmek bunu sömürür | Engagement ile beyan edilen değer ayrı hedefler olmalı. Etiket 4 sadece izlemeyle değil, açık sinyalle de kazanılır |
| Milli, Belli, Hardt, FAccT 2021 (Twitter) ✅ | "Değer" gizil bir değişken. Birden çok sinyal ölçüm modeliyle birleştirilir, geçerliliği ayrıca sınanır | Öğrenme skoru = kapsam, tekrar, sohbet, not ve ankete dayanan gizil bir değişken |
| Stray ve ark. 2021 ve 2022 (arXiv 2107.10939, 2207.10192; TORS) ✅ | Önericilerde değer hizalaması: anket tabanlı ölçüm, katılımcı tasarım | Çerçeve |
| YouTube valued watchtime ⚠️ | 4–5 yıldızlı anket yanıtları sayılıyor. Eksik yanıtlar tahmin ediliyor | Video bittiğinde ya da bırakıldığında **"Bir şey öğrendin mi? (1–5)"** sorusu, %10–20 olasılıkla. Seyrek tutulmalı |
| Christakopoulou ve ark. 2022 (arXiv 2209.15166) ⚠️ | Seyrek memnuniyet etiketini bir imputation ağıyla tahmin edip RL ödülü yapmak | Anket cevabı olmayan izlemelere tahmini "öğrenme" skoru |
| Knowledge tracing: BKT (Corbett & Anderson 1994), DKT (Piech ve ark., NeurIPS 2015) | Öğrencinin beceri durumunu izlemek | Konu × seviye ilerlemesi: beginner izlendikten sonra intermediate'e geç. Sohbetteki sorular bilgi kanıtı sayılabilir |
| Half-life regression (Settles & Meeder, ACL 2016, Duolingo, MIT kod) ⚠️ | Hatırlamanın yarı ömrünü öğrenmek | "Tekrar et" rafı: aylar önce izlenen ve önemli olan videonun özeti ya da devamı |
| ZPDES (Clement ve ark., JEDM 2015) ✅ | Ödül = **öğrenme ilerlemesi**. Bandit kolları yakınsal gelişim alanında tutuluyor | Explore ve seviye seçimi için birebir model |

**LLM kullanıcı simülatörleri:**

- **RecAgent / YuLan-Rec** (arXiv 2306.02552, MIT) ✅ ve **Agent4Rec** (SIGIR 2024, arXiv 2310.10108, MIT) ✅: profil, hafıza ve aksiyon modülleri olan LLM ajanları. Agent4Rec filter bubble etkisini simülatörde yeniden üretiyor.
- **RecSim** (Google, arXiv 1909.04847, Apache-2.0) ✅: kural tabanlı, konfigüre edilebilir bir simülatör.
- **"UserLLM" hakkında not:** Bulduğumuz *User-LLM* (Google, arXiv 2402.13598) bir simülatör değil. Kullanıcı embedding'leriyle LLM'i bağlamlandırma yöntemi ❓.
- **Güvenilirlik uyarısı:** Zhu ve ark. 2024 (arXiv 2403.16416) ⚠️ simülatör değerlendirmesinde veri sızıntısı ve kontrol güçlüğü buluyor.
- **Bizdeki kullanımı (yargı):** Tuna'nın geçmişiyle beslenen bir Claude persona'sı, sıralayıcıdaki bariz hataları ("aynı kanal 5 kez", "konu körlüğü") yakalamak için iyi bir **smoke test**. Ama model seçimi gerçek loglarla yapılmalı.

---

## 7. Açık veri ve kod

| Kaynak | İçerik | Lisans | Bize faydası |
|---|---|---|---|
| KuaiRec | 1.411 × 3.327, neredeyse tam gözlemli, izleme oranı | CC BY-SA 4.0 ✅ | Duration-bias ve tam gözlemli değerlendirme deneyleri |
| KuaiRand | Rastgele eklenmiş videolar, 12 sinyal | CC BY-SA 4.0 ✅ | IPS/OPE yöntemlerini önce burada denemek |
| MicroLens | 1 milyar etkileşim, ham video, kapak, ses | README'de lisans yok ❓ | İçerik tabanlı ön-eğitim. Lisans yazarlarla teyit edilmeli |
| Tenrec | 5M kullanıcı, gerçek negatifler, Tencent | CC BY-NC 4.0 + lisans sözleşmesi ✅ | Ticari olmayan deneyler |
| MIND | Microsoft haber tıklamaları, impression logu | Microsoft Research License Terms ✅ (ticari olmayan) | Impression → tıklama modellemesi için iyi örnek şema |
| LightGBM | lambdarank, position, SHAP | MIT ✅ (repo artık `lightgbm-org`) | **İlk model** |
| SHAP | TreeSHAP | MIT ✅ | Yorumlama |
| RecBole | 90+ model, ortak veri formatı | MIT ✅ | Embedding/sekans modellerini hızlı karşılaştırmak |
| TorchRec | Büyük ölçekli sparse embedding | BSD-3 ✅ | Bizim ölçekte gereksiz |
| Open Bandit Pipeline | OPE tahmincileri (IPS, DR…) | Apache-2.0 ✅ | Replay/IPS değerlendirme |
| RecSim | Simülatör | Apache-2.0 ✅ | Bandit ve keşif denemeleri |
| Agent4Rec / YuLan-Rec | LLM simülatörleri | MIT ✅ | Smoke test |
| x-algorithm (2026) | Gerçek feed kodu ve parametreler | Apache-2.0 ✅ | Diversity, filtre ve ağırlık reçeteleri |
| the-algorithm(-ml) (2023) | Eski Twitter kodu | AGPL-3.0 ✅ | Yalnızca okumak için. Kod kopyalanmamalı |
| Monolith | Online eğitim | Apache-2.0 (LICENSE dosyası) ✅ | Gereksiz |

**Ön-eğitim gerçekçi mi? (yargı)** Kuaishou ve MicroLens kısa video ve Çince kullanıcı kitlesi. ID'ler bizim kataloğumuzla örtüşmüyor. Aktarılabilecek şey **yöntem ve hiperparametre sezgisi** (D2Q kovası, etiket kademeleri). Model ağırlıkları aktarılamaz. HN ve katalog kalite skorları bizim için çok daha değerli bir "global öncül".

---

## 8. Somut öneri

### 8.1 Event şeması: listeye eklenmesi gerekenler

Mevcut liste iyi. Eksik olan ve sonradan geri getirilemeyecek alanlar:

| Alan | Neden |
|---|---|
| `request_id` (feed isteği), `impression_id`, `slate_size`, `page` | Lambdarank grubu ve IPS. Her olayın bir impression'a bağlanması |
| `surface` (home / explore / search / related / showcase / chat) | Havuz ve yüzey ayrı bilgiler |
| `grid_row`, `grid_col`, `viewport_w`, `device` | Pozisyon yanlılığı cihaza göre değişiyor (Zhao 2019) |
| `visible_ms`, `visible_frac_max` | "Gerçekten görüldü mü" |
| `policy_version`, `model_score`, `pool_score`, `propensity`, `is_random_slot` | Replay/IPS, interleaving kredisi, model karşılaştırması |
| `interleave_team` (A/B) | Team-draft interleaving |
| `end_reason` (ended / closed / navigated / next / error / sleep) | Terk ile teknik kesintiyi ayırmak |
| `buffering_ms`, `error_code`, `proxy_vs_youtube_player` | Teknik sorun yüzünden terki negatif saymamak |
| `tab_visible`, `app_background`, `muted`, `volume` | Ekran kapalı dinleme ile terk edilmiş sekmeyi ayırmak |
| `client_ts` + `mono_ms` + `session_id` | Sıralama ve oturum birleştirme |
| `resume_from` (watch-later / history / continue) | Niyetin kaynağı |
| `survey` (öğrendim 1–5, isteğe bağlı) | Öğrenme etiketi |
| `chat_msgs`, `chat_q_count`, `note_saved`, `timestamp_link_copied` | Öğrenme sinyalleri |
| `search_query_id` → tıklanan sonuç | Arama niyetini konu profiline yazmak |
| `hide_reason` (kanal / konu / kalite / izledim) | Negatifi doğru boyuta yazmak. **Kanal mı, konu mu?** |

### 8.2 İlk model: LightGBM lambdarank (+ LR baseline)

**Feature grupları:**

| Grup | Feature'lar |
|---|---|
| **Video** | kalite (LLM 0–10), HN recommenders / months / strong, süre (log), yaş (gün, log), level, konu etiketleri (top-k one-hot ya da konu-embedding PCA 8 boyut), kanal boyutu (katalogdaki video sayısı), global izlenme/like oranı (tüm kullanıcılar, smoothed) |
| **User–video** | embedding kosinüsü: beğenilenler centroid'i ve son 20 izlenen max/mean, cohort skoru, watch-later'da mı, daha önce kısmen izlendi mi (kapsam), daha önce gizlenen videoya benzerlik (max) |
| **User–konu** | Konu başına: izlenen dakika (yarı ömür 30 g), ortalama kapsam, like oranı, gizleme sayısı, son izlemeden beri gün, konu içi seviye ilerlemesi. Videonun konuları üzerinden ağırlıklı ortalama |
| **User–kanal** | Kanaldan izlenen video sayısı, son izlemeden beri saat, kanal ortalama kapsam, abone mi, **bu oturumda bu kanaldan gösterilen kart sayısı** |
| **Bağlam / pozisyon** | pozisyon, satır, cihaz, saat dilimi, hafta içi/sonu, yüzey, oturumdaki kaçıncı istek. Pozisyon eğitimde verilir, sunumda sabitlenir |
| **Kaynak** | havuz (kategorik), havuz içi skor/rank, kaç havuzun aday gösterdiği |
| **Yenilik / tekrar** | n_impressions (24 s / 7 g), son gösterimden beri saat, tıklanmadan gösterim sayısı, konu yeniliği (kullanıcının bu konudaki toplam dakikası = 0?), kanal yeniliği |

**Model ve sıralama boru hattı:**

- **Etiketler:** §2'deki 0–4 kademesi (lambdarank). Yanında iki ikili model: P(gizle/dislike) ve P(erken terk).
- **Final skor:** `s = lambdarank + w₁·log P(öğrenme≥3) − w₂·P(gizle)`. Ağırlıklar elle ayarlanır, endüstrinin yaptığı gibi.
- **Yeniden sıralama sırası:** (a) görülmüş filtresi → (b) kanal azaltması 0,5/0,25 → (c) Steck kalibrasyonu (konu) → (d) MMR. Explore slotları ayrı bir bandit'ten gelir.
- **Başlangıç noktası:** `init_score` = bugünkü elle yazılmış skorun z-normu.

### 8.3 Tek kullanıcıyla değerlendirme

1. **Çevrimdışı:** Kayan pencereli zaman bölmesi, NDCG@12 (bir ekran) ve "öğrenme etiketi ≥3"e göre Recall@24. LR, GBDT ve bugünkü sistem karşılaştırılır.
2. **Yarı-çevrimiçi:** Her sayfada 2 rastgele slot loglanır. Birkaç haftada birikince yeni politikanın değeri IPS ile tahmin edilir.
3. **Çevrimiçi:** Yeni modelle eski model **team-draft interleaving** ile karıştırılır. Hangisinin kartları daha çok etiket ≥2 aldığı sayılır. Tek kullanıcıda bile birkaç yüz impression'da anlamlılık beklenir (yargı, doğrulanmadı).
4. **Sağlık metrikleri (dashboard):**
   - Sayfa başına tekil kanal sayısı ve konu entropisi
   - Aynı kartın 7 gün içinde tekrar oranı
   - Explore kabul oranı
   - Haftalık "öğrendim" ortalaması

### 8.4 Aşamalı plan

**1. hafta (öğrenme yok, kural ile log):**

- Yeni event şeması, en azından §8.1'deki ilk 6 satır.
- Görülmüş filtresi + impression discounting (×0,7^n).
- Kanal azaltması (0,5 / 0,25) ve sayfa başına en çok 2 kart.
- Sayfa başına 2 ε-rastgele slot, propensity loglanarak.
- İzleme sonunda seyrek "öğrendin mi?" sorusu.
- Konu profili kanal yerine konu etiketlerinden hesaplanır. Explore havuzu: az dokunulan konu × kalite ≥7 × beginner.

**1. ay (ilk öğrenen model):**

- Etiket boru hattı: kapsam, kova-quantile, 0–4 kademe.
- LR ve LightGBM lambdarank (`init_score`, monotone kısıtlar). Haftalık yeniden eğitim.
- TreeSHAP ile global önem grafiği ve kart başına "neden" satırı.
- MMR ve Steck kalibrasyonu.
- Explore için konu başına Thompson sampling.
- Team-draft interleaving altyapısı.

**Sonra:**

- P(gizle) ve P(erken terk) ayrı modelleri, değer formülü.
- DPP.
- Anket imputation modeli (Christakopoulou benzeri).
- ZPDES benzeri seviye ilerlemesi (beginner → advanced) ve "tekrar et" rafı (HLR fikri).
- KuaiRand üzerinde OPE yöntemlerinin sağlamasının yapılması.
- LLM persona ile smoke test.
- Çok kullanıcılı veri geldikçe iki-kule embedding retrieval (RecBole).

---

## Kaynaklar

**Endüstri**
- Covington, Adams, Sargin. *Deep Neural Networks for YouTube Recommendations.* RecSys 2016. https://research.google.com/pubs/archive/45530.pdf ✅
- Zhao ve ark. *Recommending What Video to Watch Next: A Multitask Ranking System.* RecSys 2019. https://doi.org/10.1145/3298689.3346997 ✅
- Goodrow. *On YouTube's recommendation system.* YouTube Blog, Eyl 2021. https://blog.youtube/inside-youtube/on-youtubes-recommendation-system/ ⚠️
- Liu ve ark. *Monolith: Real Time Recommendation System With Collisionless Embedding Table.* ORSUM@RecSys 2022, arXiv 2209.07663. https://arxiv.org/abs/2209.07663 ✅
- NYT "TikTok Algo 101" haberinin ikincil özeti: https://gizmodo.com/leaked-tiktok-doc-reveals-its-obvious-secret-to-an-addi-1848166901 ⚠️
- Twitter. *the-algorithm-ml, home/recap README* (ağırlıklar, Nis 2023). https://github.com/twitter/the-algorithm-ml/blob/main/projects/home/recap/README.md ✅
- xAI. *x-algorithm* (For You, 2026). https://github.com/xai-org/x-algorithm (README, `home-mixer/params/param.rs`, `vm-ranker/params.rs`) ✅
- Meta. *Instagram Explore AI system card.* https://transparency.meta.com/features/explaining-ranking/ig-explore/ ✅
- Cai ve ark. *Reinforcing User Retention in a Billion Scale Short Video Recommender System.* WWW 2023, arXiv 2302.01724. https://arxiv.org/abs/2302.01724 (yalnızca başlık doğrulandı)

**İzleme süresi**
- Zhan ve ark. *Deconfounding Duration Bias in Watch-time Prediction for Video Recommendation* (D2Q). KDD 2022, arXiv 2206.06003. https://arxiv.org/abs/2206.06003 ✅
- Zhao ve ark. *Uncovering User Interest from Biased and Noised Watch Time in Video Recommendation* (D2Co). RecSys 2023, arXiv 2308.08120. https://arxiv.org/abs/2308.08120 ✅
- Zhao ve ark. *Counteracting Duration Bias in Video Recommendation via Counterfactual Watch Time* (CWM). KDD 2024, arXiv 2406.07932. https://arxiv.org/abs/2406.07932 ✅
- Lin ve ark. *Tree based Progressive Regression Model for Watch-Time Prediction in Short-video Recommendation* (TPM). KDD 2023, arXiv 2306.03392. https://arxiv.org/abs/2306.03392 ✅
- Sun ve ark. *CREAD: A Classification-Restoration Framework with Error Adaptive Discretization for Watch Time Prediction.* AAAI 2024, arXiv 2401.07521. https://arxiv.org/abs/2401.07521 ✅
- Segment düzeyi skip ön baskıları: arXiv 2504.04237, 2504.03107 ❓ (okunmadı)

**Örtük geri bildirim ve yanlılık**
- Joachims, Swaminathan, Schnabel. *Unbiased Learning-to-Rank with Biased Feedback.* WSDM 2017, arXiv 1608.04468. https://arxiv.org/abs/1608.04468 ✅
- Agarwal ve ark. *Estimating Position Bias without Intrusive Interventions.* WSDM 2019. https://arxiv.org/abs/1812.05161 ⚠️ (okunmadı)
- Liang, Charlin, McInerney, Blei. *Modeling User Exposure in Recommendation.* WWW 2016, arXiv 1510.07025. https://arxiv.org/abs/1510.07025 ⚠️
- Wang, Feng, He, Nie, Chua. *Denoising Implicit Feedback for Recommendation.* WSDM 2021, arXiv 2006.04153. https://arxiv.org/abs/2006.04153 ⚠️
- Wang ve ark. *Learning from Negative User Feedback and Measuring Responsiveness for Sequential Recommenders.* RecSys 2023, arXiv 2308.12256. https://arxiv.org/abs/2308.12256 ✅
- Yi ve ark. *Beyond Clicks: Dwell Time for Personalization.* RecSys 2014. https://doi.org/10.1145/2645710.2645724 ⚠️
- Hu, Koren, Volinsky. *Collaborative Filtering for Implicit Feedback Datasets.* ICDM 2008. (bellekten, kontrol edilmedi)

**Ranking, yorumlama, değerlendirme**
- Burges. *From RankNet to LambdaRank to LambdaMART: An Overview.* MSR-TR-2010-82, 2010. https://www.microsoft.com/en-us/research/publication/from-ranknet-to-lambdarank-to-lambdamart-an-overview/
- LightGBM Parameters ve Dataset dokümanı. https://lightgbm.readthedocs.io/en/latest/Parameters.html ✅
- Lundberg ve ark. *From Local Explanations to Global Understanding with Explainable AI for Trees.* Nature MI 2020, arXiv 1905.04610. https://arxiv.org/abs/1905.04610 ✅
- Li, Chu, Langford, Wang. *Unbiased Offline Evaluation of Contextual-bandit-based News Article Recommendation Algorithms.* WSDM 2011, arXiv 1003.5956. https://arxiv.org/abs/1003.5956 ✅
- Saito ve ark. *Open Bandit Dataset and Pipeline.* arXiv 2008.07146. https://arxiv.org/abs/2008.07146 ✅ (başlık ve lisans)
- Chapelle, Joachims, Radlinski, Yue. *Large-Scale Validation and Analysis of Interleaved Search Evaluation.* TOIS 2012. https://doi.org/10.1145/2094072.2094078 ⚠️
- Parks ve ark. *Innovating Faster on Personalization Algorithms at Netflix Using Interleaving.* Netflix TechBlog 2017. https://netflixtechblog.com/interleaving-in-online-experiments-at-netflix-a04ee392ec55 ❓ (403)

**Çeşitlilik ve keşif**
- Lee, Lakshmanan, Tiwari, Shah. *Modeling Impression Discounting in Large-scale Recommender Systems.* KDD 2014. https://www.aminer.org/pub/5550453645ce0a409eb549ac ⚠️
- Carbonell, Goldstein. *The Use of MMR, Diversity-Based Reranking…* SIGIR 1998.
- Wilhelm ve ark. *Practical Diversified Recommendations on YouTube with Determinantal Point Processes.* CIKM 2018. https://doi.org/10.1145/3269206.3272018 ⚠️
- Chen, Zhang, Zhou. *Fast Greedy MAP Inference for DPP to Improve Recommendation Diversity.* NeurIPS 2018, arXiv 1709.05135. https://arxiv.org/abs/1709.05135
- Steck. *Calibrated Recommendations.* RecSys 2018. https://doi.org/10.1145/3240323.3240372 ⚠️
- Li, Chu, Langford, Schapire. *A Contextual-Bandit Approach to Personalized News Article Recommendation* (LinUCB). WWW 2010, arXiv 1003.0146.
- Chapelle, Li. *An Empirical Evaluation of Thompson Sampling.* NeurIPS 2011.
- McInerney ve ark. *Explore, Exploit, and Explain: Personalizing Explainable Recommendations with Bandits.* RecSys 2018. https://doi.org/10.1145/3240323.3240354 ⚠️

**Öğrenme ve fayda**
- Kleinberg, Mullainathan, Raghavan. *The Challenge of Understanding What Users Want: Inconsistent Preferences and Engagement Optimization.* EC 2022, arXiv 2202.11776. https://arxiv.org/abs/2202.11776 ✅
- Milli, Belli, Hardt. *From Optimizing Engagement to Measuring Value.* FAccT 2021, arXiv 2008.12623. https://arxiv.org/abs/2008.12623 ✅
- Stray ve ark. *What are you optimizing for? Aligning Recommender Systems with Human Values.* arXiv 2107.10939 (2021). https://arxiv.org/abs/2107.10939 ⚠️
- Stray ve ark. *Building Human Values into Recommender Systems: An Interdisciplinary Synthesis.* TORS, arXiv 2207.10192. https://arxiv.org/abs/2207.10192 ✅
- Christakopoulou ve ark. *Reward Shaping for User Satisfaction in a REINFORCE Recommender.* RL4RealLife@ICML 2021, arXiv 2209.15166. https://arxiv.org/abs/2209.15166 ⚠️
- Piech ve ark. *Deep Knowledge Tracing.* NeurIPS 2015, arXiv 1506.05908. https://arxiv.org/abs/1506.05908 (başlık doğrulandı)
- Settles, Meeder. *A Trainable Spaced Repetition Model for Language Learning.* ACL 2016. https://aclanthology.org/P16-1174/ ⚠️
- Clement, Roy, Oudeyer, Lopes. *Multi-Armed Bandits for Intelligent Tutoring Systems.* JEDM 2015, arXiv 1310.3174. https://arxiv.org/abs/1310.3174 ✅

**Simülatörler**
- Wang ve ark. *User Behavior Simulation with Large Language Model based Agents* (RecAgent). arXiv 2306.02552. https://arxiv.org/abs/2306.02552 ✅
- Zhang ve ark. *On Generative Agents in Recommendation* (Agent4Rec). SIGIR 2024, arXiv 2310.10108. https://arxiv.org/abs/2310.10108 ✅
- Ie ve ark. *RecSim: A Configurable Simulation Platform for Recommender Systems.* arXiv 1909.04847. https://arxiv.org/abs/1909.04847 ✅
- Ning ve ark. *User-LLM: Efficient LLM Contextualization with User Embeddings.* arXiv 2402.13598 (simülatör değil). https://arxiv.org/abs/2402.13598
- Zhu, Huang, Sang. *How Reliable is Your Simulator?…* arXiv 2403.16416. https://arxiv.org/abs/2403.16416 ⚠️

**Veri ve kod**
- KuaiRec (CIKM 2022, arXiv 2202.10842) https://kuairec.com ✅ · KuaiRand (CIKM 2022, arXiv 2208.08696) https://kuairand.com ✅
- MicroLens (arXiv 2309.15379) https://github.com/westlake-repl/MicroLens ✅ (lisans ❓)
- Tenrec (NeurIPS 2022 D&B, arXiv 2210.10629) https://github.com/yuangh-x/2022-NIPS-Tenrec ✅
- MIND https://msnews.github.io ✅
- LightGBM https://github.com/lightgbm-org/LightGBM · SHAP https://github.com/shap/shap · RecBole https://github.com/RUCAIBox/RecBole · TorchRec https://github.com/meta-pytorch/torchrec · OBP https://github.com/st-tech/zr-obp · RecSim https://github.com/google-research/recsim · Agent4Rec https://github.com/LehengTHU/Agent4Rec · YuLan-Rec https://github.com/RUC-GSAI/YuLan-Rec
