const { ContainerBuilder, MessageFlags } = require("discord.js");
const { createTextCommand } = require("./helpers");
const { applyButtonRow, applyPanelText } = require("../features/reseller");

module.exports = createTextCommand({
  name: "reseller-panel",
  imageKey: "reseller-panel",
  aliases: ["resellerpanel"],
  description: "Post the reseller sign-up panel (button + form) in this channel.",
  permission: "admin",
  async execute(context) {
    const panelContainer = new ContainerBuilder()
      .setAccentColor(0x9b59b6)
      .addTextDisplayComponents((text) => text.setContent(applyPanelText(context.config)))
      .addSeparatorComponents((separator) => separator.setDivider(true));
    const imageUrl = context.commandImage?.url;
    const r2Base = context.config?.r2PublicUrl?.replace(/\/+$/, "");
    if (imageUrl && r2Base?.startsWith("https://") && imageUrl.startsWith(`${r2Base}/`)) {
      panelContainer.addMediaGalleryComponents((gallery) => gallery.addItems({ media: { url: imageUrl } }));
    }
    panelContainer.addActionRowComponents(applyButtonRow());

    const payload = {
      components: [panelContainer],
      flags: MessageFlags.IsComponentsV2,
      allowedMentions: { parse: [], repliedUser: false }
    };
    if (context.type === "slash") {
      if (context.interaction.deferred || context.interaction.replied) await context.interaction.followUp(payload);
      else await context.interaction.reply(payload);
    } else {
      await context.message.channel.send(payload);
      await context.message.delete().catch(() => {});
    }
  }
});
