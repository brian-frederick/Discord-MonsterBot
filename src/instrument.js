const Sentry = require("@sentry/node");
const { sentry_dsn, environment } = require('./config.json');

// Discord API errors that come from normal use, not from bugs in the bot:
// the interaction expired before we answered, the message was deleted,
// or the bot lacks access or permissions in that channel.
const EXPECTED_DISCORD_ERROR_CODES = new Set([
  10062, // Unknown interaction
  10008, // Unknown message
  50001, // Missing access
  50013, // Missing permissions
]);

// Ensure to call this before requiring any other modules!
Sentry.init({
  dsn: sentry_dsn,
  environment,

  // Normal command activity goes to Sentry Logs, not Issues.
  enableLogs: true,

  // One span per command. Well within the free plan's span quota.
  tracesSampleRate: 1.0,

  // Keep Issues for real bugs: expected Discord API errors become warning logs.
  beforeSend(event, hint) {
    const error = hint && hint.originalException;
    if (error && EXPECTED_DISCORD_ERROR_CODES.has(error.code)) {
      Sentry.logger.warn('Expected Discord API error', {
        code: error.code,
        message: error.message,
        command: event.tags && event.tags.command,
        server_id: event.tags && event.tags.server_id,
      });
      Sentry.metrics.count('discord.expected_error', 1, { attributes: { code: String(error.code) } });
      return null;
    }
    return event;
  },
});
