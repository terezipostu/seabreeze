# Azərbaycan və rus dilləri

Paneldə iki dil var: **AZ — Azərbaycan dili**, **RU — Русский язык**. İngilis dili istifadəçinin qərarı ilə əlavə edilməyib.

## Necə dəyişilir?

- Giriş səhifəsinin və şöbə seçimi pəncərəsinin yuxarısında **AZ / RU** seçin.
- Şöbənin içində öz adınıza basıb istifadəçi menyusundan dili seçin. Telefonda əvvəl menyunu açın.
- Seçim dərhal bütün ekrana tətbiq olunur. Yenidən giriş tələb edilmir.
- Daxil olduqdan sonra seçim hesabda saxlanılır; həmin hesab başqa cihazda da bu dildə açılır.
- Daxil olmamışdan əvvəl son dil həmin brauzerdə yadda qalır. Giriş səhifəsində dili qəsdən dəyişib beş dəqiqə ərzində daxil olduqda həmin seçim hesabın əvvəlki dilini əvəz edir. Əks halda hesabda saxlanmış dil götürülür.
- İnternet yoxdursa, hesabın yeni dil seçimi həmin brauzerdə saxlanır və əlaqə bərpa ediləndə həmin hesaba göndərilir. Başqa hesaba tətbiq edilmir.

**Vacib:** dil dəyişəndə cari ekran yenidən açılır. Saxlanmamış forma məlumatları itə bilər. Doldurduğunuz formanı əvvəl saxlayın və ya dil seçimini formaya başlamazdan əvvəl edin. Artıq saxlanmış və oflayn növbəyə göndərilmiş qeydlər silinmir.

## Nə dəyişir?

Bütün şöbələrin menyuları, başlıqları, düymələri, növ və status adları, süzgəcləri, boş vəziyyət yazıları, təsdiq və xəta mesajları; giriş, şöbə seçimi, gündəlik icmal, TV ekranı və təkmilləşdirmə bildirişləri.

Tarix və saat hər iki dildə eyni rəqəmli formatda və Bakı vaxtı ilə göstərilir. Ay və həftə gününün sözlə yazılmış adı seçilmiş dildədir.

## Nə dəyişmir?

- Şirkət, layihə, mal, sürücü və podratçı adları, maşın nömrələri, istifadəçinin yazdığı qeydlər və mənbə fayldakı məlumatlar.
- Çap olunan qəbz və Excel ixracları — Azərbaycan dilindədir.
- WhatsApp botunun mesajları — Azərbaycan dilindədir.
- Fəaliyyət jurnalında və qeyd tarixçəsində saxlanmış mətnlər — yazıldığı Azərbaycan dilində qalır.
- İcazələr, hesablama qaydaları, saylar və çəki göstəriciləri.

Adların razılaşdırılması üçün [rəsmi adlar siyahısı](resmi-adlar.md) var.

## Yoxlama qaydası

Avtomatik yoxlamalar iki lüğətin açarlarını, dəyişənlərini, say formalarını, boş tərcümələri və qadağan edilmiş ifadələri yoxlayır. Server yoxlamaları dilin hesabda saxlanmasını, sorğunun dili ilə cavab verilməsini, server adlarının tərcüməsini, Excel və jurnalın Azərbaycan dilində qalmasını yoxlayır. Köhnə texniki enum açarları məlumat uyğunluğu üçün dəyişdirilməyib; ekrana yalnız rəsmi ad çıxır.

Bu dəyişiklik öz-özünə dərc edilmir və istehsal məlumatlarını dəyişmir.

## Qəbul yoxlaması — 21.11.2026

- Bütün layihə üzrə **604 avtomatik sınaq keçdi**: serverdə 454, paneldə 133, indikator kitabxanasında 17. Tip yoxlaması da keçdi.
- Müvəqqəti Super Admin və Anbar müdiri hesabları ilə real giriş formasından daxil olundu. Girişdən əvvəl RU seçimi, səhv şifrə mesajı, hesabda dilin saxlanması, səhifəni yenidən açmaq və ayrıca brauzerdə həmin hesabın dilinin götürülməsi yoxlanıldı.
- AZ → RU → AZ keçidi dərhal işləyir. Masaüstündə **1440×900**, telefonda **390×844** ölçülərində şöbə seçimi, Tərəzi qeydləri, istifadəçi menyusu, gündəlik icmal, hesabatlar və Mərkəzi Anbar yoxlanıldı. Səhifə səviyyəsində üfüqi daşma tapılmadı; geniş cədvəl və tablar öz sahəsində sürüşdürülür.
- TV ekranı **1920×1080** ölçüsündə rus dilində yoxlanıldı.
- Genişləndirilmiş qeyd süzgəcləri masaüstündə yoxlanıldı; telefonda həmin əlavə panel ayrıca açılmadı. TV-nin bu brauzer yoxlaması yalnız RU variantını əhatə etdi. Daşınma və Nəqliyyatın bütün daxili səhifələrinin ayrıca brauzer sınağı aparılmadı.
- İki müvəqqəti hesab və onların yaratdığı sessiya/jurnal sətirləri silindi. Yoxlama bazasında əvvəlki vəziyyət bərpa edildi; real iş qeydi yaradılmadı. İstehsal bazasına toxunulmadı və heç nə dərc edilmədi.
