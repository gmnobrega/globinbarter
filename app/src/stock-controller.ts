import { Buffer } from "node:buffer";
import { randomUUID } from "node:crypto";
import {
  ActionRowBuilder,
  AttachmentBuilder,
  AutocompleteInteraction,
  ButtonBuilder,
  ButtonStyle,
  ChatInputCommandInteraction,
  EmbedBuilder,
  Message,
  type ButtonInteraction
} from "discord.js";
import {
  CATALOG_VERSION,
  CATALOG_ITEMS,
  createZeroStock,
  getCatalogItem,
  getItemsByTier,
  normalizeImportedStock,
  StockValidationError,
  summarizeStock,
  SUPPORTED_CATALOG_TIERS
} from "./catalog.js";
import type { StockStore } from "./store.js";
import type { CatalogItem, Tier, UserStock } from "./types.js";

const IMPORT_MAX_BYTES = 128 * 1024;
const IMPORT_SESSION_TTL_MS = 15 * 60 * 1000;

interface ImportSession {
  userId: string;
  stock: UserStock;
  expiresAt: number;
}

interface EmbedField {
  name: string;
  value: string;
  inline: boolean;
}

export class StockController {
  private readonly importSessions = new Map<string, ImportSession>();

  constructor(private readonly store: StockStore) {}

  async handleCommand(interaction: ChatInputCommandInteraction): Promise<boolean> {
    if (interaction.commandName !== "stock") {
      return false;
    }

    this.cleanupImportSessions();

    const subcommand = interaction.options.getSubcommand();

    if (subcommand === "new") {
      await this.handleNewStock(interaction);
      return true;
    }

    if (subcommand === "import") {
      await this.handleImport(interaction);
      return true;
    }

    if (subcommand === "template") {
      await this.handleTemplate(interaction);
      return true;
    }

    if (subcommand === "set") {
      await this.handleSet(interaction);
      return true;
    }

    if (subcommand === "add") {
      await this.handleAdd(interaction);
      return true;
    }

    if (subcommand === "show") {
      await this.handleShow(interaction);
      return true;
    }

    if (subcommand === "export") {
      await this.handleExport(interaction);
      return true;
    }

    return false;
  }

  async handleAutocomplete(interaction: AutocompleteInteraction): Promise<boolean> {
    if (interaction.commandName !== "stock") {
      return false;
    }

    const focusedOption = interaction.options.getFocused(true);

    if (focusedOption.name !== "item") {
      return false;
    }

    await interaction.respond(
      searchCatalogItems(String(focusedOption.value))
        .slice(0, 25)
        .map((item) => ({
          name: item.name,
          value: item.id
        }))
    );
    return true;
  }

  async handleMessage(message: Message): Promise<boolean> {
    const parsed = parseStockMessage(message.content);

    if (!parsed) {
      return false;
    }

    this.cleanupImportSessions();

    if (parsed.subcommand === "new") {
      await this.handleNewStockMessage(message);
      return true;
    }

    if (parsed.subcommand === "import") {
      await this.handleImportMessage(message);
      return true;
    }

    if (parsed.subcommand === "template") {
      await this.sendTemplateMessage(message);
      return true;
    }

    if (parsed.subcommand === "show") {
      await this.handleShowMessage(message, parsed.args);
      return true;
    }

    if (parsed.subcommand === "export") {
      await this.handleExportMessage(message);
      return true;
    }

    if (parsed.subcommand === "set") {
      await this.handleSetMessage(message, parsed.args);
      return true;
    }

    if (parsed.subcommand === "add") {
      await this.handleAddMessage(message, parsed.args);
      return true;
    }

    await message.reply(buildStockTextHelp());
    return true;
  }

  async handleButton(interaction: ButtonInteraction): Promise<boolean> {
    const parts = interaction.customId.split(":");

    if (parts[0] !== "bdo" || parts[1] !== "stock") {
      return false;
    }

    if (parts[2] === "reset") {
      await this.handleResetButton(interaction, parts);
      return true;
    }

    if (parts[2] === "import") {
      await this.handleImportButton(interaction, parts);
      return true;
    }

    return false;
  }

