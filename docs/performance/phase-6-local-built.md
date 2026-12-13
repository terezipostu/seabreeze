# SeaBreeze lokal paneli

Layihənin əsas qovluğunda `pnpm local:start` işlədin. `pnpm local:built` da eyni rejimi açır. Terminalda `stop` yazıb Enter basanda server aktiv sorğuları tamamlayır. Kod üzərində işləyəndə avtomatik yenilənmə üçün `pnpm local:dev` saxlanılıb.

İlk açılışda API və panel ayrıca yığılır. Sonrakı açılışlarda mənbə fayllarının, ortaq kitabxanaların, konfiqurasiyanın və yığılmış faylların məzmunu yoxlanır. Yalnız dəyişmiş və ya natamam hissə yenidən yığılır. Versiya dəyişəndə serveri yenidən başladın.

Panelin ünvanı və giriş qaydaları dəyişmir. API serveri lokal mühitdə işləyir. Hazır panel yalnız öz yığılmış fayllarını göstərir. Brauzer versiya kodu olan statik faylları saxlayır. HTML hər açılışda yenidən alınır. API cavablarına serverin öz keş qaydaları tətbiq olunur. Lokal rejim yeni service worker quraşdırmır. Yayımlanan versiyanın oflayn rejimi, gözləyən əməliyyatlar və giriş məlumatları qorunur.

Lokal serveri yalnız etibarlı daxili şəbəkədə işlədin. Şəbəkə ünvanları fərqli ola biləcəyi üçün operator kompüterlərində bir dəfə giriş və cihaz təsdiqini yoxlayın.
