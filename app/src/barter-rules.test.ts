import { describe, expect, it } from "vitest";
import {
  applyBarterToStock,
  getDefaultTradeCount,
  getOutputRatios
} from "./barter-rules.js";
import { createZeroStock } from "./catalog.js";

describe("barter rules", () => {
  it("applies variable T1/T2 ratios and fixed T3 ratio", () => {
    const stock = createZeroStock();
    stock.quantities["t1-rosa-azul-seca"] = 10;
    stock.quantities["t3-ampulheta-antiga"] = 10;

    const t1Result = applyBarterToStock(stock, {
      sourceItemId: "t1-rosa-azul-seca",
      destinationItemId: "t2-marmita-da-vila-da-ilha",
      trades: 10,
      outputRatio: 3
    });

    expect(t1Result.stock.quantities["t1-rosa-azul-seca"]).toBe(0);
    expect(t1Result.stock.quantities["t2-marmita-da-vila-da-ilha"]).toBe(30);

    const t3Result = applyBarterToStock(stock, {
      sourceItemId: "t3-ampulheta-antiga",
      destinationItemId: "t4-elmo-da-cavalaria-naval",
      trades: 10,
      outputRatio: 2
    });

    expect(t3Result.stock.quantities["t3-ampulheta-antiga"]).toBe(0);
    expect(t3Result.stock.quantities["t4-elmo-da-cavalaria-naval"]).toBe(20);
  });

  it("rejects insufficient source stock and invalid ratios", () => {
    const stock = createZeroStock();
    stock.quantities["t2-marmita-da-vila-da-ilha"] = 1;

    expect(() =>
      applyBarterToStock(stock, {
        sourceItemId: "t2-marmita-da-vila-da-ilha",
        destinationItemId: "t3-ampulheta-antiga",
        trades: 2,
        outputRatio: 2
      })
    ).toThrow(/not enough/i);

    expect(() =>
      applyBarterToStock(stock, {
        sourceItemId: "t2-marmita-da-vila-da-ilha",
        destinationItemId: "t3-ampulheta-antiga",
        trades: 1,
        outputRatio: 4
      })
    ).toThrow(/output ratio/i);
  });

  it("keeps default trade counts editable but biased to maximums", () => {
    expect(getOutputRatios(1)).toEqual([2, 3]);
    expect(getOutputRatios(2)).toEqual([2, 3]);
    expect(getOutputRatios(3)).toEqual([2]);
    expect(getDefaultTradeCount(1, 99)).toBe(10);
    expect(getDefaultTradeCount(2, 99)).toBe(10);
    expect(getDefaultTradeCount(3, 99)).toBe(10);
    expect(getDefaultTradeCount(1, 4)).toBe(4);
    expect(getDefaultTradeCount(4, 99)).toBe(6);
  });
});