  private async handleNewStock(interaction: ChatInputCommandInteraction): Promise<void> {
    if (!this.store.stockExists(interaction.user.id)) {
      this.store.resetStock(interaction.user.id, createZeroStock());
      await interaction.reply({
        content: "Created a fresh zeroed stock for you.",
        ephemeral: true
      });
      return;
    }

    await interaction.reply({
      content: "You already have a stock saved. Resetting will replace every quantity with zero.",
      components: [
        new ActionRowBuilder<ButtonBuilder>().addComponents(
          new ButtonBuilder()
            .setCustomId(`bdo:stock:reset:confirm:${interaction.user.id}`)
            .setLabel("Reset to zero")
            .setStyle(ButtonStyle.Danger),
          new ButtonBuilder()
            .setCustomId(`bdo:stock:reset:cancel:${interaction.user.id}`)
            .setLabel("Cancel")
            .setStyle(ButtonStyle.Secondary)
        )
      ],
      ephemeral: true
    });
  }

  private async handleImport(interaction: ChatInputCommandInteraction): Promise<void> {
    const attachment = interaction.options.getAttachment("file", true);

    if (attachment.size > IMPORT_MAX_BYTES) {
      await interaction.reply({
        content: "That JSON file is too large for this bot stock format.",
        ephemeral: true
      });
      return;
    }

    let stock: UserStock;

    try {
      const text = await fetchAttachmentText(attachment.url);
      stock = normalizeImportedStock(JSON.parse(text));
    } catch (error) {
      await interaction.reply({
        content: `Import rejected: ${formatError(error)}`,
        ephemeral: true
      });
      return;
    }

    const sessionId = randomUUID().slice(0, 8);
    this.importSessions.set(sessionId, {
      userId: interaction.user.id,
      stock,
      expiresAt: Date.now() + IMPORT_SESSION_TTL_MS
    });

    await interaction.reply({
      content: [
        "Import validated. Confirm to replace your current stock.",
        "",
        summarizeStock(stock)
      ].join("\n"),
      components: [
        new ActionRowBuilder<ButtonBuilder>().addComponents(
          new ButtonBuilder()
            .setCustomId(`bdo:stock:import:confirm:${sessionId}`)
            .setLabel("Import stock")
            .setStyle(ButtonStyle.Primary),
          new ButtonBuilder()
            .setCustomId(`bdo:stock:import:cancel:${sessionId}`)
            .setLabel("Cancel")
            .setStyle(ButtonStyle.Secondary)
        )
      ],
      ephemeral: true
    });
  }

  private async handleTemplate(interaction: ChatInputCommandInteraction): Promise<void> {
    const template = JSON.stringify(createZeroStock(), null, 2);
    const attachment = new AttachmentBuilder(Buffer.from(template, "utf8"), {
      name: `bdo-barter-stock-template-${CATALOG_VERSION}.json`
    });

    await interaction.reply({
      content: [
        "Here is an empty stock JSON template.",
        "Fill quantities with non-negative whole numbers, then import it with `/stock import`."
      ].join("\n"),
      files: [attachment],
      ephemeral: true
    });
  }

  private async sendTemplateMessage(message: Message): Promise<void> {
    const template = JSON.stringify(createZeroStock(), null, 2);
    const attachment = new AttachmentBuilder(Buffer.from(template, "utf8"), {
      name: `bdo-barter-stock-template-${CATALOG_VERSION}.json`
    });

    await message.reply({
      content: [
        "Here is an empty stock JSON template.",
        "Fill quantities with non-negative whole numbers, then import it with `/stock import` and the JSON attached."
      ].join("\n"),
      files: [attachment]
    });
  }

  private async handleSet(interaction: ChatInputCommandInteraction): Promise<void> {
    const itemId = interaction.options.getString("item", true);
    const quantity = interaction.options.getInteger("quantity", true);

    if (quantity < 0) {
      await interaction.reply({
        content: "Quantity must be zero or higher.",
        ephemeral: true
      });
      return;
    }

    const item = getCatalogItem(itemId);
    const stock = this.store.getStock(interaction.user.id) ?? createZeroStock();
    const previousQuantity = stock.quantities[item.id] ?? 0;
    stock.quantities[item.id] = quantity;
    this.store.saveStock(interaction.user.id, stock);

    await interaction.reply({
      content: `Updated ${item.name}: ${previousQuantity} -> ${quantity}.`,
      ephemeral: true
    });
  }

  private async handleAdd(interaction: ChatInputCommandInteraction): Promise<void> {
    const itemId = interaction.options.getString("item", true);
    const quantityDelta = interaction.options.getInteger("quantity", true);

    if (quantityDelta === 0) {
      await interaction.reply({
        content: "Adjustment amount cannot be zero.",
        ephemeral: true
      });
      return;
    }

    const item = getCatalogItem(itemId);
    const stock = this.store.getStock(interaction.user.id) ?? createZeroStock();
    const previousQuantity = stock.quantities[item.id] ?? 0;
    const nextQuantity = previousQuantity + quantityDelta;

    if (nextQuantity < 0) {
      await interaction.reply({
        content: `That would make ${item.name} negative. Current quantity is ${previousQuantity}.`,
        ephemeral: true
      });
      return;
    }

    stock.quantities[item.id] = nextQuantity;
    this.store.saveStock(interaction.user.id, stock);

    await interaction.reply({
      content: `Updated ${item.name}: ${previousQuantity} -> ${nextQuantity}.`,
      ephemeral: true
    });
  }

