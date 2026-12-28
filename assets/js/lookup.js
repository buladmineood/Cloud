// Попълване по ЕИК от Търговския регистър и регистъра на ЮЛНЦ (Агенция по вписванията) и VIES (ДДС).
// Справката минава през Worker-а (/api/lookup/company), защото регистърът не приема заявки от браузъра.
// При въведен валиден ЕИК в празна форма данните се попълват сами (само празните полета); бутонът
// „От регистъра“ попълва наново всички полета.
import { api, h, icon } from './core.js?v=8ba5573f4a';

const isEik = (v) => /^\d{9}(\d{4})?$/.test(String(v || '').replace(/\s/g, ''));

export function eikLookup(form) {
  const eik = form.querySelector('[name="eik"]');
  if (!eik || eik.dataset.lookup) return;
  eik.dataset.lookup = '1';
  const input = (name) => form.querySelector(`[name="${name}"]`);
  const status = h('p', { class: 'small muted lookup-status', 'aria-live': 'polite' });
  const button = h('button', { class: 'btn btn--ghost btn--small', type: 'button', title: 'Данни от Търговския регистър и регистъра на ЮЛНЦ и проверка на ДДС във VIES' }, icon('search', 16), 'От регистъра');
  const row = h('div', { class: 'eik-row' });
  eik.replaceWith(row);
  row.append(eik, button);
  row.after(status);
  let last = '';

  const set = (name, value, overwrite) => {
    const el = input(name);
    if (!el || value === undefined || value === null || value === '') return false;
    if (!overwrite && String(el.value || '').trim()) return false;
    if (el.tagName === 'SELECT' && ![...el.options].some((o) => o.value === value)) return false;
    el.value = value;
    el.dispatchEvent(new Event('change', { bubbles: true }));
    return true;
  };

  const run = async (overwrite) => {
    const value = eik.value.replace(/\s/g, '');
    if (!isEik(value)) {
      status.className = 'small text-error lookup-status';
      status.textContent = 'Въведете ЕИК от 9 или 13 цифри.';
      return;
    }
    last = value;
    button.disabled = true;
    status.className = 'small muted lookup-status';
    status.textContent = 'Търсене в Търговския регистър…';
    try {
      const c = await api(`/lookup/company?eik=${value}`);
      const filled = [
        set('name', c.name, overwrite),
        set('mol', c.mol, overwrite),
        set('country', c.country, overwrite),
        set('region', c.region, overwrite),
        set('city', c.city, overwrite),
        set('postcode', c.postcode, overwrite),
        set('address', c.address, overwrite),
        set('phone', c.phone, overwrite),
        set('email', c.email, overwrite),
        set('website', c.website, overwrite),
        c.vat.checked && set('vatRegistered', c.vat.registered ? 'Да' : 'Не', true),
        c.vat.registered ? set('vatNumber', c.vat.vatNumber, overwrite) : false,
      ].filter(Boolean).length;
      status.className = 'small lookup-status lookup-status--ok';
      status.replaceChildren(
        `${c.name}${c.legalForm ? ` · ${c.legalForm}` : ''}. `,
        c.vat.checked ? (c.vat.registered ? `Регистрирана по ДДС (${c.vat.vatNumber}). ` : 'Не е регистрирана по ДДС. ') : 'ДДС: VIES не отговаря. ',
        filled ? `Попълнени полета: ${filled}. ` : 'Полетата вече са попълнени — „От регистъра“ ги презаписва. ',
        c.managers?.length > 1 ? `Управители: ${c.managers.join(', ')}. ` : '',
        c.sourceUrl ? h('a', { href: c.sourceUrl, target: '_blank', rel: 'noopener' }, 'Справка в регистъра') : c.source,
      );
    } catch (err) {
      status.className = 'small text-error lookup-status';
      status.textContent = err.message;
    } finally {
      button.disabled = false;
    }
  };

  button.addEventListener('click', () => run(true));
  // Сам, когато ЕИК е въведен изцяло и наименованието още е празно.
  const auto = () => {
    const value = eik.value.replace(/\s/g, '');
    if (isEik(value) && value !== last && !String(input('name')?.value || '').trim()) run(false);
  };
  eik.addEventListener('change', auto);
  eik.addEventListener('input', () => { if (/^\d{9}$|^\d{13}$/.test(eik.value.replace(/\s/g, ''))) auto(); });
}

// Проверка на ДДС номера докато се въвежда: VIES за номерата от ЕС, регистърът на ЕК за малките
// предприятия за номерата „…EX“. При валиден номер празните име и адрес се попълват от регистъра.
export function vatLiveCheck(form) {
  const vat = form.querySelector('[name="vatNumber"]');
  if (!vat || vat.dataset.vatCheck) return;
  vat.dataset.vatCheck = '1';
  const status = h('p', { class: 'small muted lookup-status', 'aria-live': 'polite' });
  vat.after(status);
  let last = '';
  let timer = null;
  const fillEmpty = (name, value) => {
    const el = form.querySelector(`[name="${name}"]`);
    if (el && value && !String(el.value || '').trim()) { el.value = value; el.dispatchEvent(new Event('change', { bubbles: true })); }
  };
  const run = async () => {
    const value = vat.value.replace(/[\s.\-/]/g, '').toUpperCase();
    if (value === last) return;
    last = value;
    if (!value) { status.replaceChildren(); return; }
    if (!/^[A-Z]{2}[0-9A-Z+*]{2,14}$/.test(value)) {
      status.className = 'small muted lookup-status';
      status.textContent = 'Въведете номера с код на държавата (напр. BG123456789, DE123456789), за да се провери във VIES.';
      return;
    }
    status.className = 'small muted lookup-status';
    status.textContent = value.endsWith('EX') ? 'Проверка в регистъра на ЕК за малките предприятия…' : 'Проверка във VIES…';
    try {
      const r = await api(`/lookup/vat?number=${encodeURIComponent(value)}`);
      if (vat.value.replace(/[\s.\-/]/g, '').toUpperCase() !== value) return;
      const res = r.vies || r.sme || {};
      if (!res.checked) {
        status.className = 'small text-warn lookup-status';
        status.textContent = `Номерът не можа да бъде проверен: ${res.error || 'регистърът не отговаря'}. Ще се провери отново при записа.`;
        return;
      }
      if (!res.valid) {
        status.className = 'small text-error lookup-status';
        status.textContent = r.kind === 'sme'
          ? `✕ ${r.number} не е регистриран по режима за малки предприятия.`
          : `✕ ${r.number} не е валиден ДДС номер във VIES към днес.`;
        return;
      }
      status.className = 'small lookup-status lookup-status--ok';
      status.textContent = r.kind === 'sme'
        ? `✓ Освободено малко предприятие (${res.established || ''})${res.exemptIn?.length ? `, освободено в: ${res.exemptIn.join(', ')}` : ''}${res.name ? ` — ${res.name}` : ''}.`
        : `✓ Валиден ДДС номер във VIES${res.name ? ` — ${res.name}` : ''}${res.address ? `, ${res.address}` : ''}.`;
      fillEmpty('name', res.name);
      fillEmpty('address', res.address);
    } catch (err) {
      status.className = 'small text-error lookup-status';
      status.textContent = err.message;
    }
  };
  vat.addEventListener('change', run);
  vat.addEventListener('blur', run);
  vat.addEventListener('input', () => { clearTimeout(timer); timer = setTimeout(run, 900); });
  if (vat.value) setTimeout(run, 0);
}
