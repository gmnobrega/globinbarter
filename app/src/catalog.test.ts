import { describe, expect, it } from "vitest";
import {
  CATALOG_ITEMS,
  CATALOG_VERSION,
  createZeroStock,
  normalizeImportedStock
} from "./catalog.js";

describe("catalog", () => {
  it("contains the PT-BR T1-T4 MVP catalog", () => {
    expect(CATALOG_VERSION).toBe("ptbr-red-t1-t4-mvp");
    expect(CATALOG_ITEMS).toHaveLength(56);

    for (const tier of [1, 2, 3, 4]) {
      expect(CATALOG_ITEMS.filter((item) => item.tier === tier)).toHaveLength(14);
    }

    expect(CATALOG_ITEMS[0]).toMatchObject({
      id: "t1-rosa-azul-seca",
      name: "[Nível 1] Rosa Azul Seca"
    });
  });

  it("creates a zeroed stock for every catalog item", () => {
    const stock = createZeroStock();

    expect(Object.keys(stock.quantities)).toHaveLength(56);
    expect(Object.values(stock.quantities).every((quantity) => quantity === 0)).toBe(true);
    expect(normalizeImportedStock(stock)).toEqual(stock);
  });

  it("normalizes a valid partial import and rejects unsafe quantities", () => {
    const imported = normalizeImportedStock({
      version: 1,
      catalogVersion: CATALOG_VERSION,
      quantities: {
        "t1-rosa-azul-seca": 12
      }
    });

    expect(imported.quantities["t1-rosa-azul-seca"]).toBe(12);
    expect(imported.quantities["t1-espinha-de-peixe-gigante"]).toBe(0);

    expect(() =>
      normalizeImportedStock({
        version: 1,
        catalogVersion: CATALOG_VERSION,
        quantities: {
          unknown: 1
        }
      })
    ).toThrow(/unknown item/i);

    for (const badQuantity of [-1, 1.5, "1"]) {
      expect(() =>
        normalizeImportedStock({
          version: 1,
          catalogVersion: CATALOG_VERSION,
          quantities: {
            "t1-rosa-azul-seca": badQuantity
          }
        })
      ).toThrow(/non-negative integer/i);
    }
  });
});