  private async handleNewStockMessage(message: Message): Promise<void> {
    if (!this.store.stockExists(message.author.id)) {
      this.store.resetStock(message.author.id, createZeroStock());
      await message.reply("Created a fresh zeroed stock for you.");
      return;
    }

    await message.reply({
      content: "You already have a stock saved. Resetting will replace every quantity with zero.",
      components: [
        new ActionRowBuilder<ButtonBuilder>().addComponents(
          new ButtonBuilder()
            .setCustomId(`bdo:stock:reset:confirm:${message.author.id}`)
            .setLabel("Reset to zero")
            .setStyle(ButtonStyle.Danger),
          new ButtonBuilder()
            .setCustomId(`bdo:stock:reset:cancel:${message.author.id}`)
            .setLabel("Cancel")
            .setStyle(ButtonStyle.Secondary)
        )
      ]
    });
  }

  private async handleImportMessage(message: Message): Promise<void> {
    const attachment = message.attachments.first();

    if (!attachment) {
      await message.reply("Attach a JSON file to the same DM message, then send `/stock import`.");
      return;
    }

    if (attachment.size > IMPORT_MAX_BYTES) {
      await message.reply("That JSON file is too large for this bot stock format.");
      return;
    }

    let stock: UserStock;

    try {
      const text = await fetchAttachmentText(attachment.url);
      stock = normalizeImportedStock(JSON.parse(text));
    } catch (error) {
      await message.reply(`Import rejected: ${formatError(error)}`);
      return;
    }

    const sessionId = randomUUID().slice(0, 8);
    this.importSessions.set(sessionId, {
      userId: message.author.id,
      stock,
      expiresAt: Date.now() + IMPORT_SESSION_TTL_MS
    });

    await message.reply({
      content: [
        "Import validated. Confirm to replace your current stock.",
        "",
        summarizeStock(stock)
      ].join("\n"),
      components: [
        new ActionRowBuilder<ButtonBuilder>().addComponents(
          new ButtonBuilder()
            .setCustomId(`bdo:stock:import:confirm:${sessionId}`)
            .setLabel("Import stock")
            .setStyle(ButtonStyle.Primary),
          new ButtonBuilder()
            .setCustomId(`bdo:stock:import:cancel:${sessionId}`)
            .setLabel("Cancel")
            .setStyle(ButtonStyle.Secondary)
        )
      ]
    });
  }

  private async handleShowMessage(message: Message, args: string[]): Promise<void> {
    const stock = this.store.getStock(message.author.id);

    if (!stock) {
      await message.reply("No stock found yet. Send `/stock new` or `/stock import` first.");
      return;
    }

    const tierOption = normalizeTierMessageOption(args[0]);

    if (!tierOption) {
      await message.reply("Use `/stock show`, `/stock show all`, or `/stock show 1` through `/stock show 4`.");
      return;
    }

    await message.reply({
      embeds: [buildStockEmbed(stock, tierOption)]
    });
  }

  private async handleExportMessage(message: Message): Promise<void> {
    const stock = this.store.getStock(message.author.id);

    if (!stock) {
      await message.reply("No stock found yet. Send `/stock new` or `/stock import` first.");
      return;
    }

    const exported = JSON.stringify(stock, null, 2);
    const attachment = new AttachmentBuilder(Buffer.from(exported, "utf8"), {
      name: `bdo-barter-stock-${message.author.id}.json`
    });

    await message.reply({
      content: `Exported your ${CATALOG_VERSION} stock JSON.`,
      files: [attachment]
    });
  }

  private async handleSetMessage(message: Message, args: string[]): Promise<void> {
    const parsed = parseQuantityEditArgs(args);

    if (!parsed) {
      await message.reply("Use `/stock set <item id or name> <quantity>`, for example `/stock set t4-elmo-da-cavalaria-naval 19`.");
      return;
    }

    if (parsed.quantity < 0) {
      await message.reply("Quantity must be zero or higher.");
      return;
    }

    const item = await resolveTextItemOrReply(message, parsed.itemQuery);

    if (!item) {
      return;
    }

    const stock = this.store.getStock(message.author.id) ?? createZeroStock();
    const previousQuantity = stock.quantities[item.id] ?? 0;
    stock.quantities[item.id] = parsed.quantity;
    this.store.saveStock(message.author.id, stock);

    await message.reply(`Updated ${item.name}: ${previousQuantity} -> ${parsed.quantity}.`);
  }

