import type { Measure } from "../api/types";

const num = new Intl.NumberFormat("pt-BR", { maximumFractionDigits: 2 });

/** An amount in the base unit of a measure as people read it: "800 g", "1,2 kg", "500 ml", "2 L", "12 un". */
export function formatAmount(measure: Measure, base: number): string {
  if (measure === "count") return `${num.format(base)} un`;
  const [small, big] = measure === "mass" ? ["g", "kg"] : ["ml", "L"];
  return Math.abs(base) < 1000 ? `${num.format(base)} ${small}` : `${num.format(base / 1000)} ${big}`;
}

/** The plural of a purchase unit's name: "s" after a vowel, "es" after a consonant, unchanged after "s". */
function plural(name: string): string {
  if (/s$/i.test(name)) return name;
  return /[aeiouáéíóúâêôãõ]$/i.test(name) ? `${name}s` : `${name}es`;
}

/** A count of purchase units with its name: "1 pacote", "3 pacotes", "2 dúzias". */
export function formatUnits(n: number, unitName: string): string {
  return `${num.format(n)} ${n === 1 ? unitName : plural(unitName)}`;
}

/** What is at home of an item: "2 pacotes · 10 kg". Count and weighed items show only the units (a weighed lot has its own weight). */
export function itemLine(item: { measure: Measure; unitName: string; unitContent: number; weighed: boolean; unitsAtHome: number }): string {
  const units = formatUnits(item.unitsAtHome, item.unitName);
  if (item.measure === "count" || item.weighed) return units;
  return `${units} · ${formatAmount(item.measure, item.unitsAtHome * item.unitContent)}`;
}

/** The forecast in words: "acabou", "acaba hoje", "acaba amanhã", "acaba em 4 dias"; empty when there is no forecast. */
export function daysLeftLabel(daysLeft: number | null, unitsAtHome: number): string {
  if (unitsAtHome <= 0) return "acabou";
  if (daysLeft === null) return "";
  if (daysLeft <= 0) return "acaba hoje";
  if (daysLeft === 1) return "acaba amanhã";
  return `acaba em ${daysLeft} dias`;
}
