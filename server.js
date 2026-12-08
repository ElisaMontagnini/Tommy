'use strict';
// Chi vuol essere laureato? - server (solo moduli integrati di Node.js, nessuna dipendenza)
const http = require('http'), fs = require('fs'), path = require('path'), crypto = require('crypto');
const PORT = +process.env.PORT || 3000;
let PASS = process.env.HOST_PASSWORD;
if (!PASS) { PASS = crypto.randomBytes(4).toString('hex'); console.log('Password conduttore generata:', PASS); }
const CFG_FILE = path.join(__dirname, 'config.json');
const mk = (q, o, a, p, s) => ({ q, o, a, p, s: !!s, l: ['A', 'B', 'C', 'D'] });
const DEF = { life: { f: true, a: true, p: true }, sec: 30, rev: true, qs: [
  mk('Qual è il fiume più lungo d’Italia?', ['Po', 'Tevere', 'Adige', 'Arno'], 0, '€ 100'),
  mk('Chi dipinse la Gioconda?', ['Michelangelo', 'Leonardo da Vinci', 'Raffaello', 'Caravaggio'], 1, '€ 200'),
  mk('Quanti sono i pianeti del Sistema Solare?', ['7', '8', '9', '10'], 1, '€ 300'),
  mk('Qual è la capitale dell’Australia?', ['Sydney', 'Melbourne', 'Canberra', 'Perth'], 2, '€ 500'),
  mk('Chi scrisse la Divina Commedia?', ['Petrarca', 'Boccaccio', 'Dante Alighieri', 'Ariosto'], 2, '€ 1.000', 1),
  mk('Qual è il simbolo chimico dell’oro?', ['Ag', 'Au', 'Or', 'Fe'], 1, '€ 2.000'),
  mk('In che anno l’uomo è sbarcato sulla Luna?', ['1961', '1965', '1969', '1972'], 2, '€ 4.000'),
  mk('Qual è l’oceano più grande del mondo?', ['Atlantico', 'Indiano', 'Artico', 'Pacifico'], 3, '€ 8.000'),
  mk('Chi è l’autore de “I Promessi Sposi”?', ['Manzoni', 'Leopardi', 'Verga', 'Foscolo'], 0, '€ 16.000'),
  mk('Quanti lati ha un esagono?', ['5', '6', '7', '8'], 1, '€ 32.000')] };
 
function norm(c) { // valida e normalizza; lancia errore se non valido
  if (!c || !Array.isArray(c.qs) || !c.qs.length || c.qs.length > 100) throw new Error('Servono da 1 a 100 domande');
  const str = (x, n) => String(x == null ? '' : x).slice(0, n);
  const qs = c.qs.map((x, i) => {
    if (!x || !Array.isArray(x.o) || x.o.length !== 4) throw new Error('Domanda ' + (i + 1) + ': servono 4 opzioni');
    const a = x.a | 0; if (a < 0 || a > 3) throw new Error('Domanda ' + (i + 1) + ': "a" (risposta corretta) deve essere 0-3');
    const l = Array.isArray(x.l) && x.l.length === 4 ? x.l : ['A', 'B', 'C', 'D'];
    if (!str(x.q, 300).trim() || x.o.some(o => !str(o, 150).trim())) throw new Error('Domanda ' + (i + 1) + ': testi vuoti');
    return { q: str(x.q, 300), o: x.o.map(o => str(o, 150)), a, p: str(x.p, 40), s: !!x.s, l: l.map((z, j) => str(z, 3).trim() || 'ABCD'[j]) };
  });
  const life = Object.assign({ f: true, a: true, p: true }, c.life || {});
  return { qs, life: { f: !!life.f, a: !!life.a, p: !!life.p }, sec: Math.min(300, Math.max(5, +c.sec || 30)), rev: c.rev !== false };
}
let CFG; try { CFG = norm(JSON.parse(fs.readFileSync(CFG_FILE, 'utf8'))); } catch (e) { CFG = norm(DEF); }
 
