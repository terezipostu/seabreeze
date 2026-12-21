/** Stable numbers in the leadership list. Positions are not database project IDs. */
export const CONSTRUCTION_PROJECTS: readonly string[] = [
  "Qubadlı rayonu, Dondarlı kəndi",
  "Royale Casino",
  "Venetian Harbour Mall",
  "Rixos Villas",
  "Rixos Hotel",
  "Halfmoon Residential Apartments",
  "Halfmoon Casino",
  "200 Villa",
  "Park Residence 4",
  "Park Residence 5",
  "Parking 2",
  "Parking 3",
  "Five Stones",
  "Palm Beach",
  "Skyline",
  "Sky Park",
  "Dreamliner",
  "Garden Residence",
  "Prime Residence",
  "Miami Residence",
  "Park Residence 3",
  "Halfmoon Branded Apartments",
  "Light House 2",
  "Satış ofisi (Ağ Şəhər)",
  "Satış ofisi (Nizami küçəsi, 156–158)",
  "Satış ofisi (Üzeyir Hacıbəyli küçəsi, 33/35)",
  "Lighthouse 4 (salon 15/25)",
  "Parking — Post 74",
  "The Grand (avtoyuma)",
  "Villa 39",
  "White Residence",
  "White Residence (yeni şambo)",
  "Caspian Mayr",
  "Market və çörək sexi (Polo Rezidense)",
  "Orlov hamamı",
  "Villa 92",
  "6 kottec",
  "Box City (ofis)",
  "Del Mare Beach Club",
  "Modern Villa — A",
  "Summer Pool Club",
  "Woodville (hovuz)",
  "Woodville (qalıq işləri)",
  "150 Cottages",
  "47 Cottages",
  "Böyük qazanxana və su anbarı",
  "Cottage 24/25",
  "Del Mare (qarşısındakı hovuz)",
  "Dream Hotel",
  "Garden Beach",
  "Kotteclər arasındakı yol",
  "Marina Food Court",
  "Palm Beach (qarşısındakı hovuz)",
  "Stuff House",
  "Fəhlə yeməkxanası",
  "Jara Fitness",
  "Marina Bay",
  "Marina landşaft",
  "Monte-Carlo",
  "Montenegro",
  "8–9 arası yol",
  "Beach Club",
  "Business District",
  "Fitness Village (32-ci dalan)",
  "Padel Center",
  "Sky Breeze Şahdağ",
  "Ağdam rayonu, Eyvazxanbəyli",
  "Füzuli rayonu, Pirəhmədli",
  "Hadrut",
  "Xocalı",
  "Prime Residence 2",
  "Qubadlı rayonu, Xanlıq",
];

export type ConstructionWeights = { scaleKg: number; documentKg: number };
// A record may have only an exit or just its imported accounting date.
// The count of records therefore differs from both entry and exit counts.
export type ConstructionFigures = ConstructionWeights & { records: number; entries: number; exits: number; onSite: number };

/** One aggregate per project, operation and distinct set of goods.
 * Matching multiple materials on a single ticket must count it only once.
 * Mixed loads without a reliable split keep their weight on the group. */
export type ConstructionGroup = ConstructionFigures & {
  documents?: number;
  project: number;
  operation: string;
  // Keys are the stored units (pcs, m, m3, etc.). Never add different units.
  materials: (ConstructionWeights & { name: string; quantities?: Record<string, number> })[];
};
