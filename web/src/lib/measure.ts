import type { Measure } from "../api/types";

const num = new Intl.NumberFormat("pt-BR", { maximumFractionDigits: 2 });

/** An amount in the base unit of a measure as people read it: "800 g", "1,2 kg", "500 ml", "2 L", "12 un". */
export function formatAmount(measure: Measure, base: number): string {
  if (measure === "count") return `${num.format(base)} un`;
  const [small, big] = measure === "mass" ? ["g", "kg"] : ["ml", "L"];
  return Math.abs(base) < 1000 ? `${num.format(base)} ${small}` : `${num.format(base / 1000)} ${big}`;
}

/** The plural of a purchase unit's name: "ão" → "ões", "il" → "is", "s" after a vowel, "es" after a consonant, unchanged after "s" and for "un". */
function plural(name: string): string {
  if (/^un$/i.test(name) || /s$/i.test(name)) return name; // "un" is an abbreviation: it does not inflect
  if (/ão$/i.test(name)) return `${name.slice(0, -2)}ões`;
  if (/il$/i.test(name)) return `${name.slice(0, -2)}is`;
  return /[aeiouáéíóúâêôãõ]$/i.test(name) ? `${name}s` : `${name}es`;
}

/** A count of purchase units with its name: "1 pacote", "3 pacotes", "2 dúzias"; a unit that is itself a measure ("kg", "L") reads as an amount: "1,5 kg". */
export function formatUnits(n: number, unitName: string): string {
  const measured: Record<string, [Measure, number]> = { g: ["mass", 1], kg: ["mass", 1000], ml: ["volume", 1], l: ["volume", 1000] };
  const m = measured[unitName.toLowerCase()];
  if (m) return formatAmount(m[0], n * m[1]);
  return `${num.format(n)} ${n === 1 ? unitName : plural(unitName)}`;
}

/** What is at home of an item: "2 pacotes · 10 kg" for packaged goods, "1,2 kg" for a weighed item, only the units for a count item. */
export function itemLine(item: { measure: Measure; unitName: string; weighed: boolean; unitsAtHome: number; contentAtHome: number }): string {
  if (item.measure === "count") return formatUnits(item.unitsAtHome, item.unitName);
  if (item.weighed) return formatAmount(item.measure, item.contentAtHome);
  return `${formatUnits(item.unitsAtHome, item.unitName)} · ${formatAmount(item.measure, item.contentAtHome)}`;
}

/** The forecast in words: "acabou", "acaba hoje", "acaba amanhã", "acaba em 4 dias"; empty when there is no forecast. */
export function daysLeftLabel(daysLeft: number | null, unitsAtHome: number): string {
  if (unitsAtHome <= 0) return "acabou";
  if (daysLeft === null) return "";
  if (daysLeft <= 0) return "acaba hoje";
  if (daysLeft === 1) return "acaba amanhã";
  return `acaba em ${daysLeft} dias`;
}
