/** How often an entry is eaten, as a row reads it: "todos os dias" or "5 dias por semana". */
export const daysText = (days: number) => (days === 7 ? "todos os dias" : `${days} ${days === 1 ? "dia" : "dias"} por semana`);
