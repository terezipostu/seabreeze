# İndikatorun panelə qoşulması — yerində quraşdırma və qəbul sınağı

Bu təlimat post kompüterində bir dəfə yerinə yetirilir. Məqsəd: CAS CI-200A indikatorunun
göstərdiyi çəkinin paneldə eyni rəqəmlə oxunduğunu yoxlamaq, «Bağlantı yoxlanıldı» təsdiqini
vermək və ilk rəsmi qeydi yaratmaq. Təsdiq verilənədək panel yeni tərəzi qeydi yaratmır.

Sınağı Admin və ya Super Admin aparır; yanında Tərəzi operatoru olmalıdır.

## 1. Hazırlıq

| Nə | Tələb |
| --- | --- |
| Kompüter | İndikatorun kabeli qoşulan post kompüteri (COM1) |
| Brauzer | Google Chrome və ya Microsoft Edge (Firefox və Safari portu aça bilmir) |
| Kabel | İndikatorun RS-232 çıxışı → kompüterin COM1 portu |
| Port | COM1-i açıq saxlayan bütün başqa proqramlar bağlanmalıdır — port eyni anda yalnız bir proqramda açıla bilər |
| Hesab | Admin və ya Super Admin (parametrlər və təsdiq üçün), Tərəzi operatoru (gündəlik iş üçün) |

Panel ünvanı `https://` ilə açılmalıdır; adi `http://` ünvanında brauzer porta icazə vermir.

## 2. İndikatorun öz tənzimləməsi

İndikatorun SET menyusunda aşağıdakı funksiyalar yoxlanılır (CAS CI-200A təlimatı, RS-232 bölməsi):

| Funksiya | Dəyər | Mənası |
| --- | --- | --- |
| F29 | 1 | COM1 kompüterə qoşulur |
| F30 | 0 | 22 baytlıq format (sabitlik, brutto/netto və ölçü vahidi sətirdə var) |
| F31 | 1 | Fasiləsiz göndərmə |
| F28 | zavod dəyəri | Sürət — paneldəki «Sürət (bit/san)» ilə eyni olmalıdır (zavod: 9600) |
| F27 | zavod dəyəri | Bitlər və cütlük — paneldəki «Məlumat bitləri» və «Cütlük yoxlaması» ilə eyni olmalıdır (zavod: 8 bit, cütlük yoxdur) |

F27 və F28-in dəyər cədvəli indikatorun təlimatındadır. Dəyərlər zavod vəziyyətindədirsə,
paneldə heç nə dəyişmək lazım deyil: panelin ilkin parametrləri 9600 · 8 · 1 · cütlük yoxdur · fasiləsiz.

İndikator «sorğu ilə» rejimində işlədilirsə (F31 = 3), paneldə «Göndərmə rejimi: Sorğu ilə»
seçilir və «Cihaz nömrəsi» indikatorun F26 dəyərinə bərabər yazılır.

## 3. Portun seçilməsi

1. Paneli Chrome və ya Edge ilə açın, daxil olun, «Tərəzi» şöbəsini seçin.
2. Menyuda «İdarəetmə» → «İndikator bağlantısı» ekranını açın.
3. «Port» bölməsində «Portu seç» düyməsini basın. Brauzerin pəncərəsində indikatorun
   qoşulduğu portu (adətən COM1) seçib «Qoşul» basın.
4. Seçim brauzerdə yadda qalır: sonrakı girişlərdə panel portu özü açır.

Portu operator özü də seçə bilər. Kompüter və ya brauzer dəyişərsə, port yenidən seçilir.

Ekranda yazılanlar:

| Yazı | Nə etməli |
| --- | --- |
| «Port açıqdır və oxunur.» | Hər şey qaydasındadır |
| «Port açılmadı…» | Portu tutan başqa proqramı bağlayın, kabeli yoxlayın, «Yenidən qoşul» basın |
| «Əlaqə kəsilib…» | Kabeli və indikatorun işlək olduğunu yoxlayın, «Yenidən qoşul» basın |
| «Bu brauzer ardıcıl portu aça bilmir…» | Paneli Chrome və ya Edge ilə açın |

## 4. Sətirlərin yoxlanılması

«İndikatordan gələn sətirlər» cədvəli indikatorun göndərdiyi hər sətri göstərir: mətn, baytlar və panelin
onu necə oxuduğu. Tərəzi boş olanda və üzərində yük olanda cədvələ baxın.

