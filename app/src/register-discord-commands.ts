import { REST, Routes } from "discord.js";
import type { AppConfig } from "./config.js";
import { commandPayloads } from "./commands.js";

export async function registerDiscordCommands(config: AppConfig): Promise<void> {
  const rest = new REST({ version: "10" }).setToken(config.discordToken);

  if (config.discordGuildId) {
    await rest.put(
      Routes.applicationGuildCommands(config.discordClientId, config.discordGuildId),
      { body: commandPayloads }
    );
    return;
  }

  await rest.put(
    Routes.applicationCommands(config.discordClientId),
    { body: commandPayloads }
  );
}
