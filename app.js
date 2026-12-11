// The Movie Game — main app.
import { sharedKeywords } from './rules.js';

const CFG = window.MOVIE_GAME_CONFIG || {};
const params = new URLSearchParams(location.search);
const LOCAL = params.has('local');            // test mode: saves only in this browser
const HOUR = 3600e3;
const TURN_MS = (Number(CFG.turnHours) || 24) * HOUR;
const OPEN_MS = (Number(CFG.openHours) || 2) * HOUR;
const FIREBASE_VER = '10.12.2';
const IMG = 'https://image.tmdb.org/t/p/w154';
const root = document.getElementById('app');

/* ---------------- small helpers ---------------- */

function h(tag, props = {}, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(props || {})) {
    if (v == null || v === false) continue;
    if (k === 'class') el.className = v;
    else if (k === 'text') el.textContent = v;
    else if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else el.setAttribute(k, v === true ? '' : v);
  }
  for (const kid of kids.flat()) {
    if (kid == null || kid === false) continue;
    el.append(kid instanceof Node ? kid : String(kid));
  }
  return el;
}
const other = (s) => (s === 'A' ? 'B' : 'A');
const nameOf = (g, s) => g.players?.[s]?.name || 'Your friend';
const label = (e) => (e.year ? `${e.name} (${e.year})` : e.name);

function dur(ms) {
  ms = Math.max(0, ms);
  const s = Math.floor(ms / 1000), hh = Math.floor(s / 3600), mm = Math.floor((s % 3600) / 60), ss = s % 60;
  if (hh) return `${hh}h ${String(mm).padStart(2, '0')}m`;
  if (mm) return `${mm}m ${String(ss).padStart(2, '0')}s`;
  return `${ss}s`;
}
function when(t) {
  return new Date(t).toLocaleString([], { weekday: 'short', hour: 'numeric', minute: '2-digit' });
}

// Who am I in each game (remembered on this device).
// Test mode keeps it per tab, so two tabs can be two players.
const idStore = LOCAL ? sessionStorage : localStorage;
const mem = {};
function getMe(id) { try { return idStore.getItem('mg-me-' + id); } catch { return mem[id] || null; } }
function setMe(id, slot) { mem[id] = slot; try { idStore.setItem('mg-me-' + id, slot); } catch {} }
function myGames() { try { return JSON.parse(localStorage.getItem('mg-games') || '[]'); } catch { return []; } }
function rememberGame(id, text) {
  try {
    const list = myGames().filter((x) => x.id !== id);
    list.unshift({ id, text, at: Date.now() });
    localStorage.setItem('mg-games', JSON.stringify(list.slice(0, 10)));
  } catch {}
}
function gameUrl(id) {
  const u = new URL(location.pathname, location.origin);
  u.searchParams.set('g', id);
  if (LOCAL) u.searchParams.set('local', '');
  return u.toString();
}

/* ---------------- saving games (Firebase, or this browser in test mode) ---------------- */

async function makeStore() {
  if (LOCAL) return localStore();
  const { initializeApp } = await import(`https://www.gstatic.com/firebasejs/${FIREBASE_VER}/firebase-app.js`);
  const fs = await import(`https://www.gstatic.com/firebasejs/${FIREBASE_VER}/firebase-firestore.js`);
  const db = fs.getFirestore(initializeApp(CFG.firebase));
  return {
    async create(data) { return (await fs.addDoc(fs.collection(db, 'games'), data)).id; },
    subscribe(id, cb, onErr) {
      return fs.onSnapshot(fs.doc(db, 'games', id), (s) => cb(s.exists() ? s.data() : null), onErr);
    },
    update(id, fn) {
      return fs.runTransaction(db, async (tx) => {
        const ref = fs.doc(db, 'games', id);
        const s = await tx.get(ref);
        if (!s.exists()) throw new Error('Game not found.');
        const next = fn(structuredClone(s.data()), Date.now());
        if (next) tx.set(ref, next);
        return next;
      });
    },
  };
}

function localStore() {
  const key = (id) => 'mg-local-game-' + id;
  const subs = {};
  const read = (id) => JSON.parse(localStorage.getItem(key(id)) || 'null');
  const emit = (id) => (subs[id] || []).forEach((cb) => cb(read(id)));
  addEventListener('storage', (e) => { if (e.key?.startsWith('mg-local-game-')) emit(e.key.slice(14)); });
  return {
    async create(data) {
      const id = Math.random().toString(36).slice(2, 12);
      localStorage.setItem(key(id), JSON.stringify(data));
      return id;
    },
    subscribe(id, cb) { (subs[id] ||= []).push(cb); setTimeout(() => cb(read(id))); return () => {}; },
    async update(id, fn) {
      const cur = read(id);
      if (!cur) throw new Error('Game not found.');
      const next = fn(structuredClone(cur), Date.now());
      if (next) { localStorage.setItem(key(id), JSON.stringify(next)); emit(id); }
      return next;
    },
  };
}

