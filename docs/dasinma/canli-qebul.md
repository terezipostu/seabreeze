# Daşınma: boşaltma məlumatının canlı qəbul sınağı

Bu siyahı texniki tapşırığın (v2.6) 11.4-cü bəndindəki üç addımı ardıcıl yerinə yetirmək üçündür.
Sınaq bir dəfə, iki məxfi parametr əlavə ediləndən sonra aparılır. Üç addımın hamısı keçməyincə
Daşınmanın «Panel», «Çeklər», «Növbələr» ekranları və hesabatları **işlək sayılmır**.

Sınaqda mənbəyə yalnız oxuma (GET) sorğuları gedir; mənbədə heç nə dəyişmir.

## Dəyişməz qaydalar

- Açar yalnız `DASINMA_API_KEY` məxfi parametrində saxlanılır. Onu söhbətə, sənədə, koda, ekran
  görüntüsünə və ya əmrin mətninə yazmayın — aşağıdakı əmrlər açarı parametrdən özləri götürür.
- Ünvan `https://` ilə başlamalı və sertifikatı doğrulanmalıdır. Sertifikat yoxlamasını söndürən
  heç bir açar (`-k`, `--insecure`, `NODE_TLS_REJECT_UNAUTHORIZED=0`) istifadə olunmur; adi `http://`
  ünvanına açar göndərilmir.
- Mənbənin portalına giriş üçün istifadəçi adı və parol bu sınaqda lazım deyil və heç yerə yazılmır.

## 0. Hazırlıq

| Nə | Tələb |
| --- | --- |
| `DASINMA_API_KEY` | Mənbənin verdiyi API açarı. Tools › Secrets bölməsinə əlavə olunur |
| `DASINMA_API_BASE_URL` | Xidmətin kök ünvanı, məsələn `https://ad.nümunə.az` — sonunda `/api/v1` **yazılmır** |
| Sertifikat | Ünvandakı ad sertifikatdakı adla eyni olmalıdır |
| Server | Parametrlər əlavə ediləndən sonra «API Server» yenidən başladılır |

18.11.2026-da müşahidə olunanlar: `https://161.97.82.97` ünvanında sertifikatın adı uyğun gəlmədi;
mənbənin öz sxemi isə `http://161.97.82.97/` ünvanını göstərir. Bu iki ünvanın heç biri ilə sınaq
aparıla bilməz — mənbə tərəfi sertifikatı doğrulanan ünvan (adətən domen adı) verməlidir.

Aşağıdakı əmrlər layihənin «Shell» pəncərəsində yazılır. Əvvəlcə ünvanın qəbul edildiyini yoxlayın
(ünvanın özü ekrana çıxmır):

```bash
case "$DASINMA_API_BASE_URL" in https://*) echo "ünvan: https — yaxşı";; "") echo "ünvan: YOXDUR";; *) echo "ünvan: https DEYİL — dayanın";; esac
[ -n "$DASINMA_API_KEY" ] && echo "açar: var" || echo "açar: YOXDUR"
```

## Addım 1 — açarlı oxunuşun təsdiqi (ölçü vahidləri)

```bash
curl -sS --proto '=https' --max-redirs 0 -o /tmp/qebul-units.json -w 'HTTP %{http_code}\n' \
  -H "X-Api-Key: $DASINMA_API_KEY" "${DASINMA_API_BASE_URL%/}/api/v1/units"
node -e 'const a=JSON.parse(require("fs").readFileSync("/tmp/qebul-units.json","utf8"));console.log(Array.isArray(a)?`siyahı: ${a.length} sətir; sahələr: ${Object.keys(a[0]??{}).join(", ")}`:"SİYAHI DEYİL")'
```

Keçdi sayılır, əgər **ikisi birlikdə** doğrudur:

- [ ] cavab `HTTP 200`-dür;
- [ ] ikinci sətir `siyahı: N sətir; sahələr: id, name, status` yazır (N mənbədəki ölçü vahidlərinin sayıdır).

Nəzarət üçün açarsız sorğu (`-H …` hissəsi olmadan) `HTTP 401` qaytarmalıdır.

