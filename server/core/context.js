// The account behind the current request, available to any code it calls (including the
// background work it starts), without passing it through every function.
// Everything personal (settings, drafts, messages, tracking) is keyed by userId().
// Work with no account (the scheduler, tests) uses the 'default' workspace.
import { AsyncLocalStorage } from 'node:async_hooks';

const store = new AsyncLocalStorage();
export const DEFAULT_USER = 'default';
export const withAccount = (value, fn) => store.run(value, fn);
export const currentAccount = () => store.getStore() || null;
export const userId = () => String(store.getStore()?.account?.id || DEFAULT_USER);
// Runs fn as a given user, for background work done on someone's behalf.
export const asUser = (id, fn, admin = false) => store.run({ account: { id: String(id) }, admin }, fn);
