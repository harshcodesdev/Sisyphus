// Session-wide state: the signed-in account, onboarding progress, agent budget and Gmail.
import { get, put } from './lib/api.js';

export const state = { me: null };

export async function refreshMe() {
  state.me = await get('/me');
  // The top bar repaints the avatar and name from this.
  document.dispatchEvent(new CustomEvent('me:changed'));
  return state.me;
}

export async function setStep(step, done = false) {
  state.me.onboarding = await put('/onboarding', { step, done });
  return state.me.onboarding;
}
