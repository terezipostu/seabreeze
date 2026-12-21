import test from "node:test";
import assert from "node:assert/strict";
import { templateIndex } from "./registration-template-search";
import { advise, liveCorrection } from "./writing";

const companies = (...rows: string[]) => templateIndex(rows, [], "senders");

test("typed sender and receiver shorthand resolves to the spelling of the active company", () => {
  const catalog = companies("Nardaran Invest", "BAKU STEEL COMPANY", "Baku Construction MMC");
  for (const value of ["Baku still", "BAKU STİLL", "baki stil", "Baku Steel", "Baku Steel Conpany", "baku stil kompani"]) {
    assert.equal(advise("company", value, catalog).value, "BAKU STEEL COMPANY", value);
    assert.equal(advise("query", value, catalog).value, "BAKU STEEL COMPANY", value);
  }
  assert.equal(liveCorrection("company", "Baku still", 10, catalog)?.value, "BAKU STEEL COMPANY");
  assert.equal(advise("company", "Baku still").value, "Baku Steel Company");
  assert.equal(advise("company", "Baku still", companies("Baku Steel Conpany")).value, "Baku Steel Conpany");
  assert.equal(advise("company", "Baku still", companies("Baku Steel Company MMC")).value, "Baku Steel Company MMC");
  assert.equal(advise("company", "Baku", catalog).value, "Baku");
});

test("the same rule applies to new names and respects legal forms, numbers and ambiguous choices", () => {
  const catalog = companies("Orion Steel Company LLC", "Qafqaz Steel Group MMC", "Liman İnşaat MMC", "Liman İnşaat ASC", "Orion 2 MMC");
  assert.equal(advise("company", "orion stil", catalog).value, "Orion Steel Company LLC");
  assert.equal(advise("company", "qafqaz still qrup", catalog).value, "Qafqaz Steel Group MMC");
  assert.equal(advise("company", "liman insaat asc", catalog).value, "Liman İnşaat ASC");
  const uncertain = advise("company", "liman insaat", catalog);
  assert.equal(uncertain.value, "liman insaat");
  assert.deepEqual(uncertain.suggestions.sort(), ["Liman İnşaat ASC", "Liman İnşaat MMC"]);
  assert.equal(advise("company", "Baku still", companies("BAKU STEEL COMPANY ASC", "BAKU STEEL COMPANY MMC")).value, "Baku still");
  assert.equal(advise("company", "Baku Still", companies("Baku Still", "Baku Steel Company")).value, "Baku Still");
  for (const s of ["Orion 3 MMC", "Orion", "Bakı", "Orion stil ASC", "AB-123", "AZ-77"]) {
    assert.equal(advise("company", s, catalog).value, s);
  }
  assert.equal(advise("company", "Baku Still", companies("Baku Steel Company MMC")).value, "Baku Steel Company MMC");
});

test("whole names work inside notes and mixed searches alongside ordinary language", () => {
  for (const kind of ["query", "text"] as const) {
    assert.equal(advise(kind, "baku still").value, "Baku Steel Company");
    assert.equal(advise(kind, "baku still sirketinden 2 masinlar geldi").value, "Baku Steel Company şirkətindən 2 maşın gəldi");
    assert.equal(advise(kind, "kazino").value, "Royale Casino");
    assert.equal(advise(kind, "halfmoon casino", companies("Halfmoon Casino")).value, "Halfmoon Casino");
    assert.equal(advise(kind, "business distrcit").value, "Business District");
  }
  assert.equal(advise("text", "Baku Steel Company, 90-AA-111").value, "Baku Steel Company, 90-AA-111");
  assert.equal(advise("text", "royale casino ucun yuk geldi").value, "Royale Casino üçün yük gəldi");
  assert.equal(advise("text", "masin geldi. baku still.").value, "Maşın gəldi. Baku Steel Company.");
  assert.equal(advise("text", "baku still <baku@example.org>").value, "Baku Steel Company <baku@example.org>");
  assert.equal(advise("text", "https://example.az/masin info@baku.com").value, "https://example.az/masin info@baku.com");
  assert.equal(advise("person", "ilqar eliyev", companies("İlqar Əliyev")).value, "İlqar Əliyev");
  assert.equal(advise("person", "ilqar", companies("İlqar Əliyev")).value, "İlqar");
});

test("new material, place, make, project and mixed query use the field's own vocabulary", () => {
  const rows = companies("Körpü tikintisi", "Orion Plaza", "Polad lövhə", "Silver Logistics MMC", "Liebherr");
  for (const [kind, typo, correct] of [
    ["material", "polad lovhe", "Polad lövhə"], ["place", "korpu tikintsi", "Körpü tikintisi"],
    ["project", "orion plza", "Orion Plaza"], ["make", "liebehrR", "Liebherr"],
    ["query", "polad lovhe", "Polad lövhə"], ["query", "silver logistics", "Silver Logistics MMC"],
    ["company", "silvre logistics mmc", "Silver Logistics MMC"],
  ] as const) assert.equal(advise(kind, typo, rows).value, correct, kind + " " + typo);
  assert.equal(advise("option", "kazino", companies("Hesabatlar")).value, "kazino");
  assert.equal(advise("company", "XYZ MMC", rows).value, "XYZ MMC");
});

test("correction does not substitute a different legal entity or consume punctuation, numbers or links", () => {
  const catalog = companies("Arzu Holding ASC", "Baku Steel Company MMC", "Polad İnşaat MMC", "Orion 20 MMC");
  for (const kind of ["text", "query", "company"] as const) {
    for (const name of ["Baku Steel Company ASC", "Arzu Holding MMC", "Polad İnşaat ASC", "Orion 2.0 MMC"]) {
      assert.equal(advise(kind, name, catalog).value, name, kind + " " + name);
    }
  }
  assert.equal(advise("text", "Baku Steel Company ASC ucun", catalog).value, "Baku Steel Company ASC üçün");
  assert.equal(advise("text", "kazino. baku still, 12.5 t", catalog).value, "Royale Casino. Baku Steel Company MMC, 12.5 t");
  assert.equal(advise("text", "baku still, https://example.org/a?b=c", catalog).value, "Baku Steel Company MMC, https://example.org/a?b=c");
});

test("scale project fields resolve incomplete names even when a legacy template is an exact match", () => {
  const projects = templateIndex(["Casino", "Caspian Mayer", "Venetian", "Rixos", "Villa 204"], [], "projects");
  for (const [input, name] of [
    ["Casino", "Royale Casino"], ["Royale Cas", "Royale Casino"], ["Venetian", "Venetian Harbour Mall"],
    ["Caspian Mayer", "Caspian Mayr"], ["Rixos", "Rixos"], ["Villa 204", "Villa 204"],
  ] as const) assert.equal(advise("project", input, projects).value, name, input);
  assert.equal(advise("place", "Venetian", projects).value, "Venetian");
});
