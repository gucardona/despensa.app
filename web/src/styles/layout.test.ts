import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const css = readFileSync(join(__dirname, "..", "styles.css"), "utf8");

describe("small phones", () => {
  it("each tab can shrink, and its label ends in an ellipsis instead of spilling into the next one", () => {
    expect(css).toMatch(/\.tabbar-pill a\s*\{[^}]*min-width:\s*0[^}]*font-size:\s*clamp\(/);
    expect(css).toMatch(/\.tab-label\s*\{[^}]*overflow:\s*hidden[^}]*text-overflow:\s*ellipsis[^}]*white-space:\s*nowrap/);
  });

  it("sheets size by the dynamic viewport, with a vh fallback", () => {
    expect(css).toMatch(/dialog\.sheet\s*\{[^}]*max-height:\s*92vh;\s*max-height:\s*92dvh/);
    expect(css).toMatch(/dialog\.sheet\s*\{[^}]*height:\s*100vh;\s*height:\s*100dvh/);
  });

  it("the page clears the notch at the top", () => {
    expect(css).toMatch(/\.main\s*\{[^}]*padding:\s*calc\(20px \+ env\(safe-area-inset-top\)\)/);
  });
});

describe("tap targets", () => {
  it("the casa button, chips and the avatar grow their hit area to 44px without growing their look", () => {
    expect(css).toMatch(/\.casa-btn::after, \.chip::after\s*\{[^}]*position:\s*absolute;\s*inset:\s*-8px 0/);
    expect(css).toMatch(/\.avatar::after\s*\{[^}]*position:\s*absolute;\s*inset:\s*-4px/);
    expect(css).toMatch(/\.casa-btn, \.chip, \.avatar\s*\{[^}]*position:\s*relative/);
  });
});

describe("rows with a single text column", () => {
  it("a row whose only child is the text spans every column instead of the 28px emoji one", () => {
    expect(css).toMatch(/\.row > \.pantry-text:only-child\s*\{[^}]*grid-column:\s*1\s*\/\s*-1/);
  });
});

describe("read-only controls", () => {
  it("a disabled segmented control looks inactive", () => {
    expect(css).toMatch(/\.segmented button:disabled\s*\{[^}]*opacity:/);
  });
});
