import { existsSync } from "node:fs";
import path from "node:path";
import { config as loadDotenvFile } from "dotenv";

export interface AppConfig {
  discordToken: string;
  discordClientId: string;
  discordGuildId?: string;
  databasePath: string;
  registerCommandsOnStart: boolean;
}

export function loadEnvironment(): void {
  const cwdEnv = path.resolve(process.cwd(), ".env");
  const parentEnv = path.resolve(process.cwd(), "../.env");

  if (existsSync(parentEnv)) {
    loadDotenvFile({ path: parentEnv });
  }

  if (existsSync(cwdEnv)) {
    loadDotenvFile({ path: cwdEnv, override: true });
  }
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): AppConfig {
  const discordToken = requireEnv(env, "DISCORD_TOKEN");
  const discordClientId = requireEnv(env, "DISCORD_CLIENT_ID");
  const dataDir = env.DATA_DIR || path.resolve(process.cwd(), "data");

  return {
    discordToken,
    discordClientId,
    discordGuildId: emptyToUndefined(env.DISCORD_GUILD_ID),
    databasePath: env.DATABASE_PATH || path.join(dataDir, "bdo-barter.sqlite"),
    registerCommandsOnStart: env.REGISTER_COMMANDS_ON_START !== "false"
  };
}

function requireEnv(env: NodeJS.ProcessEnv, name: string): string {
  const value = env[name];

  if (!value) {
    throw new Error(`Missing required environment variable: ${name}`);
  }

  return value;
}

function emptyToUndefined(value: string | undefined): string | undefined {
  if (!value || value.trim() === "") {
    return undefined;
  }

  return value.trim();
}