| Nəticə | Mənası | Nə etməli |
| --- | --- | --- |
| `HTTP 401` / `403` | Açar qəbul edilmədi | Açarı mənbə tərəfi ilə yoxlayın |
| `curl: (60)` və ya sertifikat xətası | Ünvanın sertifikatı doğrulanmır | Mənbədən sertifikatı doğrulanan ünvan istəyin; yoxlamanı söndürməyin |
| `HTTP 301` / `302` / `307` | Ünvan başqa yerə yönləndirir | Son `https://` ünvanını parametrə yazın (açar yönləndirmənin ardınca göndərilmir) |
| `curl: (1)` (protokol) | Ünvan `https://` deyil | Ünvanı düzəldin |
| «SİYAHI DEYİL» | Cavab gözlənilən formada deyil | Sınağı dayandırın, cavabın formasını mənbə tərəfi ilə aydınlaşdırın |

## Addım 2 — növbələrin səhifələnməsi

```bash
curl -sS --proto '=https' --max-redirs 0 -o /tmp/qebul-shifts.json -w 'HTTP %{http_code}\n' \
  -H "X-Api-Key: $DASINMA_API_KEY" "${DASINMA_API_BASE_URL%/}/api/v1/shifts?page=1&pageSize=1"
node -e 'const b=JSON.parse(require("fs").readFileSync("/tmp/qebul-shifts.json","utf8"));const r=(b.rows??[])[0];console.log({total:b.total,page:b.page,pageSize:b.pageSize,rows:Array.isArray(b.rows)?b.rows.length:"YOXDUR"});if(r)console.log({id:r.id,number:r.number,receiptCount:r.receiptCount,totals:r.totals})'
```

- [ ] cavabda `total`, `page`, `pageSize` və `rows` var; `page` = 1, `pageSize` = 1, `rows` 1 sətirdir (məlumat varsa);
- [ ] göstərilən növbə mənbənin portalındakı eyni növbə ilə tutuşduruldu: nömrə, çek sayı və hər ölçü vahidi üzrə miqdar eynidir;
- [ ] `total` 1-dən böyükdürsə, eyni əmr `page=2` ilə **başqa** `id` qaytarır;
- [ ] paneldə «Daşınma» → «Növbələr» ekranında həmin növbənin «Növbə №», «Boşaltma sayı» və «Miqdar» sütunları mənbə ilə eynidir.

Panel növbələri 100-lük səhifələrlə oxuyur. Mənbədə 100-dən çox növbə varsa, serverin texniki
jurnalındakı son `hauling read finished` sətrində `resources.shifts.requests` 2 və ya daha çox,
`resources.shifts.ok` isə `true` olmalıdır (jurnal haqqında — aşağıda).

## Addım 3 — bir çekin tutuşdurulması və təkrar oxunuş

1. Mənbədən bir mövcud çek seçin və beş sahəsini yazın:

   ```bash
   curl -sS --proto '=https' --max-redirs 0 -o /tmp/qebul-receipts.json -w 'HTTP %{http_code}\n' \
     -H "X-Api-Key: $DASINMA_API_KEY" "${DASINMA_API_BASE_URL%/}/api/v1/receipts"
   node -e 'const a=JSON.parse(require("fs").readFileSync("/tmp/qebul-receipts.json","utf8"));const r=a[a.length-1];console.log(`cəmi ${a.length} çek`);console.log({id:r.id,receiptNumber:r.receiptNumber,unloadedAt:r.unloadedAt,quantity:r.quantity,unit:r.unit})'
   ```

2. Paneldə «Daşınma» → «Çeklər» ekranında dövrü həmin çekin boşaltma gününə qoyun, axtarışa çekin
   nömrəsini yazın və tutuşdurun:

   - [ ] «Çek №» = `receiptNumber`;
   - [ ] «Tarix» = `unloadedAt` (Bakı vaxtı ilə; yaranma vaxtı `createdAt` deyil);
   - [ ] «Miqdar» = `quantity`, yanındakı vahid = `unit`;
   - [ ] mənbədəki `id` panelin bazasındakı `hauling_receipts.ext_id` ilə eynidir.

3. Bağlanmış bir gün seçin (məsələn dünən) və «Çeklər» ekranındakı yekun sətrini yazın:
   «Cəmi N çek · X m³ · Y ton». «Ümumi baxış»da eyni gün üçün «Boşaltma (səfər)» rəqəmini də yazın.

4. Oxunuşu təkrarlayın: bir dəqiqədən sonra «Daşınma» şöbəsini yenidən açın (şöbə açılanda, son
   cəhddən ən azı bir dəqiqə keçibsə, oxunuş arxa planda başlayır) və ya beş dəqiqə gözləyin.

