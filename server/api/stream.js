// Server-sent events: research steps, agent progress, source runs and the activity log,
// so the interface can show scraping and research as it happens.
import { bus, recentActivity } from '../core/bus.js';
import { DEFAULT_USER } from '../core/context.js';

const CHANNELS = ['research', 'agent', 'source', 'activity', 'stats'];

export function stream(req, res) {
  res.set({ 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache, no-transform', 'X-Accel-Buffering': 'no' });
  res.flushHeaders();
  const me = String(req.account?.id || DEFAULT_USER);
  // Scraping (sources, stats) is shared. Research, agent progress and activity tied to one
  // account go only to that account's tabs.
  const mine = (event, data) => event === 'research' ? data?.userId === me : !data?.userId || data.userId === me;
  const send = (event) => (data) => { if (mine(event, data)) res.write(`event: ${event}\ndata: ${JSON.stringify(data ?? {})}\n\n`); };
  const handlers = CHANNELS.map((channel) => [channel, send(channel)]);
  for (const [channel, handler] of handlers) bus.on(channel, handler);
  const heartbeat = setInterval(() => res.write(': keepalive\n\n'), 20000);
  req.on('close', () => {
    clearInterval(heartbeat);
    for (const [channel, handler] of handlers) bus.off(channel, handler);
  });
}

export const activity = (req, res) => {
  const me = String(req.account?.id || DEFAULT_USER);
  res.json(recentActivity(200).filter((e) => !e.userId || e.userId === me).slice(0, 60));
};
