require("./instrument");
import fs from 'fs';
import Discord from 'discord.js';
import { prefix, token } from  './config.json';
import { addGuild, deleteGuild } from './db/guilds' ;
import { Command } from './interfaces/Command';
import { SlashCommandMessenger } from './models/SlashMessenger';
import { CommandMessenger } from './models/CommandMessenger';
import { DiscordInteractionType } from './interfaces/enums';
import { parseCustomIdName } from './utils/componentInteractionParams';
import * as Sentry from '@sentry/node';

const zooCrewGuildId = '737491286604644362';

const client = new Discord.Client({intents: [
  Discord.Intents.FLAGS.GUILDS,
  Discord.Intents.FLAGS.GUILD_MESSAGES,
  Discord.Intents.FLAGS.MESSAGE_CONTENT,
  Discord.Intents.FLAGS.GUILD_MEMBERS,
  Discord.Intents.FLAGS.DIRECT_MESSAGES
],});

// dynamically create commands
let commands: Map<string, Command> = new Map();
let aliasedCommands: Map<string, Command> = new Map();

const commandFiles = fs.readdirSync('./commands').filter(file => file.endsWith('.js'));
for (const file of commandFiles) {
  const command: Command = require(`./commands/${file}`);
  commands.set(command.name, command);
  
  if (command.aliases) {
    command.aliases.forEach(alias => aliasedCommands.set(alias, command));
  }
}

// dynamically create interactions
let interactions = new Map();

// looks for js files even though we're using ts.
// Build process converts back to js.
const interactionFiles = fs.readdirSync('./interactions').filter(file => file.endsWith('.js'));

for (const file of interactionFiles) {
  const interaction = require (`./interactions/${file}`);
	interactions.set(interaction.default.name, interaction.default);
}

let componentInteractions = new Map();
const componentInteractionFiles = fs.readdirSync('./component-interactions').filter(file => file.endsWith('.js'));

for (const file of componentInteractionFiles) {
  const componentInteraction = require (`./component-interactions/${file}`);
	componentInteractions.set(componentInteraction.default.name, componentInteraction.default);
}

let modalSubmissions = new Map();
const modalSubmissionFiles = fs.readdirSync('./modal-submissions').filter(file => file.endsWith('.js'));

for (const file of modalSubmissionFiles) {
  const modalSubmission = require (`./modal-submissions/${file}`);
  modalSubmissions.set(modalSubmission.default.name, modalSubmission.default);
}

client.once('ready', () => {
  console.log('starting up! beep boop raaaarrr!');
  console.log('Sending out love to the following guilds:');

  let totalGuilds = 0;
  for (var g of client.guilds.cache) {
    totalGuilds++;
    console.log('-----------------');
    console.log(g[1].id);
    console.log(g[1].name);
  }
  console.log('------------');
  console.log('total guilds: ', totalGuilds);
  console.log('------------');
});

type CommandType = 'slash-command' | 'interaction' | 'modal' | 'message';

interface CommandContext {
  command: string;
  type: CommandType;
  serverId?: string;
  user?: { id?: string; username?: string };
}

/**
 * Runs one command with its own Sentry scope, so tags and user never leak
 * between commands that run at the same time. Records the command as a log,
 * a metric and a span, and reports only real failures as Sentry issues.
 */
async function runCommand(ctx: CommandContext, execute: () => unknown | Promise<unknown>) {
  const isZooCrew = ctx.serverId === zooCrewGuildId;
  const attributes = { command: ctx.command, server_id: ctx.serverId, is_zoo_crew: isZooCrew, type: ctx.type };

  await Sentry.withIsolationScope(async scope => {
    scope.setTags({
      event_type: 'command',
      command: ctx.command,
      command_type: ctx.type,
      server_id: ctx.serverId,
      is_zoo_crew: isZooCrew,
    });
    scope.setUser(ctx.user ? { id: ctx.user.id, username: ctx.user.username } : null);

    Sentry.logger.info(Sentry.logger.fmt`Command ${ctx.command} (${ctx.type})`, attributes);
    Sentry.metrics.count('command.executed', 1, { attributes });

    await Sentry.startSpan({ name: `command ${ctx.command}`, op: `discord.${ctx.type}`, attributes }, async () => {
      try {
        await execute();
      } catch (error) {
        console.error(error);
        Sentry.metrics.count('command.failed', 1, { attributes });
        Sentry.captureException(error);
        throw error;
      }
    });
  }).catch(() => {
    // Already reported above. Swallow so one failed command can't crash the bot.
  });
}

client.on('guildCreate', guild => {
  Sentry.withScope(scope => {
    scope.setTags({ event_type: 'guildCreate', server_id: guild.id });
    Sentry.captureMessage(`Guild added to monsterbot! Welcome ${guild.name}`, 'info');
  });
  Sentry.logger.info(Sentry.logger.fmt`Guild added: ${guild.name}`, { server_id: guild.id });
  Sentry.metrics.count('guild.added', 1, { attributes: { server_id: guild.id } });
  console.log('guild created.');
  console.log('id: ', guild.id);
  console.log('name: ', guild.name);
  try {
    addGuild({ id: guild.id, name: guild.name });
  } catch (error) {
    console.log('Error on guild create.');
    console.error(error);
    Sentry.captureException(error);
  }
});

