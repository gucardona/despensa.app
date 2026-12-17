import { describe, expect, test } from "vitest";
import { daysLeftLabel, formatAmount, formatUnits, itemLine } from "./measure";

describe("measure", () => {
  test("formatAmount", () => {
    expect(formatAmount("mass", 800)).toBe("800 g");
    expect(formatAmount("mass", 1200)).toBe("1,2 kg");
    expect(formatAmount("mass", 10000)).toBe("10 kg");
    expect(formatAmount("volume", 2000)).toBe("2 L");
    expect(formatAmount("volume", 500)).toBe("500 ml");
    expect(formatAmount("count", 12)).toBe("12 un");
  });

  test("formatUnits", () => {
    expect(formatUnits(6, "un")).toBe("6 un");
    expect(formatUnits(1, "un")).toBe("1 un");
    expect(formatUnits(1, "pacote")).toBe("1 pacote");
    expect(formatUnits(3, "pacote")).toBe("3 pacotes");
    expect(formatUnits(2, "dúzia")).toBe("2 dúzias");
    expect(formatUnits(1, "kg")).toBe("1 kg");
    expect(formatUnits(2, "kg")).toBe("2 kg");
    expect(formatUnits(1.5, "kg")).toBe("1,5 kg");
    expect(formatUnits(2, "L")).toBe("2 L");
    expect(formatUnits(2, "botijão")).toBe("2 botijões");
    expect(formatUnits(2, "galão")).toBe("2 galões");
    expect(formatUnits(2, "refil")).toBe("2 refis");
    expect(formatUnits(2, "lápis")).toBe("2 lápis");
    expect(formatUnits(2, "caixa")).toBe("2 caixas");
    expect(formatUnits(2, "pães")).toBe("2 pães");
  });

  test("itemLine", () => {
    const base = { weighed: false, contentAtHome: 10000 };
    expect(itemLine({ ...base, measure: "mass", unitName: "pacote", unitsAtHome: 2 })).toBe("2 pacotes · 10 kg");
    expect(itemLine({ ...base, measure: "mass", unitName: "pacote", unitsAtHome: 2, contentAtHome: 7500 })).toBe("2 pacotes · 7,5 kg"); // units with custom content
    expect(itemLine({ ...base, measure: "count", unitName: "dúzia", unitsAtHome: 2, contentAtHome: 24 })).toBe("2 dúzias");
    expect(itemLine({ ...base, measure: "mass", unitName: "kg", weighed: true, unitsAtHome: 1, contentAtHome: 1200 })).toBe("1,2 kg");
    expect(itemLine({ ...base, measure: "volume", unitName: "caixinha", unitsAtHome: 0, contentAtHome: 0 })).toBe("0 caixinhas · 0 ml");
  });

  test("daysLeftLabel", () => {
    expect(daysLeftLabel(0, 0)).toBe("acabou");
    expect(daysLeftLabel(0, 1)).toBe("acaba hoje");
    expect(daysLeftLabel(1, 1)).toBe("acaba amanhã");
    expect(daysLeftLabel(4, 1)).toBe("acaba em 4 dias");
    expect(daysLeftLabel(null, 2)).toBe("");
    expect(daysLeftLabel(null, 0)).toBe("acabou");
  });
});
