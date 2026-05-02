import { randomUUID } from "node:crypto";
import {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  ChatInputCommandInteraction,
  Message,
  ModalBuilder,
  StringSelectMenuBuilder,
  TextInputBuilder,
  TextInputStyle,
  type ButtonInteraction,
  type ModalSubmitInteraction,
  type StringSelectMenuInteraction
} from "discord.js";
import {
  enabledSourceTiers,
  getDefaultTradeCount,
  getDestinationTier,
  getOutputRatios
} from "./barter-rules.js";
import { getCatalogItem, getItemsByTier } from "./catalog.js";
import type { StockStore } from "./store.js";
import type { CatalogItem, Tier } from "./types.js";

const BARTER_SESSION_TTL_MS = 15 * 60 * 1000;

interface BarterSession {
  userId: string;
  sourceTier?: Tier;
  sourceItemId?: string;
  destinationItemId?: string;
  trades?: number;
  outputRatio?: number;
  expiresAt: number;
}

export class BarterController {
  private readonly sessions = new Map<string, BarterSession>();

  constructor(private readonly store: StockStore) {}

  async handleCommand(interaction: ChatInputCommandInteraction): Promise<boolean> {
    if (interaction.commandName !== "barter") {
      return false;
    }

    this.cleanupSessions();

    const stock = this.store.getStock(interaction.user.id);

    if (!stock) {
      await interaction.reply({
        content: "No stock found yet. Use `/stock new` or `/stock import` first.",
        ephemeral: true
      });
      return true;
    }

    const sessionId = randomUUID().slice(0, 8);
    this.sessions.set(sessionId, {
      userId: interaction.user.id,
      expiresAt: Date.now() + BARTER_SESSION_TTL_MS
    });

    await interaction.reply({
      content: "Choose the barter source tier.",
      components: [
        new ActionRowBuilder<StringSelectMenuBuilder>().addComponents(buildTierSelect(sessionId)),
        buildCancelRow(sessionId)
      ],
      ephemeral: true
    });

    return true;
  }

  async handleMessage(message: Message): Promise<boolean> {
    const content = message.content.trim().toLowerCase();

    if (content !== "/barter" && content !== "barter") {
      return false;
    }

    this.cleanupSessions();

    const stock = this.store.getStock(message.author.id);

    if (!stock) {
      await message.reply("No stock found yet. Send `/stock new` or `/stock import` first.");
      return true;
    }

    const sessionId = randomUUID().slice(0, 8);
    this.sessions.set(sessionId, {
      userId: message.author.id,
      expiresAt: Date.now() + BARTER_SESSION_TTL_MS
    });

    await message.reply({
      content: "Choose the barter source tier.",
      components: [
        new ActionRowBuilder<StringSelectMenuBuilder>().addComponents(buildTierSelect(sessionId)),
        buildCancelRow(sessionId)
      ]
    });

    return true;
  }

  async handleSelect(interaction: StringSelectMenuInteraction): Promise<boolean> {
    const parts = interaction.customId.split(":");

    if (parts[0] !== "bdo" || parts[1] !== "barter") {
      return false;
    }

    const kind = parts[2];
    const sessionId = parts[3];
    const session = await this.getSessionOrReply(interaction, sessionId);

    if (!session) {
      return true;
    }

    if (kind === "tier") {
      await this.handleTierSelect(interaction, sessionId, session);
      return true;
    }

    if (kind === "source") {
      await this.handleSourceSelect(interaction, sessionId, session);
      return true;
    }

    if (kind === "destination") {
      await this.handleDestinationSelect(interaction, sessionId, session);
      return true;
    }

    return false;
  }

