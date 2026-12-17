import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { formatDay, today, yesterday } from "./dates";

describe("dates", () => {
  beforeEach(() => { vi.useFakeTimers(); vi.setSystemTime(new Date(2026, 0, 1, 9, 30)); });
  afterEach(() => vi.useRealTimers());

  it("reads today and yesterday in the local calendar, across a year boundary", () => {
    expect(today()).toBe("2026-01-01");
    expect(yesterday()).toBe("2025-12-31");
  });

  it("formats a day the Brazilian way", () => expect(formatDay("2026-12-01")).toBe("01/12/2026"));
});