/* ---------------- movie database (TMDB) ---------------- */

const cache = new Map();
async function tmdb(path, query = {}) {
  const url = new URL('https://api.themoviedb.org/3' + path);
  for (const [k, v] of Object.entries(query)) url.searchParams.set(k, v);
  url.searchParams.set('language', 'en-US');
  const key = String(CFG.tmdbKey || '');
  const headers = {};
  if (key.length > 40) headers.Authorization = 'Bearer ' + key;
  else url.searchParams.set('api_key', key);
  const ck = url.toString();
  if (cache.has(ck)) return cache.get(ck);
  const res = await fetch(url, { headers });
  if (res.status === 401) throw new Error('The movie database key isn’t working. Check tmdbKey in config.js.');
  if (!res.ok) throw new Error('The movie database didn’t answer (error ' + res.status + '). Try again.');
  const data = await res.json();
  cache.set(ck, data);
  return data;
}
// Lookup by what was typed. Only names that match it (exactly, or with a
// small typo) come back, so the search never suggests ideas.
function normName(t) {
  return String(t).normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase()
    .replace(/&/g, ' and ').replace(/^\s*(the|a|an)\s+/, '').replace(/[^a-z0-9]/g, '');
}
// Number of single-letter edits (add, remove, change, swap two letters) between two strings.
function editDistance(a, b) {
  const d = Array.from({ length: a.length + 1 }, (_, i) => [i, ...Array(b.length).fill(0)]);
  for (let j = 1; j <= b.length; j++) d[0][j] = j;
  for (let i = 1; i <= a.length; i++) {
    for (let j = 1; j <= b.length; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + cost);
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) d[i][j] = Math.min(d[i][j], d[i - 2][j - 2] + 1);
    }
  }
  return d[a.length][b.length];
}
// How many typos are forgiven: none for short names, 1 for medium, 2 for long.
const typosAllowed = (len) => (len <= 4 ? 0 : len <= 9 ? 1 : 2);
// 0 = exact match, 1 = close match (small typo), -1 = no match.
function nameMatch(name, typed) {
  const want = normName(typed);
  if (!want) return -1;
  const options = [normName(name)];
  // Also accept just the part after a colon: "The Last Jedi" for "Star Wars: The Last Jedi".
  const i = String(name).indexOf(':');
  if (i > 0) options.push(normName(name.slice(i + 1)));
  if (options.includes(want)) return 0;
  // Numbers must be exactly right, so "Toy Story 2" never passes for "Toy Story 3".
  const digits = (x) => x.replace(/\D/g, '');
  return options.some((o) => o && digits(o) === digits(want) &&
    editDistance(o, want) <= typosAllowed(Math.min(o.length, want.length))) ? 1 : -1;
}
// Search TMDB for what was typed. If that finds no exact match, also search the
// longest words on their own, so a misspelled title or name can still be found.
async function lookup(path, q, nameOf) {
  const seen = new Map();
  const run = async (query) => {
    const d = await tmdb(path, { query, include_adult: 'false' });
    for (const r of d.results || []) if (!seen.has(r.id)) seen.set(r.id, r);
  };
  await run(q);
  const exact = () => [...seen.values()].filter((r) => nameMatch(nameOf(r), q) === 0);
  if (!exact().length) {
    // The two longest words, plus their first 4 letters (catches a typo later in the word).
    const words = q.split(/\s+/).filter((w) => w.length >= 3).sort((a, b) => b.length - a.length).slice(0, 2);
    const extra = new Set();
    for (const w of words) { extra.add(w); if (w.length >= 5) extra.add(w.slice(0, 4)); }
    extra.delete(q.trim());
    await Promise.all([...extra].map(run));
  }
  const ex = exact();
  if (ex.length) return ex;                    // exact matches win; near ones aren't shown
  return [...seen.values()].filter((r) => nameMatch(nameOf(r), q) === 1);
}
async function findMovies(q) {
  return (await lookup('/search/movie', q, (m) => m.title)).slice(0, 8).map((m) => ({
    kind: 'movie', id: m.id, name: m.title, year: (m.release_date || '').slice(0, 4) || null, img: m.poster_path || null,
  }));
}
async function findActors(q) {
  return (await lookup('/search/person', q, (p) => p.name)).slice(0, 8).map((p) => ({
    kind: 'actor', id: p.id, name: p.name, year: null, img: p.profile_path || null, hint: null,
  }));
}
const movieDetails = (id) => tmdb('/movie/' + id, { append_to_response: 'credits' });
async function actorMovieIds(id) {
  const d = await tmdb('/person/' + id + '/movie_credits');
  return new Set((d.cast || []).map((m) => m.id));
}

/* ---------------- game rules ---------------- */

