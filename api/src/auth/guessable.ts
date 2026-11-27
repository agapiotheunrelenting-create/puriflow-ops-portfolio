/**
 * v161 — passwords anyone would try first (OWASP ASVS 2.1.7, NIST SP 800-63B §5.1.1.2).
 *
 * Length does most of the work; this refuses what the leaked-password lists are full of, in three ways:
 *  · the list: keyboard walks and number patterns that are not words (1q2w3e4r, 11223344, zaq12wsx);
 *  · the word inside: digits and symbols at either end taken off, and the usual swaps undone (@ → a, 0 → o,
 *    $ → s), so "P@ssw0rd2026!", "Puriflow123" and "Summer2024" read as the word they are;
 *  · a run or a repeat: abcdefgh, 87654321, qwertyui, 12121212.
 * The same rule is in the Driver App (packages/shared/src/guessable.ts), so the office has one rule to learn.
 */
const LIST = new Set([
  '1q2w3e4r', '1q2w3e4r5t', '1q2w3e4r5t6y', 'q1w2e3r4', 'q1w2e3r4t5', '1qaz2wsx', '1qazxsw2', 'zaq12wsx', 'zaq1xsw2',
  '1qaz2wsx3edc', 'qazwsxedc', 'qazwsxedcrfv', 'qweasdzxc', 'qweasd123', 'asdfqwer', 'qwer1234', '1234qwer', 'qwerty123',
  'qwerty12', '123qwe123', '123qweasd', 'qwe123qwe', 'a1b2c3d4', 'a1b2c3d4e5', 'abc123abc', 'abcd1234', '1234abcd',
  'abc12345', '12345abc', '123abc123', '12qwaszx', 'zxcvbnm1', 'asdf1234', '1234asdf', 'aa123456', '123456aa',
  '123456789a', 'a123456789', '12345678a', 'a12345678', '1234567a', 'q12345678', '12345qwert', 'qwert12345',
  '11223344', '12341234', '123123123', '12344321', '123321123', '147258369', '147852369', '123654789', '987456321',
  '741852963', '963852741', '159753159', '159357159', '1234512345', '1234554321', '5201314520', '19871987',
  'iloveyou1', 'iloveyou2', 'trustno1', 'jordan23', 'access14', 'blink182', 'abcdefg1', 'pass1234', 'pass12345'
]);

/* Words people build a password around. Compared whole, after the ends are taken off: "Lovely-River" is not "love". */
const WORDS = new Set([
  'password', 'passwort', 'passwd', 'pass', 'passw', 'pw', 'secret', 'login', 'logon', 'user', 'guest', 'test', 'tester',
  'admin', 'administrator', 'root', 'master', 'manager', 'management', 'office', 'default', 'changeme', 'welcome', 'hello',
  'letmein', 'whatever', 'nothing', 'qwerty', 'qwertz', 'azerty', 'qwer', 'qwert', 'qwertyui', 'qwertyuiop', 'asdf',
  'asdfgh', 'asdfghjk', 'asdfghjkl', 'zxcv', 'zxcvbn', 'zxcvbnm', 'abc', 'abcd', 'abcde', 'abcdef', 'abcdefg',
  'abcdefgh', 'iloveyou', 'loveyou', 'love', 'lovely', 'lover', 'mylove', 'trustno', 'freedom', 'monkey', 'dragon',
  'shadow', 'sunshine', 'princess', 'football', 'baseball', 'basketball', 'soccer', 'rugby', 'cricket', 'hockey',
  'superman', 'batman', 'starwars', 'pokemon', 'minecraft', 'fortnite', 'naruto', 'computer', 'internet', 'samsung',
  'iphone', 'google', 'facebook', 'instagram', 'whatsapp', 'babygirl', 'babyboy', 'baby', 'angel', 'butterfly',
  'chocolate', 'cookie', 'flower', 'summer', 'winter', 'spring', 'autumn', 'january', 'february', 'march', 'april',
  'may', 'june', 'july', 'august', 'september', 'october', 'november', 'december', 'monday', 'tuesday', 'wednesday',
  'thursday', 'friday', 'saturday', 'sunday', 'michael', 'jennifer', 'michelle', 'jessica', 'charlie', 'jordan',
  'thomas', 'daniel', 'andrew', 'joshua', 'matthew', 'william', 'anthony', 'robert', 'nicole', 'ashley', 'amanda',
  'hunter', 'ranger', 'buster', 'killer', 'george', 'harley', 'maggie', 'ginger', 'pepper', 'tigger', 'silver',
  'golden', 'diamond', 'mustang', 'ferrari', 'porsche', 'mercedes', 'corvette', 'liverpool', 'chelsea', 'arsenal',
  'manchester', 'barcelona', 'jesus', 'jesuschrist', 'god', 'godisgood', 'blessed', 'blessing', 'amen', 'heaven',
  'southafrica', 'africa', 'mzansi', 'johannesburg', 'joburg', 'jozi', 'pretoria', 'sandton', 'randburg', 'gauteng',
  'capetown', 'durban', 'springbok', 'springboks', 'bafana', 'chiefs', 'kaizerchiefs', 'pirates', 'orlandopirates',
  'sundowns', 'puriflow', 'puriflowops', 'puri', 'water', 'purewater', 'aqua', 'dainfern', 'ferndale', 'fourways',
  'driver', 'drivers', 'delivery', 'bottle', 'refill', 'workshop'
]);

const SWAPS: Record<string, string> = { '@': 'a', '4': 'a', '8': 'b', '3': 'e', '1': 'i', '!': 'i', '0': 'o', '$': 's', '5': 's', '7': 't', '+': 't' };
const WALKS = ['1234567890', 'qwertyuiop', 'asdfghjkl', 'zxcvbnm', 'qazwsxedcrfvtgbyhnujmikolp', '1qaz2wsx3edc4rfv5tgb6yhn7ujm8ik9ol0p',
  'abcdefghijklmnopqrstuvwxyz'];

/** The word a password is built around: digits and symbols off both ends, the usual swaps undone. */
export function wordInside(plain: string): string {
  return plain.toLowerCase().replace(/^[^a-z]+|[^a-z]+$/g, '').replace(/[@48310!$57+]/g, (ch) => SWAPS[ch] ?? ch);
}

/** A run along the keyboard or the alphabet (either way), or one short block over and over. */
function runOrRepeat(s: string): boolean {
  for (let n = 1; n <= Math.floor(s.length / 2); n++) {
    if (s.slice(0, n).repeat(Math.ceil(s.length / n)).slice(0, s.length) === s) return true;
  }
  return WALKS.some((w) => w.includes(s) || [...w].reverse().join('').includes(s));
}

export function guessable(plain: string): boolean {
  const s = plain.toLowerCase();
  if (LIST.has(s) || runOrRepeat(s)) return true;
  const word = wordInside(plain);
  return WORDS.has(word) || LIST.has(word) || (word.length >= 4 && runOrRepeat(word));
}
