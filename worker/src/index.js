import { WorkerEntrypoint } from 'cloudflare:workers';
import { createApp } from './app.js';
import { obrabotvane } from './obrabotvane.js';
import { GraphStore } from './store.js';

let handler;
const app = (env) => {
  // Инстанцията се преизползва между заявките, за да се кешира токенът за Graph.
  handler ??= createApp({ env, store: new GraphStore(env) });
  return handler;
};

// Само за id.buladmin.eu, през вътрешна връзка между двата Worker-а. По интернет няма адрес, който да води тук.
export class LichniDanni extends WorkerEntrypoint {
  obrabotvane(chovek) { return obrabotvane(new GraphStore(this.env), chovek); }
}

// Само за БулВход, също през вътрешна връзка: фактурите от името на БУЛАДМИН влизат в профила на фирмата с общата номерация.
export class Fakturi extends WorkerEntrypoint {
  zapishi(dokument) { return app(this.env).bulvhod(dokument); }
}

export default {
  fetch(request, env, ctx) {
    return app(env)(request, ctx);
  },
  // Виж triggers в wrangler.toml: ежедневни напомняния по имейл.
  scheduled(controller, env, ctx) {
    ctx.waitUntil(app(env).digest().then((r) => console.log('digest', r)));
  },
};
