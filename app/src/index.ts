import { loadConfig, loadEnvironment } from "./config.js";
import { startBot } from "./bot.js";

loadEnvironment();

try {
  await startBot(loadConfig());
} catch (error) {
  console.error(error);
  process.exit(1);
}