function newGame(players, starter, record) {
  return {
    v: 1, createdAt: Date.now(), players, starter, turn: starter, status: 'active',
    chain: [], used: { movies: [], actors: [] },
    overallDeadline: null, openDeadline: null,
    claim: null, notice: null, winner: null, endReason: null,
    record: record || { A: 0, B: 0 }, rematch: null,
  };
}
const bothJoined = (g) => !!(g.players.A && g.players.B);
function deadline(g) {
  if (!g.overallDeadline) return null;
  return Math.min(g.overallDeadline, g.openDeadline ?? Infinity);
}
function startClock(g, now) {
  g.overallDeadline = bothJoined(g) ? now + TURN_MS : null;
  g.openDeadline = null;
}
function addEntry(g, entry, now) {
  g.chain.push(entry);
  (entry.kind === 'movie' ? g.used.movies : g.used.actors).push(entry.id);
  g.turn = other(g.turn);
  g.status = 'active';
  g.claim = null;
  g.notice = null;
  startClock(g, now);
}
function endGame(g, winner, reason) {
  g.status = 'over';
  g.winner = winner;
  g.endReason = reason;
  g.claim = null;
  g.record[winner] = (g.record[winner] || 0) + 1;
}

// Check a move against the rules. Returns {ok, entry} or {ok:false, msg, claimEntry?}.
async function checkMove(g, me, pick) {
  const last = g.chain[g.chain.length - 1];
  const fail = (msg, claimEntry) => ({ ok: false, msg, claimEntry });
  if (pick.kind === 'movie' && g.used.movies.includes(pick.id)) return fail(`${label(pick)} has already been played this game.`);
  if (pick.kind === 'actor' && g.used.actors.includes(pick.id)) return fail(`${pick.name} has already been played this game.`);

  const entry = { kind: pick.kind, id: pick.id, name: pick.name, year: pick.year || null, img: pick.img || null,
    by: me, at: Date.now(), how: 'start', words: null, collection: null, collectionName: null };
  if (pick.kind === 'movie') {
    const d = await movieDetails(pick.id);
    entry.collection = d.belongs_to_collection?.id ?? null;
    entry.collectionName = d.belongs_to_collection?.name ?? null;
  }
  if (!last) return pick.kind === 'movie' ? { ok: true, entry } : fail('The game starts with a movie.');

  if (last.kind === 'actor') {
    if (pick.kind !== 'movie') return fail(`Name a movie ${last.name} was in.`);
    const films = await actorMovieIds(last.id);
    if (!films.has(pick.id)) return fail(`The movie database doesn’t list ${last.name} in the cast of ${label(pick)}.`);
    entry.how = 'filmography';
    return { ok: true, entry };
  }
  // The last play was a movie.
  if (pick.kind === 'actor') {
    const d = await movieDetails(last.id);
    const cast = new Set((d.credits?.cast || []).map((c) => c.id));
    if (!cast.has(pick.id)) return fail(`The movie database doesn’t list ${pick.name} in the cast of ${label(last)}.`);
    entry.how = 'cast';
    return { ok: true, entry };
  }
  if (entry.collection && entry.collection === last.collection) {
    return fail(`${label(pick)} and ${label(last)} are in the same series (${entry.collectionName || 'a franchise'}). Sequels, prequels and spin-offs don’t count.`);
  }
  const shared = sharedKeywords(last.name, pick.name);
  if (!shared.length) {
    return fail(`${label(last)} and ${label(pick)} don’t share a key word, as far as the app can tell.`, { ...entry, how: 'claim' });
  }
  entry.how = 'keyword';
  entry.words = shared.map((w) => (w.a.toLowerCase() === w.b.toLowerCase() ? cap(w.a) : `${cap(w.a)} / ${cap(w.b)}`));
  return { ok: true, entry };
}
const cap = (w) => w.charAt(0).toUpperCase() + w.slice(1);

/* ---------------- screens ---------------- */

let store;

async function main() {
  const configured = CFG.firebase?.apiKey && !String(CFG.firebase.apiKey).startsWith('PASTE') &&
    CFG.tmdbKey && !String(CFG.tmdbKey).startsWith('PASTE');
  if (!LOCAL && !configured) return showSetupNeeded();
  try {
    store = await makeStore();
  } catch (e) {
    return showError('Couldn’t connect to the game server. Check the firebase settings in config.js. (' + e.message + ')');
  }
  const id = params.get('g');
  if (id) showGame(id); else showHome();
}

function frame(...kids) {
  root.replaceChildren(
    h('header', { class: 'marquee' },
      h('a', { href: LOCAL ? '?local' : './', class: 'logo' }, h('span', { class: 'logo-the', text: 'The' }), 'Movie Game')),
    ...kids.filter(Boolean),
    h('footer', { class: 'credit' },
      'Movie data from TMDB. This product uses the TMDB API but is not endorsed or certified by TMDB.',
      LOCAL ? h('div', { class: 'test-badge', text: 'Test mode: games are saved in this browser only.' }) : null),
  );
}