  private async handleAddMessage(message: Message, args: string[]): Promise<void> {
    const parsed = parseQuantityEditArgs(args);

    if (!parsed) {
      await message.reply("Use `/stock add <item id or name> <quantity>`, for example `/stock add t4-elmo-da-cavalaria-naval -2`.");
      return;
    }

    if (parsed.quantity === 0) {
      await message.reply("Adjustment amount cannot be zero.");
      return;
    }

    const item = await resolveTextItemOrReply(message, parsed.itemQuery);

    if (!item) {
      return;
    }

    const stock = this.store.getStock(message.author.id) ?? createZeroStock();
    const previousQuantity = stock.quantities[item.id] ?? 0;
    const nextQuantity = previousQuantity + parsed.quantity;

    if (nextQuantity < 0) {
      await message.reply(`That would make ${item.name} negative. Current quantity is ${previousQuantity}.`);
      return;
    }

    stock.quantities[item.id] = nextQuantity;
    this.store.saveStock(message.author.id, stock);

    await message.reply(`Updated ${item.name}: ${previousQuantity} -> ${nextQuantity}.`);
  }

  private async handleShow(interaction: ChatInputCommandInteraction): Promise<void> {
    const stock = this.store.getStock(interaction.user.id);

    if (!stock) {
      await interaction.reply({
        content: "No stock found yet. Use `/stock new` or `/stock import` first.",
        ephemeral: true
      });
      return;
    }

    const tierOption = interaction.options.getString("tier") ?? "all";
    const isPublic = interaction.options.getBoolean("public") ?? false;

    await interaction.reply({
      embeds: [buildStockEmbed(stock, tierOption)],
      ephemeral: !isPublic
    });
  }

  private async handleExport(interaction: ChatInputCommandInteraction): Promise<void> {
    const stock = this.store.getStock(interaction.user.id);

    if (!stock) {
      await interaction.reply({
        content: "No stock found yet. Use `/stock new` or `/stock import` first.",
        ephemeral: true
      });
      return;
    }

    const exported = JSON.stringify(stock, null, 2);
    const attachment = new AttachmentBuilder(Buffer.from(exported, "utf8"), {
      name: `bdo-barter-stock-${interaction.user.id}.json`
    });

    await interaction.reply({
      content: `Exported your ${CATALOG_VERSION} stock JSON.`,
      files: [attachment],
      ephemeral: true
    });
  }

  private async handleResetButton(interaction: ButtonInteraction, parts: string[]): Promise<void> {
    const action = parts[3];
    const targetUserId = parts[4];

    if (interaction.user.id !== targetUserId) {
      await interaction.reply({
        content: "That reset confirmation belongs to another user.",
        ephemeral: true
      });
      return;
    }

    if (action === "confirm") {
      this.store.resetStock(interaction.user.id, createZeroStock());
      await interaction.update({
        content: "Reset your stock to zero.",
        components: []
      });
      return;
    }

    await interaction.update({
      content: "Stock reset cancelled.",
      components: []
    });
  }

  private async handleImportButton(interaction: ButtonInteraction, parts: string[]): Promise<void> {
    this.cleanupImportSessions();

    const action = parts[3];
    const sessionId = parts[4];
    const session = this.importSessions.get(sessionId);

    if (!session) {
      await interaction.update({
        content: "This import preview expired. Run `/stock import` again.",
        components: []
      });
      return;
    }

    if (session.userId !== interaction.user.id) {
      await interaction.reply({
        content: "That import preview belongs to another user.",
        ephemeral: true
      });
      return;
    }

    if (action === "confirm") {
      this.store.saveStock(interaction.user.id, session.stock);
      this.importSessions.delete(sessionId);
      await interaction.update({
        content: "Imported stock saved.",
        components: []
      });
      return;
    }

    this.importSessions.delete(sessionId);
    await interaction.update({
      content: "Import cancelled.",
      components: []
    });
  }

  private cleanupImportSessions(): void {
    const now = Date.now();

    for (const [sessionId, session] of this.importSessions) {
      if (session.expiresAt <= now) {
        this.importSessions.delete(sessionId);
      }
    }
  }
}