  async handleModal(interaction: ModalSubmitInteraction): Promise<boolean> {
    const parts = interaction.customId.split(":");

    if (parts[0] !== "bdo" || parts[1] !== "barter" || parts[2] !== "qty") {
      return false;
    }

    const sessionId = parts[3];
    const session = await this.getSessionOrReply(interaction, sessionId);

    if (!session) {
      return true;
    }

    const rawTrades = interaction.fields.getTextInputValue("trades").trim();
    const trades = Number(rawTrades);

    if (!Number.isInteger(trades) || trades <= 0) {
      await interaction.reply({
        content: "Trades must be a positive whole number.",
        ephemeral: true
      });
      return true;
    }

    session.trades = trades;
    const ratios = getOutputRatios(requireSourceTier(session));

    if (ratios.length > 1) {
      await interaction.reply({
        content: "Choose the output amount per source item for this barter.",
        components: [
          new ActionRowBuilder<ButtonBuilder>().addComponents(
            ratios.map((ratio) =>
              new ButtonBuilder()
                .setCustomId(`bdo:barter:ratio:${sessionId}:${ratio}`)
                .setLabel(`${ratio} output each`)
                .setStyle(ButtonStyle.Primary)
            )
          ),
          buildCancelRow(sessionId)
        ],
        ephemeral: true
      });
      return true;
    }

    session.outputRatio = ratios[0];
    await interaction.reply({
      content: this.buildPreview(session),
      components: [buildConfirmRow(sessionId), buildCancelRow(sessionId)],
      ephemeral: true
    });

    return true;
  }

  async handleButton(interaction: ButtonInteraction): Promise<boolean> {
    const parts = interaction.customId.split(":");

    if (parts[0] !== "bdo" || parts[1] !== "barter") {
      return false;
    }

    const kind = parts[2];
    const sessionId = parts[3];

    if (kind === "cancel") {
      this.sessions.delete(sessionId);
      await interaction.update({
        content: "Barter cancelled.",
        components: []
      });
      return true;
    }

    const session = await this.getSessionOrReply(interaction, sessionId);

    if (!session) {
      return true;
    }

    if (kind === "ratio") {
      session.outputRatio = Number(parts[4]);
      await interaction.update({
        content: this.buildPreview(session),
        components: [buildConfirmRow(sessionId), buildCancelRow(sessionId)]
      });
      return true;
    }

    if (kind === "confirm") {
      await this.handleConfirm(interaction, sessionId, session);
      return true;
    }

    return false;
  }

  private async handleTierSelect(
    interaction: StringSelectMenuInteraction,
    sessionId: string,
    session: BarterSession
  ): Promise<void> {
    const selectedTier = Number(interaction.values[0]) as Tier;
    session.sourceTier = selectedTier;
    session.sourceItemId = undefined;
    session.destinationItemId = undefined;
    session.trades = undefined;
    session.outputRatio = undefined;

    const stock = this.store.getStock(interaction.user.id);

    if (!stock) {
      await interaction.update({
        content: "No stock found anymore. Use `/stock new` or `/stock import` first.",
        components: []
      });
      return;
    }

    await interaction.update({
      content: `Choose the source item for Tier ${selectedTier}. Owned items are listed first.`,
      components: [
        new ActionRowBuilder<StringSelectMenuBuilder>().addComponents(
          buildSourceItemSelect(sessionId, selectedTier, stock.quantities)
        ),
        buildCancelRow(sessionId)
      ]
    });
  }

  private async handleSourceSelect(
    interaction: StringSelectMenuInteraction,
    sessionId: string,
    session: BarterSession
  ): Promise<void> {
    const sourceItem = getCatalogItem(interaction.values[0]);
    session.sourceTier = sourceItem.tier;
    session.sourceItemId = sourceItem.id;
    session.destinationItemId = undefined;
    session.trades = undefined;
    session.outputRatio = undefined;

    const destinationTier = getDestinationTier(sourceItem.tier);

    await interaction.update({
      content: `Choose the destination Tier ${destinationTier} item for ${sourceItem.name}.`,
      components: [
        new ActionRowBuilder<StringSelectMenuBuilder>().addComponents(
          buildDestinationItemSelect(sessionId, destinationTier)
        ),
        buildCancelRow(sessionId)
      ]
    });
  }

