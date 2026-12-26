import { api, autoLogin, h, showError, showFieldErrors } from './core.js?v=b7547f10ea';

import { loginWithKep } from './kep.js?v=b7547f10ea';

const form = document.getElementById('login-form');
const alert = document.getElementById('form-alert');
const submit = document.getElementById('login-submit');
const modeLogin = document.getElementById('mode-login');
const modeSignup = document.getElementById('mode-signup');
let signup = false;

const MESSAGES = {
  login: 'Входът не успя. Опитайте отново.',
  exists: 'Вече има профил с този имейл. Влезте с паролата си или с Google и после свържете Microsoft от „Профил“.',
  admin: 'Профилът Ви е на администратор. Влезте както досега и свържете общия вход от „Моят профил“.',
  inactive: 'Профилът Ви е блокиран. Свържете се с БУЛАДМИН.',
};
const params = new URLSearchParams(location.search);
const error = params.get('error');
if (params.get('sso') === 'new') document.getElementById('sso-new').hidden = false;
if (error) {
  const box = document.getElementById('login-error');
  box.textContent = MESSAGES[error] || MESSAGES.login;
  box.hidden = false;
  history.replaceState(null, '', location.pathname);
}

function setMode(value) {
  signup = value;
  modeLogin.setAttribute('aria-pressed', String(!signup));
  modeSignup.setAttribute('aria-pressed', String(signup));
  submit.textContent = signup ? 'Създайте профил' : 'Вход';
  form.elements.password.autocomplete = signup ? 'new-password' : 'current-password';
  document.getElementById('password-hint').hidden = !signup;
  document.getElementById('name-field').hidden = !signup;
  document.getElementById('forgot-area').hidden = signup;
  kepButton.hidden = signup || !kepEnabled;
  for (const label of document.querySelectorAll('.provider-label')) {
    label.textContent = label.textContent.replace(/^(Вход|Регистрация) с/, signup ? 'Регистрация с' : 'Вход с');
  }
  alert.replaceChildren();
  showFieldErrors(form, {});
}
// Вход с КЕП (B-Trust BISS): само ако е настроен сървърният сертификат; КЕП-ът се свързва първо от „Профил“.
const kepButton = document.getElementById('kep-login');
let kepEnabled = false;
api('/kep/config').then((cfg) => { kepEnabled = !!cfg.enabled; kepButton.hidden = signup || !kepEnabled; }).catch(() => {});
kepButton.addEventListener('click', async () => {
  const box = document.getElementById('login-error');
  box.hidden = true;
  kepButton.disabled = true;
  try {
    if (await loginWithKep()) location.replace('/app.html');
    else kepButton.disabled = false;
  } catch (err) {
    box.textContent = err.message;
    box.hidden = false;
    kepButton.disabled = false;
  }
});
modeLogin.addEventListener('click', () => setMode(false));
modeSignup.addEventListener('click', () => setMode(true));
if (location.hash === '#signup') setMode(true);

form.addEventListener('submit', async (event) => {
  event.preventDefault();
  alert.replaceChildren();
  submit.disabled = true;
  const body = { email: form.elements.email.value, password: form.elements.password.value };
  if (signup) body.fullName = form.elements.fullName.value;
  try {
    await api(signup ? '/auth/signup' : '/auth/login', { method: 'POST', body });
    location.replace('/app.html');
  } catch (err) {
    showFieldErrors(form, err.fields);
    showError(alert, err.message);
    submit.disabled = false;
  }
});

// При включени имейли потребителят сам получава линк за нова парола.
const forgotButton = document.getElementById('forgot-button');
api('/meta').then(({ mailEnabled }) => {
  if (!mailEnabled) return;
  document.getElementById('forgot-note').hidden = true;
  forgotButton.hidden = false;
}).catch(() => { /* остава указанието */ });

forgotButton.addEventListener('click', async () => {
  alert.replaceChildren();
  const email = form.elements.email.value.trim();
  if (!email) {
    showFieldErrors(form, { email: 'Въведете имейла си и натиснете отново.' });
    return;
  }
  showFieldErrors(form, {});
  forgotButton.disabled = true;
  try {
    await api('/auth/forgot', { method: 'POST', body: { email } });
    alert.replaceChildren(h('div', { class: 'alert alert--ok', role: 'status' }, 'Ако има профил с този имейл, изпратихме линк за нова парола. Той важи 1 час.'));
  } catch (err) {
    showError(alert, err.message);
  }
  forgotButton.disabled = false;
});

// Вече влязъл потребител отива директно в системата.
api('/me').then((me) => {
  if (me.authenticated) location.replace('/app.html');
  // Влезлият в id.buladmin.eu влиза и тук. Връщането с ?sso= спира втори опит.
  else if (!params.has('sso') && !error && location.hash !== '#signup' && autoLogin.wanted()) location.replace('/api/auth/buladmin/start?silent=1');
}).catch(() => { /* формата остава видима */ });
