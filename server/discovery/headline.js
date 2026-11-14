// Community hiring posts (HN "Who is hiring", Reddit) open with one pipe-separated line:
//   "DocsDocs Technologies | Software Engineer (AI / Automation) | REMOTE (US or India) | Full-time | US: $20/hr | https://docs-docs.com"
// splitHeadline turns that into a role title plus the company, location, type, pay and link it carries.
// A title without pipes, or one that does not look like such a headline, comes back unchanged.

const URL_RE = /^(?:https?:\/\/|www\.)\S+$|^[a-z0-9-]+(?:\.[a-z0-9-]+)+(?:\/\S*)?$/i;
const PAY_RE = /[$€£₹]|\b(?:usd|inr|eur|gbp|lpa|ctc|salary|equity|stipend|per (?:hour|month|year|annum)|\/\s?(?:hr|hour|mo|month|yr|year))\b|\b\d+\s?k\b/i;
const TYPE_RE = /^(?:full[- ]?time|part[- ]?time|contract(?:or)?|freelance|internship|intern|temporary|ft|pt)(?:\s*[,/&+]\s*(?:full[- ]?time|part[- ]?time|contract(?:or)?|freelance|internship|intern|ft|pt))*$/i;
const PLACE_RE = /\b(?:remote|onsite|on-site|hybrid|in[- ]office|relocation|visa|anywhere|worldwide|global)\b|\b(?:us|usa|uk|eu|emea|apac|india|canada|europe|germany|singapore|uae|australia)\b|\b(?:bengaluru|bangalore|mumbai|delhi|ncr|gurugram|gurgaon|noida|pune|hyderabad|chennai|kolkata|san francisco|sf|bay area|nyc|new york|seattle|austin|boston|los angeles|london|berlin|amsterdam|paris|toronto|dubai)\b|^[A-Z][\w .'-]+,\s?[A-Z]{2}\b/i;
const ROLE_RE = /\b(?:engineers?|developers?|programmers?|scientists?|designers?|managers?|leads?|architects?|founding|head of|directors?|analysts?|sre|devops|researchers?|interns?|product|marketing|sales|recruiters?|consultants?|specialists?|administrators?|cto|vp|staff|principal|full[- ]?stack|front[- ]?end|back[- ]?end|ml|data)\b/i;

// SHOUTED WORDS read as shouting; short acronyms (US, AI, SF, AWS) stay as they are.
const calm = (text) => text.replace(/\b[A-Z]{4,}\b/g, (w) => w[0] + w.slice(1).toLowerCase());

const clean = (text) => text.replace(/\s+/g, ' ').replace(/^[\s,;:/-]+|[\s,;:/-]+$/g, '').trim();

export function splitHeadline(raw) {
  const original = String(raw || '').trim();
  const parts = original.split(/\s+\|\s+|\s*\|\s*/).map(clean).filter(Boolean);
  if (parts.length < 2) return { title: original };

  const out = { company: '', title: '', location: [], type: '', pay: [], url: '' };
  const rest = [];
  for (const [i, part] of parts.entries()) {
    if (!out.url && URL_RE.test(part)) out.url = /^https?:/i.test(part) ? part : 'https://' + part;
    else if (TYPE_RE.test(part)) out.type = out.type || calm(part);
    else if (PAY_RE.test(part) && !ROLE_RE.test(part)) out.pay.push(part);
    else if (i > 0 && PLACE_RE.test(part) && !ROLE_RE.test(part)) out.location.push(calm(part));
    else rest.push(part);
  }
  // The company leads the line; the role is the first remaining part that names a job.
  out.company = rest.shift() || '';
  const roleAt = rest.findIndex((p) => ROLE_RE.test(p));
  if (roleAt >= 0) out.title = calm(rest.splice(roleAt, 1)[0]);
  else if (ROLE_RE.test(out.company) && rest.length) [out.title, out.company] = [calm(out.company), rest.shift()]; // "Role | Company | ..."
  else return { title: original };

  out.company = out.company.replace(/\s*\((?:YC\s*)?[WSFX]\d{2}\)\s*$/i, '').trim();
  return {
    title: out.title,
    company: out.company || undefined,
    location: out.location.join(' · ') || undefined,
    type: out.type || undefined,
    pay: out.pay.join('; ') || undefined,
    url: out.url || undefined,
  };
}

// A description that repeats the headline as its first line drops it, since the parts are shown separately.
export function withoutHeadline(description, headline) {
  const text = String(description || '');
  const head = String(headline || '').trim();
  return head && text.startsWith(head) ? text.slice(head.length).trim() : text;
}