  private async handleDestinationSelect(
    interaction: StringSelectMenuInteraction,
    sessionId: string,
    session: BarterSession
  ): Promise<void> {
    const destinationItem = getCatalogItem(interaction.values[0]);
    session.destinationItemId = destinationItem.id;

    const sourceItem = getCatalogItem(requireSourceItemId(session));
    const stock = this.store.getStock(interaction.user.id);
    const ownedQuantity = stock?.quantities[sourceItem.id] ?? 0;
    const defaultTrades = getDefaultTradeCount(sourceItem.tier, ownedQuantity);

    const modal = new ModalBuilder()
      .setCustomId(`bdo:barter:qty:${sessionId}`)
      .setTitle("Barter quantity");

    const tradesInput = new TextInputBuilder()
      .setCustomId("trades")
      .setLabel("Trades to perform")
      .setPlaceholder("Custom value allowed")
      .setRequired(true)
      .setStyle(TextInputStyle.Short)
      .setValue(String(defaultTrades));

    modal.addComponents(
      new ActionRowBuilder<TextInputBuilder>().addComponents(tradesInput)
    );

    await interaction.showModal(modal);
  }

  private async handleConfirm(
    interaction: ButtonInteraction,
    sessionId: string,
    session: BarterSession
  ): Promise<void> {
    try {
      const result = this.store.applyBarter(interaction.user.id, {
        sourceItemId: requireSourceItemId(session),
        destinationItemId: requireDestinationItemId(session),
        trades: requireTrades(session),
        outputRatio: requireOutputRatio(session)
      });

      this.sessions.delete(sessionId);

      await interaction.update({
        content: [
          "Barter saved.",
          `-${result.consumed} ${result.sourceItem.name} (${result.sourceAfter} left)`,
          `+${result.produced} ${result.destinationItem.name} (${result.destinationAfter} now)`
        ].join("\n"),
        components: []
      });
    } catch (error) {
      await interaction.update({
        content: `Barter rejected: ${error instanceof Error ? error.message : "unknown error"}`,
        components: []
      });
    }
  }

  private buildPreview(session: BarterSession): string {
    const sourceItem = getCatalogItem(requireSourceItemId(session));
    const destinationItem = getCatalogItem(requireDestinationItemId(session));
    const trades = requireTrades(session);
    const outputRatio = requireOutputRatio(session);
    const stock = this.store.getStock(session.userId);
    const sourceBefore = stock?.quantities[sourceItem.id] ?? 0;
    const destinationBefore = stock?.quantities[destinationItem.id] ?? 0;
    const produced = trades * outputRatio;
    const sourceAfter = sourceBefore - trades;
    const destinationAfter = destinationBefore + produced;
    const warning = sourceAfter < 0 ? "\nNot enough source stock; confirmation will be rejected." : "";

    return [
      "Confirm barter update:",
      `-${trades} ${sourceItem.name} (${sourceBefore} -> ${sourceAfter})`,
      `+${produced} ${destinationItem.name} (${destinationBefore} -> ${destinationAfter})`,
      `Ratio: 1 source -> ${outputRatio} destination${warning}`
    ].join("\n");
  }

  private async getSessionOrReply(
    interaction: ButtonInteraction | ModalSubmitInteraction | StringSelectMenuInteraction,
    sessionId: string
  ): Promise<BarterSession | null> {
    this.cleanupSessions();

    const session = this.sessions.get(sessionId);

    if (!session) {
      await interaction.reply({
        content: "This barter flow expired. Run `/barter` again.",
        ephemeral: true
      });
      return null;
    }

    if (session.userId !== interaction.user.id) {
      await interaction.reply({
        content: "That barter flow belongs to another user.",
        ephemeral: true
      });
      return null;
    }

    session.expiresAt = Date.now() + BARTER_SESSION_TTL_MS;
    return session;
  }

