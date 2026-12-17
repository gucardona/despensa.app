// Mirrors the API contract (docs/superpowers/specs/2026-12-11-despensa-v1-design.md).

export type Role = "owner" | "editor" | "reader";

export interface User {
  id: number;
  name: string;
  email: string;
}

export interface Casa {
  id: number;
  name: string;
  role: Role;
  ownerName: string;
}

export interface Me {
  user: User;
  casas: Casa[];
}

export interface Member {
  userId: number;
  name: string;
  email: string;
  role: Role;
}

export type Measure = "mass" | "volume" | "count";

export type ForecastUsed = "consumption" | "diet" | "";

/** The forecast of an item; a null rate means there is no such rate. */
export interface ForecastDTO {
  dietRate: number | null;
  measuredRate: number | null;
  measures: number;
  used: ForecastUsed;
  daysLeft: number | null;
  toBuy: number;
  disagree: boolean;
}

export interface ItemDTO {
  id: number;
  catalogKey: string | null;
  name: string;
  category: string;
  measure: Measure;
  unitName: string;
  unitContent: number;
  weighed: boolean;
  yieldBp: number | null;
  forecastSource: "auto" | "consumption" | "diet" | null;
  note: string;
  archived: boolean;
  unitsAtHome: number;
  /** The content of the unfinished units, in base units (g, ml or un). */
  contentAtHome: number;
  forecast: ForecastDTO;
}

export interface UnitDTO {
  id: number;
  content: number;
  origin: string;
  acquiredOn: string;
  finishedOn: string | null;
  endReason: string | null;
}

export interface ItemDetailDTO extends ItemDTO {
  history: UnitDTO[];
}

/** An item as its sheet shows it: the detail, or only the list's copy (offline), whose history is null because it is not known. */
export type ItemView = ItemDTO & { history: UnitDTO[] | null };

/** A generic item of the built-in catalog. */
export interface CatalogEntry {
  key: string;
  name: string;
  category: string;
  measure: Measure;
  unitName: string;
  unitContent: number;
  weighed: boolean;
  yieldBp?: number;
  aliases?: string[];
}

/** The answer of the catalog search: the casa's own items first, then catalog entries it has no item for. */
export interface CatalogSearch {
  items: ItemDTO[];
  catalog: CatalogEntry[];
}

/** What the person chose in the item search. */
export type ItemPick = { item: ItemDTO } | { entry: CatalogEntry } | { create: string };

export interface ListEntryDTO {
  itemId: number;
  name: string;
  measure: Measure;
  unitName: string;
  unitContent: number;
  weighed: boolean;
  quantity: number;
  daysLeft: number | null;
  manual: boolean;
  addedBy: string | null;
}

export interface ListGroupDTO {
  category: string;
  emoji: string;
  entries: ListEntryDTO[];
}

export interface BoughtDTO {
  opId: string;
  itemId: number;
  name: string;
  quantity: number;
  content: number;
  unitName: string;
  measure: Measure;
}

export interface ListDTO {
  periodDays: number;
  groups: ListGroupDTO[];
  boughtToday: BoughtDTO[];
}

export interface DietEntryDTO {
  id: number;
  itemId: number;
  name: string;
  measure: Measure;
  amount: number;
  daysPerWeek: number;
}

export interface MealDTO {
  id: number;
  name: string;
  position: number;
  entries: DietEntryDTO[];
}

/** The raw daily need of an item over all meals, after the yield. */
export interface PerItemDTO {
  itemId: number;
  name: string;
  measure: Measure;
  dailyRaw: number;
}

export interface MealsDTO {
  meals: MealDTO[];
  perItem: PerItemDTO[];
}

export interface Settings {
  periodDays: number;
  forecastSource: "auto" | "consumption" | "diet";
}

/** The answer to one quick op. */
export interface OpResult {
  opId: string;
  status: "applied" | "skipped" | "rejected";
  message?: string;
  unitIds?: number[];
}
