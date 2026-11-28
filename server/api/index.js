import express from 'express';
import { profile } from './profile.js';
import { founders } from './founders.js';
import { work } from './work.js';
import { followups } from './followups.js';
import { admin } from './admin.js';
import { stream, activity } from './stream.js';
import { agent } from './agent.js';
import { isAdmin } from './admin.js';
import { withAccount } from '../core/context.js';

export const api = express.Router();
// Every model call made while serving a request counts against that account's daily allowance.
api.use((req, res, next) => withAccount({ account: req.account, admin: isAdmin(req.account) }, next));
api.use(profile);
api.use(founders);
api.use(work);
api.use(followups);
api.use(admin);
api.use(agent);
api.get('/stream', stream);
api.get('/activity', activity);
