// Follow-ups for founders who have not replied: list, write (one batched agent call), edit, send, stop.
import express from 'express';
import { userId } from '../core/context.js';
import { bus } from '../core/bus.js';
import { logoUrl } from '../discovery/logos.js';
import { followupThreads, writeFollowups, saveFollowup, stopFollowups, sendFollowup } from '../outreach/followups.js';
import { wrap } from './http.js';

export const followups = express.Router();
const step = (s) => bus.emit('agent', { task: 'followups', userId: userId(), ...s });
const view = (t) => ({ ...t, logo: logoUrl(t.domain) });

followups.get('/followups', wrap((req, res) => {
  const threads = followupThreads().map(view);
  res.json({ due: threads.filter((t) => t.due), upcoming: threads.filter((t) => !t.due) });
}));
// Writes drafts for every due follow-up that lacks one. With `key` and `force`, rewrites that one.
followups.post('/followups/write', wrap(async (req, res) => {
  try {
    const due = await writeFollowups({ onStep: step, force: req.body?.force === true, only: req.body?.key || undefined });
    res.json({ due: due.map(view) });
  } finally { step({ done: true }); }
}));
followups.put('/followups/:company/:contact', wrap((req, res) => res.json(saveFollowup(req.params.company, req.params.contact, req.body || {}))));
followups.post('/followups/:company/:contact/send', wrap(async (req, res) => res.json(await sendFollowup(req.params.company, req.params.contact, req.body || {}))));
followups.post('/followups/:company/:contact/manual', wrap(async (req, res) => res.json(await sendFollowup(req.params.company, req.params.contact, { ...req.body, manual: true }))));
followups.post('/followups/:company/:contact/stop', wrap((req, res) => { stopFollowups(req.params.company, req.params.contact); res.json({ ok: true }); }));
