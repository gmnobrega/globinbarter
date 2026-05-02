import { CATALOG_ITEMS, CATALOG_VERSION } from "./catalog-data.js";
import type { CatalogItem, Tier, UserStock } from "./types.js";

export { CATALOG_ITEMS, CATALOG_VERSION };

export const STOCK_VERSION = 1;
export const SUPPORTED_CATALOG_TIERS = [1, 2, 3, 4] as const;

export class StockValidationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "StockValidationError";
  }
}

export const ITEMS_BY_ID = new Map<string, CatalogItem>(
  CATALOG_ITEMS.map((item) => [item.id, item])
);

export const ITEMS_BY_TIER = new Map<Tier, CatalogItem[]>();

for (const item of CATALOG_ITEMS) {
  const tierItems = ITEMS_BY_TIER.get(item.tier) ?? [];
  tierItems.push(item);
  ITEMS_BY_TIER.set(item.tier, tierItems);
}

for (const tierItems of ITEMS_BY_TIER.values()) {
  tierItems.sort((left, right) => left.displayOrder - right.displayOrder);
}

export function getCatalogItem(itemId: string): CatalogItem {
  const item = ITEMS_BY_ID.get(itemId);

  if (!item) {
    throw new StockValidationError(`Unknown item id: ${itemId}`);
  }

  return item;
}

export function getItemsByTier(tier: Tier): CatalogItem[] {
  return ITEMS_BY_TIER.get(tier) ?? [];
}

export function createZeroStock(): UserStock {
  return {
    version: STOCK_VERSION,
    catalogVersion: CATALOG_VERSION,
    quantities: Object.fromEntries(CATALOG_ITEMS.map((item) => [item.id, 0]))
  };
}

export function cloneStock(stock: UserStock): UserStock {
  return {
    version: STOCK_VERSION,
    catalogVersion: stock.catalogVersion,
    quantities: { ...stock.quantities }
  };
}

export function normalizeImportedStock(value: unknown): UserStock {
  if (!isPlainObject(value)) {
    throw new StockValidationError("Import must be a JSON object.");
  }

  if (value.version !== STOCK_VERSION) {
    throw new StockValidationError(`Import version must be ${STOCK_VERSION}.`);
  }

  if (value.catalogVersion !== CATALOG_VERSION) {
    throw new StockValidationError(`Import catalogVersion must be ${CATALOG_VERSION}.`);
  }

  if (!isPlainObject(value.quantities)) {
    throw new StockValidationError("Import quantities must be an object.");
  }

  const importedQuantities = value.quantities as Record<string, unknown>;
  const normalized = createZeroStock();

  for (const [itemId, quantity] of Object.entries(importedQuantities)) {
    if (!ITEMS_BY_ID.has(itemId)) {
      throw new StockValidationError(`Import contains unknown item id: ${itemId}`);
    }

    if (typeof quantity !== "number" || !Number.isInteger(quantity) || quantity < 0) {
      throw new StockValidationError(`Quantity for ${itemId} must be a non-negative integer.`);
    }

    normalized.quantities[itemId] = quantity;
  }

  return normalized;
}

export function summarizeStock(stock: UserStock): string {
  return SUPPORTED_CATALOG_TIERS.map((tier) => {
    const items = getItemsByTier(tier);
    const totalQuantity = items.reduce((sum, item) => sum + (stock.quantities[item.id] ?? 0), 0);
    const nonZeroItems = items.filter((item) => (stock.quantities[item.id] ?? 0) > 0).length;
    return `T${tier}: ${nonZeroItems}/${items.length} items, ${totalQuantity} total`;
  }).join("\n");
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
