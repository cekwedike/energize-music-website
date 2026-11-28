/**
 * The /energizers form: one question per screen, a live pass that fills in as people answer, a check-your-details
 * screen, then submit to /api/energizers and hand over to the card.
 *
 * New people: hero, questions, check, submit.
 * Personal update link (?t=code): hero says welcome back, then straight to check, pre-filled with masked contacts.
 */
import { AsYouType, getCountries, getCountryCallingCode, parsePhoneNumberFromString, type CountryCode } from 'libphonenumber-js';
import { trackEvent } from '../analytics';
import { CHANNELS, CREWS, FOUND_VIA, HANDLE_PATTERN, MONTHS, SOCIALS, UPDATE_CODE_PATTERN, cleanHandle, crewByKey, type Profile, type SubmitResult } from './options';

type StepId = 'name' | 'email' | 'phone' | 'place' | 'birthday' | 'since' | 'crew' | 'channel' | 'socials' | 'found' | 'welfare' | 'review';
const ALL_STEPS: StepId[] = ['name', 'email', 'phone', 'place', 'birthday', 'since', 'crew', 'channel', 'socials', 'found', 'welfare', 'review'];

interface Answers {
  firstName: string;
  lastName: string;
  email: string;
  phoneCountry: string;
  phone: string;
  whatsappSame: boolean;
  whatsapp: string;
  countryCode: string;
  city: string;
  birthDay: string;
  birthMonth: string;
  since: string;
  crew: string;
  channels: string[];
  socials: Record<string, string>;
  foundVia: string;
  foundViaOther: string;
  welfare: string;
}
const EMPTY: Answers = {
  firstName: '', lastName: '', email: '', phoneCountry: 'NG', phone: '', whatsappSame: true, whatsapp: '', countryCode: 'NG',
  city: '', birthDay: '', birthMonth: '', since: '', crew: '', channels: [], socials: {}, foundVia: '', foundViaOther: '', welfare: '',
};
const DRAFT_KEY = 'energizers-draft-v1';
const API_BASE = (import.meta.env.PUBLIC_FORMS_API_BASE ?? '').replace(/\/$/, '');

