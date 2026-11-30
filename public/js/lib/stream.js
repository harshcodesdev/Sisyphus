// One shared EventSource for live research, agent and scraping updates. Reconnects on its own.
const listeners = new Map();
let source;

function connect() {
  source = new EventSource('/api/stream');
  for (const channel of ['research', 'agent', 'source', 'activity', 'stats']) {
    source.addEventListener(channel, (event) => {
      let data = {};
      try { data = JSON.parse(event.data); } catch {}
      for (const fn of listeners.get(channel) || []) fn(data);
    });
  }
}

export function on(channel, fn) {
  if (!source) connect();
  if (!listeners.has(channel)) listeners.set(channel, new Set());
  listeners.get(channel).add(fn);
  return () => listeners.get(channel).delete(fn);
}
