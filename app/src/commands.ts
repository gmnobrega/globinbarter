import {
  ApplicationIntegrationType,
  InteractionContextType,
  SlashCommandBuilder
} from "discord.js";

export const stockCommand = new SlashCommandBuilder()
  .setName("stock")
  .setDescription("Manage your BDO barter stock.")
  .addSubcommand((subcommand) =>
    subcommand
      .setName("new")
      .setDescription("Create a zeroed stock, or reset your existing stock after confirmation.")
  )
  .addSubcommand((subcommand) =>
    subcommand
      .setName("import")
      .setDescription("Import a bot stock JSON attachment.")
      .addAttachmentOption((option) =>
        option
          .setName("file")
          .setDescription("JSON export from this bot.")
          .setRequired(true)
      )
  )
  .addSubcommand((subcommand) =>
    subcommand
      .setName("template")
      .setDescription("Download an empty JSON template that can be imported later.")
  )
  .addSubcommand((subcommand) =>
    subcommand
      .setName("set")
      .setDescription("Set one barter item to an exact quantity.")
      .addStringOption((option) =>
        option
          .setName("item")
          .setDescription("Item to update.")
          .setRequired(true)
          .setAutocomplete(true)
      )
      .addIntegerOption((option) =>
        option
          .setName("quantity")
          .setDescription("New exact quantity.")
          .setRequired(true)
          .setMinValue(0)
      )
  )
  .addSubcommand((subcommand) =>
    subcommand
      .setName("add")
      .setDescription("Add or subtract a quantity from one barter item.")
      .addStringOption((option) =>
        option
          .setName("item")
          .setDescription("Item to update.")
          .setRequired(true)
          .setAutocomplete(true)
      )
      .addIntegerOption((option) =>
        option
          .setName("quantity")
          .setDescription("Adjustment amount. Use a negative number to subtract.")
          .setRequired(true)
      )
  )
  .addSubcommand((subcommand) =>
    subcommand
      .setName("show")
      .setDescription("Show your current stock.")
      .addStringOption((option) =>
        option
          .setName("tier")
          .setDescription("Tier to show.")
          .addChoices(
            { name: "All", value: "all" },
            { name: "Tier 1", value: "1" },
            { name: "Tier 2", value: "2" },
            { name: "Tier 3", value: "3" },
            { name: "Tier 4", value: "4" }
          )
      )
      .addBooleanOption((option) =>
        option
          .setName("public")
          .setDescription("Post stock publicly instead of privately.")
      )
  )
  .addSubcommand((subcommand) =>
    subcommand
      .setName("export")
      .setDescription("Export your current stock JSON.")
  );

export const barterCommand = new SlashCommandBuilder()
  .setName("barter")
  .setDescription("Start a guided barter update flow.");

export const commandBuilders = [stockCommand, barterCommand] as const;

export const guildCommandPayloads = commandBuilders.map((command) => command.toJSON());

export const globalCommandPayloads = commandBuilders.map((command) => ({
  ...command.toJSON(),
  integration_types: [ApplicationIntegrationType.GuildInstall],
  contexts: [InteractionContextType.Guild, InteractionContextType.BotDM]
}));
