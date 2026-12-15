import { agreeOwner, isObject, singularNoun } from "./azerbaijani";
import { fold } from "./features";
import { verb } from "./verbs";

const subjects = new Map([["mən", 0], ["sən", 1], ["biz", 3], ["siz", 4]]);
const owners = new Map([["mən", "mənim"], ["sən", "sənin"], ["biz", "bizim"], ["siz", "sizin"]]);
const quantities = /^(?:\d+|bir|iki|üç|dörd|beş|altı|yeddi|səkkiz|doqquz|on|iyirmi|otuz|qırx|əlli|altmış|yetmiş|səksən|doxsan|yüz|min|neçə)$/u;
const countedSubjects = new Set([
  "maşın", "maşını", "avtomobil", "texnika", "sənəd", "qaimə", "sorğu", "müqavilə", "avadanlıq", "sifariş",
  "yük", "material", "akt", "müraciət", "ərizə", "məktub", "hesabat", "qeyd", "layihə", "reys", "məhsul",
]);
const modifiers = new Set([
  "bu", "gün", "dünən", "sabah", "hər", "gecə", "səhər", "axşam", "indi", "artıq", "hələ", "yenidən", "yenə",
  "işə", "işdə", "işdən", "əraziyə", "ərazidən", "ərazidə", "anbara", "anbardan", "anbarda", "təmirə", "növbəyə",
  "qəbul", "təqdim", "təhvil", "təsdiq", "daxil", "qeyd", "icazə", "imza", "məlumat", "cavab", "kömək", "xahiş",
  "gedə", "gələ", "edə", "görə", "verə", "ola", "yaza", "mənə", "sənə", "sizə", "bizə", "də", "isə", "gec", "tez",
]);
const questionBases = new Map(["var", "yox", "yoxdur", "mümkündür", "hazırdır", "lazımdır", "düzgündür", "deyil"]
  .map(word => [fold(word), word]));
const classifiers = new Set(["ədəd", "nəfər", "yeni", "böyük", "kiçik", "əlavə"]);
const lower = (s: string) => s.toLocaleLowerCase("az");
const capitalize = (s: string) => s.charAt(0).toLocaleUpperCase("az") + s.slice(1);

// Insert only at a recognized boundary. A standalone "ki" is not enough:
// e.g. "yaxşı ki" and "sən ki" have different functions.
function punctuation(line: string) {
  return line
    .replace(/(^| )([Ss]alam) (?=necəs(?:ən|iniz)(?:[ !?.]|$))/gu, "$1$2, ")
    .replace(/(^| )([Zz]əhmət olmasa|[Mm]əncə|[Əə]lbəttə|[Bb]eləliklə|[Mm]əsələn) (?=[\p{L}\d])/gu, "$1$2, ")
    .replace(/(^| )((?:[Xx]ahiş edi(?:rəm|rik)|[Bb]ildir(?:irəm|irik|di|dim|dik)|[Dd]edi(?:m|k)?|[İi]stəyir(?:əm|ik)|[Gg]ördü(?:m|k)?|[Bb]ilir(?:əm|ik)|[Dd]üşünür(?:əm|ük)|[Tt]əəssüf|[Qq]eyd ed(?:im|ək|irəm|irik)|[Mm]əlum oldu) ki) (?=[\p{L}\d])/gu, "$1$2, ")
    .replace(/([\p{L}\d]) (amma|lakin|çünki) (?=[\p{L}\d])/gu, "$1, $2 ")
    .replace(/(^| )([Əə]gər (?:\p{L}+ ){0,6}\p{L}+(?:sa|sə)) (?=[\p{L}\d])/gu,
      (raw, space: string, part: string) => {
        const last = part.slice(part.lastIndexOf(" ") + 1);
        return /^(?:mümkündürsə|mümkünsə|lazımdırsa|hazırdırsa|yoxdursa|varsa|düzgündürsə)$/u.test(last) || verb(fold(last))
          ? space + part + ", " : raw;
      });
}

function questionParticle(base: string) {
  const vowel = base.match(/[aıoueəiöü]/gu)?.at(-1);
  if (!vowel) return "";
  return "m" + ("aı".includes(vowel) ? "ı" : "eəi".includes(vowel) ? "i" : "ou".includes(vowel) ? "u" : "ü");
}