5. Eyni gün üçün rəqəmləri yenidən yoxlayın:

   - [ ] çeklərin sayı dəyişməyib;
   - [ ] reys sayı dəyişməyib;
   - [ ] hər ölçü vahidi üzrə cəm dəyişməyib (vahidlər heç vaxt bir-biri ilə toplanmır);
   - [ ] seçilmiş çekin nömrəsi eynidir.

6. Mümkündürsə, mənbədə bir çeki təkrar çap edin və oxunuşu bir də təkrarlayın:

   - [ ] həmin çekin «Çap sayı» artıb;
   - [ ] çeklərin və reyslərin sayı artmayıb.

## Serverin texniki jurnalı

Hər oxunuş serverin jurnalına bir sətir yazır: `hauling read finished` (uğurlu) və ya
`hauling read failed`. Sətirdə yeddi resursun hər biri üçün `ok`, `requests`, `rows`, `rejected`,
`missing`, `error` və son uğurlu oxunuşun vaxtı (`lastSuccessAt`) var. Açar və ünvan jurnala düşmür.
İş mühitində jurnal «API Server» pəncərəsində, dərc olunmuş paneldə isə yerləşdirmə jurnalında görünür.
Eyni məlumat bazanın `hauling_sync_runs` cədvəlində də saxlanılır.

Panelin ekranlarında vaxt və texniki təfərrüat göstərilmir — yalnız qısa bildiriş:
«Boşaltma məlumatının alınması qurulmayıb», «Boşaltma məlumatı hələ alınmayıb» və ya
«Boşaltma məlumatı yenilənə bilmir».

| `error` kodu | Mənası |
| --- | --- |
| `bad_address` | Ünvan oxuna bilmir və ya içində istifadəçi adı / parol var |
| `not_https` | Ünvan `https://` deyil — sorğu göndərilmədi |
| `tls_check_disabled` | Serverdə sertifikat yoxlaması söndürülüb — sorğu göndərilmədi |
| `certificate` | Sertifikat doğrulanmadı |
| `unreachable` | Ünvana qoşulmaq olmadı |
| `timeout`, `deadline` | Cavab vaxtında gəlmədi |
| `redirect` | Ünvan yönləndirdi (yönləndirmənin ardınca gedilmir) |
| `unauthorized` | Açar qəbul edilmədi (401 / 403) |
| `http_error` | Başqa HTTP xətası (kodun yanında nömrəsi) |
| `not_json`, `bad_shape` | Cavab gözlənilən formada deyil |
| `rows_rejected` | Sətirlərin bir hissəsi tanınmadı (id, vaxt və ya miqdar yoxdur) |
| `empty_answer` | Əvvəl dolu olan siyahı boş gəldi — köhnə məlumat saxlanıldı |
| `incomplete_pages`, `too_many_pages` | Növbələrin səhifələri sona qədər oxunmadı |
| `reset_during_read` | Oxunuş zamanı baza sıfırlandı |

Uğursuz və ya yarımçıq oxunuş mövcud məlumatı silmir və boş siyahı ilə əvəz etmir. Mənbənin artıq
göstərmədiyi sətir silinmir — «Mənbədə görünmür» nişanı ilə qalır.

## Qəbulun nəticəsi

| | Tarix | Kim apardı | Nəticə | Qeyd |
| --- | --- | --- | --- | --- |
| Addım 1 | 23.11.2026 | Agent | Keçdi | 2 ölçü vahidi: HTTP 200 açarla, 401 açarsız |
| Addım 2 | 23.11.2026 | Agent | Qismən | API: total 48, səhifə 2 başqa id. Panel ekranı portalla gözlə tutuşdurulmayıb |
| Addım 3 | 23.11.2026 | Agent | Qismən | Bazada çek 12065 = mənbə 12065; çek 12120 nömrə, Bakı vaxtı, miqdar eynidir; təkrar oxunuşda dublikat yoxdur. Portalda çap təkrarı və panel ekranı yoxlanılmayıb |

Üç addım keçəndən sonra:

1. Sınaq üçün yaradılan `/tmp/qebul-*.json` fayllarını silin: `rm -f /tmp/qebul-*.json`.
2. Dərc olunmuş paneldə də eyni iki parametrin olduğunu yoxlayın və paneli yenidən dərc edin.
3. Daşınmanın canlı monitorinqi və hesabatları işlək kimi qeyd olunur; bundan sonra tarixi Excel
   ilə tutuşdurma (`docs/kechid/tarixi-excel.md`) mərhələsinə keçilir.
