import { mkdirSync } from "node:fs";
import { dirname } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { applyBarterToStock } from "./barter-rules.js";
import { normalizeImportedStock } from "./catalog.js";
import type { BarterRequest, BarterResult, UserStock } from "./types.js";

interface StockRow {
  stock_json: string;
}

export class StockNotFoundError extends Error {
  constructor(userId: string) {
    super(`No stock found for Discord user ${userId}.`);
    this.name = "StockNotFoundError";
  }
}

export class StockStore {
  private readonly db: DatabaseSync;

  constructor(databasePath: string) {
    mkdirSync(dirname(databasePath), { recursive: true });
    this.db = new DatabaseSync(databasePath);
    this.db.exec("PRAGMA journal_mode = WAL;");
    this.db.exec("PRAGMA foreign_keys = ON;");
    this.migrate();
  }

  close(): void {
    this.db.close();
  }

  stockExists(discordUserId: string): boolean {
    const row = this.db
      .prepare("SELECT 1 FROM user_stocks WHERE discord_user_id = ?")
      .get(discordUserId) as unknown;
    return Boolean(row);
  }

  getStock(discordUserId: string): UserStock | null {
    const row = this.db
      .prepare("SELECT stock_json FROM user_stocks WHERE discord_user_id = ?")
      .get(discordUserId) as StockRow | undefined;

    if (!row) {
      return null;
    }

    return normalizeImportedStock(JSON.parse(row.stock_json));
  }

  saveStock(discordUserId: string, stock: UserStock): void {
    const normalized = normalizeImportedStock(stock);
    const now = new Date().toISOString();

    this.db
      .prepare(
        `INSERT INTO user_stocks (discord_user_id, stock_json, version, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?)
         ON CONFLICT(discord_user_id) DO UPDATE SET
           stock_json = excluded.stock_json,
           version = excluded.version,
           updated_at = excluded.updated_at`
      )
      .run(discordUserId, JSON.stringify(normalized), normalized.version, now, now);
  }

  resetStock(discordUserId: string, stock: UserStock): void {
    this.saveStock(discordUserId, stock);
  }

  applyBarter(discordUserId: string, request: BarterRequest): BarterResult {
    this.db.exec("BEGIN IMMEDIATE;");

    try {
      const stock = this.getStock(discordUserId);

      if (!stock) {
        throw new StockNotFoundError(discordUserId);
      }

      const result = applyBarterToStock(stock, request);
      this.saveStock(discordUserId, result.stock);
      this.db.exec("COMMIT;");
      return result;
    } catch (error) {
      this.db.exec("ROLLBACK;");
      throw error;
    }
  }

  private migrate(): void {
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS user_stocks (
        discord_user_id TEXT PRIMARY KEY,
        stock_json TEXT NOT NULL,
        version INTEGER NOT NULL,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
    `);
  }
}
