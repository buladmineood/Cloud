import { api, autoLogin } from './core.js?v=8ba5573f4a';

import { loginWithKep } from './kep.js?v=8ba5573f4a';

const MESSAGES = {
  login: 'Входът не успя. Опитайте отново.',
  exists: 'Профилът в Cloud с този имейл е свързан с друг профил в БУЛАДМИН. Пишете на call@buladmin.eu.',
  admin: 'Профилът Ви е на администратор на БУЛАДМИН. Включете код от телефона в id.buladmin.eu/profil/, влезте там отново с него и пак изберете „Вход с БУЛАДМИН“. Може да влезете и с КЕП.',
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

const kepButton = document.getElementById('kep-login');
api('/kep/config').then((cfg) => { kepButton.hidden = !cfg.enabled; }).catch(() => {});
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
// Вече влязъл потребител отива директно в системата.
api('/me').then((me) => {
  if (me.authenticated) location.replace('/app.html');
  // Влезлият в id.buladmin.eu влиза и тук. Връщането с ?sso= спира втори опит.
  else if (!params.has('sso') && !error && autoLogin.wanted()) location.replace('/api/auth/buladmin/start?silent=1');
}).catch(() => { /* бутоните остават видими */ });