function showSetupNeeded() {
  frame(h('section', { class: 'card' },
    h('h2', { text: 'Almost ready' }),
    h('p', { text: 'Add your movie database key and Firebase settings to config.js. README.md walks you through it step by step.' })));
}
function showError(msg) {
  frame(h('section', { class: 'card' }, h('h2', { text: 'Something went wrong' }), h('p', { text: msg })));
}

function rulesCard() {
  return h('details', { class: 'card rules' },
    h('summary', { text: 'How to play' }),
    h('ol', {},
      h('li', { text: 'The starting player names any movie.' }),
      h('li', { text: 'Type the full title or name and tap Check. Small typos are OK, but the app won’t suggest answers.' }),
      h('li', { text: 'After a movie, the next player names an actor or actress in it, or another movie that shares a key word with its title.' }),
      h('li', { text: 'After an actor or actress, the next player names another movie they were in.' }),
      h('li', { text: 'Plurals and other word forms match (Star = Stars, Kill = Killer, Man = Men). Numbers match too, written either way (2 = Two). Little words like “the”, “of”, “and” don’t count.' }),
      h('li', { text: 'Sequels, prequels and other movies from the same series don’t count as a key-word match.' }),
      h('li', { text: 'No movie or actor can be played twice in a game.' }),
      h('li', { text: `You get ${OPEN_MS / HOUR} hours from when you open the game on your turn, and at most ${TURN_MS / HOUR} hours after the other player’s move. Run out of time and you lose.` }),
      h('li', { text: 'If the app misses a fair word match, claim it. The other player accepts or rejects.' }),
    ));
}

function showHome() {
  document.title = 'The Movie Game';
  const nameIn = h('input', { type: 'text', maxlength: '30', placeholder: 'Your name', autocomplete: 'given-name' });
  const msg = h('p', { class: 'error' });
  const btn = h('button', { class: 'primary', text: 'Start a new game' });
  btn.addEventListener('click', async () => {
    const name = nameIn.value.trim();
    if (!name) { msg.textContent = 'Type your name first.'; nameIn.focus(); return; }
    btn.disabled = true; btn.textContent = 'Starting…';
    try {
      const id = await store.create(newGame({ A: { name }, B: null }, 'A'));
      setMe(id, 'A');
      rememberGame(id, `${name} vs …`);
      location.href = gameUrl(id);
    } catch (e) {
      msg.textContent = 'Couldn’t start a game: ' + e.message;
      btn.disabled = false; btn.textContent = 'Start a new game';
    }
  });
  const games = myGames();
  frame(
    h('section', { class: 'card hero' },
      h('p', { class: 'tagline', text: 'Name a movie. Link an actor. Find the shared word. Keep the chain going.' }),
      h('label', { class: 'field' }, 'Your name', nameIn), btn, msg),
    games.length ? h('section', { class: 'card' }, h('h2', { text: 'Your games' }),
      h('ul', { class: 'game-list' }, games.map((x) => h('li', {}, h('a', { href: gameUrl(x.id), text: x.text }))))) : null,
    rulesCard(),
  );
}

/* ---------------- the game screen ---------------- */

