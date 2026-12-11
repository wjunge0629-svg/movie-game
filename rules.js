// The Movie Game — keyword rules.
// Decides whether two movie titles share a "key word".
// Edit the lists below to change what counts.

import { stemmer } from './stemmer.js';

// Words that never count: articles, conjunctions, prepositions,
// pronouns and other little "glue" words.
export const IGNORED_WORDS = new Set(`
a an the
and or but nor so yet if than then because while though although
of in on at to from by with without about above across after against along among around as
before behind below beneath beside besides between beyond down during except inside into like
near off onto out outside over past since through throughout till toward towards under until
up upon via within
is are was were be been being am
i me my mine you your yours he him his she her hers it its we us our ours they them their theirs
this that these those who whom whose what which when where why how
no not
vs v
la le les el los las de del du des
`.trim().split(/\s+/));

// Numbers written as words match the same number in digits ("Two" = "2").
const NUMBER_WORDS = {
  zero: '0', one: '1', two: '2', three: '3', four: '4', five: '5', six: '6', seven: '7',
  eight: '8', nine: '9', ten: '10', eleven: '11', twelve: '12', thirteen: '13',
  fourteen: '14', fifteen: '15', sixteen: '16', seventeen: '17', eighteen: '18',
  nineteen: '19', twenty: '20', thirty: '30', forty: '40', fifty: '50', sixty: '60',
  seventy: '70', eighty: '80', ninety: '90', hundred: '100', thousand: '1000',
  million: '1000000', billion: '1000000000',
};

// Irregular word forms the stemmer can't work out on its own.
// Each form on the right maps to the word on the left.
const IRREGULAR_GROUPS = {
  man: 'men', woman: 'women', child: 'children', mouse: 'mice', foot: 'feet',
  tooth: 'teeth', goose: 'geese', person: 'people', life: 'lives', wife: 'wives',
  knife: 'knives', wolf: 'wolves', thief: 'thieves', half: 'halves',
  die: 'died dying dead', run: 'ran running', go: 'went gone going goes',
  see: 'saw seen', take: 'took taken', fall: 'fell fallen', rise: 'rose risen',
  fly: 'flew flown flies flying', know: 'knew known', write: 'wrote written',
  give: 'gave given', eat: 'ate eaten', break: 'broke broken', speak: 'spoke spoken',
  steal: 'stole stolen', freeze: 'froze frozen', sing: 'sang sung', ring: 'rang rung',
  begin: 'began begun', drive: 'drove driven', ride: 'rode ridden', hide: 'hid hidden',
  fight: 'fought', catch: 'caught', teach: 'taught', think: 'thought', buy: 'bought',
  bring: 'brought', sell: 'sold', tell: 'told', find: 'found', lose: 'lost',
  keep: 'kept', sleep: 'slept', weep: 'wept', sweep: 'swept', feel: 'felt',
  hold: 'held', stand: 'stood', win: 'won', lead: 'led', feed: 'fed', bleed: 'bled',
  shoot: 'shot', strike: 'struck', spin: 'spun', swim: 'swam swum',
  drink: 'drank drunk', sink: 'sank sunk', shrink: 'shrank shrunk', blow: 'blew blown',
  grow: 'grew grown', throw: 'threw thrown', draw: 'drew drawn', wear: 'wore worn',
  tear: 'tore torn', choose: 'chose chosen', forget: 'forgot forgotten',
  forgive: 'forgave forgiven', awake: 'awoke awoken', shake: 'shook shaken',
  wake: 'woke woken', swear: 'swore sworn', bite: 'bitten', seek: 'sought',
  dream: 'dreamt', burn: 'burnt', light: 'lit', meet: 'met', pay: 'paid', say: 'said',
  make: 'made', hear: 'heard', send: 'sent', spend: 'spent', build: 'built',
  bend: 'bent', leave: 'left', mean: 'meant', creep: 'crept', dig: 'dug',
  hang: 'hung', sting: 'stung', swing: 'swung', cling: 'clung', fling: 'flung',
  slay: 'slain slew', lie: 'lying lay lain', tie: 'tying',
};
const IRREGULAR = {};
for (const [base, forms] of Object.entries(IRREGULAR_GROUPS)) {
  for (const f of forms.split(' ')) IRREGULAR[f] = base;
}

/** Split a title into plain lowercase words. */
export function titleWords(title) {
  return String(title)
    .normalize('NFD').replace(/[̀-ͯ]/g, '')    // é -> e
    .toLowerCase()
    .replace(/['’]s\b/g, '')                              // ocean's -> ocean
    .replace(/['’]/g, '')                                 // don't -> dont
    .split(/[^a-z0-9]+/)
    .filter(Boolean);
}

/** The "root" of one word, used for matching. Returns null for ignored words. */
export function wordRoot(word) {
  let w = word.toLowerCase();
  if (IGNORED_WORDS.has(w)) return null;
  if (/^\d+$/.test(w)) return w.replace(/^0+(?=\d)/, '');
  if (NUMBER_WORDS[w]) return NUMBER_WORDS[w];
  if (IRREGULAR[w]) w = IRREGULAR[w];
  let root = stemmer(w);
  // "killer" -> "kill", "dancer" -> "danc" (same as "dance")
  if (root.length > 4 && root.endsWith('er')) root = root.slice(0, -2);
  return root;
}

/** Map of root -> the words in this title with that root. */
function titleRoots(title) {
  const roots = new Map();
  for (const w of titleWords(title)) {
    const r = wordRoot(w);
    if (!r) continue;
    if (!roots.has(r)) roots.set(r, []);
    roots.get(r).push(w);
  }
  return roots;
}

/**
 * Key words two titles share.
 * Returns a list like [{a: "Stars", b: "Star"}]; empty if none.
 */
export function sharedKeywords(titleA, titleB) {
  const ra = titleRoots(titleA), rb = titleRoots(titleB);
  const out = [];
  for (const [root, wordsA] of ra) {
    if (rb.has(root)) out.push({ root, a: wordsA[0], b: rb.get(root)[0] });
  }
  return out;
}