function buildStockEmbed(stock: UserStock, tierOption: string): EmbedBuilder {
  const tiers =
    tierOption === "all"
      ? SUPPORTED_CATALOG_TIERS
      : ([Number(tierOption)] as Tier[]);

  const fields = tiers.map((tier) => buildTierField(stock, tier));

  return new EmbedBuilder()
    .setTitle("BDO Barter Stock")
    .setDescription(`Catalog: ${stock.catalogVersion}`)
    .addFields(fields)
    .setTimestamp(new Date());
}

function buildTierField(stock: UserStock, tier: Tier): EmbedField {
  const lines = getItemsByTier(tier).map((item) => {
    const quantity = String(stock.quantities[item.id] ?? 0).padStart(3, " ");
    return `\`${quantity}\` ${item.name}`;
  });

  return {
    name: `Tier ${tier}`,
    value: lines.join("\n") || "No items in this tier.",
    inline: false
  };
}

async function fetchAttachmentText(url: string): Promise<string> {
  const response = await fetch(url);

  if (!response.ok) {
    throw new Error(`Discord attachment download failed with HTTP ${response.status}.`);
  }

  const contentLength = response.headers.get("content-length");

  if (contentLength && Number(contentLength) > IMPORT_MAX_BYTES) {
    throw new Error("JSON file is too large.");
  }

  const text = await response.text();

  if (Buffer.byteLength(text, "utf8") > IMPORT_MAX_BYTES) {
    throw new Error("JSON file is too large.");
  }

  return text;
}

function formatError(error: unknown): string {
  if (error instanceof SyntaxError) {
    return "file is not valid JSON.";
  }

  if (error instanceof StockValidationError || error instanceof Error) {
    return error.message;
  }

  return "unknown validation error.";
}

function searchCatalogItems(query: string) {
  const normalizedQuery = normalizeSearchText(query);

  if (!normalizedQuery) {
    return CATALOG_ITEMS;
  }

  return CATALOG_ITEMS.filter((item) => {
    const haystack = normalizeSearchText(`${item.id} ${item.name}`);
    return haystack.includes(normalizedQuery);
  });
}

function normalizeSearchText(value: string): string {
  return value
    .replace(/^\[nivel \d+\]\s*/iu, "")
    .normalize("NFD")
    .replace(/\p{Diacritic}/gu, "")
    .toLowerCase()
    .trim();
}

function parseStockMessage(content: string): { subcommand: string; args: string[] } | null {
  const parts = content.trim().split(/\s+/u).filter(Boolean);

  if (parts.length === 0 || (parts[0].toLowerCase() !== "/stock" && parts[0].toLowerCase() !== "stock")) {
    return null;
  }

  return {
    subcommand: (parts[1] ?? "help").toLowerCase(),
    args: parts.slice(2)
  };
}

function normalizeTierMessageOption(value: string | undefined): string | null {
  if (!value || value.toLowerCase() === "all") {
    return "all";
  }

  const normalized = value.toLowerCase().replace(/^t/u, "");

  if (["1", "2", "3", "4"].includes(normalized)) {
    return normalized;
  }

  return null;
}

function parseQuantityEditArgs(args: string[]): { itemQuery: string; quantity: number } | null {
  if (args.length < 2) {
    return null;
  }

  const quantity = Number(args[args.length - 1]);

  if (!Number.isInteger(quantity)) {
    return null;
  }

  return {
    itemQuery: args.slice(0, -1).join(" "),
    quantity
  };
}

async function resolveTextItemOrReply(message: Message, query: string): Promise<CatalogItem | null> {
  const matches = searchCatalogItems(query);

  if (matches.length === 1) {
    return matches[0];
  }

  if (matches.length === 0) {
    await message.reply(`I could not find an item matching "${query}". Try an item id from \`/stock template\`, like \`t4-elmo-da-cavalaria-naval\`.`);
    return null;
  }

  const suggestions = matches
    .slice(0, 8)
    .map((item) => `- \`${item.id}\` ${item.name}`)
    .join("\n");

  await message.reply([
    `"${query}" matched multiple items. Try one of these item ids:`,
    suggestions
  ].join("\n"));
  return null;
}

function buildStockTextHelp(): string {
  return [
    "DM stock commands:",
    "`/stock new`",
    "`/stock show [all|1|2|3|4]`",
    "`/stock template`",
    "`/stock import` with a JSON file attached",
    "`/stock export`",
    "`/stock set <item id or name> <quantity>`",
    "`/stock add <item id or name> <quantity>`"
  ].join("\n");
}
