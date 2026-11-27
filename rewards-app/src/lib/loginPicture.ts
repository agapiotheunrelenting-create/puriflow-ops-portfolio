/* The sign-in's picture once Christmas is over (the owner, 16 November 2026: "when Christmas is over the app must default
   to the following background", four pictures sent): one of the four on each visit, never the same twice in a row on a
   device. Chosen once for as long as the page stays open, so the sign-in, the closed screen and a sign-in again do not
   change picture under the person. The themes with their own picture (Gradient, Nature, Black & Blue, Techno) keep it. */
export type LoginPic = 'lake' | 'office' | 'leaf' | 'water';
const PICS: LoginPic[] = ['lake', 'office', 'leaf', 'water'];
const KEY = 'pr.loginpic';
let current: LoginPic | null = null;

export function loginPicture(): LoginPic {
  if (current) return current;
  let last: string | null = null;
  try { last = localStorage.getItem(KEY); } catch { /* private window */ }
  const others = PICS.filter((p) => p !== last);
  current = others[Math.min(others.length - 1, Math.floor(Math.random() * others.length))]!;
  try { localStorage.setItem(KEY, current); } catch { /* private window */ }
  return current;
}
