import { getSetting, setSetting } from './db.js';
import { userId } from './context.js';

// Product settings cover the candidate's real background. Operational limits stay internal.
export const DEFAULT_CONFIG = {
  candidate: {
    name: '',
    targetRoles: [],
    skills: [],
    experience: '',
    education: '',
    location: 'India / Remote',
    workStyle: 'either',
    startupSize: 'any',
    portfolioUrl: '',
    githubUrl: '',
    linkedinUrl: '',
    profileText: '',
    resumeUrl: '',
    background: '',
  },
  llm: { batchSize: 8, dailyCallCap: 300, minIntervalMs: 6500 },
  maxItemAgeDays: 30,
};
// One cached copy per account.
const cache = new Map();
export function getConfig() {
  const id = userId();
  if (!cache.has(id)) {
    const stored = getSetting('config', {});
    cache.set(id, { ...DEFAULT_CONFIG, candidate: { ...DEFAULT_CONFIG.candidate, ...stored.candidate } });
  }
  return cache.get(id);
}
export function saveConfig(next) {
  const candidate = {};
  for (const key of Object.keys(DEFAULT_CONFIG.candidate)) {
    const value = next.candidate?.[key] ?? getConfig().candidate[key];
    candidate[key] = ['skills', 'targetRoles'].includes(key)
      ? Array.isArray(value)
        ? value
            .map(String)
            .map((v) => v.trim())
            .filter(Boolean)
            .slice(0, 30)
        : []
      : String(value || '')
          .trim()
          .slice(0, 10000);
  }
  setSetting('config', { candidate });
  cache.delete(userId());
  return getConfig();
}
export function resetConfig() {
  setSetting('config', {});
  cache.delete(userId());
  return getConfig();
}