| Cədvəldə görünən | Səbəb | Nə etməli |
| --- | --- | --- |
| «… kq · Sabit» | Sətir düzgün oxunur | Növbəti addıma keçin |
| «… kq · Sabit deyil» | Yük hələ dayanmayıb | Gözləyin; maşın dayananda «Sabit» olmalıdır |
| «Netto rejimi» | İndikatorda tara qurulub | İndikatorda taranı ləğv edin |
| «Saxlanmış göstərici» | İndikatorda HOLD aktivdir | HOLD-u söndürün |
| «Qısa format» | F30 = 1 qurulub | İndikatorda F30 = 0 edin |
| «Sətir tanınmır» | Sürət, bitlər və ya cütlük uyğun deyil, yaxud format fərqlidir | F27 və F28-i «Port parametrləri» ilə tutuşdurun |
| «Port xətası: …» | Sürət və ya cütlük uyğun deyil, yaxud kabel tərpənib. Xətadan əvvəl gələn çəki ekrandan dərhal silinir; indikatordan iki yeni eyni sətir gələnə qədər çəki götürülmür | Eyni; kabelin yuvada möhkəm oturduğunu yoxlayın |
| Cədvəl boşdur («Hələ sətir gəlməyib») | İndikator göndərmir | F29 = 1, F31 = 1 olduğunu və kabeli yoxlayın |

Parametrləri düzəltdikdən sonra da «Sətir tanınmır» qalırsa, «Kopyala» düyməsini basın və
kopyalanan sətirləri olduğu kimi göndərin — təhlil qaydası həmin sətirlərə görə tamamlanacaq.
Tanınmayan sətir heç vaxt çəki kimi qəbul edilmir.

## 5. «Bağlantı yoxlanıldı» təsdiqi

1. Tərəzinin üzərində yük olsun (boş tərəzidə göstərici sıfırdır və təsdiq üçün qəbul edilmir).
2. «İndikatorun göstəricisi» bölməsindəki rəqəmi indikatorun öz ekranı ilə tutuşdurun.
3. Rəqəmlər eynidirsə, «Bağlantı yoxlanıldı» düyməsini basın. Panel həmin an oxuduğu çəkini
   göstərib soruşacaq; indikatorda da eyni rəqəm varsa, «Təsdiqlə» basın.
4. Bölmədə «Bağlantı yoxlanılıb», təsdiqi verən şəxs, vaxt və həmin andakı göstərici yazılır.

Port parametrlərindən biri dəyişdirilərsə, təsdiq ləğv olunur və bu bölmə yenidən yerinə yetirilir.

## 6. Qəbul sınağı (real avtomobillə)

Hər sətirdə indikatorun ekranındakı rəqəm və paneldəki rəqəm yazılır; onlar eyni olmalıdır.

| № | Addım | İndikator (kq) | Panel (kq) | Nəticə |
| --- | --- | --- | --- | --- |
| 1 | Maşın tərəziyə çıxır. «Yeni qeyd» → «Tərəzi çəkisi». Forma doldurulur, uyğun çəki («Brutto» və ya «Tara») üçün «Tərəzidən oxu» basılır | | | |
| 2 | Eyni çəki «Yenidən oxu» ilə ikinci dəfə oxunur (təkrar oxunuş) | | | |
| 3 | «Yadda saxla və çap et». Qəbzdə qəbz nömrəsi və oxunan çəki yoxlanılır | | | |
| 4 | Qeydin kartında «Oxunuşlar»: hər iki oxunuş ayrıca görünür, birincisi «İlkin», sonuncusu «Yekun» işarəlidir | — | — | |
| 5 | Maşın yükləndikdən / boşaldıqdan sonra tərəziyə qayıdır. «Ərazidəki maşınlar» → «Çıxışı qeyd et». Çatışmayan çəki «Tərəzidən oxu» ilə oxunur | | | |
| 6 | Çıxış qeyd edilir. Kartda Netto = Brutto − Tara (yekun işarəli oxunuşlar üzrə) | — | | |
| 7 | Qəbz «Təkrar çap» ilə yenidən çap olunur: nömrə və çəkilər eynidir; kartdakı «Çap tarixçəsi»ndə iki sətir var | — | — | |
| 8 | «Qeydlər»də qəbz nömrəsi ilə axtarış: bir qeyd tapılır | — | — | |
| 9 | Panelin göstəricilərində həmin səfər üzrə bir reys və eyni tonnaj qalır | — | — | |

Əlavə yoxlamalar (hər biri çəkinin qəbul **edilməməsi** ilə nəticələnməlidir və səbəb yazılmalıdır):

| Vəziyyət | Gözlənilən yazı |
| --- | --- |
| Maşın tərəzidə hərəkət edərkən «Tərəzidən oxu» | «Çəki sabit deyil…» |
| Tərəzi boş ikən «Tərəzidən oxu» | «Tərəzidə yük yoxdur…» |
| Kabel çıxarılıb | «İndikatorla əlaqə kəsilib…»; kabel taxılandan sonra panel portu özü açır və ya «Yenidən qoşul» basılır |

## 7. Oflayn iş sınağı (internet kəsiləndə)

Bu sınaq yalnız dərc olunmuş panel ünvanında aparılır. Əvvəlcə 3–5-ci bölmələr yerinə yetirilməlidir:
port seçilməli və bağlantı təsdiqlənməlidir. Port seçildikdən sonra paneli bağlantı olan vaxtda bir dəfə
açıb «Yeni qeyd» ekranına baxmaq kifayətdir — panel öz fayllarını, forma siyahılarını və qəbz
nömrələrini kompüterdə saxlayır.

