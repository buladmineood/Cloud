// Справка за длъжностното лице по защита на данните в id.buladmin.eu: какво пази Cloud за един човек
// и кой какво е правил с данните му. Само чете. Достъпна е единствено през вътрешната връзка от id (виж index.js).
import schema from './schema.json' with { type: 'json' };

const PLATFORM_ADMIN = 'Администратор на БУЛАДМИН';
const LABELS = Object.fromEntries(schema.users.columns.map((c) => [c.name, c.label]));
// Хешове, ключове и броячи не са за показване; свързаният вход се казва с думи.
const SHOWN = ['fullName', 'jobTitle', 'isActive', 'platformRole', 'notifyEmail', 'emailVerifiedAt', 'lastLoginAt', 'createdAt'];
const MAX_EVENTS = 1000;

const PRAVILA = {
  zashto: 'За профила в Cloud и работата във фирмите, в които човекът е добавен.',
  koy: 'Колегите му в същата фирма и администраторите на БУЛАДМИН. Съхранява се в Microsoft 365.',
  srok: 'В Cloud няма публикуван текст със срокове.',
};

export async function obrabotvane(store, { profil, imeyl }) {
  const email = String(imeyl || '').trim().toLowerCase();
  const [[linked], [byEmail]] = await Promise.all([
    store.find('users', 'buladminId', `buladmin:${profil}`), store.find('users', 'id', email),
  ]);
  // Профил със същия имейл, но свързан с друг човек от id, не е негов.
  const user = linked || (byEmail && !byEmail.buladminId ? byEmail : null);
  if (!user) return { nameren: false, danni: [], zapisi: [], pravila: PRAVILA, belezhki: [] };

  const [memberships, users, central] = await Promise.all([
    store.find('members', 'userId', user.id), store.list('users'), store.find('audit', 'recordId', user.id),
  ]);
  const platform = new Set(users.filter((u) => u.platformRole === PLATFORM_ADMIN).map((u) => u.id));
  const danni = [{
    ime: 'Профил в Cloud',
    redove: [['Имейл', user.id], ...SHOWN.filter((k) => user[k]).map((k) => [LABELS[k], String(user[k])]),
      ['Влиза с', [user.buladminId && 'общия вход', user.kepId && 'КЕП'].filter(Boolean).join(' и ') || 'още не е влизал']],
  }];
  const zapisi = [];
  const seen = new Set();
  const nepalno = [];
  const add = (events, kade, team) => {
    for (const e of events) {
      if (seen.has(e.id)) continue;
      seen.add(e.id);
      zapisi.push({ koga: e.occurredAt, kade, koy: e.actorName || e.actor, ekip: e.actor !== user.id && platform.has(e.actor) && !team.has(e.actor), kakvo: [e.action, e.summary].filter(Boolean).join(': ') });
    }
  };

  for (const m of memberships) {
    const [org] = await store.find('orgs', 'id', m.orgId);
    if (!org) continue;
    danni.push({ ime: `Фирма ${org.name}`, redove: [['Роля', m.role], ['Достъп', m.isActive === 'Да' ? 'активен' : 'спрян'], ['Поканил', m.invitedBy], ['От', m.createdAt]].filter(([, v]) => v) });
    const team = new Set((await store.find('members', 'orgId', org.id)).filter((x) => x.isActive === 'Да').map((x) => x.userId));
    // Неговите действия, действията върху профила му и всичко, което БУЛАДМИН е правил във фирмата.
    const concerns = (e) => e.actor === user.id || e.recordId === user.id || (platform.has(e.actor) && !team.has(e.actor));
    try {
      const db = store.forSite(org.sitePath || '');
      const lists = await Promise.all([store.find('audit', 'orgId', org.id), ...(db === store ? [] : [db.find('audit', 'orgId', org.id)])]);
      add(lists.flat().filter(concerns), org.name, team);
    } catch (err) {
      console.error('org audit', err.message);
      nepalno.push(org.name);
    }
  }
  add(central, 'Профил в Cloud', new Set());

  zapisi.sort((a, b) => String(b.koga).localeCompare(String(a.koga)));
  const extra = zapisi.length - MAX_EVENTS;
  return {
    nameren: true,
    danni,
    zapisi: zapisi.slice(0, MAX_EVENTS),
    pravila: PRAVILA,
    nepalno,
    belezhki: [
      extra > 0 && `Показани са последните ${MAX_EVENTS} записа. Още ${extra} по-стари са в SharePoint, „Cloud - История“.`,
      'Отварянето на фирма от администратор на БУЛАДМИН се записва от 26 декември 2026 г. Общият списък с фирми и потребители не оставя запис за всеки човек.',
      'Ако фирма е вписала човека като свой клиент или лице за контакт, за тези данни отговаря фирмата и те не са тук.',
    ].filter(Boolean),
  };
}
