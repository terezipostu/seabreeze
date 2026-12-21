import { CONSTRUCTION_PROJECTS, SCALE_PROJECT_ALIASES, type ConstructionFigures, type ConstructionGroup } from "@workspace/scale";

export type WeightKey = "scaleKg" | "documentKg" | "total";
export const weightOf = (r: ConstructionFigures, k: WeightKey) => k === "total" ? r.scaleKg + r.documentKg : r[k];
export type Filters = { projects: string[]; materials: string[]; operations: string[] };
export const NO_FILTERS: Filters = { projects: [], materials: [], operations: [] };
export const projects = CONSTRUCTION_PROJECTS.map((name, i) => ({ name, id: i + 1 }));
export type Project = typeof projects[number] & Figures;
export type Material = Figures & { name: string };
export type Figures = ConstructionFigures & { documents: number; quantities: Record<string, number> };
const zero = (): Figures => ({ records: 0, documents: 0, entries: 0, exits: 0, onSite: 0, scaleKg: 0, documentKg: 0, quantities: {} });

function addQuantities(target: Figures, quantities?: Figures["quantities"]) {
  if (!quantities) return;
  for (const [unit, value] of Object.entries(quantities)) {
    target.quantities[unit] = (target.quantities[unit] ?? 0) + value;
  }
}

export function toggleMaterial(selected: string[], name: string) {
  return selected.includes(name) ? selected.filter(item => item !== name) : [...selected, name];
}

function add(target: Figures, row: ConstructionFigures & { documents?: number }) {
  target.records += row.records;
  target.documents += row.documents ?? 0;
  target.entries += row.entries;
  target.exits += row.exits;
  target.onSite += row.onSite;
  target.scaleKg += row.scaleKg;
  target.documentKg += row.documentKg;
}

export function summarize(rows: ConstructionGroup[], filters: Filters) {
  const total = zero();
  const materialTotal = zero();
  const byProject = projects.map(project => ({ ...project, ...zero() }));
  const byMaterial = new Map<string, Material>();
  const selected = new Set(filters.projects);
  const materials = new Set(filters.materials);
  const operations = new Set(filters.operations);
  const visible = (p: Project) => !selected.size || selected.has(String(p.id));
  for (const group of rows) {
    const project = byProject[group.project - 1];
    if (!project || !visible(project) || (operations.size && !operations.has(group.operation))) continue;
    if (!group.materials.length) continue;
    // The cards compare all materials for this period, project and operation.
    // Their percentages always use the original ticket weights.
    add(materialTotal, group);
    let matched = 0;
    const figures = { ...group, scaleKg: 0, documentKg: 0 };
    for (const part of group.materials) {
      const item = byMaterial.get(part.name) ?? { name: part.name, ...zero() };
      add(item, { ...group, ...part });
      addQuantities(item, part.quantities);
      addQuantities(materialTotal, part.quantities);
      byMaterial.set(part.name, item);
      if (materials.size && !materials.has(part.name)) continue;
      addQuantities(project, part.quantities);
      addQuantities(total, part.quantities);
      matched++;
      figures.scaleKg += part.scaleKg;
      figures.documentKg += part.documentKg;
    }
    // Count trips once. Retain a mixed ticket's full weight only for a full match.
    if (!matched) continue;
    const values = matched === group.materials.length ? group : figures;
    add(total, values);
    add(project, values);
  }
  const items = byProject.filter(visible);
  const active = items.filter(p => p.records || p.entries || p.exits || p.onSite || p.scaleKg || p.documentKg || Object.keys(p.quantities).length);
  const cards = [...byMaterial.values()];
  return {
    total, items, active,
    materials: materials.size ? cards.filter(m => materials.has(m.name)) : cards,
    breakdown: { items: cards, total: materialTotal },
  };
}

export function searchChoices<T extends { id?: number }>(items: T[], search: string, label: (item: T) => string) {
  const query = search.trim();
  if (!query) return items;
  const found = items.filter(item => matches(label(item), query, item.id));
  // A project number takes precedence over digits in a street address.
  const index = found.findIndex(item => String(item.id) === query);
  if (index > 0) found.unshift(...found.splice(index, 1));
  return found;
}

const fold = (s: string) => s.toLocaleLowerCase("az").replaceAll("ı", "i").replaceAll("ə", "e")
  .normalize("NFD").replace(/\p{M}/gu, "").replace(/[–—]/gu, "-").trim().replace(/\s+/gu, " ");
const aliases = new Map<string, string[]>(SCALE_PROJECT_ALIASES.map(([name, ...other]) => [name, other.map(fold)]));

export function matches(name: string, search: string, id?: number) {
  const query = fold(search);
  return fold(name).includes(query) || (id !== undefined &&
    (String(id) === query || !!aliases.get(name)?.some(value => value.includes(query))));
}
