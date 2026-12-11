const ACCENTS: Record<string, string> = {
  á: "a", à: "a", â: "a", ã: "a", ä: "a",
  é: "e", è: "e", ê: "e", ë: "e",
  í: "i", ì: "i", î: "i", ï: "i",
  ó: "o", ò: "o", ô: "o", õ: "o", ö: "o",
  ú: "u", ù: "u", û: "u", ü: "u",
  ç: "c",
};

/** Lower-cases s, removes Portuguese accents and collapses whitespace: the mirror of `catalog.Fold` in the Go API. */
export function fold(s: string): string {
  const plain = s.toLowerCase().replace(/[áàâãäéèêëíìîïóòôõöúùûüç]/g, (ch) => ACCENTS[ch]);
  return plain.split(/\s+/).filter(Boolean).join(" ");
}
