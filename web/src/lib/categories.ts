const emojis: Record<string, string> = {
  Mercearia: "🛒",
  Hortifruti: "🥬",
  "Carnes e ovos": "🥩",
  "Laticínios e frios": "🧀",
  Padaria: "🥖",
  Bebidas: "🥤",
  Congelados: "🧊",
  Limpeza: "🧴",
  Higiene: "🧼",
  Casa: "🏠",
  Pet: "🐾",
};

/** The catalog's emoji for a category (the item's icon); a generic one for a category of the person's own. */
export const categoryEmoji = (category: string) => emojis[category] ?? "📦";

/** The catalog's category order; categories outside it come after, alphabetically. */
export function categoryOrder(a: string, b: string): number {
  const names = Object.keys(emojis);
  const ia = names.indexOf(a);
  const ib = names.indexOf(b);
  if (ia === -1 && ib === -1) return a.localeCompare(b, "pt-BR");
  return (ia === -1 ? names.length : ia) - (ib === -1 ? names.length : ib);
}
