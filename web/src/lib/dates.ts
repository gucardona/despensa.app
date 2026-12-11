const pad = (n: number) => String(n).padStart(2, "0");

/** A date as the API reads it: "2026-12-11", in the device's local calendar. */
export function isoDay(d: Date): string {
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

/** Today as "YYYY-MM-DD". */
export const today = () => isoDay(new Date());

/** Yesterday as "YYYY-MM-DD". */
export function yesterday(): string {
  const d = new Date();
  d.setDate(d.getDate() - 1);
  return isoDay(d);
}

/** "2026-12-01" as people read it in Brazil: "01/12/2026". */
export function formatDay(iso: string): string {
  const [y, m, d] = iso.split("-");
  return `${d}/${m}/${y}`;
}
