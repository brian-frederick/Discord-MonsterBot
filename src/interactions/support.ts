import Discord from 'discord.js';
import { Option } from '../interfaces/DiscordInteractions';
import { DiscordMessenger } from '../interfaces/DiscordMessenger';
import { createActionRow, createBeerButton } from '../utils/components';

const supportMsg = 'Bleep blorp! Monsterbot is free and always will be. '
  + 'Keeping it running has some small hosting costs, so if Monsterbot has helped your hunters, '
  + 'a tip goes a long way toward keeping the lights on. Thanks for playing!';

export default {
  name: 'support',
  async execute(messenger: DiscordMessenger, user: Discord.User, guildId, options: Option[] = []) {
    await messenger.respondV2({
      content: supportMsg,
      components: [createActionRow([createBeerButton()])]
    }, true);
    return;
  }
}
