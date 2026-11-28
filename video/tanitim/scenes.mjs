// Scene list of the SeaBreeze Construction promo film — the single source of
// truth for narration (vo), subtitles (sub), on-screen captions, camera moves,
// highlights and cursor paths. timeline.mjs turns it into timeline.json once the
// voice-over clips exist; SCRIPT.md is generated from it as well.
//
// Conventions
//  - vo  : text handed to the narrator (numbers spelled out for pronunciation)
//  - sub : subtitle text (digits, ≤ 2 lines); defaults to vo
//  - time references inside a scene: seconds, or 'cN' = start of cue N,
//    'cN+1.2', 'eN' = end of cue N, 'end', 'end-1.5'
//  - crop boxes refer to data-testid rectangles saved next to each shot
//  - every number below is read from the panel on 02.11.2026 (dev database =
//    the same files loaded into the published app); see SOURCES in README

export const FILM = {
  title: "SeaBreeze Construction — idarəetmə paneli",
  captureDate: "02.11.2026",
  fps: 60,
  width: 1920,
  height: 1080,
  subtitles: false, // burned-in subtitles off (user request 02.11.2026); the SRT is still produced
};

const PERIOD_SCALE = "Tərəzi: Oktyabr 2026 (arxiv Yan–Okt 2026) · çəkiliş 02.11.2026";
const PERIOD_HAUL = "Daşınma: podratçı hesabatları, hər fayl öz dövrü ilə · çəkiliş 02.11.2026";
const DEMO = "Nümunə məlumat (demo) — real məlumat deyil";

