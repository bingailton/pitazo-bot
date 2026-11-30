// Pitazo bot: avisa por Telegram de goles, penales, tarjetas y VAR. Requiere Node 18+.
const fs = require('fs');
const { API_KEY, TG_TOKEN, CHAT_ID, INTERVAL = '60', FILTER = '' } = process.env;
if (!API_KEY || !TG_TOKEN) { console.error('Faltan las variables API_KEY y TG_TOKEN'); process.exit(1); }

const sleep = ms => new Promise(r => setTimeout(r, ms));
const filt = FILTER.split(',').map(s => s.trim().toLowerCase()).filter(Boolean);
const FILE = 'subs.json';
let subs = [];
try { subs = JSON.parse(fs.readFileSync(FILE, 'utf8')); } catch {}
if (CHAT_ID && !subs.includes(+CHAT_ID)) subs.push(+CHAT_ID);
const save = () => { try { fs.writeFileSync(FILE, JSON.stringify(subs)); } catch {} };

const tg = (method, body) =>
  fetch(`https://api.telegram.org/bot${TG_TOKEN}/${method}`, {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body),
  }).then(r => r.json()).catch(() => ({}));
const send = (id, text) => tg('sendMessage', { chat_id: id, text });
const broadcast = text => Promise.all(subs.map(id => send(id, text)));

// ---- Comandos de Telegram: /start para recibir alertas, /stop para dejar de recibirlas ----
async function listen() {
  let offset = 0;
  for (;;) {
    const r = await tg('getUpdates', { offset, timeout: 25 });
    if (!r.ok) { await sleep(5000); continue; }
    for (const u of r.result) {
      offset = u.update_id + 1;
      const m = u.message;
      if (!m || !m.text) continue;
      const id = m.chat.id, t = m.text.trim().toLowerCase();
      if (t.startsWith('/start')) {
        if (!subs.includes(id)) { subs.push(id); save(); }
        send(id, '⚽ Listo. Te avisaré de goles, penales, tarjetas y VAR de los partidos en vivo.\n/stop para dejar de recibir alertas.');
      } else if (t.startsWith('/stop')) {
        subs = subs.filter(x => x !== id); save();
        send(id, 'Alertas desactivadas. Escribe /start para volver a activarlas.');
      }
    }
  }
}

// ---- Vigilancia de partidos ----
function info(e) {
  const d = e.detail || '', t = e.type;
  if (t === 'Goal') {
    if (d === 'Missed Penalty') return ['❌', 'Penal fallado'];
    if (d === 'Own Goal') return ['⚽', 'Autogol'];
    if (d === 'Penalty') return ['⚽', 'Gol de penal'];
    return ['⚽', '¡Gol!'];
  }
  if (t === 'Card') return d.includes('Red') ? ['🟥', 'Tarjeta roja'] : ['🟨', 'Tarjeta amarilla'];
  if (t === 'Var') return ['📺', 'VAR: ' + d];
  return null;
}

const seen = new Set();
let first = true;

async function poll() {
  try {
    const r = await fetch('https://v3.football.api-sports.io/fixtures?live=all', { headers: { 'x-apisports-key': API_KEY } });
    const j = await r.json();
    if (j.errors && Object.keys(j.errors).length) throw new Error(Object.values(j.errors).join(' '));
    for (const f of j.response) {
      const home = f.teams.home.name, away = f.teams.away.name;
      const txt = (home + away + f.league.name + f.league.country).toLowerCase();
      const wanted = !filt.length || filt.some(w => txt.includes(w));
      const score = `${home} ${f.goals.home ?? 0}-${f.goals.away ?? 0} ${away}`;
      for (const e of f.events || []) {
        const i = info(e);
        if (!i) continue;
        const key = [f.fixture.id, e.time.elapsed, e.type, e.detail, e.player.name].join('|');
        if (seen.has(key)) continue;
        seen.add(key);
        if (!first && wanted) broadcast(`${i[0]} ${i[1]} · ${e.player.name || e.team.name} ${e.time.elapsed}'\n${score}\n${f.league.country} · ${f.league.name}`);
      }
      const ftKey = f.fixture.id + '|FT';
      if (f.fixture.status.short === 'FT' && !seen.has(ftKey)) {
        seen.add(ftKey);
        if (!first && wanted) broadcast(`🏁 Final\n${score}\n${f.league.country} · ${f.league.name}`);
      }
    }
    first = false;
  } catch (e) {
    console.error(new Date().toISOString(), e.message);
  }
  setTimeout(poll, Math.max(10, +INTERVAL) * 1000);
}

console.log('Pitazo bot en marcha. Revisando cada', INTERVAL, 's');
listen();
poll();
