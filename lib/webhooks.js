// Sends signed event notifications to the webhook URL set in a business's settings.
import {createHmac} from 'node:crypto';
import * as data from './data/index.js';
import {now} from './records.js';

export async function emit(ctx, event, payload) {
  const settings = await data.settings.get(ctx);
  if (!settings.webhookUrl) return;
  const body = JSON.stringify({event, sentAt: now(), data: payload});
  const signature = createHmac('sha256', settings.webhookSecret || '')
    .update(body)
    .digest('hex');
  try {
    await fetch(settings.webhookUrl, {
      method: 'POST',
      headers: {'Content-Type': 'application/json', 'X-QuoteDesk-Event': event, 'X-QuoteDesk-Signature': `sha256=${signature}`},
      body,
      redirect: 'error',
      signal: AbortSignal.timeout(4000),
    });
  } catch (error) {
    console.warn(`Webhook ${event} failed: ${error.message}`);
  }
}
