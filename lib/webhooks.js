// Sends signed event notifications to the webhook URL set in settings.
import {createHmac} from 'node:crypto';
import {now} from './records.js';
import {readDb} from './store.js';

export async function emit(event, data) {
  const {settings} = await readDb();
  if (!settings.webhookUrl) return;
  const body = JSON.stringify({event, sentAt: now(), data});
  const signature = createHmac('sha256', settings.webhookSecret || '').update(body).digest('hex');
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