function showGame(id) {
  const S = { id, g: null, me: getMe(id), pick: null, mode: 'actor', results: [], claimEntry: null, busy: false };
  const el = {};

  // Parts that stay put while the game updates (so typing isn't interrupted).
  el.top = h('section', { class: 'card status-card' });
  el.join = h('section', { class: 'card' });
  el.current = h('section', { class: 'current' });
  el.claim = h('section', { class: 'card claim' });
  el.notice = h('p', { class: 'notice' });
  el.modeRow = h('div', { class: 'modes' });
  el.prompt = h('h3', { class: 'prompt' });
  el.search = h('input', { type: 'text', placeholder: 'Type the full name…', autocomplete: 'off', autocapitalize: 'words', spellcheck: 'false', enterkeyhint: 'go' });
  el.checkBtn = h('button', { class: 'secondary check-btn', type: 'button', text: 'Check' });
  el.searchRow = h('div', { class: 'search-row' }, el.search, el.checkBtn);
  el.results = h('ul', { class: 'results' });
  el.chosen = h('div', { class: 'chosen' });
  el.moveMsg = h('div', { class: 'move-msg' });
  el.move = h('section', { class: 'card move' }, el.prompt, el.notice, el.modeRow, el.searchRow, el.results, el.chosen, el.moveMsg);
  el.actions = h('section', { class: 'actions' });
  el.history = h('section', { class: 'card history' });
  frame(el.top, el.join, el.current, el.claim, el.move, el.actions, el.history, rulesCard());

  const save = async (fn) => {
    try { return await store.update(id, fn); }
    catch (e) { showMoveMsg(e.message, 'error'); return null; }
  };

  /* -- looking up what was typed (no suggestions while typing) -- */
  let lookSeq = 0;
  el.search.addEventListener('input', () => {
    S.pick = null; S.claimEntry = null; renderChosen(); showMoveMsg('');
    el.results.replaceChildren();
  });
  el.search.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); lookUp(); } });
  el.checkBtn.addEventListener('click', lookUp);
  async function lookUp() {
    const q = el.search.value.trim();
    S.pick = null; renderChosen(); showMoveMsg(''); el.results.replaceChildren();
    if (q.length < 1) { el.search.focus(); return; }
    const seq = ++lookSeq;
    el.checkBtn.disabled = true; el.checkBtn.textContent = 'Checking…';
    try {
      const list = await (S.mode === 'actor' ? findActors(q) : findMovies(q));
      if (seq !== lookSeq) return;
      if (!list.length) {
        showMoveMsg(S.mode === 'actor'
          ? `Couldn’t find anyone named “${q}”. Check the spelling and use their full name.`
          : `Couldn’t find a movie called “${q}”. Check the spelling and type the full title.`, 'error');
      } else if (list.length === 1) {
        choose(list[0]);
      } else {
        el.results.replaceChildren(h('li', { class: 'empty', text: S.mode === 'actor' ? 'More than one person has that name. Which one?' : 'More than one movie has that title. Which one?' }),
          ...list.map(resultItem));
      }
    } catch (e) { if (seq === lookSeq) showMoveMsg(e.message, 'error'); }
    finally { el.checkBtn.disabled = false; el.checkBtn.textContent = 'Check'; }
  }
  function poster(item, cls) {
    return item.img ? h('img', { class: cls, src: IMG + item.img, alt: '', loading: 'lazy' })
      : h('div', { class: cls + ' no-img', text: item.kind === 'actor' ? '🎭' : '🎬' });
  }
  function resultItem(item) {
    return h('li', {}, h('button', { class: 'result', type: 'button', onclick: () => choose(item) },
      poster(item, 'thumb'),
      h('span', { class: 'r-text' }, h('strong', { text: item.name }),
        h('small', { text: item.kind === 'movie' ? (item.year || 'Year unknown') : 'Actor / actress' }))));
  }
  function choose(item) {
    S.pick = item; S.claimEntry = null;
    el.results.replaceChildren();
    showMoveMsg('');
    renderChosen();
  }
  function renderChosen() {
    if (!S.pick) { el.chosen.replaceChildren(); return; }
    const playBtn = h('button', { class: 'primary', type: 'button', text: `Play ${S.pick.name}` });
    playBtn.addEventListener('click', () => play(playBtn));
    el.chosen.replaceChildren(h('div', { class: 'chosen-card' }, poster(S.pick, 'thumb'),
      h('span', { class: 'r-text' }, h('strong', { text: label(S.pick) }),
        h('small', { text: S.pick.kind === 'actor' ? 'Actor / actress' : 'Movie' }))), playBtn);
  }
  function showMoveMsg(text, kind = '') {
    el.moveMsg.className = 'move-msg ' + kind;
    el.moveMsg.replaceChildren(text ? h('p', { text }) : '');
  }

  async function play(btn) {
    if (S.busy || !S.pick) return;
    S.busy = true; btn.disabled = true; btn.textContent = 'Checking…';
    const g = S.g, len = g.chain.length;
    try {
      const res = await checkMove(g, S.me, S.pick);
      if (!res.ok) {
        showMoveMsg(res.msg, 'error');
        if (res.claimEntry) offerClaim(res.claimEntry);
        btn.disabled = false; btn.textContent = `Play ${S.pick.name}`;
        return;
      }
      const done = await save((cur, now) => {
        if (cur.status !== 'active' || cur.turn !== S.me || cur.chain.length !== len) throw new Error('The game changed. Take another look.');
        addEntry(cur, res.entry, now);
        return cur;
      });
      if (done) { el.search.value = ''; S.pick = null; renderChosen(); showMoveMsg(''); }
      else { btn.disabled = false; btn.textContent = `Play ${S.pick.name}`; }
    } catch (e) {
      showMoveMsg(e.message, 'error');
      btn.disabled = false; btn.textContent = `Play ${S.pick.name}`;
    } finally { S.busy = false; }
  }

  function offerClaim(entry) {
    const last = S.g.chain[S.g.chain.length - 1];
    const words = h('input', { type: 'text', maxlength: '60', placeholder: 'e.g. Mice / Mouse' });
    const send = h('button', { class: 'secondary', type: 'button', text: 'Send claim' });
    send.addEventListener('click', async () => {
      const text = words.value.trim();
      if (!text) { words.focus(); return; }
      send.disabled = true;
      const len = S.g.chain.length;
      const ok = await save((cur, now) => {
        if (cur.status !== 'active' || cur.turn !== S.me || cur.chain.length !== len) throw new Error('The game changed. Take another look.');
        cur.status = 'claim';
        cur.claim = { by: S.me, entry: { ...entry, words: [text] },
          remOverall: cur.overallDeadline ? cur.overallDeadline - now : null,
          remOpen: cur.openDeadline ? cur.openDeadline - now : null };
        return cur;
      });
      if (ok) { el.search.value = ''; S.pick = null; renderChosen(); showMoveMsg(''); }
      else send.disabled = false;
    });
    el.moveMsg.append(h('div', { class: 'claim-offer' },
      h('p', { text: `Think ${label(entry)} does match ${label(last)}? Say which words match and ${nameOf(S.g, other(S.me))} can accept or reject it.` }),
      words, send));
  }

  /* -- other actions -- */
  async function resolveClaim(accept) {
    await save((cur, now) => {
      if (cur.status !== 'claim' || !cur.claim || cur.claim.by === S.me) return null;
      const c = cur.claim;
      if (accept) {
        cur.turn = c.by;
        addEntry(cur, c.entry, now);
      } else {
        cur.status = 'active';
        cur.overallDeadline = c.remOverall != null ? now + c.remOverall : null;
        cur.openDeadline = c.remOpen != null ? now + c.remOpen : null;
        cur.claim = null;
        cur.notice = `${nameOf(cur, S.me)} rejected the claim that ${label(c.entry)} matches. ${nameOf(cur, c.by)}, try something else — your clock is running again.`;
      }
      return cur;
    });
  }
  async function withdrawClaim() {
    await save((cur, now) => {
      if (cur.status !== 'claim' || cur.claim?.by !== S.me) return null;
      const c = cur.claim;
      cur.status = 'active';
      cur.overallDeadline = c.remOverall != null ? now + c.remOverall : null;
      cur.openDeadline = c.remOpen != null ? now + c.remOpen : null;
      cur.claim = null;
      return cur;
    });
  }
  async function giveUp() {
    await save((cur) => {
      if (cur.status === 'over') return null;
      endGame(cur, other(S.me), `${nameOf(cur, S.me)} gave up.`);
      return cur;
    });
  }
  async function rematch(btn) {
    btn.disabled = true;
    const g = S.g;
    if (g.rematch) { goRematch(g.rematch); return; }
    try {
      const starter = g.winner ? other(g.winner) : other(g.starter);
      const fresh = newGame(structuredClone(g.players), starter, structuredClone(g.record));
      startClock(fresh, Date.now());
      const newId = await store.create(fresh);
      const linked = await save((cur) => {
        if (cur.rematch) return null;      // the other player beat us to it
        cur.rematch = newId; return cur;
      });
      goRematch(linked ? newId : (await new Promise((r) => setTimeout(() => r(S.g.rematch || newId), 800))));
    } catch (e) { showMoveMsg(e.message, 'error'); btn.disabled = false; }
  }
  function goRematch(newId) {
    if (S.me) setMe(newId, S.me);
    location.href = gameUrl(newId);
  }
  async function share() {
    const url = gameUrl(id);
    const text = S.g && S.g.turn !== S.me ? 'Your move in The Movie Game!' : 'Play The Movie Game with me!';
    try {
      if (navigator.share) { await navigator.share({ title: 'The Movie Game', text, url }); return; }
    } catch (e) { if (e.name === 'AbortError') return; }
    try { await navigator.clipboard.writeText(url); flash('Link copied. Paste it in a text to your friend.'); }
    catch { prompt('Copy this link and send it to your friend:', url); }
  }
  function flash(text) {
    const t = h('div', { class: 'toast', text });
    document.body.append(t);
    setTimeout(() => t.remove(), 2600);
  }

  /* -- join / who are you -- */
  function renderJoin() {
    const g = S.g;
    el.join.hidden = !!S.me;
    if (S.me) return;
    if (!g.players.B) {
      const nameIn = h('input', { type: 'text', maxlength: '30', placeholder: 'Your name', autocomplete: 'given-name' });
      const btn = h('button', { class: 'primary', type: 'button', text: 'Join the game' });
      btn.addEventListener('click', async () => {
        const name = nameIn.value.trim();
        if (!name) { nameIn.focus(); return; }
        btn.disabled = true;
        const ok = await save((cur, now) => {
          if (cur.players.B) throw new Error('Someone already joined this game.');
          cur.players.B = { name };
          if (cur.status === 'active' && cur.chain.length && !cur.overallDeadline) startClock(cur, now);
          return cur;
        });
        if (ok) { setMe(id, 'B'); S.me = 'B'; rememberGame(id, `${ok.players.A.name} vs ${name}`); render(); }
        else btn.disabled = false;
      });
      el.join.replaceChildren(h('h2', { text: `${g.players.A.name} invited you to play!` }),
        h('label', { class: 'field' }, 'Your name', nameIn), btn);
    } else {
      el.join.replaceChildren(h('h2', { text: 'Which player are you?' }),
        h('p', { class: 'muted', text: 'Pick your name to play from this device.' }),
        h('div', { class: 'row' }, ['A', 'B'].map((s) => h('button', { class: 'secondary', type: 'button', text: g.players[s].name,
          onclick: () => { setMe(id, s); S.me = s; rememberGame(id, `${g.players.A.name} vs ${g.players.B.name}`); render(); } }))));
    }
  }

  /* -- drawing everything -- */
  function render() {
    const g = S.g;
    if (!g) return;
    document.title = (S.me && g.status === 'active' && g.turn === S.me ? '🎬 Your move — ' : '') + 'The Movie Game';
    renderJoin();
    renderTop();
    renderCurrent();
    renderClaim();
    renderMove();
    renderActions();
    renderHistory();
  }

  function renderTop() {
    const g = S.g, me = S.me, now = Date.now();
    const a = g.players.A?.name || '…', b = g.players.B?.name || 'waiting for a friend';
    const vs = h('div', { class: 'vs' },
      h('span', { class: me === 'A' ? 'you' : '' }, a, me === 'A' ? ' (you)' : ''),
      h('span', { class: 'score', text: `${g.record.A || 0} – ${g.record.B || 0}` }),
      h('span', { class: me === 'B' ? 'you' : '' }, b, me === 'B' ? ' (you)' : ''));
    let line, sub = null, cls = '';
    const dl = deadline(g);
    if (g.status === 'over') {
      cls = 'over';
      line = me ? (g.winner === me ? '🏆 You win!' : `${nameOf(g, g.winner)} wins this round.`) : `🏆 ${nameOf(g, g.winner)} wins!`;
      sub = g.endReason;
    } else if (g.status === 'claim') {
      cls = 'wait';
      line = g.claim.by === me ? `Waiting for ${nameOf(g, other(me))} to answer your claim.` : (me ? `${nameOf(g, g.claim.by)} made a claim. Your call!` : 'A claim is waiting for an answer.');
      sub = 'Clocks are paused until it’s answered.';
    } else if (!bothJoined(g) && g.turn === 'B') {
      cls = 'wait';
      line = 'Waiting for your friend to join.';
      sub = 'Send them the link. Their clock starts when they join.';
    } else if (me && g.turn === me) {
      cls = 'mine';
      line = g.chain.length ? 'Your turn!' : 'Pick a starting movie!';
      if (dl) sub = `${dur(dl - now)} left to play.`;
    } else {
      cls = 'wait';
      const who = nameOf(g, g.turn);
      line = `${who}’s turn.`;
      if (dl && g.openDeadline) sub = `${who} has opened the game: ${dur(dl - now)} left.`;
      else if (dl) sub = `${who} has until ${when(g.overallDeadline)} to open the game, then ${OPEN_MS / HOUR} hours to answer.`;
    }
    el.top.className = 'card status-card ' + cls;
    el.top.replaceChildren(vs, h('p', { class: 'status-line', text: line }), sub ? h('p', { class: 'status-sub', 'data-live': '1', text: sub }) : '');
  }

  function renderCurrent() {
    const g = S.g, last = g.chain[g.chain.length - 1];
    el.current.hidden = !last;
    if (!last) return;
    el.current.replaceChildren(h('div', { class: 'now-playing' },
      poster(last, 'big'),
      h('div', {},
        h('p', { class: 'eyebrow', text: last.kind === 'actor' ? 'Current actor' : 'Current movie' }),
        h('h2', { text: last.name }),
        last.year ? h('p', { class: 'muted', text: last.year }) : '',
        h('p', { class: 'muted small', text: `Played by ${nameOf(g, last.by)}` }))));
  }

  function renderClaim() {
    const g = S.g, c = g.claim;
    el.claim.hidden = !(g.status === 'claim' && c);
    if (el.claim.hidden) return;
    const last = g.chain[g.chain.length - 1];
    const kids = [h('h3', { text: 'Claimed match' }),
      h('p', {}, h('strong', { text: label(c.entry) }), ' ↔ ', h('strong', { text: label(last) })),
      h('p', { class: 'quote', text: `Matching words: ${c.entry.words?.[0] || ''}` })];
    if (S.me && c.by !== S.me) {
      kids.push(h('div', { class: 'row' },
        h('button', { class: 'primary', type: 'button', text: 'Accept', onclick: () => resolveClaim(true) }),
        h('button', { class: 'secondary', type: 'button', text: 'Reject', onclick: () => resolveClaim(false) })));
    } else if (c.by === S.me) {
      kids.push(h('button', { class: 'link', type: 'button', text: 'Withdraw my claim', onclick: withdrawClaim }));
    }
    el.claim.replaceChildren(...kids);
  }

  function renderMove() {
    const g = S.g, last = g.chain[g.chain.length - 1];
    const myTurn = S.me && g.status === 'active' && g.turn === S.me;
    el.move.hidden = !myTurn;
    if (!myTurn) return;
    el.notice.textContent = g.notice || '';
    el.notice.hidden = !g.notice;
    let modes = [];
    if (!last) { S.mode = 'movie'; el.prompt.textContent = 'Name any movie to start the chain'; }
    else if (last.kind === 'actor') { S.mode = 'movie'; el.prompt.textContent = `Name another movie with ${last.name}`; }
    else {
      el.prompt.textContent = `Your move after ${last.name}`;
      modes = [['actor', 'An actor in it'], ['movie', 'A movie with a shared word']];
    }
    const key = (last ? last.kind + last.id : 'start') + S.mode;
    if (el.modeRow.dataset.key === key) return;   // nothing changed, don't disturb typing
    el.modeRow.dataset.key = key;
    el.modeRow.replaceChildren(...modes.map(([m, text]) => h('button', {
      type: 'button', class: 'mode' + (S.mode === m ? ' on' : ''), text,
      onclick: () => { if (S.mode !== m) { S.mode = m; el.modeRow.dataset.key = ''; renderMove(); el.search.dispatchEvent(new Event('input')); el.search.focus(); } },
    })));
    el.search.placeholder = S.mode === 'actor' ? 'Type their full name' : 'Type the full movie title';
  }

  function renderActions() {
    const g = S.g, kids = [];
    kids.push(h('button', { class: 'secondary', type: 'button', text: bothJoined(g) ? 'Share game link' : 'Invite a friend', onclick: share }));
    if (S.me && g.status !== 'over') {
      const gu = h('button', { class: 'link danger', type: 'button', text: 'Give up' });
      gu.addEventListener('click', () => {
        if (gu.dataset.armed) return giveUp();
        gu.dataset.armed = '1'; gu.textContent = 'Tap again to give up';
        setTimeout(() => { delete gu.dataset.armed; gu.textContent = 'Give up'; }, 4000);
      });
      kids.push(gu);
    }
    if (g.status === 'over' && S.me) {
      const rb = h('button', { class: 'primary', type: 'button', text: g.rematch ? 'Go to the rematch' : 'Rematch' });
      rb.addEventListener('click', () => rematch(rb));
      kids.unshift(rb);
    }
    el.actions.replaceChildren(...kids);
  }

  function renderHistory() {
    const g = S.g;
    el.history.hidden = !g.chain.length;
    if (!g.chain.length) return;
    const how = (e) => ({
      start: 'Starting movie', cast: 'In the cast', filmography: 'Also starring the actor above',
      keyword: `Shared word: ${(e.words || []).join(', ')}`, claim: `Claimed match: ${(e.words || []).join(', ')}`,
    }[e.how] || '');
    el.history.replaceChildren(h('h3', { text: `The chain so far (${g.chain.length})` }),
      h('ol', { class: 'chain', reversed: true }, [...g.chain].reverse().map((e) => h('li', { class: 'link-' + e.kind },
        h('span', { class: 'c-name', text: label(e) }),
        h('span', { class: 'c-meta', text: `${how(e)} · ${nameOf(g, e.by)}` })))));
  }

  /* -- clocks -- */
  // Starts the 2-hour clock when it's your turn and the game is open on screen.
  function markOpened() {
    const g = S.g;
    if (!g || !S.me || g.status !== 'active' || g.turn !== S.me || !g.overallDeadline || g.openDeadline) return;
    if (document.visibilityState !== 'visible') return;
    save((cur, now) => {
      if (cur.status !== 'active' || cur.turn !== S.me || !cur.overallDeadline || cur.openDeadline) return null;
      cur.openDeadline = Math.min(now + OPEN_MS, cur.overallDeadline);
      return cur;
    });
  }
  let ending = false;
  function checkTimeout() {
    const g = S.g;
    if (!g || g.status !== 'active' || ending) return;
    const dl = deadline(g);
    if (!dl || Date.now() < dl) return;
    ending = true;
    save((cur, now) => {
      const d = deadline(cur);
      if (cur.status !== 'active' || !d || now < d) return null;
      const loser = nameOf(cur, cur.turn);
      const reason = cur.openDeadline && cur.openDeadline <= cur.overallDeadline
        ? `${loser} ran out of time (${OPEN_MS / HOUR} hours after opening the game).`
        : `${loser} didn’t move within ${TURN_MS / HOUR} hours.`;
      endGame(cur, other(cur.turn), reason);
      return cur;
    }).finally(() => { ending = false; });
  }
  setInterval(() => { if (S.g) { checkTimeout(); renderTop(); } }, 1000);
  document.addEventListener('visibilitychange', markOpened);

  store.subscribe(id, (g) => {
    if (!g) { el.top.replaceChildren(h('h2', { text: 'Game not found' }), h('p', { text: 'Check the link, or start a new game.' })); return; }
    S.g = g;
    if (S.me && !g.players[S.me]) S.me = null;
    if (S.me) rememberGame(id, `${g.players.A?.name || '…'} vs ${g.players.B?.name || '…'}`);
    render();
    markOpened();
    checkTimeout();
  }, (e) => showError('Lost the connection to the game: ' + e.message));
}

main();