  private cleanupSessions(): void {
    const now = Date.now();

    for (const [sessionId, session] of this.sessions) {
      if (session.expiresAt <= now) {
        this.sessions.delete(sessionId);
      }
    }
  }
}

function buildTierSelect(sessionId: string): StringSelectMenuBuilder {
  return new StringSelectMenuBuilder()
    .setCustomId(`bdo:barter:tier:${sessionId}`)
    .setPlaceholder("Source tier")
    .addOptions(
      enabledSourceTiers().map((tier) => {
        const destinationTier = getDestinationTier(tier);
        const defaultTrades = getDefaultTradeCount(tier, Number.POSITIVE_INFINITY);

        return {
          label: `Tier ${tier} -> Tier ${destinationTier}`,
          value: String(tier),
          description: `Default trades: ${defaultTrades}`
        };
      })
    );
}

function buildSourceItemSelect(
  sessionId: string,
  tier: Tier,
  quantities: Record<string, number>
): StringSelectMenuBuilder {
  return new StringSelectMenuBuilder()
    .setCustomId(`bdo:barter:source:${sessionId}`)
    .setPlaceholder("Source item")
    .addOptions(
      sortOwnedFirst(getItemsByTier(tier), quantities).map((item) => ({
        label: item.name,
        value: item.id,
        description: `Owned: ${quantities[item.id] ?? 0}`
      }))
    );
}

function buildDestinationItemSelect(sessionId: string, tier: Tier): StringSelectMenuBuilder {
  return new StringSelectMenuBuilder()
    .setCustomId(`bdo:barter:destination:${sessionId}`)
    .setPlaceholder("Destination item")
    .addOptions(
      getItemsByTier(tier).map((item) => ({
        label: item.name,
        value: item.id
      }))
    );
}

function buildCancelRow(sessionId: string): ActionRowBuilder<ButtonBuilder> {
  return new ActionRowBuilder<ButtonBuilder>().addComponents(
    new ButtonBuilder()
      .setCustomId(`bdo:barter:cancel:${sessionId}`)
      .setLabel("Cancel")
      .setStyle(ButtonStyle.Secondary)
  );
}

function buildConfirmRow(sessionId: string): ActionRowBuilder<ButtonBuilder> {
  return new ActionRowBuilder<ButtonBuilder>().addComponents(
    new ButtonBuilder()
      .setCustomId(`bdo:barter:confirm:${sessionId}`)
      .setLabel("Confirm")
      .setStyle(ButtonStyle.Success)
  );
}

function sortOwnedFirst(items: CatalogItem[], quantities: Record<string, number>): CatalogItem[] {
  return [...items].sort((left, right) => {
    const leftQuantity = quantities[left.id] ?? 0;
    const rightQuantity = quantities[right.id] ?? 0;

    if (leftQuantity > 0 && rightQuantity === 0) {
      return -1;
    }

    if (leftQuantity === 0 && rightQuantity > 0) {
      return 1;
    }

    return left.displayOrder - right.displayOrder;
  });
}

function requireSourceTier(session: BarterSession): Tier {
  if (!session.sourceTier) {
    throw new Error("Missing source tier in barter session.");
  }

  return session.sourceTier;
}

function requireSourceItemId(session: BarterSession): string {
  if (!session.sourceItemId) {
    throw new Error("Missing source item in barter session.");
  }

  return session.sourceItemId;
}

function requireDestinationItemId(session: BarterSession): string {
  if (!session.destinationItemId) {
    throw new Error("Missing destination item in barter session.");
  }

  return session.destinationItemId;
}

function requireTrades(session: BarterSession): number {
  if (!session.trades) {
    throw new Error("Missing trade count in barter session.");
  }

  return session.trades;
}

function requireOutputRatio(session: BarterSession): number {
  if (!session.outputRatio) {
    throw new Error("Missing output ratio in barter session.");
  }

  return session.outputRatio;
}
