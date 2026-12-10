import Discord from 'discord.js';

export const yesNoFilter: (msg: Discord.Message) => boolean = msg => {
  return (
    msg.content.toLowerCase().includes('yes') ||
    msg.content.toLowerCase().includes('no')
  );
};

export const numFilter: (any) => boolean = msg => {
  return !isNaN(msg.content);
};

export const requesterFilter = (requesterId, msg) => msg.author.id === requesterId;

export const hasYesMsg = (coll: Discord.Collection<string, Discord.Message>) => {
  return coll.size > 0 && 
    coll!.first()!.content.toLowerCase().includes('yes');
};

export const hasNoMsg = (coll: Discord.Collection<string, Discord.Message>) => {
  return coll.size > 0 && 
    coll!.first()!.content.toLowerCase().includes('no');
};

/**
 * Slash command replies go through the interaction webhook, so the bot can post
 * in a channel it cannot see. Collecting replies with awaitMessages needs the bot
 * to receive the channel's messages, which requires View Channel there.
 * Returns an error message when the bot can't read the channel, otherwise undefined.
 */
export const missingReadPermissionError = (channel: Discord.TextBasedChannel | undefined | null): string | undefined => {
  if (!channel || !('guild' in channel) || !channel.guild) {
    return;
  }

  const me = channel.client.user;
  const permissions = me ? channel.permissionsFor(me) : null;
  if (!permissions) {
    return;
  }

  if (!permissions.has(Discord.Permissions.FLAGS.VIEW_CHANNEL)) {
    console.log(`Missing View Channel permission in channel ${channel.id} of guild ${channel.guild.id}`);
    return `Grrr Bleep Blorp. Monsterbot cannot hear your answers in this channel! `
      + `Ask a server admin to give the monsterbot role the "View Channel" permission here `
      + `(check this channel's and its category's permission settings), then try again.`;
  }

  return;
};
