import { expect, test } from "vitest";
import { fold } from "./fold";

test("fold lower-cases, strips Portuguese accents and collapses whitespace like the backend", () => {
  expect(fold("  Feijão   PRETO ")).toBe("feijao preto");
  expect(fold("Açúcar")).toBe("acucar");
  expect(fold("Coração")).toBe("coracao");
  expect(fold("Limões")).toBe("limoes");
  expect(fold("Pão de Açúcar à ê ï ô ü")).toBe("pao de acucar a e i o u");
});