let gen = 0;
const S0 = () => ({ gen: ++gen, qi: 0, sel: null, v: null, used: { f: false, a: false, p: false }, hide: [], poll: null, pr: 0, res: null, ph: null, hist: {}, shown: [] });
let ST = S0();
const P = new Map(), votes = new Map(), hostToks = new Set(), clients = new Set();
// Salvataggio su file: la partita e i partecipanti sopravvivono a un riavvio (cartella: DATA_DIR oppure questa)
const STATE_FILE = path.join(process.env.DATA_DIR || __dirname, 'state.json');
try {
  const d = JSON.parse(fs.readFileSync(STATE_FILE, 'utf8'));
  if (d.ST && Number.isInteger(d.ST.qi) && d.ST.qi >= 0 && d.ST.qi < CFG.qs.length) { ST = Object.assign(S0(), d.ST); gen = Math.max(gen, ST.gen || 0); }
  (d.P || []).forEach(([id, p]) => P.set(id, p));
} catch (e) { /* primo avvio */ }
let saveT = null;
const persist = () => { clearTimeout(saveT); saveT = setTimeout(() => { try { fs.writeFileSync(STATE_FILE, JSON.stringify({ ST, P: [...P] })); } catch (e) {} }, 500); };
 
function tally() {
  const c = [0, 0, 0, 0]; let n = 0;
  votes.forEach((v, id) => { const p = P.get(id); if (p && p.st === 'aud' && v.r === ST.pr && !ST.hide.includes(v.o)) { c[v.o]++; n++; } });
  return { c, n };
}
function who(tok) {
  if (hostToks.has(tok)) return { host: true };
  for (const [id, p] of P) if (p.tok === tok) return { id };
  return null;
}
function view(c) {
  const o = { now: Date.now(), N: CFG.qs.length, rev: CFG.rev, life: CFG.life, sec: CFG.sec, prizes: CFG.qs.map(q => q.p), safe: CFG.qs.map(q => q.s) };
  if (c.host) { o.role = 'host'; o.cfg = CFG; o.nv = tally().n; o.ppl = [...P].map(([id, p]) => ({ id, name: p.name, st: p.st, t: p.t })); }
  else { const p = P.get(c.id); o.status = p ? p.st : 'none'; o.name = p ? p.name : ''; o.role = p && (p.st === 'aud' || p.st === 'player') ? p.st : null; if (o.role === 'aud') o.my = votes.get(c.id) || null; }
  if (o.role) {
    const { hist, ...s } = ST; o.s = s; const q = CFG.qs[ST.qi];
    o.cq = { q: q.q, o: q.o, l: q.l, p: q.p }; if (c.host || ST.v !== null) o.cq.a = q.a;
  }
  return o;
}
function push() { persist(); for (const c of clients) c.res.write('data: ' + JSON.stringify(view(c)) + '\n\n'); }
 
function hostAct(act, b) {
  const N = CFG.qs.length, q = CFG.qs[ST.qi];
  switch (act) {
    case 'verdict': if (ST.sel !== null && ST.v === null) ST.v = b.v === 'ok' ? 'ok' : 'ko'; break;
    case 'clearsel': ST.sel = null; ST.v = null; break;
    case 'reveal': if (CFG.rev) { const nx = [0, 1, 2, 3].find(j => !ST.shown.includes(j) && !ST.hide.includes(j)); const i = b.i != null ? b.i | 0 : nx; if (i >= 0 && i < 4 && !ST.shown.includes(i)) ST.shown.push(i); } break;
    case 'go': { const n = b.n | 0; if (n < 0 || n >= N) break;
      ST.hist[ST.qi] = { sel: ST.sel, v: ST.v, hide: ST.hide, res: ST.res, shown: ST.shown };
      const t = ST.hist[n] || {};
      Object.assign(ST, { qi: n, sel: t.sel == null ? null : t.sel, v: t.v == null ? null : t.v, hide: t.hide || [], res: t.res || null, poll: t.res ? 'closed' : null, ph: null, shown: t.shown || [] }); break; }
    case 'life': if (ST.used[b.k] || !CFG.life[b.k] || ST.v !== null) break; ST.used[b.k] = true;
      if (b.k === 'f') { ST.hide = [0, 1, 2, 3].filter(i => i !== q.a).sort(() => Math.random() - .5).slice(0, 2); if (ST.hide.includes(ST.sel)) ST.sel = null; }
      else if (b.k === 'a') { ST.poll = 'open'; ST.pr = Date.now(); ST.res = null; votes.clear(); }
      else if (b.k === 'p') ST.ph = { t0: Date.now(), dur: CFG.sec };
      break;
    case 'closepoll': { const { c, n } = tally(); ST.poll = 'closed'; ST.res = n ? c.map(x => Math.round(x * 100 / n)) : null; break; }
    case 'simpoll': { const alive = [0, 1, 2, 3].filter(i => !ST.hide.includes(i)), oth = alive.filter(i => i !== q.a), r = [0, 0, 0, 0]; let rest = 100;
      if (oth.length) { r[q.a] = 40 + Math.floor(Math.random() * 31); rest = 100 - r[q.a]; oth.forEach((i, k) => { if (k === oth.length - 1) r[i] = rest; else { const v = Math.floor(Math.random() * (rest + 1) * .7); r[i] = v; rest -= v; } }); } else r[q.a] = 100;
      ST.poll = 'closed'; ST.res = r; break; }
    case 'endphone': ST.ph = null; break;
    case 'restart': ST = S0(); break;
    case 'newgame': ST = S0(); votes.clear(); P.forEach(p => { p.st = 'pending'; }); break;
    case 'role': { const p = P.get(b.id); if (!p || !['aud', 'player', 'no'].includes(b.r)) break;
      if (b.r === 'player') P.forEach(x => { if (x.st === 'player') x.st = 'aud'; }); p.st = b.r; break; }
    case 'config': CFG = norm(b.cfg); fs.writeFileSync(CFG_FILE, JSON.stringify(CFG, null, 1)); ST = S0(); break;
    default: throw new Error('azione sconosciuta');
  }
}
 
