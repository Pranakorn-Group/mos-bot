const { ContainerBuilder, MessageFlags } = require("discord.js");
const { createTextCommand } = require("./helpers");
const { publishRateCard } = require("../features/reseller");

module.exports = createTextCommand({
  name: "reseller-rates",
  imageKey: "reseller-rates",
  aliases: ["rates"],
  description: "Post or refresh the reseller price list from the shop backend.",
  permission: "admin",
  async execute(context) {
    if (context.type === "slash" && !context.interaction.deferred && !context.interaction.replied) {
      await context.interaction.deferReply({ flags: MessageFlags.Ephemeral });
    }

    let content;
    try {
      const result = await publishRateCard({
        client: context.client,
        config: context.config,
        store: context.store
      });
      content = `อัปเดตเรทตัวแทนแล้ว ✅ ${result.productCount} สินค้า (${result.messageCount} ข้อความ) ใน <#${result.channelId}>`;
    } catch (error) {
      content = `อัปเดตเรทไม่สำเร็จ: ${error.message}`;
    }

    const statusContainer = new ContainerBuilder()
      .setAccentColor(0x9b59b6)
      .addTextDisplayComponents((text) => text.setContent(content))
      .addSeparatorComponents((separator) => separator.setDivider(true));
    const imageUrl = context.commandImage?.url;
    const r2Base = context.config?.r2PublicUrl?.replace(/\/+$/, "");
    if (imageUrl && r2Base?.startsWith("https://") && imageUrl.startsWith(`${r2Base}/`)) {
      statusContainer.addMediaGalleryComponents((gallery) => gallery.addItems({ media: { url: imageUrl } }));
    }

    const payload = {
      components: [statusContainer],
      flags: MessageFlags.IsComponentsV2 | (context.type === "slash" ? MessageFlags.Ephemeral : 0),
      allowedMentions: { parse: [], repliedUser: false }
    };
    if (context.type === "slash") {
      await context.interaction.followUp(payload);
    } else {
      await context.message.channel.send(payload);
    }
  }
});
