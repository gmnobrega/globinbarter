import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { createZeroStock } from "./catalog.js";
import { StockStore } from "./store.js";

let tempDir: string | undefined;

afterEach(() => {
  if (tempDir) {
    rmSync(tempDir, { recursive: true, force: true });
    tempDir = undefined;
  }
});

describe("StockStore", () => {
  it("keeps one stock per Discord user and applies barters transactionally", () => {
    tempDir = mkdtempSync(join(tmpdir(), "bdo-barter-test-"));
    const store = new StockStore(join(tempDir, "stock.sqlite"));

    const userAStock = createZeroStock();
    userAStock.quantities["t1-rosa-azul-seca"] = 10;
    store.saveStock("user-a", userAStock);

    const userBStock = createZeroStock();
    userBStock.quantities["t1-rosa-azul-seca"] = 5;
    store.saveStock("user-b", userBStock);

    store.applyBarter("user-a", {
      sourceItemId: "t1-rosa-azul-seca",
      destinationItemId: "t2-marmita-da-vila-da-ilha",
      trades: 10,
      outputRatio: 2
    });

    expect(store.getStock("user-a")?.quantities["t1-rosa-azul-seca"]).toBe(0);
    expect(store.getStock("user-a")?.quantities["t2-marmita-da-vila-da-ilha"]).toBe(20);
    expect(store.getStock("user-b")?.quantities["t1-rosa-azul-seca"]).toBe(5);

    store.close();
  });
});