const send = (res, code, obj) => { res.writeHead(code, { 'content-type': 'application/json' }); res.end(JSON.stringify(obj)); };
const INDEX = path.join(__dirname, 'public', 'index.html');
http.createServer((req, res) => {
  const u = new URL(req.url, 'http://x');
  if (req.method === 'GET' && u.pathname === '/') { res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }); return fs.createReadStream(INDEX).pipe(res); }
  if (req.method === 'GET' && u.pathname === '/events') {
    res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-cache', connection: 'keep-alive', 'x-accel-buffering': 'no' });
    const c = who(u.searchParams.get('tok')); if (!c) { res.write('data: {"bad":1}\n\n'); return res.end(); }
    Object.assign(c, { res }); clients.add(c); res.write('data: ' + JSON.stringify(view(c)) + '\n\n');
    const hb = setInterval(() => res.write(': hb\n\n'), 20000);
    req.on('close', () => { clearInterval(hb); clients.delete(c); }); return;
  }
  if (req.method === 'POST' && u.pathname.startsWith('/api/')) {
    let body = ''; req.on('data', d => { body += d; if (body.length > 200000) req.destroy(); });
    req.on('end', () => {
      let b = {}; try { b = JSON.parse(body || '{}'); } catch (e) { return send(res, 400, { error: 'JSON non valido' }); }
      const act = u.pathname.slice(5), c = who(req.headers['x-token']);
      try {
        if (act === 'login') { if (b.pass === PASS) { const t = crypto.randomBytes(16).toString('hex'); hostToks.add(t); return send(res, 200, { tok: t }); } return setTimeout(() => send(res, 401, { error: 'Password errata' }), 700); }
        if (act === 'join') { const name = String(b.name || '').trim().slice(0, 30); if (!name || P.size >= 500) return send(res, 400, { error: 'Nome non valido' });
          const id = crypto.randomBytes(6).toString('hex'), tok = crypto.randomBytes(16).toString('hex'); P.set(id, { name, st: 'pending', tok, t: Date.now() }); push(); return send(res, 200, { tok }); }
        if (!c) return send(res, 401, { error: 'Non autorizzato' });
        if (act.startsWith('h/')) { if (!c.host) return send(res, 403, { error: 'Solo il conduttore' }); hostAct(act.slice(2), b); push(); return send(res, 200, { ok: 1 }); }
        const p = P.get(c.id); if (!p) return send(res, 403, {}); const o = b.o | 0, q = CFG.qs[ST.qi];
        if (act === 'pick' && p.st === 'player' && ST.v === null && o >= 0 && o < 4 && !ST.hide.includes(o) && (!CFG.rev || ST.shown.includes(o))) { ST.sel = o; push(); }
        else if (act === 'vote' && p.st === 'aud' && ST.poll === 'open' && o >= 0 && o < 4 && !ST.hide.includes(o)) { votes.set(c.id, { r: ST.pr, o }); push(); }
        return send(res, 200, { ok: 1 });
      } catch (e) { return send(res, 400, { error: e.message }); }
    }); return;
  }
  res.writeHead(404); res.end('Non trovato');
}).listen(PORT, '0.0.0.0', () => {
  console.log('\nGioco avviato. Password conduttore: ' + PASS);
  console.log('Su questo computer:  http://localhost:' + PORT + '/#conduttore');
  const nets = require('os').networkInterfaces();
  for (const k in nets) for (const n of nets[k]) if (n.family === 'IPv4' && !n.internal)
    console.log('Dagli altri dispositivi nella stessa rete Wi-Fi:  http://' + n.address + ':' + PORT + '/');
});