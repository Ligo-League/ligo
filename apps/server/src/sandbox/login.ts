import { Hono } from 'hono';
import { html } from 'hono/html';
import type { DiscordOAuth } from '../web/oauth.ts';
import { SANDBOX_USERS } from './seed.ts';

// The sandbox's login: instead of Discord, a page asking who to be. Only `sandbox/main.ts` uses
// it: it lets anyone in as anyone, on a database of made-up teams.

const LABELS: Record<keyof typeof SANDBOX_USERS, string> = {
  staff: 'Staff de la ligue',
  a: "Capitaine d'Alpha",
  b: 'Capitaine de Bravo',
};
const USERS = Object.keys(LABELS) as (keyof typeof SANDBOX_USERS)[];

export const sandboxOAuth: DiscordOAuth = {
  authorizeUrl: (state) => `/sandbox/login?state=${encodeURIComponent(state)}`,
  userFor(code) {
    const who = USERS.find((name) => name === code);
    return Promise.resolve(who ? SANDBOX_USERS[who] : null);
  },
};

export function sandboxLogin(): Hono {
  const app = new Hono();
  app.get('/sandbox/login', (c) => {
    const state = encodeURIComponent(c.req.query('state') ?? '');
    return c.html(
      html`<!doctype html>
        <html lang="fr">
          <head>
            <meta charset="utf-8" />
            <meta name="viewport" content="width=device-width" />
            <title>Ligo, ligue de test</title>
            <link rel="stylesheet" href="/static/site.css" />
          </head>
          <body>
            <main>
              <h1>Se connecter en tant que</h1>
              ${USERS.map(
                (who) =>
                  html`<p>
                    <a href="/auth/callback?code=${who}&amp;state=${state}">${LABELS[who]}</a>
                  </p>`,
              )}
            </main>
          </body>
        </html>`,
    );
  });
  return app;
}
