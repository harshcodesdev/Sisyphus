// Agent chat. Replies stream as newline-delimited JSON events, one per step, so the interface
// can show each tool call live. Sending a prepared batch is a separate request that only the
// user's Send button makes.
import express from 'express';
import { q } from '../core/db.js';
import { getPreferences } from '../core/preferences.js';
import { accountUsage } from '../ai/openrouter.js';
import { runAgent, getThread, clearThread, agentContext, agentBusy, findBatch, saveBatch, chatHistory, openChat, deleteChat } from '../agent/chat.js';
import { sendMessage } from '../outreach/mailbox.js';
import { setClaimed } from '../outreach/drafts.js';
import { isMailReviewAction } from '../agent/mail-review.js';
import { wrap } from './http.js';

export const agent = express.Router();

function stream(res) {
  res.set({ 'Content-Type': 'application/x-ndjson; charset=utf-8', 'Cache-Control': 'no-cache, no-transform', 'X-Accel-Buffering': 'no' });
  res.flushHeaders();
  return (event) => { if (!res.writableEnded) res.write(JSON.stringify(event) + '\n'); };
}

agent.get('/agent', wrap((req, res) => {
  const usage = accountUsage();
  res.json({ transcript: getThread().transcript, history: chatHistory(), context: agentContext(), busy: agentBusy(), usage: usage && { left: usage.left, limit: usage.limit, admin: usage.admin } });
}));

agent.delete('/agent', wrap((req, res) => {
  if (agentBusy()) throw new Error('Wait for the agent to finish first.');
  clearThread();
  res.json({ ok: true });
}));

agent.post('/agent/history/:id/open', wrap((req, res) => {
  if (agentBusy()) throw new Error('Wait for the agent to finish first.');
  res.json({ transcript: openChat(req.params.id).transcript, history: chatHistory() });
}));
agent.delete('/agent/history/:id', wrap((req, res) => { deleteChat(req.params.id); res.json({ history: chatHistory() }); }));

agent.post('/agent/chat', async (req, res) => {
  const message = String(req.body?.message || '').trim();
  if (!message) return res.status(400).json({ error: 'Type a message first.' });
  if (agentBusy()) return res.status(409).json({ error: 'The agent is still working on your last message.' });
  const usage = accountUsage();
  if (!isMailReviewAction(message) && usage && usage.left <= 0) return res.status(429).json({ error: `This account has used its ${usage.limit} AI calls for today. It resets at midnight UTC.` });
  const emit = stream(res);
  try { await runAgent(message, emit); }
  catch (error) { emit({ type: 'error', message: error.message }); emit({ type: 'done' }); }
  res.end();
});

const sentToday = () => q.get(`SELECT count(*) n FROM outreach_messages WHERE user_id=me() AND status IN ('sent','sending','unknown','manual')
  AND coalesce(sent_at,created_at) >= date('now')`).n;

// Sends a prepared batch, one email at a time, reporting each result. Idempotent per item:
// a repeated request reuses the same request id, so nothing is sent twice.
agent.post('/agent/batches/:id/send', async (req, res) => {
  const batch = findBatch(req.params.id);
  if (!batch) return res.status(404).json({ error: 'This batch has expired. Ask the agent again.' });
  if (batch.status === 'sending') return res.status(409).json({ error: 'This batch is already sending.' });
  const skip = new Set((Array.isArray(req.body?.exclude) ? req.body.exclude : []).map(Number));
  const emit = stream(res);
  batch.status = 'sending';
  batch.results ||= {};
  saveBatch(batch);
  let sent = 0;
  for (const item of batch.items) {
    if (skip.has(item.id) || batch.results[item.id]?.status === 'sent') continue;
    if (sentToday() >= getPreferences().dailySends) {
      batch.results[item.id] = { status: 'skipped', error: "Today's send cap is reached" };
      emit({ type: 'item', id: item.id, ...batch.results[item.id] });
      continue;
    }
    emit({ type: 'item', id: item.id, status: 'sending' });
    try {
      const row = await sendMessage({ companyId: item.id, contactId: item.contactId, recipient: item.email, subject: item.subject, body: item.body,
        requestId: `${batch.id}-${item.id}` });
      batch.results[item.id] = { status: row.status === 'sent' ? 'sent' : row.status === 'failed' ? 'failed' : 'pending', error: row.error || null };
      if (row.status !== 'failed') { sent++; setClaimed([item.id], false); }
    } catch (error) {
      batch.results[item.id] = { status: 'failed', error: error.message };
    }
    emit({ type: 'item', id: item.id, ...batch.results[item.id] });
  }
  batch.status = 'done';
  saveBatch(batch);
  emit({ type: 'done', sent });
  res.end();
});

agent.post('/agent/batches/:id/cancel', wrap((req, res) => {
  const batch = findBatch(req.params.id);
  if (!batch) throw new Error('Batch not found');
  if (batch.status === 'ready') { batch.status = 'cancelled'; saveBatch(batch); }
  res.json({ status: batch.status });
}));