export const SCENES = [
  // ───────────────────────────────── A. Kinematik giriş (15–20 s)
  {
    id: "A1", section: "A", type: "logo", minDur: 6.5, lead: 2.2, tail: 1.2,
    cues: [
      { vo: "SeaBreeze Construction.", sub: "SeaBreeze Construction" },
      { vo: "Dolğu, Daşınma və Tərəzi Nəzarəti Departamentinin idarəetmə paneli.", sub: "Dolğu, Daşınma və Tərəzi Nəzarəti Departamentinin idarəetmə paneli" },
    ],
  },
  {
    id: "A2", section: "A", type: "words", minDur: 7.5, lead: 0.8, tail: 1.6,
    words: ["Daşınma", "Tərəzi", "Nəqliyyat"],
    cues: [
      { vo: "Üç şöbə — Daşınma, Tərəzi və Nəqliyyat — bir sistemdə, bir girişlə.", sub: "Üç şöbə — Daşınma, Tərəzi və Nəqliyyat —\nbir sistemdə, bir girişlə" },
      { vo: "Gündəlik əməliyyatların aydın görünməsi və rəhbərliyin ümumi vəziyyəti qiymətləndirməsi üçün.", sub: "Gündəlik əməliyyatların aydın görünməsi\nvə rəhbərliyin ümumi vəziyyəti qiymətləndirməsi üçün" },
    ],
  },

  // ───────────────────────────────── B. Sistemə ümumi baxış (30–40 s)
  {
    id: "B1", section: "B", type: "screen", shot: "login", caption: "Sistemə giriş", transition: "fade",
    cam: [{ at: 0, crop: "full" }, { at: "c1", crop: { box: ["input-username", "button-login"], pad: 120, minW: 900 } }],
    cursor: [{ at: "c1+0.8", box: "input-username" }, { at: "e1", box: "button-login" }],
    cues: [
      { vo: "Sistemə giriş fərdi istifadəçi adı və şifrə ilə edilir.", sub: "Sistemə giriş fərdi istifadəçi adı və şifrə ilə edilir" },
      { vo: "Hər istifadəçinin rolu var — operator, admin, rəhbər, audit — və hər rol yalnız ona aid ekranları görür.", sub: "Hər istifadəçinin rolu var — operator, admin, rəhbər, audit —\nvə hər rol yalnız ona aid ekranları görür" },
    ],
  },
  {
    id: "B2", section: "B", type: "screen", shot: "picker", caption: "Şöbə seçimi", transition: "fade",
    cam: [{ at: 0, crop: { box: ["tile-dept-hauling", "tile-dept-transport"], pad: 230, minW: 1000 } }, { at: "end", drift: true, crop: { box: ["tile-dept-hauling", "tile-dept-transport"], pad: 200, minW: 940 } }],
    highlights: [{ from: "c0+0.3", to: "end", box: ["tile-dept-hauling", "tile-dept-transport"], pad: 10 }],
    cursor: [{ at: "c0+1.6", box: "tile-dept-scale", click: true }],
    cues: [
      { vo: "Girişdən dərhal sonra şöbə seçilir: Daşınma, Tərəzi və ya Nəqliyyat.", sub: "Girişdən dərhal sonra şöbə seçilir:\nDaşınma, Tərəzi və ya Nəqliyyat" },
    ],
  },
  {
    id: "B3", section: "B", type: "screen", shot: "scale-home", caption: "Panelin quruluşu", transition: "fade",
    cam: [
      { at: 0, crop: "full" },
      { at: "c0+0.5", crop: { box: ["link-nav-home", "button-departments"], pad: 60, minW: 760 } },
      { at: "c1", crop: { box: ["link-nav-home", "button-departments"], pad: 60, minW: 760 } },
      { at: "c1+1.2", crop: "full" },
    ],
    highlights: [
      { from: "c0+0.6", to: "c1", box: ["link-nav-home", "link-nav-records"], pad: 6, grow: { box: ["link-nav-home", "text-current-department"], pad: 6 } },
      { from: "c1+0.2", to: "e1", box: "button-departments", pad: 6 },
    ],
    cues: [
      { vo: "Hər şöbənin öz paneli var. Solda bölmələr — əməliyyatlar, soraqçalar, hesabatlar və idarəetmə.", sub: "Hər şöbənin öz paneli var. Solda bölmələr —\nəməliyyatlar, soraqçalar, hesabatlar və idarəetmə" },
      { vo: "Aşağıda hansı şöbədə olduğunuz göstərilir; bir kliklə keçid etmək olar.", sub: "Aşağıda hansı şöbədə olduğunuz göstərilir;\nbir kliklə keçid etmək olar" },
      { vo: "İndi hər şöbəyə ayrıca baxaq.", sub: "İndi hər şöbəyə ayrıca baxaq" },
    ],
  },

  // ───────────────────────────────── C. Daşınma (90–120 s)
  {
    id: "C0", section: "C", type: "title", kicker: "Şöbə 1 / 3", title: "Daşınma", sub: "Podratçı hesabatları · xülasə · sətirlər · idxal", note: PERIOD_HAUL, minDur: 4, lead: 0.9, tail: 0.6,
    cues: [{ vo: "Daşınma şöbəsi.", sub: "Daşınma şöbəsi" }],
  },
  {
    id: "C2", section: "C", type: "screen", shot: "cr-summary-all", caption: "Podratçı hesabatları · Xülasə (bütün dövr)", note: PERIOD_HAUL, transition: "fade",
    cam: [
      { at: 0, crop: "full" },
      { at: "c2", crop: { box: ["metric-cr-trips", "metric-cr-files"], pad: 60, minW: 1180 } },
      { at: "e3", crop: { box: ["metric-cr-trips", "metric-cr-files"], pad: 60, minW: 1180 } },
    ],
    highlights: [
      { from: "c2+0.2", to: "e2", box: "metric-cr-trips", pad: 6 },
      { from: "c3", to: "c3+2.4", box: "metric-cr-volume", pad: 6 },
      { from: "c3+2.4", to: "e3", box: "metric-cr-vehicles", pad: 6 },
    ],
    cues: [
      { vo: "Bu bölmə podratçıların daşıma hesabatlarını bir yerə toplayır.", sub: "Bu bölmə podratçıların daşıma hesabatlarını bir yerə toplayır" },
      { vo: "Xülasə səhifəsi bütün hesabatları cəmləyir.", sub: "Xülasə səhifəsi bütün hesabatları cəmləyir" },
      { vo: "Altı podratçının fayllarından sistemə doxsan iki min səkkiz yüz yetmiş iki sətir daxil edilib — cəmi yüz iyirmi min beş yüz otuz altı reys.", sub: "6 podratçının fayllarından sistemə 92 872 sətir daxil edilib —\ncəmi 120 536 reys" },
      { vo: "İki milyon dörd yüz otuz səkkiz min kubmetr həcm və altı yüz iyirmi altı fərqli maşın.", sub: "2 438 038 m³ həcm və 626 fərqli maşın" },
    ],
  },
  {
    id: "C3", section: "C", type: "screen", shot: "cr-summary-all", full: true, caption: "Xülasə · Podratçı və layihə üzrə", note: PERIOD_HAUL, transition: "none",
    cam: [
      { at: 0, crop: { box: ["metric-cr-trips", "metric-cr-files"], pad: 60, minW: 1180 } },
      { at: "c0+1.0", crop: { x: 296, y: 380, w: 1120 } },
      { at: "c2", crop: { x: 296, y: 380, w: 1120 } },
      { at: "c2+1.2", crop: { x: 296, y: 393, w: 560 } },
    ],
    highlights: [
      { from: "c1", to: "e1", box: { x: 864, y: 393, w: 552, h: 160 }, pad: 0 },
      { from: "c2+1.4", to: "end", box: { x: 296, y: 440, w: 552, h: 60 }, pad: 0 },
    ],
    cues: [
      { vo: "Rəqəmlər dərhal podratçı və layihə üzrə bölünür.", sub: "Rəqəmlər dərhal podratçı və layihə üzrə bölünür" },
      { vo: "Ən böyük həcm Aypara layihəsinə düşür — əlli beş min dörd yüz on altı reys.", sub: "Ən böyük həcm AYPARA layihəsinə düşür — 55 416 reys" },
      { vo: "Hər podratçının hesabatı öz dövrünü əhatə edir — məsələn, Elelta faylı iki min iyirmi beşinci ilə aiddir; sistem dövrləri qarışdırmır.", sub: "Hər podratçının hesabatı öz dövrünü əhatə edir — Elelta faylı\n2025-ci ilə aiddir; sistem dövrləri qarışdırmır" },
    ],
  },
  {
    id: "C4", section: "C", type: "screen", shot: "cr-summary-luxoil-oct", caption: "Xülasə · LuxOil · Oktyabr 2026", note: "Daşınma: LuxOil, 01.10–31.10.2026 · çəkiliş 02.11.2026", transition: "fade",
    cam: [
      { at: 0, crop: { box: ["button-cr-period-all", "select-cr-summary-category"], pad: 120, minW: 1180 } },
      { at: "c1", crop: { box: ["metric-cr-trips", "metric-cr-files"], pad: 60, minW: 1180 } },
      { at: "c2+0.5", crop: { box: ["metric-cr-trips", "section-cr-by-project"], pad: 40, minW: 1180 } },
    ],
    highlights: [
      { from: "c0+0.3", to: "c1", box: ["select-cr-summary-contractor"], pad: 6, then: { box: "button-cr-period-lastMonth", pad: 6, at: "c0+1.8" } },
      { from: "c1+0.2", to: "e1", box: ["metric-cr-trips", "metric-cr-volume"], pad: 6 },
      { from: "c2", to: "c2+2.2", box: "metric-cr-vehicles", pad: 6 },
      { from: "c2+2.4", to: "end", box: "section-cr-by-project", pad: 4 },
    ],
    cursor: [{ at: "c0+0.6", box: "select-cr-summary-contractor", click: true }, { at: "c0+2.0", box: "button-cr-period-lastMonth", click: true }],
    cues: [
      { vo: "Filtrlərlə konkret podratçıya və dövrə enmək olar: LuxOil, keçən ay.", sub: "Filtrlərlə konkret podratçıya və dövrə enmək olar:\nLuxOil, keçən ay" },
      { vo: "Oktyabr iki min iyirmi altıda LuxOil üzrə doqquz min altmış beş reys və yüz səksən iki min kubmetr qeydə alınıb.", sub: "Oktyabr 2026-da LuxOil üzrə 9 065 reys\nvə 182 047 m³ qeydə alınıb" },
      { vo: "Bu dövrdə yüz otuz səkkiz maşın işləyib; bütün həcm Aypara layihəsinə daşınıb.", sub: "Bu dövrdə 138 maşın işləyib;\nbütün həcm AYPARA layihəsinə daşınıb" },
    ],
  },
  {
    id: "C5", section: "C", type: "screen", shot: "cr-rows-2810", caption: "Sətirlər · 28.10.2026 · LuxOil", note: "Daşınma: LuxOil, 28.10.2026 · çəkiliş 02.11.2026", transition: "fade",
    cam: [{ at: 0, crop: "full" }, { at: "c1", crop: { box: ["input-cr-rows-search", "table-cr-rows"], pad: 0, minW: 1180 } }],
    highlights: [{ from: "c0+0.4", to: "c1", box: ["input-cr-period-from", "input-cr-period-to"], pad: 6 }],
    cursor: [{ at: "c1+0.6", box: "input-cr-rows-plate", click: true }],
    cues: [
      { vo: "Sətirlər səhifəsində hər hesabat sətri ayrıca görünür: tarix, şirkət, marşrut, dövlət nömrəsi, reys sayı və həcm.", sub: "Sətirlər səhifəsində hər hesabat sətri ayrıca görünür:\ntarix, şirkət, marşrut, dövlət nömrəsi, reys sayı və həcm" },
      { vo: "İyirmi səkkiz oktyabr və dövlət nömrəsi üzrə süzürük.", sub: "28 oktyabr və dövlət nömrəsi üzrə süzürük" },
    ],
  },
  {
    id: "C6", section: "C", type: "screen", shot: "cr-rows-60AC622", caption: "Sətirlər · 28.10.2026 · 60AC622", note: "Daşınma: LuxOil, 28.10.2026 · çəkiliş 02.11.2026", transition: "fade",
    typed: { box: "input-cr-rows-plate", text: "60AC622", from: 0, to: 1.2 },
    cam: [
      { at: 0, crop: { box: ["input-cr-rows-search", "table-cr-rows"], pad: 0, minW: 1180 } },
      { at: "c0+1.4", crop: { box: "table-cr-rows", pad: 50, minW: 1180 } },
    ],
    highlights: [
      { from: "c0+1.6", to: "e0", box: { tr: "1-ci ada 60AC622 19 475" }, pad: 2 },
      { from: "c1", to: "e1", box: { tr: "Aypara 60AC622 1 25" }, pad: 2 },
    ],
    cues: [
      { vo: "Nəticə: altmış A-Ce altı yüz iyirmi iki nömrəli maşın həmin gün Prime Residence-dən Birinci adaya on doqquz reys, dörd yüz yetmiş beş kubmetr daşıyıb.", sub: "60AC622 nömrəli maşın həmin gün Prime Residence-dən\n1-ci adaya 19 reys, 475 m³ daşıyıb" },
      { vo: "Eyni gün ikinci marşrutu da var — bir reys, iyirmi beş kubmetr.", sub: "Eyni gün ikinci marşrutu da var — 1 reys, 25 m³" },
    ],
  },
  {
    id: "C7", section: "C", type: "screen", shot: "cr-summary-luxoil-oct", caption: "Xülasə · ixrac və çap", note: "Daşınma: LuxOil, 01.10–31.10.2026 · çəkiliş 02.11.2026", transition: "fade",
    cam: [{ at: 0, crop: { box: ["metric-cr-trips", "section-cr-by-project"], pad: 40, minW: 1180 } }, { at: "c1", crop: { box: ["text-page-title", "button-cr-summary-print"], pad: 60, minW: 1000 } }],
    highlights: [{ from: "c1+0.3", to: "end", box: ["button-cr-summary-excel", "button-cr-summary-print"], pad: 6 }],
    cursor: [{ at: "c1+1.0", box: "button-cr-summary-excel" }],
    cues: [
      { vo: "Həmin sətirlər xülasədə cəmə daxil olur.", sub: "Həmin sətirlər xülasədə cəmə daxil olur" },
      { vo: "İstənilən görünüş Excel-ə ixrac oluna və ya çap edilə bilər.", sub: "İstənilən görünüş Excel-ə ixrac oluna və ya çap edilə bilər" },
    ],
  },
  {
    id: "C8", section: "C", type: "screen", shot: "cr-import", full: true, caption: "Podratçı hesabatı idxalı", note: PERIOD_HAUL, transition: "fade",
    cam: [{ at: 0, crop: "full" }, { at: "c0+3.5", crop: { box: "table-cr-files", pad: 50, minW: 1180 } }],
    highlights: [{ from: "c0+4.0", to: "end", box: "table-cr-files", pad: 4 }],
    cues: [
      { vo: "Hesabatlar İdxal səhifəsindən yüklənir: fayl yoxlanılır, təkrar dövrlər xəbərdarlıqla göstərilir, məlumat yalnız təsdiqdən sonra yazılır.", sub: "Hesabatlar İdxal səhifəsindən yüklənir: fayl yoxlanılır, təkrar\ndövrlər xəbərdarlıqla göstərilir, yazılma yalnız təsdiqdən sonra" },
    ],
  },

  // ───────────────────────────────── D. Tərəzi (90–120 s)
  {
    id: "D0", section: "D", type: "title", kicker: "Şöbə 2 / 3", title: "Tərəzi", sub: "Çəki qeydiyyatı · sənədlər · arxiv", note: PERIOD_SCALE, minDur: 4, lead: 0.9, tail: 0.6,
    cues: [{ vo: "Tərəzi şöbəsi.", sub: "Tərəzi şöbəsi" }],
  },
  {
    id: "D1", section: "D", type: "screen", shot: "scale-home", caption: "Tərəzi · Panel", note: PERIOD_SCALE, transition: "fade",
    cam: [
      { at: 0, crop: "full" },
      { at: "c0+0.8", crop: { box: ["metric-0", "metric-3"], pad: 70, minW: 1180 } },
      { at: "c1", crop: { box: ["bar-day-0", "bar-day-6"], pad: 120, minW: 1000 } },
      { at: "end-1.2", crop: "full" },
    ],
    highlights: [
      { from: "c0+1.0", to: "e0", box: ["metric-0", "metric-3"], pad: 6 },
      { from: "c1+0.2", to: "e1", box: ["bar-day-0", "bar-day-6"], pad: 10 },
    ],
    cues: [
      { vo: "Panel günün mənzərəsini göstərir: giriş və çıxışlar, netto çəki, ərazidə olan maşınlar; məlumat hər otuz saniyədə yenilənir.", sub: "Panel günün mənzərəsini göstərir: giriş və çıxışlar, netto çəki,\nərazidə olan maşınlar; məlumat hər 30 saniyədə yenilənir" },
      { vo: "Son yeddi günün dinamikası arxivdən gəlir — arxiv otuz oktyabra qədərdir; cari gün canlı iş başlayanda dolacaq.", sub: "Son 7 günün dinamikası arxivdən gəlir — arxiv 30 oktyabra\nqədərdir; cari gün canlı iş başlayanda dolacaq" },
    ],
  },
  {
    id: "D2", section: "D", type: "screen", shot: "records-oct", full: true, caption: "Qeydlər · 01.10–31.10.2026", note: PERIOD_SCALE, transition: "fade",
    cam: [
      { at: 0, crop: "full" },
      { at: "c1", crop: { box: ["input-search", "select-direction"], pad: 90, minW: 1100 } },
      { at: "c2", crop: { x: 296, y: 1700, w: 1120 } },
    ],
    highlights: [
      { from: "c1+0.2", to: "e1", box: ["input-date-from", "input-date-to"], pad: 6 },
      { from: "c2+0.6", to: "e2", box: "text-paging", pad: 10 },
    ],
    cursor: [{ at: "c1+0.5", box: "input-date-from", click: true }],
    cues: [
      { vo: "Qeydlər bölməsində bütün əməliyyatlar bir siyahıdadır: tərəzi çəkisi, qaimə, akt, texnika, bəyannamə.", sub: "Qeydlər bölməsində bütün əməliyyatlar bir siyahıdadır:\ntərəzi çəkisi, qaimə, akt, texnika, bəyannamə" },
      { vo: "Oktyabr iki min iyirmi altını seçirik.", sub: "Oktyabr 2026-nı seçirik" },
      { vo: "Bu ay üçün yeddi min doqquz yüz qırx səkkiz qeyd var.", sub: "Bu ay üçün 7 948 qeyd var" },
    ],
  },
  {
    id: "D3", section: "D", type: "screen", shot: "records-oct-scale", full: true, caption: "Qeydlər · Oktyabr 2026 · Tərəzi çəkisi", note: PERIOD_SCALE, transition: "fade",
    cam: [
      { at: 0, crop: { box: ["input-search", "select-direction"], pad: 90, minW: 1100 } },
      { at: "c0+1.2", crop: { x: 296, y: 140, w: 1120 } },
      { at: "c1", crop: { x: 296, y: 1700, w: 1120 } },
      { at: "c2", crop: { x: 296, y: 300, w: 1120 } },
    ],
    highlights: [
      { from: "c0", to: "c0+1.2", box: "select-type", pad: 6 },
      { from: "c1+0.4", to: "e1", box: "text-paging", pad: 10 },
      { from: "c2+0.3", to: "end", box: "status-record-88055", pad: 6, row: true },
    ],
    cursor: [{ at: "c0+0.3", box: "select-type", click: true }, { at: "c2+0.8", box: "status-record-88055", click: true }],
    cues: [
      { vo: "Növ filtrini «Tərəzi çəkisi» edirik.", sub: "Növ filtrini «Tərəzi çəkisi» edirik" },
      { vo: "Bunların min altı yüz altmış beşi tərəzidə çəkilmiş əməliyyatdır; nömrə, şirkət, layihə və status üzrə axtarış eyni yerdədir.", sub: "Bunların 1 665-i tərəzidə çəkilmiş əməliyyatdır;\nnömrə, şirkət, layihə və status üzrə axtarış eyni yerdədir" },
      { vo: "Bir tamamlanmış əməliyyatı açaq.", sub: "Bir tamamlanmış əməliyyatı açaq" },
    ],
  },
  {
    id: "D4", section: "D", type: "screen", shot: "record-88055", full: true, caption: "Qeyd №88055 · 30.10.2026", note: PERIOD_SCALE, transition: "fade",
    cam: [
      { at: 0, crop: "full" },
      { at: "c0+0.6", crop: { x: 296, y: 120, w: 1120 } },
      { at: "c3", crop: { box: "panel-weights", pad: 60, minW: 760 } },
      { at: "c6", crop: { x: 296, y: 120, w: 1120 } },
    ],
    highlights: [
      { from: "c0+0.8", to: "e0", box: ["text-entryAt", "text-plate"], pad: 8 },
      { from: "c1", to: "e1", box: { x: 313, y: 430, w: 740, h: 40 }, pad: 6 },
      { from: "c2", to: "e2", box: "text-documentNo", pad: 8 },
      { from: "c3+0.2", to: "c4", box: { x: 1112, y: 190, w: 288, h: 60 }, pad: 4 },
      { from: "c4", to: "c5", box: { x: 1112, y: 262, w: 288, h: 60 }, pad: 4 },
      { from: "c5", to: "e5", box: "text-net", pad: 10 },
      { from: "c6+0.3", to: "end", box: "text-exitAt", pad: 8 },
    ],
    cues: [
      { vo: "Otuz oktyabr, saat on altı əlli altı. Yetmiş dörd Be-Be yüz altmış bir nömrəli maşın giriş edir.", sub: "30 oktyabr, 16:56. 74BB161 nömrəli maşın giriş edir" },
      { vo: "Göndərən — Baku Steel Company, yük — armatur.", sub: "Göndərən — BAKU STEEL COMPANY, yük — armatur" },
      { vo: "Qaimə nömrəsi də qeydə bağlanıb.", sub: "Qaimə № 153 284 qeydə bağlanıb" },
      { vo: "Çəki bloku. Brutto — otuz səkkiz min doqquz yüz qırx bir kiloqram.", sub: "Çəki bloku. Brutto — 38 941 kq" },
      { vo: "Tara — on dörd min üç yüz altmış bir kiloqram.", sub: "Tara — 14 361 kq" },
      { vo: "Netto — fərq — iyirmi dörd min beş yüz səksən kiloqram. Çəkinin mənbəyi hər qeyddə yazılır; burada bir-C sənədidir.", sub: "Netto = Brutto − Tara = 24 580 kq.\nÇəkinin mənbəyi hər qeyddə yazılır; burada 1C sənədidir" },
      { vo: "Çıxış saat on yeddi otuz səkkizdə qeydə alınıb.", sub: "Çıxış 17:38-də qeydə alınıb" },
    ],
  },
  {
    id: "D5", section: "D", type: "screen", shot: "receipt-88055", caption: "Qeyd №88055 · Qəbz", note: PERIOD_SCALE, transition: "fade",
    cam: [{ at: 0, crop: { x: 560, y: 60, w: 760 } }, { at: "end", drift: true, crop: { x: 560, y: 60, w: 700 } }],
    cues: [
      { vo: "Hər əməliyyat üçün çap formatlı qəbz hazırdır — eyni rəqəmlər, sənəd kimi.", sub: "Hər əməliyyat üçün çap formatlı qəbz hazırdır —\neyni rəqəmlər, sənəd kimi" },
    ],
  },
  {
    id: "D6", section: "D", type: "screen", shot: "vehicle-74BB161", full: true, caption: "Maşın kartı · 74BB161", note: "Tərəzi: 74BB161, 17.01–30.10.2026 · çəkiliş 02.11.2026", transition: "fade",
    cam: [
      { at: 0, crop: "full" },
      { at: "c0+0.5", crop: { box: ["text-page-title", "text-trip-count"], pad: 80, minW: 1180 } },
      { at: "c1", crop: { x: 296, y: 230, w: 1120 } },
    ],
    highlights: [{ from: "c0+0.8", to: "e0", box: "text-trip-count", pad: 10 }],
    cues: [
      { vo: "Maşının kartı onun bütün tarixçəsini açır: bu il səksən səkkiz səfər.", sub: "Maşının kartı onun bütün tarixçəsini açır:\nbu il 88 səfər" },
      { vo: "Rəhbər üçün bu, «bu maşın nə vaxt, kimdən, nə gətirib» sualının bir ekranda cavabıdır.", sub: "Rəhbər üçün bu, «bu maşın nə vaxt, kimdən, nə gətirib»\nsualının bir ekranda cavabıdır" },
    ],
  },
  {
    id: "D7", section: "D", type: "screen", shot: "imports-session", full: true, caption: "Arxiv / 1C idxalı · yoxlama hesabatı", note: "Tərəzi arxivi: 88 134 sətir, Yan–Okt 2026 · çəkiliş 02.11.2026", transition: "fade",
    cam: [
      { at: 0, crop: "full" },
      { at: "c0+0.8", crop: { box: ["card-validation-0", "card-validation-6"], pad: 60, minW: 1180 } },
      { at: "c2", crop: { box: ["card-validation-0", "panel-import-done"], pad: 40, minW: 1180 } },
    ],
    highlights: [
      { from: "c0+1.0", to: "e0", box: "card-validation-0", pad: 6 },
      { from: "c1", to: "c1+2.4", box: "card-validation-1", pad: 6 },
      { from: "c1+2.4", to: "c1+4.6", box: "card-validation-5", pad: 6 },
      { from: "c1+4.6", to: "e1", box: ["card-validation-3", "card-validation-4"], pad: 6 },
      { from: "c2+0.4", to: "end", box: "panel-import-done", pad: 6 },
    ],
    cues: [
      { vo: "Köhnə arxiv sistemə Excel-dən idxal olunub: səksən səkkiz min yüz otuz dörd sətir, yanvar–oktyabr iki min iyirmi altı.", sub: "Köhnə arxiv sistemə Excel-dən idxal olunub:\n88 134 sətir, yanvar–oktyabr 2026" },
      { vo: "Sistem hər sətri yoxlayıb: otuz üç min sətir tam, qırx yeddi min sətirdə məcburi sahə boş, on dörd min təkrar sənəd nömrəsi.", sub: "Sistem hər sətri yoxlayıb: 33 363 tam,\n47 439-da məcburi sahə boş, 14 249 təkrar sənəd №" },
      { vo: "Heç nə səssiz düzəldilmir — problemlər hesabatda göstərilir.", sub: "Heç nə səssiz düzəldilmir — problemlər hesabatda göstərilir" },
    ],
  },
  {
    id: "D8", section: "D", type: "screen", shot: "record-88055", full: true, caption: "Dəyişiklik tarixçəsi və düzəlişlər", note: PERIOD_SCALE, transition: "fade", subTop: true,
    cam: [{ at: 0, crop: { x: 296, y: 380, w: 820 } }, { at: "end", drift: true, crop: { x: 300, y: 380, w: 780 } }],
    highlights: [{ from: "c0+0.5", to: "end", box: "history-88063", pad: 8 }],
    cues: [
      { vo: "Düzəliş lazım olanda operator sorğu göndərir, admin təsdiqləyir; hər dəyişiklik versiya kimi kartın özündə görünür — kim, nə vaxt, nəyi dəyişib.", sub: "Düzəliş: operator sorğu göndərir, admin təsdiqləyir; hər dəyişiklik\nversiya kimi kartda görünür — kim, nə vaxt, nəyi dəyişib" },
    ],
  },

  // ───────────────────────────────── E. Nəqliyyat (90–120 s) — demo
  {
    id: "E0", section: "E", type: "title", kicker: "Şöbə 3 / 3", title: "Nəqliyyat", sub: "Texnika parkı · sifarişlər · iş saatları", note: DEMO, demo: true, minDur: 4.5, lead: 0.9, tail: 0.6,
    cues: [{ vo: "Nəqliyyat şöbəsi.", sub: "Nəqliyyat şöbəsi" }],
  },
  {
    id: "E1", section: "E", type: "screen", shot: "tr-home", caption: "Nəqliyyat · Panel", note: DEMO, demo: true, transition: "fade",
    cam: [
      { at: 0, crop: "full" },
      { at: "c0+0.6", crop: { box: ["banner-demo", "metric-cost"], pad: 70, minW: 1180 } },
      { at: "c2", crop: "full" },
    ],
    highlights: [{ from: "c0+0.8", to: "e1", box: "banner-demo", pad: 6 }],
    cues: [
      { vo: "Bu bölmə hazırda nümunə rejimindədir.", sub: "Bu bölmə hazırda nümunə rejimindədir" },
      { vo: "Ekranlardakı texnika, sifariş və saat məlumatları real deyil — modulun iş prinsipini göstərən nümunədir.", sub: "Ekranlardakı texnika, sifariş və saat məlumatları real deyil —\nmodulun iş prinsipini göstərən nümunədir" },
      { vo: "Panel aktiv sifarişləri, işdə olan texnikanı, bu ayın saatlarını və məbləğini, bitməkdə olan sənədləri bir baxışda verir.", sub: "Panel aktiv sifarişləri, işdə olan texnikanı, bu ayın saatlarını\nvə məbləğini, bitməkdə olan sənədləri bir baxışda verir" },
    ],
  },
  {
    id: "E2", section: "E", type: "screen", shot: "tr-machines", caption: "Texnika parkı", note: DEMO, demo: true, transition: "fade",
    cam: [{ at: 0, crop: "full" }, { at: "c0+0.8", crop: { x: 296, y: 120, w: 1120 } }],
    cursor: [{ at: "c1+0.4", xy: [520, 268], click: true }],
    cues: [
      { vo: "Reyestrdə hər vasitənin kodu, növü, markası, dövlət nömrəsi, mülkiyyət forması, layihəsi, operatoru və statusu görünür.", sub: "Reyestrdə hər vasitənin kodu, növü, markası, dövlət nömrəsi,\nmülkiyyət forması, layihəsi, operatoru və statusu görünür" },
      { vo: "Sətrə klikləyəndə texnikanın kartı açılır.", sub: "Sətrə klikləyəndə texnikanın kartı açılır" },
    ],
  },
  {
    id: "E3", section: "E", type: "screen", shot: "tr-machine-card", caption: "Texnika kartı", note: DEMO, demo: true, transition: "fade",
    cam: [{ at: 0, crop: { box: ["text-machine-status", "button-machine-close"], pad: 200, minW: 1000 } }, { at: "end", drift: true, crop: { box: ["text-machine-status", "button-machine-close"], pad: 180, minW: 960 } }],
    highlights: [{ from: "c1", to: "e1", box: ["button-status-working", "button-status-repair"], pad: 6 }],
    cues: [
      { vo: "Kartda saatlıq tarif, aktiv sifariş, bu ayın saatları və son qeydlər bir yerdədir.", sub: "Kartda saatlıq tarif, aktiv sifariş,\nbu ayın saatları və son qeydlər bir yerdədir" },
      { vo: "Status — işdə, boşda, təmirdə — buradan dəyişdirilir.", sub: "Status — işdə, boşda, təmirdə — buradan dəyişdirilir" },
    ],
  },
  {
    id: "E4", section: "E", type: "screen", shot: "tr-orders", caption: "Sifarişlər", note: DEMO, demo: true, transition: "fade",
    cam: [{ at: 0, crop: "full" }, { at: "end", drift: true, crop: { x: 296, y: 100, w: 1120 } }],
    cues: [
      { vo: "Sifarişlər bölməsi layihələrin texnika tələblərini və onların icra vəziyyətini izləyir.", sub: "Sifarişlər bölməsi layihələrin texnika tələblərini\nvə onların icra vəziyyətini izləyir" },
    ],
  },
  {
    id: "E5", section: "E", type: "screen", shot: "tr-hours", caption: "İş saatları", note: DEMO, demo: true, transition: "fade",
    cam: [{ at: 0, crop: "full" }, { at: "end", drift: true, crop: { x: 296, y: 100, w: 1120 } }],
    cues: [
      { vo: "İş saatları gün-gün qeyd olunur; normal və əlavə saatlar texnikanın tarifinə görə hesablanır.", sub: "İş saatları gün-gün qeyd olunur; normal və əlavə\nsaatlar texnikanın tarifinə görə hesablanır" },
    ],
  },
  {
    id: "E6", section: "E", type: "screen", shot: "tr-reports", full: true, caption: "Nəqliyyat · Hesabatlar", note: DEMO, demo: true, transition: "fade",
    cam: [{ at: 0, crop: "full" }, { at: "c1", crop: { x: 296, y: 120, w: 1120 } }],
    cues: [
      { vo: "Hesabatlar texnika, layihə və dövr üzrə saat və məbləğ cəmlərini verir.", sub: "Hesabatlar texnika, layihə və dövr üzrə\nsaat və məbləğ cəmlərini verir" },
      { vo: "Bu modulun Tərəzi və Daşınma qeydləri ilə avtomatik əlaqəsi hələ yoxdur.", sub: "Bu modulun Tərəzi və Daşınma qeydləri ilə\navtomatik əlaqəsi hələ yoxdur" },
    ],
  },

  // ───────────────────────────────── F. Rəhbərlik üçün (35–45 s)
  {
    id: "F0", section: "F", type: "title", kicker: "Rəhbərlik üçün", title: "Ümumi nəzarət", sub: "Rollar · hesabatlar", minDur: 3.5, lead: 0.8, tail: 0.5,
    cues: [{ vo: "Rəhbərlik üçün ümumi nəzarət.", sub: "Rəhbərlik üçün ümumi nəzarət" }],
  },
  {
    id: "F1", section: "F", type: "screen", shot: "users", caption: "İstifadəçilər və rollar", transition: "fade",
    cam: [{ at: 0, crop: "full" }, { at: "c1", crop: { x: 296, y: 90, w: 1120 } }],
    cues: [
      { vo: "Əsas dəyər — hər şeyin bir yerdə və izlənilə bilən olmasıdır.", sub: "Əsas dəyər — hər şeyin bir yerdə və izlənilə bilən olmasıdır" },
      { vo: "İstifadəçilər və rollar mərkəzdən idarə olunur: kim nəyi görür, kim nəyi dəyişə bilər.", sub: "İstifadəçilər və rollar mərkəzdən idarə olunur:\nkim nəyi görür, kim nəyi dəyişə bilər" },
    ],
  },
  {
    id: "F3", section: "F", type: "stats", caption: "Təqdimat üçün hesablanmış göstərici", minDur: 12, lead: 0.6, tail: 1.4,
    stats: [
      { label: "Tərəzi qeydi", value: "88 134", unit: "Yan–Okt 2026", src: "Qeydlər → arxiv idxalı" },
      { label: "Maşın kartı", value: "10 580", unit: "qeydiyyatda", src: "Maşınlar və sürücülər" },
      { label: "Daşınma reysi", value: "120 536", unit: "6 podratçı, 2025–2026", src: "Podratçı hesabatları → Xülasə" },
      { label: "Daşınan həcm", value: "2 438 038 m³", unit: "6 podratçı, 2025–2026", src: "Podratçı hesabatları → Xülasə" },
    ],
    cues: [
      { vo: "Bu gün sistemdə: Tərəzi üzrə səksən səkkiz min qeyd və on min beş yüz səksən maşın kartı.", sub: "Bu gün sistemdə: Tərəzi üzrə 88 134 qeyd\nvə 10 580 maşın kartı" },
      { vo: "Daşınma üzrə — yüz iyirmi min reys və iki milyon dörd yüz min kubmetr.", sub: "Daşınma üzrə — 120 536 reys və 2 438 038 m³" },
      { vo: "Hamısı filtrlə tapılır, detala açılır və Excel-ə ixrac olunur.", sub: "Hamısı filtrlə tapılır, detala açılır və Excel-ə ixrac olunur" },
    ],
  },

  // ───────────────────────────────── G. Yekun (15–20 s)
  {
    id: "G1", section: "G", type: "points", minDur: 9, lead: 0.6, tail: 0.8,
    points: ["Əməliyyatların izlənməsi", "Məlumatlara sürətli baxış", "Şöbələr üzrə nəzarət", "Hesabatların əlçatanlığı"],
    cues: [
      { vo: "Əməliyyatların izlənməsi.", sub: "Əməliyyatların izlənməsi" },
      { vo: "Məlumatlara sürətli baxış.", sub: "Məlumatlara sürətli baxış" },
      { vo: "Şöbələr üzrə nəzarət.", sub: "Şöbələr üzrə nəzarət" },
      { vo: "Hesabatların əlçatanlığı.", sub: "Hesabatların əlçatanlığı" },
    ],
  },
  {
    id: "G2", section: "G", type: "end", minDur: 8, lead: 0.8, tail: 2.6,
    note: "Məlumat dövrü: Tərəzi — Yanvar–Oktyabr 2026 · Daşınma — podratçı hesabatları 2025–2026 (hər fayl öz dövrü ilə) · Nəqliyyat — nümunə məlumat · Çəkiliş: 02.11.2026",
    cues: [{ vo: "SeaBreeze Construction. Bütün nəzarət — bir yerdə.", sub: "SeaBreeze Construction. Bütün nəzarət — bir yerdə" }],
  },
];
