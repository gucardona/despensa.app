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
    expect(formatUnits(1, "pacote")).toBe("1 pacote");
    expect(formatUnits(3, "pacote")).toBe("3 pacotes");
    expect(formatUnits(2, "dúzia")).toBe("2 dúzias");
    expect(formatUnits(2, "kg")).toBe("2 kges");
    expect(formatUnits(2, "pães")).toBe("2 pães");
  });

  test("itemLine", () => {
    expect(itemLine({ measure: "mass", unitName: "pacote", unitContent: 5000, weighed: false, unitsAtHome: 2 })).toBe("2 pacotes · 10 kg");
    expect(itemLine({ measure: "count", unitName: "dúzia", unitContent: 12, weighed: false, unitsAtHome: 2 })).toBe("2 dúzias");
    expect(itemLine({ measure: "mass", unitName: "lote", unitContent: 1200, weighed: true, unitsAtHome: 1 })).toBe("1 lote");
    expect(itemLine({ measure: "volume", unitName: "caixinha", unitContent: 1000, weighed: false, unitsAtHome: 0 })).toBe("0 caixinhas · 0 ml");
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
