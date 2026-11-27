/**
 * v131: a deploy is on screen the first time the office opens the app.
 *
 * The owner, 15 October: after v130 went live, the sign-in screen still
 * showed the old films. The page named its bundle "app.js", always the
 * same name, and the service worker answers a name it already holds from
 * its own copy first (scripts/sw.js) — so the first open after a deploy
 * ran the build before it, and only a second open, or a closed and
 * reopened browser, showed the new one.
 *
 * Now the page is sent naming the bundle and its config with a stamp of
 * their own content ("app.js?v=3f9c…"). The page itself always comes
 * from the network (the worker goes to the network first for it), so a
 * new build is a new name, which no copy anywhere answers: the browser
 * fetches it, and the new build is what opens.
 */
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';

export const fileStamp = (file: string): string =>
  createHash('sha1').update(readFileSync(file)).digest('hex').slice(0, 12);

export function stampPage(html: string, stamps: { app: string; config: string }): string {
  return html
    .replace(/(<script\s+src=")(\.?\/?app\.js)(")/, `$1$2?v=${stamps.app}$3`)
    .replace(/(<script\s+src=")(\.?\/?config\.js)(")/, `$1$2?v=${stamps.config}$3`);
}
