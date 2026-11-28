/**
 * The two electronic forms of the bot («Buraxılış aktı», «Giriş Bəyannaməsi»): the names the public form page and the
 * panel's detail window both show. Company documents are always written in Azerbaijani, so these are not translated.
 */
export type DocumentType = "release_act" | "leadership_act" | "declaration";
export const isDocumentType = (type: string): type is DocumentType => type === "release_act" || type === "leadership_act" || type === "declaration";
/** «Buraxılış aktı» and «Rəhbərliyin buraxılış aktı» share one form and one layout. */
export const isReleaseLike = (type: string): boolean => type === "release_act" || type === "leadership_act";

export const DOCUMENT_TITLES: Record<DocumentType, string> = {
  release_act: "MAL-MATERİAL BURAXILIŞ AKTI",
  leadership_act: "RƏHBƏRLİYİN MAL-MATERİAL BURAXILIŞ AKTI",
  declaration: "GİRİŞ BƏYANNAMƏSİ",
};
export const DOCUMENT_AREA_LABEL: Record<DocumentType, string> = { release_act: "Malın çıxarıldığı ərazi", leadership_act: "Malın çıxarıldığı ərazi", declaration: "Daxil olunan ərazi" };
export const DOCUMENT_RESPONSIBLE_LABEL: Record<DocumentType, string> = { release_act: "Malı çıxaran şəxsin ad, soyadı", leadership_act: "Malı çıxaran şəxsin ad, soyadı", declaration: "Malı bəyan edən şəxsin ad, soyadı" };
export const DOCUMENT_ID_LABEL: Record<DocumentType, string> = { release_act: "Aktın nömrəsi", leadership_act: "Aktın nömrəsi", declaration: "Bəyannamənin nömrəsi" };
export const DOCUMENT_SHORT_NAME: Record<DocumentType, string> = { release_act: "Akt", leadership_act: "Akt", declaration: "Bəyannamə" };
export const DECLARATION_OBLIGATION =
  "Bəyan edirəm ki, yuxarıdakı cədvəldə göstərilən mal, avadanlıq və ya alətlər şirkətə (obyektə) məxsus deyil, şəxsi mülkiyyətimdədir və ya təmsil etdiyim təşkilatın nəzarətindədir. Bu əşyaların əraziyə daxil olmasına icazə verilməsini xahiş edirəm. Ərazidən geri çıxarılarkən bu bəyannamənin nömrəsinə istinad edilməklə müvafiq Mal-Material Buraxılış Aktı əsasında qeydiyyatdan keçəcəyəm.";
export const DECLARATION_CONFIRM_LABEL = "Öhdəliyi oxudum və təsdiq edirəm.";
export const RELEASE_ACT_SUBTITLE = "Ərazidən / Anbardan çıxarılan mal və avadanlıqlar üçün vahid qeydiyyat sənədi";
export const DECLARATION_SUBTITLE = "Əraziyə / Obyektə gətirilən mal-material və şəxsi əşyalar üçün qeydiyyat sənədi";
export const DECLARATION_ORGANIZATION_LABEL = "Göndərən təşkilatın adı";
export const DECLARATION_PHONE_LABEL = "Malı bəyan edən şəxsin əlaqə nömrəsi";
export const DRIVER_NAME_LABEL = "Sürücünün adı, soyadı";
export const DRIVER_PHONE_LABEL = "Sürücünün əlaqə nömrəsi";
export const SERIAL_LABEL = "Seriya № / Fərqli əlamət";
export const RELEASE_ORGANIZATION_LABEL = "Malın göndərildiyi təşkilatın adı";
export const RELEASE_PHONE_LABEL = "Malı çıxaran şəxsin əlaqə nömrəsi";
export const RELEASE_PLATE_LABEL = "Nəqliyyat vasitəsinin nömrəsi";
export const RETURN_DECLARATION_LABEL = "Giriş bəyannaməsi №";
/** The cap of the goods list on the act (the same number the server enforces). */
export const RELEASE_ITEMS_MAX = 12;
export const RELEASE_PURPOSES = [
  { id: "internal", label: "Daxili yerdəyişmə (digər sahəyə / anbara)" },
  { id: "sale", label: "Satış məqsədilə çıxarılır" },
  { id: "contractor", label: "Podratçıya / İcarəçiyə təhvil verilir" },
  { id: "personal_tool", label: "Şəxsi əl aləti / avadanlığı (işçiyə məxsus)" },
  { id: "repair", label: "Təmirə / Texniki baxışa göndərilir" },
  { id: "damaged", label: "Zərər görmüş / istismara yararsız mal" },
  { id: "return", label: "Geri qaytarılır" },
  { id: "other", label: "Digər" },
] as const;
/** Choices of the earlier act, still shown on the acts made with them. */
const LEGACY_PURPOSES = [
  { id: "surplus", label: "Artıq qalan mal / ehtiyat material" },
  { id: "tenant", label: "İcarəçiyə təhvil verilir" },
  { id: "rented", label: "İcarəyə verilmiş avadanlıq" },
] as const;
/** The purposes chosen on an act, worded as on the paper («Digər: …», «Giriş bəyannaməsi №: …» carry what was typed). */
export function chosenPurposes(doc: { purposes: string[]; purposeOther: string; returnDeclarationNo?: string }): { id: string; label: string }[] {
  return [...RELEASE_PURPOSES, ...LEGACY_PURPOSES].filter((p) => doc.purposes.includes(p.id)).map((p) => ({
    id: p.id,
    label: p.id === "other" ? `Digər: ${doc.purposeOther}` : p.id === "return" && doc.returnDeclarationNo ? `Geri qaytarılır (${RETURN_DECLARATION_LABEL}: ${doc.returnDeclarationNo})` : p.label,
  }));
}
export const SIGNER_ROLES = { chief: "Sahə rəisi / Baş anbardar", handover: "Malı təhvil verən / Anbardar" } as const;
export const SIGNATURES_TITLE = "TƏSDİQ VƏ İMZALAR";
export const APPROVAL_ROLE_LABEL = { requester: "Müraciət edən", storekeeper: "Sahə Anbardarı", field_chief: "Sahə Rəisi", central: "İlkin təsdiq" } as const;
export const APPROVAL_STATUS_LABEL = { pending: "Gözləyir", approved: "Təsdiqləyib", cancelled: "Ləğv edib" } as const;
export const formatQuantity = (n: number) => String(n).replace(".", ",");