const $ = <T extends HTMLElement = HTMLElement>(sel: string, root: ParentNode = document) => root.querySelector(sel) as T;
const $$ = <T extends HTMLElement = HTMLElement>(sel: string, root: ParentNode = document) => Array.from(root.querySelectorAll<T>(sel));
const reduceMotion = () => matchMedia('(prefers-reduced-motion: reduce)').matches;
const titleCase = (s: string) => s.trim().replace(/\s+/g, ' ').replace(/(^|[\s'-])(\p{L})/gu, (_, a: string, b: string) => a + b.toUpperCase());

const regionNames = (() => {
  try {
    return new Intl.DisplayNames(['en'], { type: 'region' });
  } catch {
    return null;
  }
})();
const countryName = (code: string) => regionNames?.of(code) ?? code;

/* Common email typos, caught before they reach Brevo. */
const DOMAIN_FIXES: Record<string, string> = {
  'gmial.com': 'gmail.com', 'gmal.com': 'gmail.com', 'gmai.com': 'gmail.com', 'gmail.co': 'gmail.com', 'gamil.com': 'gmail.com', 'gnail.com': 'gmail.com',
  'yahoo.co': 'yahoo.com', 'yaho.com': 'yahoo.com', 'yahooo.com': 'yahoo.com', 'hotmial.com': 'hotmail.com', 'hotmail.co': 'hotmail.com',
  'outlok.com': 'outlook.com', 'outlook.co': 'outlook.com', 'icloud.co': 'icloud.com', 'iclod.com': 'icloud.com',
};

export function initFlow() {
  const root = $('#ez');
  if (!root) return;

  const params = new URL(location.href).searchParams;
  const code = UPDATE_CODE_PATTERN.test(params.get('t') ?? '') ? (params.get('t') as string) : undefined;
  const refParam = params.get('ref');
  if (refParam && /^\d{1,9}$/.test(refParam)) sessionStorage.setItem('energizers-ref', refParam);
  const ref = sessionStorage.getItem('energizers-ref') ?? undefined;

  let answers: Answers = { ...EMPTY };
  let profile: Profile | null = null;
  let keepEmail = false, keepPhone = false;
  let current: StepId | null = null;
  let returnToReview = false;

  const steps = () => ALL_STEPS.filter((s) => !(s === 'found' && profile));
  const stepEl = (id: StepId) => $(`[data-step="${id}"]`, root);

  /* ---------- country lists (built in the browser to keep the page small) ---------- */
  const countries = getCountries()
    .map((c) => ({ code: c, name: countryName(c), dial: getCountryCallingCode(c) }))
    .sort((a, b) => a.name.localeCompare(b.name));
  const first = ['NG', 'GH', 'GB', 'US', 'CA', 'ZA', 'KE'];
  const ordered = [...first.map((c) => countries.find((x) => x.code === c)!).filter(Boolean), ...countries.filter((c) => !first.includes(c.code))];
  const fillSelect = (sel: HTMLSelectElement, withDial: boolean) => {
    sel.innerHTML = '';
    ordered.forEach((c, i) => {
      const o = document.createElement('option');
      o.value = c.code;
      o.textContent = withDial ? `${c.name} +${c.dial}` : c.name;
      sel.append(o);
      if (i === first.length - 1) {
        const sep = document.createElement('option');
        sep.disabled = true;
        sep.textContent = ' ';
        sel.append(sep);
      }
    });
  };
  fillSelect($<HTMLSelectElement>('#ez-phone-country'), true);
  fillSelect($<HTMLSelectElement>('#ez-country'), false);
  // Defaults stay on Nigeria: many phones there are set to US or UK English, so the browser region misleads.

  /* ---------- the live pass on the side ---------- */
  function paintPass() {
    const set = (k: string, v: string, fallback: string) => {
      const el = $(`[data-pass="${k}"]`, root);
      if (!el) return;
      el.textContent = v || fallback;
      el.classList.toggle('is-empty', !v);
    };
    set('name', answers.firstName.toUpperCase(), 'YOUR NAME');
    set('since', answers.since, '20XX');
    set('city', [answers.city, answers.city ? countryName(answers.countryCode) : ''].filter(Boolean).join(', '), 'Your city');
    set('crew', crewByKey(answers.crew)?.crew ?? '', 'Your crew');
  }

  /* ---------- draft on this device ---------- */
  function saveDraft() {
    if (profile) return; // update links are short; nothing to resume
    const { welfare: _private, ...rest } = answers; // the welfare note is never kept on the device
    try {
      localStorage.setItem(DRAFT_KEY, JSON.stringify({ answers: rest, step: current }));
    } catch {
      /* private mode */
    }
  }
  function loadDraft(): { answers: Partial<Answers>; step: StepId | null } | null {
    try {
      const raw = localStorage.getItem(DRAFT_KEY);
      return raw ? JSON.parse(raw) : null;
    } catch {
      return null;
    }
  }
  const clearDraft = () => {
    try {
      localStorage.removeItem(DRAFT_KEY);
    } catch {
      /* ignore */
    }
  };

  /* ---------- fields <-> answers ---------- */
  function writeFields() {
    const v = (sel: string, value: string) => {
      const el = $<HTMLInputElement>(sel, root);
      if (el) el.value = value;
    };
    v('#ez-first', answers.firstName);
    v('#ez-last', answers.lastName);
    v('#ez-email', answers.email);
    v('#ez-phone-country', answers.phoneCountry);
    v('#ez-phone', answers.phone);
    $<HTMLInputElement>('#ez-wa-same').checked = answers.whatsappSame;
    v('#ez-wa', answers.whatsapp);
    $('#ez-wa-row').hidden = answers.whatsappSame;
    v('#ez-country', answers.countryCode);
    v('#ez-city', answers.city);
    v('#ez-bday', answers.birthDay);
    v('#ez-bmonth', answers.birthMonth);
    v('#ez-found-other', answers.foundViaOther);
    v('#ez-welfare', answers.welfare);
    $$<HTMLInputElement>('input[name="channels"]', root).forEach((c) => (c.checked = answers.channels.includes(c.value)));
    (['since', 'crew', 'foundVia'] as const).forEach((k) => {
      $$<HTMLInputElement>(`input[name="${k}"]`, root).forEach((r) => (r.checked = r.value === answers[k]));
    });
    $('#ez-found-other-row').hidden = answers.foundVia !== 'other';
    SOCIALS.forEach((n) => setSocialOpen(n.key, !!answers.socials[n.key], answers.socials[n.key] ?? ''));
    const em = $<HTMLInputElement>('#ez-email');
    em.placeholder = keepEmail && profile ? profile.emailMasked : 'you@example.com';
    em.required = !keepEmail;
    const ph = $<HTMLInputElement>('#ez-phone');
    ph.placeholder = keepPhone && profile ? profile.phoneMasked : '';
    paintPass();
  }

  const err = (id: StepId, msg: string) => {
    const box = $(`[data-step="${id}"] .ez-error`, root);
    if (box) box.textContent = msg;
    return false;
  };

  function phoneE164(raw: string, country: string) {
    const p = parsePhoneNumberFromString(raw, country as CountryCode);
    return p && p.isValid() ? p.number : null;
  }

  /** Reads and checks the fields on one screen. Returns false (and shows why) when something needs fixing. */
  function readStep(id: StepId): boolean {
    err(id, '');
    const val = (sel: string) => ($<HTMLInputElement>(sel, root)?.value ?? '').trim();
    const radio = (name: string) => $<HTMLInputElement>(`input[name="${name}"]:checked`, root)?.value ?? '';
    switch (id) {
      case 'name': {
        answers.firstName = titleCase(val('#ez-first'));
        answers.lastName = titleCase(val('#ez-last'));
        if (!answers.firstName) return err(id, 'Please add your first name.');
        if (!answers.lastName) return err(id, 'Please add your last name.');
        return true;
      }
      case 'email': {
        const email = val('#ez-email').toLowerCase();
        if (!email && keepEmail) return true;
        if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email)) return err(id, 'Please check your email address.');
        const domain = email.split('@')[1];
        const fix = DOMAIN_FIXES[domain];
        const box = $('#ez-email-suggest');
        if (fix && box.dataset.shown !== email) {
          box.dataset.shown = email;
          box.hidden = false;
          $('#ez-email-suggest-text').textContent = `${email.split('@')[0]}@${fix}`;
          return false;
        }
        answers.email = email;
        keepEmail = false;
        return true;
      }
      case 'phone': {
        answers.phoneCountry = val('#ez-phone-country');
        const raw = val('#ez-phone');
        answers.whatsappSame = $<HTMLInputElement>('#ez-wa-same').checked;
        answers.whatsapp = val('#ez-wa');
        if (!raw && keepPhone) return true;
        if (!phoneE164(raw, answers.phoneCountry)) return err(id, 'That number does not look right. Check the country and the digits.');
        answers.phone = raw;
        keepPhone = false;
        if (!answers.whatsappSame && answers.whatsapp && !phoneE164(answers.whatsapp, answers.phoneCountry)) {
          return err(id, 'Please check your WhatsApp number, or tick that it is the same.');
        }
        // A good guess for the next screen.
        if (!answers.city) answers.countryCode = answers.phoneCountry;
        return true;
      }
      case 'place': {
        answers.countryCode = val('#ez-country');
        answers.city = titleCase(val('#ez-city'));
        if (!answers.city) return err(id, 'Please add your city.');
        return true;
      }
      case 'birthday': {
        answers.birthDay = val('#ez-bday');
        answers.birthMonth = val('#ez-bmonth');
        if (!!answers.birthDay !== !!answers.birthMonth) return err(id, 'Please pick both the day and the month, or skip.');
        if (answers.birthDay && answers.birthMonth) {
          const max = [31, 29, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31][+answers.birthMonth - 1];
          if (+answers.birthDay > max) return err(id, `${MONTHS[+answers.birthMonth - 1]} has ${max} days.`);
        }
        return true;
      }
      case 'since':
        answers.since = radio('since');
        return answers.since ? true : err(id, 'Please pick a year.');
      case 'crew':
        answers.crew = radio('crew');
        return answers.crew ? true : err(id, 'Please pick one.');
      case 'channel':
        answers.channels = $$<HTMLInputElement>('input[name="channels"]:checked', root).map((c) => c.value);
        return answers.channels.length ? true : err(id, 'Pick at least one.');
      case 'socials': {
        const next: Record<string, string> = {};
        for (const n of SOCIALS) {
          const input = $<HTMLInputElement>(`#ez-social-${n.key}`, root);
          if (input.closest('label')?.hidden) continue;
          const handle = cleanHandle(input.value);
          if (!handle) continue;
          if (!HANDLE_PATTERN.test(handle)) return err(id, `That ${n.label} username has characters it can't have. Use letters, numbers, dots, dashes or underscores.`);
          input.value = handle;
          next[n.key] = handle;
        }
        answers.socials = next;
        return true;
      }
      case 'found':
        answers.foundVia = radio('foundVia');
        answers.foundViaOther = answers.foundVia === 'other' ? val('#ez-found-other') : '';
        return true;
      case 'welfare':
        answers.welfare = val('#ez-welfare');
        return true;
      default:
        return true;
    }
  }

  /* ---------- review ---------- */
  const intl = (raw: string) => parsePhoneNumberFromString(raw, answers.phoneCountry as CountryCode)?.formatInternational() ?? raw;
  function paintReview() {
    const rows: [StepId, string, string][] = [
      ['name', 'Name', `${answers.firstName} ${answers.lastName}`],
      ['email', 'Email', answers.email || (keepEmail && profile ? profile.emailMasked : '')],
      ['phone', 'Phone', answers.phone ? intl(answers.phone) : keepPhone && profile ? profile.phoneMasked : ''],
      ['phone', 'WhatsApp', answers.whatsappSame ? 'Same number' : answers.whatsapp ? intl(answers.whatsapp) : 'Not on WhatsApp'],
      ['place', 'Based in', `${answers.city}, ${countryName(answers.countryCode)}`],
      ['birthday', 'Birthday', answers.birthDay && answers.birthMonth ? `${answers.birthDay} ${MONTHS[+answers.birthMonth - 1]}` : 'Skipped'],
      ['since', 'Energizer since', answers.since],
      ['crew', 'Your thing', `${CREWS.find((c) => c.key === answers.crew)?.label ?? ''}`],
      ['channel', 'Reach me on', answers.channels.map((k) => CHANNELS.find((c) => c.key === k)?.label ?? k).join(', ')],
      ['socials', 'Socials', SOCIALS.filter((n) => answers.socials[n.key]).map((n) => `${n.label} @${answers.socials[n.key]}`).join(', ') || 'None'],
      ...(profile ? [] : ([['found', 'Found us', FOUND_VIA.find((f) => f.key === answers.foundVia)?.label ?? 'Skipped']] as [StepId, string, string][])),
      ['welfare', 'Private note', answers.welfare ? 'Added' : 'None'],
    ];
    const list = $('#ez-review-list');
    list.innerHTML = '';
    rows.forEach(([step, label, value]) => {
      const row = document.createElement('div');
      row.className = 'ez-review-row';
      const dt = document.createElement('dt');
      dt.textContent = label;
      const dd = document.createElement('dd');
      dd.textContent = value;
      const edit = document.createElement('button');
      edit.type = 'button';
      edit.className = 'ez-link';
      edit.textContent = 'Edit';
      edit.setAttribute('aria-label', `Edit ${label.toLowerCase()}`);
      edit.addEventListener('click', () => {
        returnToReview = true;
        go(step);
      });
      row.append(dt, dd, edit);
      list.append(row);
    });
    setSubmitLabel('idle');
    syncConsent();
  }

  /* ---------- the submit button: locked until the required box is ticked (news is optional) ---------- */
  const submitBtn = $<HTMLButtonElement>('#ez-submit');
  const consents = [$<HTMLInputElement>('#ez-consent-data')];
  function setSubmitLabel(mode: 'idle' | 'busy') {
    const label = $('#ez-submit-label');
    const wm = $('#ez-submit-wm');
    // New people: "Make me an ENERGIZER" (the wordmark). Update links: plain words.
    if (mode === 'busy') label.textContent = profile ? 'Updating your details' : 'Making you an Energizer';
    else label.textContent = profile ? 'Update my details' : 'Make me an';
    wm.hidden = mode === 'busy' || !!profile;
    submitBtn.setAttribute('aria-label', mode === 'busy' ? label.textContent : profile ? 'Update my details' : 'Join the Energizers');
    submitBtn.classList.toggle('is-busy', mode === 'busy');
  }
  function syncConsent() {
    const ready = consents.every((c) => c.checked);
    const wasReady = !submitBtn.disabled;
    submitBtn.disabled = !ready;
    $('#ez-submit-hint').hidden = ready;
    // A single sheen when the button unlocks: it marks the change of state, then stops.
    if (ready && !wasReady && !reduceMotion()) {
      submitBtn.classList.remove('is-unlocked');
      void submitBtn.offsetWidth;
      submitBtn.classList.add('is-unlocked');
    }
  }
  consents.forEach((c) => c.addEventListener('change', () => {
    $('[data-step="review"] .ez-error').textContent = '';
    syncConsent();
  }));

  /* ---------- navigation ---------- */
  function progress() {
    const list = steps(), i = current ? list.indexOf(current) : -1;
    const bar = $('#ez-progress');
    const pct = Math.round(((i + 1) / list.length) * 100);
    bar.style.setProperty('--p', `${pct}%`);
    bar.setAttribute('aria-valuenow', String(pct));
  }
  function focusStep(el: HTMLElement) {
    const target = $<HTMLElement>('input:not([type=hidden]):not([type=radio]), select, textarea', el) ?? $<HTMLElement>('input[type=radio]', el);
    const heading = $<HTMLElement>('.ez-q', el);
    if (target && matchMedia('(pointer: fine)').matches) target.focus({ preventScroll: true });
    else heading?.focus({ preventScroll: true });
  }
  function go(id: StepId) {
    const prev = current ? stepEl(current) : null;
    const next = stepEl(id);
    if (!next || prev === next) return;
    current = id;
    if (id === 'review') paintReview();
    // The phone's country is the best first guess for where someone lives.
    if (id === 'place') $<HTMLSelectElement>('#ez-country').value = answers.countryCode;
    $$('[data-continue-label]', next).forEach((b) => (b.textContent = returnToReview && id !== 'review' ? 'Save' : b.dataset.continueLabel ?? 'Continue'));
    const show = () => {
      if (prev) {
        prev.hidden = true;
        prev.classList.remove('is-leaving');
      }
      next.hidden = false;
      next.classList.remove('is-entering');
      if (!reduceMotion()) {
        void next.offsetWidth;
        next.classList.add('is-entering');
      }
      focusStep(next);
      window.scrollTo({ top: 0, behavior: 'auto' });
    };
    if (prev && !reduceMotion()) {
      prev.classList.add('is-leaving');
      window.setTimeout(show, 140);
    } else show();
    progress();
    saveDraft();
  }
  function nextStep() {
    if (!current) return;
    if (!readStep(current)) return;
    paintPass();
    if (returnToReview) {
      returnToReview = false;
      return go('review');
    }
    const list = steps();
    go(list[list.indexOf(current) + 1] ?? 'review');
  }
  function prevStep() {
    if (!current) return;
    if (returnToReview) {
      returnToReview = false;
      return go('review');
    }
    const list = steps(), i = list.indexOf(current);
    if (i <= 0 || (profile && current === 'review')) return showHero();
    go(list[i - 1]);
  }

  function showFlow(start: StepId) {
    $('#ez-hero').hidden = true;
    $('#ez-flow').hidden = false;
    document.body.classList.add('ez-in-flow');
    go(start);
  }
  function showHero() {
    $('#ez-flow').hidden = true;
    $('#ez-hero').hidden = false;
    document.body.classList.remove('ez-in-flow');
    if (current) stepEl(current).hidden = true;
    current = null;
  }

  /* ---------- socials: tap an icon, the username field opens beside it ---------- */
  function setSocialOpen(key: string, open: boolean, value?: string) {
    const btn = $<HTMLButtonElement>(`.ez-social[data-net="${key}"] .ez-social__toggle`, root);
    const row = $(`#ez-social-${key}-row`, root);
    const input = $<HTMLInputElement>(`#ez-social-${key}`, root);
    if (!btn || !row || !input) return;
    btn.setAttribute('aria-pressed', String(open));
    row.hidden = !open;
    if (value !== undefined) input.value = value;
    if (!open) input.value = '';
  }
  $$<HTMLButtonElement>('.ez-social__toggle', root).forEach((btn) =>
    btn.addEventListener('click', () => {
      const key = btn.closest<HTMLElement>('.ez-social')?.dataset.net ?? '';
      const open = btn.getAttribute('aria-pressed') !== 'true';
      setSocialOpen(key, open);
      if (open) $<HTMLInputElement>(`#ez-social-${key}`, root).focus();
    }),
  );

  /* ---------- events ---------- */
  $$<HTMLFormElement>('form[data-step]', root).forEach((form) =>
    form.addEventListener('submit', (e) => {
      e.preventDefault();
      if (form.dataset.step === 'review') submit();
      else nextStep();
    }),
  );
  $$('[data-skip]', root).forEach((b) =>
    b.addEventListener('click', () => {
      if (current === 'birthday') {
        $<HTMLSelectElement>('#ez-bday').value = '';
        $<HTMLSelectElement>('#ez-bmonth').value = '';
      }
      if (current === 'welfare') $<HTMLTextAreaElement>('#ez-welfare').value = '';
      if (current === 'socials') SOCIALS.forEach((n) => setSocialOpen(n.key, false, ''));
      if (current === 'found') $$<HTMLInputElement>('input[name="foundVia"]').forEach((r) => (r.checked = false));
      nextStep();
    }),
  );
  $('#ez-back').addEventListener('click', prevStep);
  // Single-choice screens move on by themselves, after a beat so the choice registers.
  $$<HTMLInputElement>('input[type=radio][data-auto]', root).forEach((r) =>
    r.addEventListener('change', () => {
      if (r.name === 'foundVia') {
        $('#ez-found-other-row').hidden = r.value !== 'other';
        if (r.value === 'other') return $<HTMLInputElement>('#ez-found-other').focus();
      }
      if (r.name === 'crew') {
        answers.crew = r.value;
        paintPass();
      }
      window.setTimeout(nextStep, reduceMotion() ? 0 : 260);
    }),
  );
  $('#ez-wa-same').addEventListener('change', (e) => {
    $('#ez-wa-row').hidden = (e.target as HTMLInputElement).checked;
  });
  // Format the number as it is typed, for the chosen country.
  const phoneInput = $<HTMLInputElement>('#ez-phone');
  phoneInput.addEventListener('input', () => {
    const raw = phoneInput.value;
    if (raw.length < 4 || /[a-z]/i.test(raw)) return;
    const formatted = new AsYouType($<HTMLSelectElement>('#ez-phone-country').value as CountryCode).input(raw);
    if (formatted && phoneInput.selectionStart === raw.length) phoneInput.value = formatted;
  });
  $('#ez-email').addEventListener('input', () => ($('#ez-email-suggest').hidden = true));
  $('#ez-email-suggest-use').addEventListener('click', () => {
    $<HTMLInputElement>('#ez-email').value = $('#ez-email-suggest-text').textContent ?? '';
    $('#ez-email-suggest').hidden = true;
    nextStep();
  });
  $('#ez-email-suggest-keep').addEventListener('click', () => {
    $('#ez-email-suggest').hidden = true;
    const box = $('#ez-email-suggest');
    box.dataset.shown = $<HTMLInputElement>('#ez-email').value.trim().toLowerCase();
    nextStep();
  });
  ['#ez-first', '#ez-city'].forEach((sel) =>
    $(sel).addEventListener('input', () => {
      if (sel === '#ez-first') answers.firstName = titleCase($<HTMLInputElement>(sel).value);
      else answers.city = titleCase($<HTMLInputElement>(sel).value);
      paintPass();
    }),
  );
  $('#ez-country').addEventListener('change', () => {
    answers.countryCode = $<HTMLSelectElement>('#ez-country').value;
    paintPass();
  });
  $$<HTMLInputElement>('input[name="since"]', root).forEach((r) => r.addEventListener('change', () => ((answers.since = r.value), paintPass())));

  /* ---------- submit ---------- */
  async function submit() {
    const errBox = $('[data-step="review"] .ez-error');
    errBox.textContent = '';
    if (!consents.every((c) => c.checked)) {
      errBox.textContent = 'Please tick the first box so we can keep your details.';
      return;
    }
    const btn = submitBtn;
    btn.disabled = true;
    setSubmitLabel('busy');
    const payload = {
      code: profile ? code : undefined,
      ref: ref ? Number(ref) : undefined,
      firstName: answers.firstName,
      lastName: answers.lastName,
      keepEmail,
      email: keepEmail ? undefined : answers.email,
      keepPhone,
      phone: keepPhone ? undefined : phoneE164(answers.phone, answers.phoneCountry) ?? answers.phone,
      whatsappSame: answers.whatsappSame,
      whatsapp: answers.whatsappSame ? undefined : answers.whatsapp ? phoneE164(answers.whatsapp, answers.phoneCountry) ?? answers.whatsapp : undefined,
      countryCode: answers.countryCode,
      city: answers.city,
      birthDay: answers.birthDay ? Number(answers.birthDay) : undefined,
      birthMonth: answers.birthMonth ? Number(answers.birthMonth) : undefined,
      since: Number(answers.since),
      crew: answers.crew,
      channels: answers.channels,
      socials: answers.socials,
      foundVia: answers.foundVia || undefined,
      foundViaOther: answers.foundViaOther || undefined,
      welfare: answers.welfare || undefined,
      consentData: true,
      consentNews: $<HTMLInputElement>('#ez-consent-news').checked,
      company: $<HTMLInputElement>('#ez-company').value,
    };
    let result: SubmitResult | null = null;
    try {
      const res = await fetch(`${API_BASE}/api/energizers`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(payload) });
      result = (await res.json().catch(() => null)) as SubmitResult | null;
      if (!res.ok || !result?.ok) throw new Error(result?.error ?? 'We could not reach the server. Check your connection and try again.');
    } catch (e) {
      errBox.textContent = (e as Error).message || 'We could not reach the server. Check your connection and try again.';
      setSubmitLabel('idle');
      syncConsent();
      return;
    }
    clearDraft();
    sessionStorage.removeItem('energizers-ref');
    if (!result.updated) trackEvent('sign_up', { method: 'energizers' });
    done(result);
  }

  async function done(result: SubmitResult) {
    $('#ez-flow').hidden = true;
    const doneEl = $('#ez-done');
    doneEl.hidden = false;
    document.body.classList.remove('ez-in-flow');
    const no = result.memberNo ? String(result.memberNo).padStart(4, '0') : '';
    if (result.linkSent) {
      // The email is already an Energizer. Nothing changed until they confirm from their inbox.
      $('#ez-done-title').textContent = `Check your email, ${answers.firstName}.`;
      $('#ez-done-no').textContent = "You're already an Energizer";
      $('.ez-done__text').textContent = 'We sent you a link to confirm these changes. Meanwhile, make your card.';
    } else {
      $('#ez-done-title').textContent = result.updated ? `All up to date, ${answers.firstName}.` : `You're in, ${answers.firstName}.`;
      $('#ez-done-no').textContent = no ? `Energizer No. ${no}` : 'Welcome to the Energizers';
    }
    window.scrollTo({ top: 0, behavior: 'auto' });
    $('#ez-done-title').focus({ preventScroll: true });
    if (!reduceMotion()) doneEl.classList.add('is-celebrating');
    const { startCard } = await import('./card/builder');
    startCard({
      first: answers.firstName,
      since: Number(answers.since),
      city: answers.city,
      country: countryName(answers.countryCode),
      crew: crewByKey(answers.crew)?.crew ?? '',
      memberNo: result.memberNo,
    });
  }

  /* ---------- start ---------- */
  $('#ez-start').addEventListener('click', () => {
    if (profile) return showFlow('review');
    const draft = loadDraft();
    showFlow(draft?.step && draft.step !== 'review' ? draft.step : draft?.step === 'review' ? 'review' : 'name');
  });
  $('#ez-restart').addEventListener('click', () => {
    clearDraft();
    answers = { ...EMPTY };
    writeFields();
    $('#ez-restart').hidden = true;
    $('#ez-start').textContent = 'Become an Energizer';
    showFlow('name');
  });

  answers = { ...EMPTY };
  const draft = code ? null : loadDraft();
  if (draft?.answers && Object.values(draft.answers).some((v) => v)) {
    answers = { ...EMPTY, ...draft.answers, welfare: '' };
    $('#ez-start').textContent = 'Continue where you left off';
    $('#ez-restart').hidden = false;
  }
  writeFields();

  if (code) {
    const startBtn = $<HTMLButtonElement>('#ez-start');
    startBtn.disabled = true;
    fetch(`${API_BASE}/api/energizers?t=${encodeURIComponent(code)}`)
      .then((r) => r.json())
      .then((body: { ok?: boolean; profile?: Profile; error?: string }) => {
        if (!body?.ok || !body.profile) {
          $('#ez-hero-note').textContent = body?.error ?? 'This link has expired. You can still fill in the form.';
          return;
        }
        profile = body.profile;
        keepEmail = !!profile.emailMasked;
        keepPhone = !!profile.phoneMasked;
        answers = {
          ...EMPTY,
          firstName: profile.firstName,
          lastName: profile.lastName,
          countryCode: profile.countryCode,
          phoneCountry: profile.countryCode,
          city: profile.city,
          birthDay: profile.birthDay ? String(profile.birthDay) : '',
          birthMonth: profile.birthMonth ? String(profile.birthMonth) : '',
          since: profile.since ? String(profile.since) : '',
          crew: profile.crew ?? '',
          channels: profile.channels ?? [],
          socials: { ...(profile.socials ?? {}) },
        };
        writeFields();
        $('#ez-hero-title').textContent = `Welcome back, ${profile.firstName || 'Energizer'}.`;
        $('#ez-hero-text').textContent = 'Check your details, change anything that is out of date, and make your card.';
        startBtn.textContent = 'Check my details';
        // Anything missing from the old record is asked before the summary.
        const missing: StepId | null = !answers.since ? 'since' : !answers.crew ? 'crew' : !answers.channels.length ? 'channel' : !answers.city ? 'place' : null;
        if (missing) startBtn.dataset.first = missing;
      })
      .catch(() => {
        $('#ez-hero-note').textContent = 'We could not load your details. You can still fill in the form.';
      })
      .finally(() => {
        startBtn.disabled = false;
      });
    $('#ez-start').addEventListener(
      'click',
      (e) => {
        const firstMissing = (e.currentTarget as HTMLElement).dataset.first as StepId | undefined;
        if (profile && firstMissing && current === 'review') {
          returnToReview = true;
          go(firstMissing);
        }
      },
    );
  }
}

/**
 * The hero deck leans towards the pointer (mouse and trackpad only). It follows the pointer and settles back when
 * the pointer leaves; it never moves on its own.
 */
export function initDeck() {
  const hero = document.getElementById('ez-hero');
  const deck = document.getElementById('ez-deck');
  if (!hero || !deck || matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  let raf = 0;
  hero.addEventListener('pointermove', (e) => {
    if (e.pointerType !== 'mouse') return;
    cancelAnimationFrame(raf);
    raf = requestAnimationFrame(() => {
      const r = deck.getBoundingClientRect();
      const x = Math.max(-1, Math.min(1, (e.clientX - (r.left + r.width / 2)) / (r.width / 2)));
      const y = Math.max(-1, Math.min(1, (e.clientY - (r.top + r.height / 2)) / (r.height / 2)));
      deck.style.setProperty('--mx', x.toFixed(3));
      deck.style.setProperty('--my', y.toFixed(3));
    });
  });
  hero.addEventListener('pointerleave', () => {
    deck.style.setProperty('--mx', '0');
    deck.style.setProperty('--my', '0');
  });
}
