import { schema } from '@ligo/db';
import { describe, expect, it } from 'vitest';
import { leagueDatabase, requireMoss } from '../testing.ts';
import { testSite } from './testing.ts';

// `/help` (M-58): the frequent questions, then each league's rules as its settings say. The test
// league plays LFR's Season 3 rules, with a forfeit scored 0-0 (`leagueDatabase`).

describe('/help', () => {
  it('answers anyone, logged in or not, and every page links to it', async () => {
    const { request } = testSite();
    const page = await request('/help');
    expect(page.status).toBe(200);
    const text = await page.text();
    expect(text).toContain('<h1>Aide</h1>');
    for (const id of ['start', 'team', 'matches', 'league', 'contact']) {
      expect(text).toContain(`id="${id}"`);
      expect(text).toContain(`href="#${id}"`);
    }
    // The answers' Markdown becomes links and lists, the page's own.
    expect(text).toContain('<a href="/me">Mon compte</a>');
    expect(text).toContain('<strong>Propriétaire</strong>');
    expect(text).toContain('<summary>Comment nommer un manager ou un coach ?</summary>');
    expect(await (await request('/')).text()).toContain('href="/help"');
  });

  it('states the league’s rules from its settings', async () => {
    const { request } = testSite();
    const text = await (await request('/help')).text();
    expect(text).toContain('LFR · Rainbow Six Siege · Saison 3');
    expect(text).toContain('Un résultat compte quand l&#39;équipe adverse le confirme.');
    expect(text).toContain(
      'Un match se joue à 5 ; l&#39;effectif compte jusqu&#39;à 2 remplaçant(s).',
    );
    expect(text).toContain('Ajouter un manager ou un coach attend l&#39;accord du staff.');
    expect(text).toContain('fixe le match au dernier dimanche de la prolongation, à 21:00.');
    expect(text).toContain('Une victoire rapporte 3 point(s). Un forfait se compte 0–0.');
    expect(text).toContain('Les horaires se donnent à l’heure de Paris.');
    expect(text).toContain('ne sont minutées qu’à partir de 60 minutes avant le match');
    expect(text).toContain('href="/mlb-group/lfr/rules"');
    // What the league does not ask is not said.
    expect(text).not.toContain('fichier MOSS sur la page du match');
    expect(text).not.toContain('Les replays sont obligatoires');
    expect(text).not.toContain('En coupe');
  });

  it('follows a change of the league’s settings at once', async () => {
    const db = leagueDatabase();
    requireMoss(db);
    db.update(schema.season).set({ status: 'cup' }).run();
    db.update(schema.leagueGuild).set({ inviteUrl: 'https://discord.gg/lfr' }).run();
    const text = await (await testSite({ db }).request('/help')).text();
    expect(text).toContain('Chaque joueur envoie son fichier MOSS sur la page du match.');
    expect(text).toContain('En coupe, chaque tour a ses propres délais');
    expect(text).toMatch(
      /href="https:\/\/discord.gg\/lfr" rel="nofollow noopener"\s*>Le serveur Discord/,
    );
  });

  it('says so when no league has a season under way', async () => {
    const db = leagueDatabase();
    db.update(schema.season).set({ status: 'closed' }).run();
    const text = await (await testSite({ db }).request('/help')).text();
    expect(text).toContain('Aucune ligue n&#39;a de saison en cours.');
  });
});
