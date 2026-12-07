(() => {
  if (window === window.top) return;
  const forms = globalThis.SisyphusForm;
  const run = crypto.randomUUID();
  const isResume = ({ type, label }) => type === 'file' && /r[eé]sum[eé]|\bcv\b/i.test(label);

  function scan() {
    const found = forms.scan();
    // Ashby can show a résumé import widget above the actual application attachment.
    if (found.fields.some((field) => field.required && isResume(field))) {
      found.fields = found.fields.filter((field) => field.required || !isResume(field));
    }
    return found;
  }

  chrome.runtime.onMessage.addListener((message, sender, respond) => {
    if (sender.id !== chrome.runtime.id || message?.type !== 'sisyphus:ashby-frame') return false;
    const path = location.pathname.replace(/\/(?:application|apply)?\/?$/, '');
    if (path !== message.path) return false;
    if (message.operation === 'scan') {
      respond({ fields: scan().fields, job: forms.jobDetails(), run });
      return false;
    }
    if (message.run !== run) return false;
    if (message.operation === 'open') {
      const tab = [...document.querySelectorAll('a[href],button[type="button"],[role="tab"]')].find((element) =>
        element.getClientRects().length && !element.closest('form,[hidden],[inert]') && element.textContent.trim() === 'Application' &&
        (element.tagName === 'A' ? new URL(element.href).origin === location.origin && new URL(element.href).pathname === path + '/application'
          : element.matches('[role="tab"]')));
      const control = tab || forms.findApplyControl();
      if (control?.tagName === 'A' && control.target === '_blank') location.assign(control.href);
      else control?.click();
      respond(Boolean(control));
      return false;
    }
    if (message.operation !== 'fill' || !message.answer) return false;
    const { id, label, type, value, resume, kind } = message.answer;
    const { fields, nodes } = scan();
    const field = fields.find((field) => field.id === id && field.label === label && field.type === type);
    if (!field || field.filled) { respond('missing'); return false; }
    const file = resume ? new File([Uint8Array.from(atob(resume.data), (ch) => ch.charCodeAt(0))], resume.name, { type: 'application/pdf' })
      : kind === 'cover' ? forms.coverPdf(value) : null;
    if (type === 'combobox') {
      forms.fillChoice(nodes.get(id), { value }).then(respond, () => respond('unsupported'));
      return true;
    }
    respond(forms.fill(nodes.get(id), { value, file }));
    return false;
  });
})();
