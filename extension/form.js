(() => {
  if (globalThis.SisyphusForm) return;
  const ids = new Map();
  let counter = 0;
  const compact = (value, limit = 220) => String(value || '').replace(/\s+/g, ' ').trim().slice(0, limit);
  const controlId = (key) => {
    if (!ids.has(key)) ids.set(key, 'f' + ++counter);
    return ids.get(key);
  };
  const suppressed = /^(hidden|submit|button|reset|image|password|search|range|color|time|month|week)$/;
  const addressOrPayment = /\b(?:cc-[\w-]+|one-time-code|current-password|new-password)\b/i;
  const controls = 'input:not([type="hidden"]),textarea,select,[role="combobox"],[contenteditable="true"]';

  function roots() {
    const result = [];
    function visit(root) {
      if (!root || result.includes(root) || result.length >= 30) return;
      result.push(root);
      for (const node of root.querySelectorAll('*')) {
        if (node.id === 'sisyphus-extension-panel') continue;
        if (node.shadowRoot) visit(node.shadowRoot);
        if (node.tagName === 'IFRAME') {
          try { if (node.contentDocument) visit(node.contentDocument); } catch {}
        }
      }
    }
    visit(document);
    return result;
  }
  function labelText(node) {
    if (!node) return '';
    const copy = node.cloneNode(true);
    // Keep the text of visual required markers even when they're aria-hidden.
    for (const child of copy.querySelectorAll('input,select,textarea,button,svg,[hidden]')) child.remove();
    return copy.textContent;
  }

  function nearbyLabel(element) {
    // Some forms render a question above the widget without associating it with the input.
    for (let node = element, depth = 0; node.parentElement && depth < 4; node = node.parentElement, depth++) {
      const parent = node.parentElement;
      for (let sibling = node.previousElementSibling, count = 0; sibling && count < 3; sibling = sibling.previousElementSibling, count++) {
        if (sibling.matches(controls) || sibling.querySelector(controls)) break;
        if (!sibling.matches('label,legend,div,span,p,strong,b,h2,h3,h4,h5,h6,[data-label]') ||
            sibling.closest('[hidden],[aria-hidden="true"]') || !sibling.getClientRects().length) continue;
        const explicit = sibling.matches('label') ? sibling : sibling.querySelector('label');
        if (explicit?.htmlFor && explicit.htmlFor !== element.id) break;
        const text = compact(labelText(explicit || sibling), 221);
        if (!text || /^\d+\s+characters?\b/i.test(text)) continue;
        if (text.length <= 220) return text;
        break;
      }
      if (parent.matches('form,fieldset,[role="form"],[role="radiogroup"],main,body') ||
          [...parent.querySelectorAll(controls)].some((control) => control !== element && control !== node && !control.contains(element))) break;
    }
    return '';
  }

  function label(element) {
    const root = element.getRootNode();
    const aria = (element.getAttribute('aria-labelledby') || '').split(/\s+/).map((id) => labelText(root.getElementById?.(id))).filter(Boolean);
    return compact(aria.join(' ') || element.getAttribute('aria-label') ||
      [...(element.labels || [])].map(labelText).join(' ') || labelText(element.closest('label')) ||
      (element.type === 'file' && fileRegion(element)?.label) ||
      (element.matches(controls) && !/^(?:radio|checkbox|file)$/.test(element.type) && nearbyLabel(element)) ||
      element.getAttribute('placeholder') ||
      element.name?.replace(/([a-z])([A-Z])/g, '$1 $2').replace(/[^\w]+/g, ' ') ||
      element.id?.replace(/[-_]+/g, ' ') || element.closest('.field,.form-field,.form-group,.application-question')?.querySelector('label,legend,[data-label]')?.textContent);
  }

  function fileRegion(element) {
    let node = element.parentElement;
    for (let depth = 0; node && depth < 3; depth++, node = node.parentElement) {
      if (!node.getClientRects().length || node.closest('[aria-hidden="true"],[inert],[hidden]')) return null;
      const text = node.textContent || '';
      if (text.length > 520 || node.querySelectorAll('input[type="file"]').length !== 1) continue;
      const name = text.match(/(?:cover\s*letter|motivation\s*letter|r[eé]sum[eé]|\bcv\b|curriculum vitae)/i)?.[0];
      if (name && /upload|attach|browse|drop/i.test(text)) return { label: name };
    }
    return null;
  }

  function visible(element) {
    if (!element.isConnected || element.matches(':disabled,[readonly]:not([role="combobox"]),[aria-disabled="true"]') ||
        (element.type === 'file' ? element.parentElement : element)?.closest('[inert],[hidden],[aria-hidden="true"]')) return false;
    const win = element.ownerDocument.defaultView;
    if (!win) return false;
    const style = win.getComputedStyle(element);
    if (style.visibility === 'hidden' || style.display === 'none') return element.type === 'file' && Boolean(fileRegion(element));
    if (element.getClientRects().length && (style.opacity !== '0' || element.type === 'file')) return true;
    return element.type === 'file' && [...(element.labels || [])].some((label) => label.getClientRects().length && win.getComputedStyle(label).visibility !== 'hidden');
  }

  function scan() {
    const fields = [];
    const nodes = new Map();
    for (const [rootIndex, root] of roots().entries()) {
      const elements = [...root.querySelectorAll(controls)];
      const radioGroups = new Map();
      const counts = new Map();
      for (const el of elements) {
        if (!visible(el) || el.tagName === 'SELECT' && el.multiple) continue;
        const owner = el.form || el.closest('form,[role="form"]');
        const ownerName = compact([owner?.getAttribute('role'), owner?.getAttribute('aria-label'), owner?.id, owner?.getAttribute('action')].join(' '));
        if (/newsletter|subscribe|\bsearch\b|log\s?in|sign\s?in|(?:^|\W)checkout(?:$|\W)/i.test(ownerName)) continue;
        const type = el.tagName === 'SELECT' ? 'select' : el.getAttribute('role') === 'combobox' ? 'combobox'
          : el.tagName === 'TEXTAREA' || el.isContentEditable ? 'textarea' : el.type;
        if (suppressed.test(type) || !type || addressOrPayment.test(el.autocomplete || '')) continue;
        let groupLabel = label(el);
        let options = [];
        let group = [el];
        if (type === 'radio') {
          const radioOwner = el.form || el.closest('[role="radiogroup"],fieldset') || root;
          const seen = radioGroups.get(radioOwner) || new Set();
          if (el.name && seen.has(el.name)) continue;
          if (el.name) seen.add(el.name);
          radioGroups.set(radioOwner, seen);
          group = el.name ? elements.filter((item) => item.type === 'radio' && item.name === el.name &&
            (item.form || item.closest('[role="radiogroup"],fieldset') || root) === radioOwner && visible(item)) : [el];
          const container = el.closest('fieldset,[role="radiogroup"]');
          groupLabel = compact(container?.querySelector('legend')?.textContent || (container && label(container)) || el.name || groupLabel);
          options = group.map((item) => ({ value: item.value, label: label(item) || item.value }));
        }
        if (!groupLabel) continue;
        if (type === 'select') options = [...el.options].filter((option) => !option.disabled && option.value)
          .slice(0, 80).map((option) => ({ value: option.value, label: compact(option.textContent) }));
        const key = [rootIndex, type, el.name, groupLabel, el.autocomplete].join('|');
        const ordinal = counts.get(key) || 0;
        counts.set(key, ordinal + 1);
        const id = controlId(key + '|' + ordinal);
        const hint = compact([el.name, ...((el.getAttribute('aria-describedby') || '').split(/\s+/)
          .map((key) => root.getElementById?.(key)?.textContent))].filter(Boolean).join(' '));
        fields.push({
          id, label: groupLabel, hint, type, options, autocomplete: el.autocomplete || '',
          required: /\*\s*$/.test(groupLabel) || group.some((item) => item.required || item.getAttribute('aria-required') === 'true'),
          filled: populated(el, group, type),
          maxLength: el.maxLength > 0 ? el.maxLength : undefined,
          acceptsPdf: !el.accept || /(?:^|,)\s*(?:\.pdf|application\/pdf|application\/\*|\*\/\*)\s*(?:,|$)/i.test(el.accept),
        });
        nodes.set(id, group);
        if (fields.length >= 60) return { fields, nodes };
      }
    }
    return { fields, nodes };
  }

  function populated(el, group = [el], type = el.type) {
    if (type === 'file') return Boolean(el.files?.length);
    if (type === 'radio' || type === 'checkbox') return group.some((item) => item.checked);
    if (el.isContentEditable) return Boolean(el.textContent.trim());
    if (type === 'combobox') return el.dataset.sisyphusFilled === 'true' || Boolean(compact(el.value || el.getAttribute('aria-valuetext')));
    if (type === 'select' || el.tagName === 'SELECT') {
      const option = el.selectedOptions?.[0];
      return Boolean(option?.value && !option.disabled && !/^(?:select|choose|please select)(?:\s|\W|$)/i.test(compact(option.textContent)));
    }
    return Boolean(compact(el.value));
  }

  function findApplyControl() {
    const candidates = roots().flatMap((root) => [...root.querySelectorAll('a[href],button[type="button"],button:not([type])')]);
    const matching = candidates.filter((el) => {
      if (!visible(el) || el.closest('form') || !/^(?:apply(?: now| (?:for|to) (?:this (?:job|role|position)|job))?|start application)$/i.test(compact(el.textContent, 75))) return false;
      if (el.tagName !== 'A') return true;
      try { return new URL(el.href).origin === location.origin; } catch { return false; }
    });
    if (matching.length === 1 || matching.length > 1 && matching.every((el) => el.tagName === 'A' && el.href === matching[0].href)) return matching[0];
  }

  function nextControl() {
    const choices = roots().flatMap((root) => [...root.querySelectorAll('form button[type="button"], [role="form"] button[type="button"], [role="dialog"] button[type="button"], button[type="button"][data-step]')])
      .filter((el) => visible(el) && /^(?:next|next step|continue|continue to (?:next step|review))$/i.test(compact(el.textContent || el.value, 55)));
    return choices.length === 1 ? choices[0] : null;
  }

  function applicationSteps() {
    let hasNext = false;
    for (const root of roots()) {
      const current = [...root.querySelectorAll('[aria-current="step"], [role="progressbar"], legend, form h2')].slice(0, 40);
      for (const item of current) {
        const text = compact([item.getAttribute('aria-label'), item.getAttribute('aria-valuetext'), item.textContent].filter(Boolean).join(' '));
        const match = text.match(/\bstep\s+(\d+)\s*(?:of|\/)\s*(\d+)\b/i);
        if (match && Number(match[1]) <= Number(match[2]) && Number(match[2]) > 1) return { current: Number(match[1]), total: Number(match[2]) };
      }
      hasNext ||= [...root.querySelectorAll('form button,form input[type="submit"], [role="form"] button')].slice(0, 120)
        .some((button) => visible(button) && /^(?:next|continue|review application)(?:\b|$)/i.test(compact(button.textContent || button.value, 60)));
    }
    return { hasNext };
  }

  function fire(element) {
    const { Event } = element.ownerDocument.defaultView;
    for (const type of ['input', 'change']) element.dispatchEvent(new Event(type, { bubbles: true, composed: true }));
  }

  function fill(nodes, answer) {
    const target = nodes?.[0];
    if (!target || !visible(target)) return 'missing';
    const win = target.ownerDocument.defaultView;
    if (target.type === 'radio') {
      const choice = nodes.find((el) => visible(el) && el.value === answer.value);
      if (!choice) return 'unsupported';
      if (nodes.some((el) => el.checked)) return 'existing';
      choice.click();
      flash(choice);
      return choice.checked ? 'filled' : 'unsupported';
    }
    if (target.type === 'file') {
      if (!answer.file || !win.DataTransfer) return 'unsupported';
      if (target.files?.length) return 'existing';
      const transfer = new win.DataTransfer();
      transfer.items.add(answer.file);
      target.files = transfer.files;
    } else if (target.isContentEditable) {
      if (target.textContent.trim()) return 'existing';
      target.textContent = answer.value;
    } else {
      if (target.type === 'checkbox' || target.type === 'password') return 'unsupported';
      if (populated(target)) return 'existing';
      const proto = target.tagName === 'SELECT' ? win.HTMLSelectElement.prototype
        : target.tagName === 'TEXTAREA' ? win.HTMLTextAreaElement.prototype : win.HTMLInputElement.prototype;
      const setter = Object.getOwnPropertyDescriptor(proto, 'value')?.set;
      if (!setter) return 'unsupported';
      setter.call(target, answer.value);
      if (target.value !== answer.value) return 'unsupported';
    }
    fire(target);
    flash(target);
    return 'filled';
  }

  async function fillChoice(nodes, answer) {
    const target = nodes?.[0];
    if (!target || !visible(target) || target.getAttribute('role') !== 'combobox') return 'unsupported';
    if (populated(target, nodes, 'combobox')) return 'existing';
    // Only select an exact option from this control's explicitly associated listbox.
    if (target.tagName === 'BUTTON' && target.getAttribute('type') !== 'button') return 'unsupported';
    const root = target.getRootNode();
    const listbox = () => {
      const id = target.getAttribute('aria-controls') || target.getAttribute('aria-owns');
      return id && (root.getElementById?.(id) || target.ownerDocument.getElementById(id));
    };
    if (target.getAttribute('aria-expanded') !== 'true') target.click();
    for (let attempt = 0; attempt < 8; attempt++) {
      const menu = listbox();
      const options = menu?.matches('[role="listbox"]') ? [...menu.querySelectorAll('[role="option"]')].filter(visible) : [];
      const match = options.find((option) => compact(option.textContent).toLowerCase() === compact(answer.value).toLowerCase());
      if (match) { match.click(); target.dataset.sisyphusFilled = 'true'; flash(target); return 'filled'; }
      await new Promise((resolve) => setTimeout(resolve, 90));
    }
    if (target.getAttribute('aria-expanded') === 'true') {
      const win = target.ownerDocument.defaultView;
      target.dispatchEvent(new win.KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    }
    return 'unsupported';
  }

  function flash(element) {
    if (!element.animate || matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    element.animate([{ outline: '3px solid #449875', outlineOffset: '3px' }, { outlineColor: '#44987500', outlineOffset: '6px' }], { duration: 1200 });
  }

  function jobDetails() {
    let posting;
    const find = (value, depth = 0) => {
      if (!value || depth > 6 || typeof value !== 'object') return;
      if (Array.isArray(value)) {
        for (const item of value.slice(0, 50)) { const match = find(item, depth + 1); if (match) return match; }
      } else {
        if ([value['@type']].flat().includes('JobPosting')) return value;
        return find(value['@graph'], depth + 1);
      }
    };
    for (const script of [...document.querySelectorAll('script[type="application/ld+json"]')].slice(0, 15)) {
      if (script.textContent.length > 250000) continue;
      try { posting = find(JSON.parse(script.textContent)); if (posting) break; } catch {}
    }
    const meta = (key) => document.querySelector('meta[property="' + key + '"]')?.content;
    const heading = compact(posting?.title || document.querySelector('main h1,h1')?.textContent || meta('og:title') || document.title, 200);
    const company = posting?.hiringOrganization?.name || document.querySelector('[itemprop="hiringOrganization"] [itemprop="name"]')?.textContent;
    const employer = compact(company || meta('og:site_name') || location.hostname.replace(/^www\./, ''), 160);
    const address = [posting?.jobLocation].flat().filter(Boolean).map(({ address }) =>
      typeof address === 'string' ? address : [address?.addressLocality, address?.addressRegion, address?.addressCountry].filter(Boolean).join(', '));
    const description = compact(String(posting?.description || meta('og:description') || document.querySelector('meta[name="description"]')?.content || '')
      .replace(/<[^>]*>/g, ' '), 2400);
    let url = new URL(location.href);
    try {
      const canonical = new URL(document.querySelector('link[rel="canonical"]')?.href);
      const samePage = canonical.pathname.replace(/\/$/, '') === url.pathname.replace(/\/$/, '');
      // A board can declare its list page canonical. Keep the posting's URL and its job ID.
      if (canonical.origin === url.origin && samePage && (!url.search || canonical.search)) url = canonical;
    } catch {}
    url.hash = '';
    for (const key of [...url.searchParams.keys()]) {
      if (/^(?:utm_|.*token|.*session|.*secret|.*signature|password|auth|code|email|api[_-]?key)/i.test(key)) url.searchParams.delete(key);
    }
    return { title: heading, employer, location: compact([...new Set(address)].join(' · '), 160), description, url: url.href };
  }

  function coverPdf(text) {
    const ascii = (value) => value.normalize('NFKD').replace(/[\u0300-\u036f]/g, '').replace(/[‘’]/g, "'").replace(/[“”]/g, '"').replace(/[–—]/g, '-').replace(/[^\x20-\x7e]/g, ' ');
    const lines = String(text).slice(0, 6000).split(/\r?\n/).flatMap((paragraph) => ascii(paragraph).match(/.{1,82}(?:\s|$)|.{1,82}/g) || ['']);
    const pages = Array.from({ length: Math.max(1, Math.ceil(lines.length / 46)) }, (_, i) => lines.slice(i * 46, (i + 1) * 46));
    const pageIds = pages.map((_, i) => 4 + i * 2);
    const objects = ['<< /Type /Catalog /Pages 2 0 R >>',
      '<< /Type /Pages /Kids [' + pageIds.map((id) => id + ' 0 R').join(' ') + '] /Count ' + pages.length + ' >>',
      '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>'];
    const escaped = (line) => line.trim().replace(/[\\()]/g, '\\$&');
    pages.forEach((lines, i) => {
      const pageId = pageIds[i];
      const content = 'BT /F1 11 Tf 15 TL 48 746 Td\n' + lines.map((line) => '(' + escaped(line) + ') Tj T*').join('\n') + '\nET';
      objects.push('<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 3 0 R >> >> /Contents ' + (pageId + 1) + ' 0 R >>',
        '<< /Length ' + content.length + ' >>\nstream\n' + content + '\nendstream');
    });
    let pdf = '%PDF-1.4\n';
    const offsets = [0];
    objects.forEach((object, i) => { offsets.push(pdf.length); pdf += (i + 1) + ' 0 obj\n' + object + '\nendobj\n'; });
    const xref = pdf.length;
    pdf += 'xref\n0 ' + offsets.length + '\n0000000000 65535 f \n' + offsets.slice(1).map((offset) => String(offset).padStart(10, '0') + ' 00000 n \n').join('');
    pdf += 'trailer\n<< /Size ' + offsets.length + ' /Root 1 0 R >>\nstartxref\n' + xref + '\n%%EOF\n';
    return new File([pdf], 'cover-letter.pdf', { type: 'application/pdf' });
  }

  globalThis.SisyphusForm = { roots, scan, fill, fillChoice, findApplyControl, nextControl, applicationSteps, jobDetails, coverPdf };
})();
