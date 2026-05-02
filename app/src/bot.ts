import {
  Client,
  Events,
  GatewayIntentBits,
  Partials,
  type Interaction
} from "discord.js";
import { BarterController } from "./barter-controller.js";
import type { AppConfig } from "./config.js";
import { registerDiscordCommands } from "./register-discord-commands.js";
import { StockController } from "./stock-controller.js";
import { StockStore } from "./store.js";

export async function startBot(config: AppConfig): Promise<void> {
  if (config.registerCommandsOnStart) {
    await registerDiscordCommands(config);
  }

  const store = new StockStore(config.databasePath);
  const stockController = new StockController(store);
  const barterController = new BarterController(store);

  const client = new Client({
    intents: [GatewayIntentBits.Guilds, GatewayIntentBits.DirectMessages],
    partials: [Partials.Channel]
  });

  client.once(Events.ClientReady, (readyClient) => {
    const target = config.discordGuildId ? `guild ${config.discordGuildId}` : "global commands";
    console.log(`Logged in as ${readyClient.user.tag}. Commands target: ${target}.`);
  });

  client.on(Events.InteractionCreate, async (interaction) => {
    try {
      await handleInteraction(interaction, stockController, barterController);
    } catch (error) {
      console.error("Interaction handler failed:", error);
      await replyWithFailure(interaction);
    }
  });

  client.on(Events.MessageCreate, async (message) => {
    if (message.author.bot || message.guildId) {
      return;
    }

    try {
      if (await stockController.handleMessage(message)) {
        return;
      }

      if (await barterController.handleMessage(message)) {
        return;
      }

      await message.reply([
        "I work in DMs with slash commands or text commands.",
        "Try `/stock show`, `/stock new`, `/stock template`, `/stock import`, `/stock set`, `/stock add`, `/stock export`, or `/barter` here."
      ].join("\n"));
    } catch (error) {
      console.error("DM message handler failed:", error);
      await message.reply("Something went wrong while handling that DM.");
    }
  });

  const shutdown = () => {
    console.log("Shutting down bot.");
    client.destroy();
    store.close();
    process.exit(0);
  };

  process.once("SIGINT", shutdown);
  process.once("SIGTERM", shutdown);

  await client.login(config.discordToken);
}

async function handleInteraction(
  interaction: Interaction,
  stockController: StockController,
  barterController: BarterController
): Promise<void> {
  if (interaction.isChatInputCommand()) {
    if (await stockController.handleCommand(interaction)) {
      return;
    }

    if (await barterController.handleCommand(interaction)) {
      return;
    }
  }

  if (interaction.isAutocomplete()) {
    if (await stockController.handleAutocomplete(interaction)) {
      return;
    }
  }

  if (interaction.isStringSelectMenu()) {
    if (await barterController.handleSelect(interaction)) {
      return;
    }
  }

  if (interaction.isModalSubmit()) {
    if (await barterController.handleModal(interaction)) {
      return;
    }
  }

  if (interaction.isButton()) {
    if (await stockController.handleButton(interaction)) {
      return;
    }

    if (await barterController.handleButton(interaction)) {
      return;
    }
  }
}

async function replyWithFailure(interaction: Interaction): Promise<void> {
  if (!interaction.isRepliable()) {
    return;
  }

  const message = {
    content: "Something went wrong while handling that interaction.",
    ephemeral: true
  };

  if (interaction.replied || interaction.deferred) {
    await interaction.followUp(message);
    return;
  }

  await interaction.reply(message);
}
