export type Tier = 1 | 2 | 3 | 4 | 5 | 6 | 7;

export interface CatalogItem {
  id: string;
  tier: Tier;
  name: string;
  displayOrder: number;
}

export interface UserStock {
  version: 1;
  catalogVersion: string;
  quantities: Record<string, number>;
}

export interface BarterRequest {
  sourceItemId: string;
  destinationItemId: string;
  trades: number;
  outputRatio: number;
}

export interface BarterResult {
  stock: UserStock;
  sourceItem: CatalogItem;
  destinationItem: CatalogItem;
  consumed: number;
  produced: number;
  sourceAfter: number;
  destinationAfter: number;
}