client.on('guildDelete', guild => {
  Sentry.withScope(scope => {
    scope.setTags({ event_type: 'guildDelete', server_id: guild.id });
    Sentry.captureMessage(`Guild deleted from monsterbot! So long ${guild.name}`, 'warning');
  });
  Sentry.logger.info(Sentry.logger.fmt`Guild removed: ${guild.name}`, { server_id: guild.id });
  Sentry.metrics.count('guild.deleted', 1, { attributes: { server_id: guild.id } });
  console.log('guild deleted.');
  console.log('id: ', guild.id);
  console.log('name: ', guild.name);
  try {
    deleteGuild({ id: guild.id, name: guild.name });
  } catch (error) {
    console.log('Error on guild delete.');
    console.error(error);
    Sentry.captureException(error);
  }
})

// @ts-ignore
client.ws.on('INTERACTION_CREATE', async request => {
  console.log('interaction ahoy: ');
  console.log(JSON.stringify(request, null, 2));

  // if this is a dm, the user object is one level higher.
  const user = request.member ? request.member.user : request.user;
  const serverId = request.guild_id;

  const getMessenger = async () => {
    let channel = client.channels?.cache?.get(request.channel_id);
    if (!channel) {
      console.log('Could not get channel from cache. Attempting to fetch.');
      const maybeFetchedChannel = await client.channels.fetch(request.channel_id);
      channel = maybeFetchedChannel ?? undefined;
    }
    return new SlashCommandMessenger(
      channel as Discord.TextChannel,
      request.token,
      request.id
    );
  };

  if (request.type === DiscordInteractionType.modalSubmit) {
    const customId = request.data.custom_id;
    const modalName = parseCustomIdName(customId);
    const componentInteraction = modalSubmissions.get(modalName);
    if (!componentInteraction) {
      console.log('Blurgh we could not find a modal submission using custom id:', customId);
      Sentry.logger.warn(Sentry.logger.fmt`No modal submission handler for ${customId}`, { server_id: serverId });
      return;
    }

    await runCommand({ command: modalName ?? customId, type: 'modal', serverId, user }, async () => {
      const messenger = await getMessenger();
      await componentInteraction.execute(request.data, messenger, user);
    });
    return;
  }

  if (request.type === DiscordInteractionType.messageComponent) {
    const customId = request.data.custom_id;
    const componentInteractionName = parseCustomIdName(customId);
    const componentInteraction = componentInteractions.get(componentInteractionName);
    if (!componentInteraction) {
      console.log('Blurgh we could not find a component interaction using custom id:', customId);
      Sentry.logger.warn(Sentry.logger.fmt`No component handler for ${customId}`, { server_id: serverId });
      return;
    }

    await runCommand({ command: componentInteractionName ?? customId, type: 'interaction', serverId, user }, async () => {
      const messenger = await getMessenger();
      await componentInteraction.execute(customId, messenger, user, request.data.values);
    });
    return;
  }

  let interaction = interactions.get(request.data.name);
  let options = request.data.options;

  // If we couldn't find an interaction - maybe this is a custom slash command.
  // Since they're custom, we have no idea what they're named!
  if (!interaction) {
    interaction = interactions.get('specialmovev2');
    const commandNameAsOption = { name: 'key', value: request.data.name };
    options = request.data.options ?
      [...request.data.options, commandNameAsOption] :
      [commandNameAsOption];
  }

  await runCommand({ command: request.data.name, type: 'slash-command', serverId, user }, async () => {
    const messenger = await getMessenger();
    await interaction.execute(messenger, user, serverId, options);
  });
})

client.on('messageCreate', async message => {
	if (!message.content.startsWith(prefix) || message.author.bot) return;

	const args = message.content.slice(prefix.length).trim().split(/ +/);
  const commandName = args?.shift()?.toLowerCase();
  const serverId = message.guild?.id;

  if (!commandName) {
    Sentry.logger.warn('Message command with no command name', { server_id: serverId });
    return;
  }

  const directCommand = commands.get(commandName);
  const command = directCommand ?? aliasedCommands.get(commandName);

  if (!command) {
    // A typo by the user, not a bug in the bot.
    Sentry.logger.warn(Sentry.logger.fmt`Unknown message command: ${commandName}`, { server_id: serverId });
    Sentry.metrics.count('command.unknown', 1, { attributes: { command: commandName, server_id: serverId, type: 'message' } });
    return;
  }

  const user = message.member?.user ?? message.author;
  await runCommand({ command: commandName, type: 'message', serverId, user }, async () => {
    try {
      const messenger = new CommandMessenger(message.channel as Discord.TextChannel);
      if (directCommand) {
        await command.execute(messenger, message, args);
      } else {
        // Aliased commands get the alias they were called with.
        await command.execute(messenger, message, args, commandName);
      }
    } catch (error) {
      message.reply('there was an error trying to execute that command!').catch(() => {});
      throw error;
    }
  });
});

try {
  console.log('attempting to login with ', token);
  console.log('newly revised version for reboot v6');
  Sentry.logger.info('Logging in.');
  client.login(token);
} catch (error) {
  console.log(error);
  console.error(error);
}
