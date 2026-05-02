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
import type { Tier, UserStock } from "./types.js";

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
    .normalize("NFD")
    .replace(/\p{Diacritic}/gu, "")
    .toLowerCase()
    .trim();
}
