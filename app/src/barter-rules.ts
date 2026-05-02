import {
  cloneStock,
  getCatalogItem,
  getItemsByTier
} from "./catalog.js";
import type { BarterRequest, BarterResult, Tier, UserStock } from "./types.js";

export const DEFAULT_TRADE_COUNTS_BY_SOURCE_TIER: Record<Tier, number> = {
  1: 10,
  2: 10,
  3: 10,
  // Future T4+ catalog entries can override this when exact 5-vs-6 routes are known.
  4: 6,
  5: 6,
  6: 6,
  7: 1
};

export class BarterError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "BarterError";
  }
}

export function getDestinationTier(sourceTier: Tier): Tier {
  if (sourceTier >= 7) {
    throw new BarterError("Tier 7 items cannot be bartered into a higher tier.");
  }

  return (sourceTier + 1) as Tier;
}

export function getOutputRatios(sourceTier: Tier): number[] {
  if (sourceTier === 1 || sourceTier === 2) {
    return [2, 3];
  }

  if (sourceTier === 3) {
    return [2];
  }

  if (sourceTier >= 4 && sourceTier <= 6) {
    return [1];
  }

  return [];
}

export function getDefaultTradeCount(sourceTier: Tier, ownedQuantity: number): number {
  const tierDefault = DEFAULT_TRADE_COUNTS_BY_SOURCE_TIER[sourceTier];

  if (ownedQuantity > 0) {
    return Math.min(ownedQuantity, tierDefault);
  }

  return tierDefault;
}

export function isSourceTierEnabled(sourceTier: Tier): boolean {
  if (sourceTier < 1 || sourceTier >= 7) {
    return false;
  }

  return getItemsByTier(sourceTier).length > 0 && getItemsByTier(getDestinationTier(sourceTier)).length > 0;
}

export function enabledSourceTiers(): Tier[] {
  return ([1, 2, 3, 4, 5, 6] as Tier[]).filter(isSourceTierEnabled);
}

export function applyBarterToStock(stock: UserStock, request: BarterRequest): BarterResult {
  if (!Number.isInteger(request.trades) || request.trades <= 0) {
    throw new BarterError("Trades must be a positive integer.");
  }

  const sourceItem = getCatalogItem(request.sourceItemId);
  const destinationItem = getCatalogItem(request.destinationItemId);
  const destinationTier = getDestinationTier(sourceItem.tier);

  if (destinationItem.tier !== destinationTier) {
    throw new BarterError("Destination item must be exactly one tier above the source item.");
  }

  if (!isSourceTierEnabled(sourceItem.tier)) {
    throw new BarterError(`Tier ${sourceItem.tier} barters are not enabled in the current catalog.`);
  }

  const allowedRatios = getOutputRatios(sourceItem.tier);

  if (!allowedRatios.includes(request.outputRatio)) {
    throw new BarterError(`Output ratio must be one of: ${allowedRatios.join(", ")}.`);
  }

  const currentSourceQuantity = stock.quantities[sourceItem.id] ?? 0;

  if (currentSourceQuantity < request.trades) {
    throw new BarterError(
      `Not enough source stock. You have ${currentSourceQuantity}, but this barter needs ${request.trades}.`
    );
  }

  const nextStock = cloneStock(stock);
  const produced = request.trades * request.outputRatio;

  nextStock.quantities[sourceItem.id] = currentSourceQuantity - request.trades;
  nextStock.quantities[destinationItem.id] = (nextStock.quantities[destinationItem.id] ?? 0) + produced;

  return {
    stock: nextStock,
    sourceItem,
    destinationItem,
    consumed: request.trades,
    produced,
    sourceAfter: nextStock.quantities[sourceItem.id],
    destinationAfter: nextStock.quantities[destinationItem.id]
  };
}
