import { loadConfig, loadEnvironment } from "./config.js";
import { registerDiscordCommands } from "./register-discord-commands.js";

loadEnvironment();

const config = loadConfig();
await registerDiscordCommands(config);

const target = config.discordGuildId ? `guild ${config.discordGuildId}` : "global scope";
console.log(`Registered Discord commands for ${target}.`);
