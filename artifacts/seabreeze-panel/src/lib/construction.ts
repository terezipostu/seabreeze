import { CONSTRUCTION_PROJECTS, type ConstructionFigures, type ConstructionGroup } from "@workspace/scale";

export type WeightKey = "scaleKg" | "documentKg";
export type Filters = { projects: string[]; materials: string[]; operations: string[] };
export const NO_FILTERS: Filters = { projects: [], materials: [], operations: [] };
export const projects = CONSTRUCTION_PROJECTS.map((name, i) => ({ name, id: i + 1 }));
export type Project = typeof projects[number] & ConstructionFigures;
export type Material = ConstructionFigures & { name: string };
const zero = (): ConstructionFigures => ({ entries: 0, exits: 0, onSite: 0, scaleKg: 0, documentKg: 0 });

function add(target: ConstructionFigures, row: ConstructionFigures) {
  target.entries += row.entries;
  target.exits += row.exits;
  target.onSite += row.onSite;
  target.scaleKg += row.scaleKg;
  target.documentKg += row.documentKg;
}

export function summarize(rows: ConstructionGroup[], filters: Filters) {
  const total = zero();
  const byProject = projects.map(project => ({ ...project, ...zero() }));
  const byMaterial = new Map<string, Material>();
  const selected = new Set(filters.projects);
  const materials = new Set(filters.materials);
  const operations = new Set(filters.operations);
  const visible = (p: Project) => !selected.size || selected.has(String(p.id));
  for (const group of rows) {
    const project = byProject[group.project - 1];
    if (!project || !visible(project) || (operations.size && !operations.has(group.operation))) continue;
    const matched = materials.size ? group.materials.filter(m => materials.has(m.name)) : group.materials;
    if (!matched.length) continue;
    // Count trips once across selected goods. Retain the whole weight only
    // when every material of a ticket is included in the selection.
    const figures = { ...group, scaleKg: 0, documentKg: 0 };
    for (const part of matched) {
      const item = byMaterial.get(part.name) ?? { name: part.name, ...zero() };
      add(item, { ...group, ...part });
      byMaterial.set(part.name, item);
      figures.scaleKg += part.scaleKg;
      figures.documentKg += part.documentKg;
    }
    const values = matched.length === group.materials.length ? group : figures;
    add(total, values);
    add(project, values);
  }
  const items = byProject.filter(visible);
  const active = items.filter(p => p.entries || p.exits || p.onSite || p.scaleKg || p.documentKg);
  return { total, items, active, materials: [...byMaterial.values()] };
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

export function matches(name: string, search: string, id?: number) {
  const fold = (s: string) => s.toLocaleLowerCase("az").replaceAll("ı", "i").replaceAll("ə", "e")
    .normalize("NFD").replace(/\p{M}/gu, "").trim();
  return (id !== undefined && String(id) === search.trim()) || fold(name).includes(fold(search));
}
