import { q, nowIso, tx, userCompany, setCompanyNotes, setContactOverride } from '../core/db.js';
import { emailPattern } from '../api/http.js';
import { saveContact, savePastedJob } from '../outreach/board.js';
import { draftFor, saveDraft } from '../outreach/drafts.js';
import { saveFollowup } from '../outreach/followups.js';
import { recordManualSend } from '../outreach/mailbox.js';
import { addCustomSource, removeCustomSource } from '../discovery/custom-sources.js';
import { runAllNow } from '../discovery/scheduler.js';
import { documentSummaries, removeDocument } from '../research/documents.js';
import { recentCompanyJobs } from '../discovery/company-jobs.js';

const string = { type: 'string' };
const integer = { type: 'integer' };
const channel = { type: 'string', enum: ['Email', 'LinkedIn DM'] };
const fields = (properties = {}, required = []) => ({ type: 'object', properties, required });
const done = (summary, data) => ({ ok: true, summary, data });
const link = (href, label) => ({ kind: 'link', href, label });

function requireCompany(id) {
  const company = q.get('SELECT id,name FROM companies WHERE id=?', id);
  if (!company) throw new Error('Company not found');
  return company;
}

export const WORKSPACE_TOOLS = [
  {
    name: 'save_pasted_job', label: 'Saving the pasted job',
    description: 'Save a pasted listing to the user’s private Jobs tracker. Use the original posting URL if supplied. Returns a card ID for move_tracker.',
    parameters: fields({ title: string, employer: string, location: string, url: string }, ['title', 'employer']),
    run(args) {
      return { ...done('Job saved to the tracker', savePastedJob(args)), view: link('#tracker/jobs', 'Open Jobs tracker') };
    },
  },
  {
    name: 'track_contact', label: 'Adding a contact to the tracker',
    description: 'Track a saved contact under Email or LinkedIn DM. Get their ID from get_company or add_startup.',
    parameters: fields({ contactId: integer, channel }, ['contactId', 'channel']),
    run({ contactId, channel }) {
      saveContact(contactId, channel);
      return { ...done('Contact tracked'), view: link('#tracker/outreach', 'Open Outreach tracker') };
    },
  },
  {
    name: 'get_company', label: 'Reading company and contact details',
    description: 'Read the company’s recent opening count, contacts, private notes and saved outreach draft. Get its ID from startup search or import.',
    parameters: fields({ companyId: integer }, ['companyId']),
    run({ companyId }) {
      const company = requireCompany(companyId);
      const contacts = q.all('SELECT id,name,email,role,do_not_contact FROM my_contacts WHERE company_id=? ORDER BY id', companyId);
      const openings = recentCompanyJobs().get(companyId)?.length || 0;
      return done('Company loaded', { company, openings, contacts, notes: userCompany(companyId).notes || '', draft: draftFor(companyId) });
    },
  },
  {
    name: 'update_contact', label: 'Updating a contact',
    description: 'Correct a contact’s email or set or clear Do not contact in the current workspace. Get their ID from get_company or add_startup.',
    parameters: fields({ contactId: integer, email: string, doNotContact: { type: 'boolean' } }, ['contactId']),
    run({ contactId, email, doNotContact }) {
      const contact = q.get('SELECT id,owner_id FROM my_contacts WHERE id=?', contactId);
      if (!contact) throw new Error('Contact not found');
      const patch = {};
      if (typeof email === 'string') {
        email = email.trim().toLowerCase();
        if (!emailPattern.test(email)) throw new Error('Enter a valid email');
        patch.email = email;
      }
      if (typeof doNotContact === 'boolean') patch.doNotContact = doNotContact;
      if (!Object.keys(patch).length) throw new Error('Specify an email or Do not contact setting');
      tx(() => {
        if (contact.owner_id && patch.email) {
          q.run("UPDATE contacts SET email=?,email_status='manual',updated_at=? WHERE id=? AND owner_id=me()", patch.email, nowIso(), contactId);
          delete patch.email;
          q.run('UPDATE user_contacts SET email=NULL WHERE user_id=me() AND contact_id=?', contactId);
        }
        if (Object.keys(patch).length) setContactOverride(contactId, patch);
      });
      return done('Contact updated');
    },
  },
  {
    name: 'save_company_notes', label: 'Saving private company notes',
    description: 'Replace private company notes. Read the existing notes with get_company and preserve them when asked to append.',
    parameters: fields({ companyId: integer, notes: string }, ['companyId', 'notes']),
    run({ companyId, notes }) {
      requireCompany(companyId);
      if (typeof notes !== 'string') throw new Error('Enter notes to save');
      setCompanyNotes(companyId, notes.slice(0, 10000));
      return done('Private notes saved');
    },
  },
  {
    name: 'save_email_draft', label: 'Saving exact email edits',
    description: 'Save the exact subject and body for a founder outreach draft. Read it with get_company before editing. Does not send or change an already prepared send card.',
    parameters: fields({ companyId: integer, subject: string, body: string }, ['companyId', 'subject', 'body']),
    run({ companyId, subject, body }) {
      requireCompany(companyId);
      const draft = saveDraft(companyId, { subject, body });
      return { ...done('Draft saved', draft), view: link('#founders/' + companyId, 'Review draft') };
    },
  },
  {
    name: 'save_followup_draft', label: 'Saving follow-up edits',
    description: 'Save the exact body of the current follow-up. Use IDs from get_followups. The subject stays tied to the original thread.',
    parameters: fields({ companyId: integer, contactId: integer, body: string }, ['companyId', 'contactId', 'body']),
    run({ companyId, contactId, body }) {
      return { ...done('Follow-up draft saved', saveFollowup(companyId, contactId, { body })), view: link('#inbox', 'Review in Inbox') };
    },
  },
  {
    name: 'record_manual_email', label: 'Recording an email sent elsewhere',
    description: 'Record email history only when the user explicitly says they already sent it elsewhere. Use the actual recipient, subject and body. Never use this for a planned email.',
    parameters: fields({ companyId: integer, contactId: integer, recipient: string, subject: string, body: string }, ['companyId', 'contactId', 'recipient', 'subject', 'body']),
    run(args) {
      const contact = q.get('SELECT email FROM my_contacts WHERE id=? AND company_id=?', args.contactId, args.companyId);
      if (!contact?.email || contact.email.toLowerCase() !== String(args.recipient || '').trim().toLowerCase()) {
        throw new Error('Choose a saved contact with the same recipient address');
      }
      const prior = q.get(`SELECT id FROM outreach_messages WHERE user_id=me() AND contact_id=?
        AND lower(recipient)=lower(?) AND subject=? AND body=? AND status IN ('manual','sent')`,
      args.contactId, contact.email, args.subject, args.body);
      if (!prior) recordManualSend({ ...args, recipient: contact.email });
      return { ...done(prior ? 'Email already recorded' : 'Email recorded'), view: link('#tracker/outreach', 'Open Outreach tracker') };
    },
  },
  {
    name: 'add_source', label: 'Adding a job source',
    description: 'Add a public RSS or Greenhouse, Lever or Ashby careers board URL supplied by the user. Custom sources are shared with this deployment.',
    parameters: fields({ url: string, name: string }, ['url']),
    async run(args) {
      const source = await addCustomSource(args);
      return { ...done('Source added', source), view: link('#sources', 'Open Sources') };
    },
  },
  {
    name: 'remove_source', label: 'Removing a custom source',
    description: 'Remove a custom source only when explicitly requested. Get its exact ID from list_sources. Built-in sources cannot be removed.',
    parameters: fields({ id: string }, ['id']),
    run({ id }) {
      if (!removeCustomSource(id)) throw new Error('No removable custom source with that ID');
      return done('Custom source removed');
    },
  },
  {
    name: 'scan_all_sources', label: 'Queuing a scan of enabled sources',
    description: 'Queue a refresh of all enabled job and discovery sources. Returns before the scan finishes.',
    parameters: fields(),
    run() {
      runAllNow();
      return { ...done('Scan queued'), view: link('#sources', 'Open Sources') };
    },
  },
  {
    name: 'list_profile_documents', label: 'Listing profile PDFs',
    description: 'List the signed-in user’s uploaded PDFs, with names and IDs for removal.',
    parameters: fields(),
    run: () => done('Documents loaded', { documents: documentSummaries() }),
  },
  {
    name: 'request_pdf_upload', label: 'Opening a PDF upload',
    description: 'Show a file chooser in chat for the user to select a résumé or LinkedIn PDF.',
    parameters: fields({ kind: { type: 'string', enum: ['resume', 'linkedin'] } }),
    run: ({ kind }) => ({ ...done('Choose a PDF to upload'), view: { kind: 'upload_pdf', documentKind: kind === 'linkedin' ? 'linkedin' : 'resume' } }),
  },
  {
    name: 'remove_profile_document', label: 'Removing a profile PDF',
    description: 'Remove the specific PDF the user asks to remove. Get its exact ID from list_profile_documents.',
    parameters: fields({ id: string }, ['id']),
    run({ id }) {
      if (!documentSummaries().some((doc) => doc.id === id)) throw new Error('Document not found');
      return done('PDF removed', { documents: removeDocument(id) });
    },
  },
  {
    name: 'open_account_deletion', label: 'Opening account deletion settings',
    description: 'Open the existing account deletion confirmation when asked. The user must confirm in Profile.',
    parameters: fields(),
    run: () => ({ ...done('Account deletion requires confirmation'), view: link('#profile/delete-account', 'Open account deletion') }),
  },
];