| № | Addım | Gözlənilən nəticə |
| --- | --- | --- |
| 1 | Tərəzi operatoru hesabı ilə daxil olun. Kompüterin internetini kəsin (kabeli çıxarın və ya Wi-Fi-ı söndürün) | Başlığın altında sarı zolaq: «Oflayn rejim: serverlə bağlantı yoxdur…» |
| 2 | Brauzerdə səhifəni yeniləyin (F5) | Panel yenidən açılır, hesab daxil olmuş qalır, zolaq yerindədir |
| 3 | Maşın tərəziyə çıxır. «Yeni qeyd» → «Tərəzi çəkisi», çəki «Tərəzidən oxu» ilə oxunur, «Yadda saxla və çap et» | «Qeyd bu kompüterdə saxlanıldı · Qəbz № …». Qəbz ekranı açılır; nömrəni yazın: ______ |
| 4 | «Çap et» | Qəbz çap olunur; «Çap tarixçəsi»ndə bir sətir |
| 5 | «Ərazidəki maşınlar» | Maşın siyahıdadır, yanında «göndərilməyib» yazılıb |
| 6 | Maşın qayıdır. Həmin sətirdə «Çıxışı qeyd et», çatışmayan çəki oxunur, çıxış qeyd edilir | «Çıxış bu kompüterdə saxlanıldı» |
| 7 | «Gözləyən qeydlər» | Bir sətir: qəbz nömrəsi, maşın, «Yeni qeyd · Qəbz çapı · Çıxış», vəziyyət «Göndərilməyi gözləyir»; zolaqda «Gözləyən: 1» |
| 8 | «Qeydlər» ekranını açın | «Bu ekran oflayn rejimdə açılmır» — oflayn rejimdə yalnız tərəzi işi görülür |
| 9 | İnterneti qaytarın və gözləyin (bir dəqiqəyə qədər) və ya zolaqdakı «İndi göndər» düyməsini basın | Zolaq yox olur, «Gözləyən qeydlər» boşalır |
| 10 | «Qeydlər»də 3-cü addımda yazdığınız qəbz nömrəsi ilə axtarış | **Bir** qeyd tapılır: eyni qəbz nömrəsi, eyni çəkilər, giriş və çıxış vaxtları oflayn yazılan vaxtlardır; kartda «Oflayn yazılıb · Serverə çatıb: …» |
| 11 | Həmin qeydin qəbzində «Təkrar çap» | Vərəq birinci çapla eynidir (nömrə və məlumatlar); «Çap tarixçəsi»ndə iki sətir |
| 12 | Panelin göstəricilərində həmin səfər | Bir reys və eyni tonnaj |

Bilmək lazımdır:

- Bağlantı olmadıqda hesaba daxil olmaq və hesabdan çıxmaq mümkün deyil. Növbə dəyişəndə göndərilməmiş
  qeyd qalıbsa, panel xəbərdarlıq edir: həmin qeydlər yalnız onları yazan operator bu kompüterdə
  yenidən daxil olanda göndərilir.
- Sənəd qeydləri (qaimə, akt və s.) oflayn rejimdə yazılmır.
- Server qeydi qəbul edə bilmədikdə (məsələn, maşının çıxışını həmin vaxt Admin özü qeyd edib) qeyd
  itmir və heç nəyin üzərinə yazılmır: «Yoxlama gözləyir» vəziyyətinə düşür. Admin onu «Yoxlama
  gözləyənlər» ekranında səbəbi ilə birlikdə görür və ya «Qəbul et», ya da səbəb yazaraq «Bağla» seçir;
  operator qərarı «Gözləyən qeydlər» ekranında görür.
- Oflayn yazılan qeydlər brauzerin yaddaşında saxlanılır. Göndərilməmiş qeyd olduğu müddətdə brauzerin
  məlumatlarını («sayt məlumatları», «tarixçə») təmizləməyin və paneli gizli pəncərədə işlətməyin.

## 8. Forma sınağı

| № | Addım | Gözlənilən nəticə |
| --- | --- | --- |
| 1 | «Sürücü» sahəsinə klaviatura ilə «əli ismayılov» yazın | Sahədə «Əli İsmayılov» görünür; qeydin kartında da belədir |
| 2 | «NV markası» sahəsinin sağ kənarındakı oxu basıb siyahıdan marka seçin, qeydi yadda saxlayın | Seçilən marka sahəyə yazılır və qeydin kartında eyni oxunur |
| 3 | Yeni qeyddə siyahıda olmayan markanı əl ilə yazın, qeydi yadda saxlayın | Yazılan marka qeydin kartında olduğu kimi oxunur |

## 9. Problem olanda nə göndərilməli

- «İndikatordan gələn sətirlər» cədvəlindən «Kopyala» ilə götürülmüş sətirlər;
- «Port» bölməsindəki yazı (xüsusən «Brauzerin cavabı: …» sətri);
- indikatorun F27, F28, F29, F30, F31 dəyərləri;
- indikatorun ekranındakı rəqəm və paneldəki rəqəm (fərq varsa);
- oflayn işlə bağlı problemdə: «Gözləyən qeydlər» ekranının şəkli və sarı zolaqdakı yazı.