function questionBase(base: string) {
  const key = fold(base);
  return verb(key)?.value ?? questionBases.get(key);
}

/** Short clauses only. Unknown words, another subject, a code, a quotation
 * or a conjunction stop agreement. No guess about an implied actor. */
export function grammar(line: string) {
  if (!line.includes(" ") && !line.includes("?")) return line;
  const text = punctuation(line);
  // Bring detached particles next to their predicate first. Choose the
  // final vowel only after agreement has selected the correct verb form.
  const tokens = text.replace(/(^| )(\p{L}{2,}) (m[ıiuü])(?=\?)/gu, (whole, space, base, particle) =>
    questionBase(base) ? space + base + particle : whole).split(" ");
  let subject: number | undefined;
  let start = 0;
  let previous = "";
  let count = false;
  let countIsSubject = false;
  let trucks = false;
  let particle = -1;
  let separate = -1;
  let position = 0;
  for (let i = 0; i < tokens.length; i++) {
    const token = tokens[i]!;
    const body = token.replace(/[.,!?;:]+$/u, "");
    const suffix = token.slice(body.length);
    const literal = lower(body);
    const base = suffix.startsWith("?") && /m[ıiuü]$/u.test(literal) ? questionBase(literal.slice(0, -2)) : undefined;
    const word = base ?? literal;
    const atEnd = !!suffix || i === tokens.length - 1;
    const next = !atEnd ? tokens[i + 1]! : "";
    const lead = i === start + 1 && /^(?:amma|lakin|çünki|sabah|səhər|dünən|indi|artıq|heç)$/u.test(previous)
      || i === start + 2 && previous === "gün" && lower(tokens[start]!) === "bu";
    const number = quantities.test(word);
    let value = word;
    let quantityPart = number;
    if (number) {
      if (!count) countIsSubject = i === start || lead;
      count = true;
    } else if (count) {
      if (classifiers.has(word)) {
        quantityPart = true;
      } else if (word === "yük" && /^maşın(?:ı|ları)(?:[.,!?;:]|$)/u.test(next)) {
        trucks = quantityPart = true;
      } else {
        value = trucks && word === "maşınları" ? "maşını" : singularNoun(word) ?? word;
        quantityPart = countedSubjects.has(value);
        // A numeral after a different actor is usually an object, e.g.
        // "Sürücülər 2 sənəd təqdim etdilər".
        if (quantityPart && countIsSubject) {
          subject = 2;
          position = i;
        }
        trucks = count = false;
      }
    }
    const owner = agreeOwner(previous, word);
    if (owner) value = owner;
    if (next === "üçün") value = owners.get(word) ?? value;
    if (i === start || (lead && subjects.has(word))) {
      const joined = /^(?:məndə|səndə|bizdə|sizdə)$/u.test(word);
      subject = subjects.get(joined ? word.slice(0, -2) : word);
      position = i;
      particle = joined ? i : -1;
      separate = -1;
    } else if (subject !== undefined && position !== i) {
      if (i === position + 1 && word === "de" && !atEnd) separate = i;
      if (atEnd && i - position <= 8) {
        const form = verb(fold(word));
        if (form?.row && form.value === word) {
          const target = form.row[subject];
          if (separate >= 0 && word === target) tokens[separate] = "də";
          if (particle >= 0) {
            // Məndə sənəd var (location), but mən də gəlirəm (also).
            if (word === target) tokens[particle] = tokens[particle]!.slice(0, -2) + " də";
          } else if (target && (subject !== 2 || word === form.row[5])) value = target;
        }
      } else if (i !== separate && !quantityPart && !modifiers.has(value) && !isObject(value)) {
        subject = undefined;
      }
    }
    if (base) value += questionParticle(value);
    if (value !== literal) tokens[i] = (body === literal ? value : capitalize(value)) + suffix;
    previous = word;
    if (suffix) {
      subject = undefined;
      previous = "";
      start = i + 1;
      particle = separate = -1;
      trucks = count = false;
    }
  }
  return tokens.join(" ");
}
