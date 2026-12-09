// Builds assets/activity.svg from my GitHub contribution calendar.
// Runs daily from .github/workflows/activity.yml. No dependencies: Node 20+.
//
// Data comes from the public contributions page, with the GraphQL API as a
// fallback. Either way the numbers are GitHub's
// own, so the card never shows anything that isn't on my real graph.

import { readFile, writeFile } from 'node:fs/promises';

const LOGIN = process.env.GH_LOGIN || 'pridhi20';
const OUT = process.env.OUT || 'assets/activity.svg';
const TOKEN = process.env.GITHUB_TOKEN;

async function fromGraphQL() {
  const query = `query($login: String!) {
    user(login: $login) { contributionsCollection { contributionCalendar {
      weeks { contributionDays { date contributionCount } }
    } } }
  }`;
  const res = await fetch('https://api.github.com/graphql', {
    method: 'POST',
    headers: { Authorization: `bearer ${TOKEN}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ query, variables: { login: LOGIN } }),
  });
  const json = await res.json();
  const weeks = json?.data?.user?.contributionsCollection?.contributionCalendar?.weeks;
  if (!weeks) throw new Error(`GraphQL: ${JSON.stringify(json.errors ?? json).slice(0, 200)}`);
  return weeks.flatMap((w) => w.contributionDays).map((d) => ({ date: d.date, count: d.contributionCount }));
}

async function fromPage() {
  const res = await fetch(`https://github.com/users/${LOGIN}/contributions`);
  if (!res.ok) throw new Error(`contributions page: ${res.status}`);
  const html = await res.text();
  const dateById = new Map();
  for (const m of html.matchAll(/data-date="(\d{4}-\d{2}-\d{2})"\s+id="([^"]+)"/g)) dateById.set(m[2], m[1]);
  const countById = new Map();
  for (const m of html.matchAll(/<tool-tip[^>]*\bfor="([^"]+)"[^>]*>([^<]*)<\/tool-tip>/g)) {
    const n = m[2].match(/^(\d+) contribution/);
    countById.set(m[1], n ? Number(n[1]) : 0);
  }
  if (!dateById.size) throw new Error('contributions page: no days found');
  return [...dateById].map(([id, date]) => ({ date, count: countById.get(id) ?? 0 }));
}

// The public page comes first: it is exactly what a visitor sees, private
// contributions included. The Action's own token may not see those, so the
// API is only a fallback for when the page can't be read.
async function loadDays() {
  try { return await fromPage(); } catch (e) {
    if (!TOKEN) throw e;
    console.warn(e.message, '— falling back to GraphQL');
    return fromGraphQL();
  }
}

function stats(days) {
  let longest = 0, run = 0;
  for (const d of days) { run = d.count ? run + 1 : 0; longest = Math.max(longest, run); }
  // Current streak: a quiet "today" doesn't break it until the day is over.
  let current = 0;
  for (let i = days.length - 1; i >= 0; i--) {
    if (days[i].count) current++;
    else if (i === days.length - 1) continue;
    else break;
  }
  const total = days.reduce((s, d) => s + d.count, 0);
  const active = days.filter((d) => d.count).length;
  return { total, active, longest, current };
}

const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;');
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const LEVELS = ['#161b22', '#2a2a5a', '#4338ca', '#6d6ff2', '#b4a5fd'];

function render(days) {
  days.sort((a, b) => a.date.localeCompare(b.date));
  // Pad the front so column 0 starts on a Sunday, like GitHub's grid.
  const firstDow = new Date(`${days[0].date}T00:00:00Z`).getUTCDay();
  const cells = [...Array(firstDow).fill(null), ...days];
  const weeks = [];
  for (let i = 0; i < cells.length; i += 7) weeks.push(cells.slice(i, i + 7));

  const max = Math.max(1, ...days.map((d) => d.count));
  const level = (c) => (c === 0 ? 0 : Math.min(4, Math.ceil((c / max) * 4)));
  const s = stats(days);

  const W = 1200, CELL = 15, GAP = 4, STEP = CELL + GAP;
  const gridX = 72, gridY = 118;
  const gridW = weeks.length * STEP;
  const offsetX = gridX + Math.max(0, (W - 48 - gridX - gridW) / 2);
  const lineTop = gridY + 7 * STEP + 34, lineH = 70;
  const H = lineTop + lineH + 44;

  let rects = '', monthLabels = '', lastMonth = -1;
  weeks.forEach((week, wi) => {
    const x = offsetX + wi * STEP;
    const firstReal = week.find(Boolean);
    if (firstReal) {
      const m = Number(firstReal.date.slice(5, 7)) - 1;
      if (m !== lastMonth && wi < weeks.length - 2) {
        monthLabels += `<text x="${x}" y="${gridY - 10}" class="lbl">${MONTHS[m]}</text>`;
        lastMonth = m;
      }
    }
    week.forEach((d, di) => {
      if (!d) return;
      const isToday = d === days[days.length - 1];
      const cls = isToday ? 'c today' : 'c';
      rects += `<rect class="${cls}" style="animation-delay:${(wi * 0.022).toFixed(3)}s" x="${x}" y="${gridY + di * STEP}" width="${CELL}" height="${CELL}" rx="3" fill="${LEVELS[level(d.count)]}"><title>${d.count} on ${d.date}</title></rect>`;
    });
  });

  // Weekly totals as a smooth line under the grid.
  const totals = weeks.map((w) => w.reduce((t, d) => t + (d ? d.count : 0), 0));
  const tmax = Math.max(1, ...totals);
  const pts = totals.map((t, i) => [offsetX + i * STEP + CELL / 2, lineTop + lineH - (t / tmax) * lineH]);
  let path = `M${pts[0][0].toFixed(1)},${pts[0][1].toFixed(1)}`;
  for (let i = 1; i < pts.length; i++) {
    const [x0, y0] = pts[i - 1], [x1, y1] = pts[i], cx = (x0 + x1) / 2;
    path += ` C${cx.toFixed(1)},${y0.toFixed(1)} ${cx.toFixed(1)},${y1.toFixed(1)} ${x1.toFixed(1)},${y1.toFixed(1)}`;
  }
  const area = `${path} L${pts.at(-1)[0].toFixed(1)},${lineTop + lineH} L${pts[0][0].toFixed(1)},${lineTop + lineH} Z`;
  const peak = totals.indexOf(tmax);

  const stat = (x, value, label) =>
    `<text x="${x}" y="58" class="num" text-anchor="end">${esc(value)}</text><text x="${x}" y="78" class="lbl" text-anchor="end">${esc(label)}</text>`;

  const updated = new Date().toISOString().slice(0, 10);

  return `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" role="img" aria-labelledby="t d">
<title id="t">Pridhi's GitHub contributions over the last year</title>
<desc id="d">${s.total} contributions on ${s.active} days. Longest streak ${s.longest} days, current streak ${s.current} days.</desc>
<style>
  .sans{font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Helvetica,Arial,sans-serif}
  .mono,.lbl{font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace}
  .lbl{font-size:11px;fill:#7d8590}
  .num{font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Helvetica,Arial,sans-serif;font-size:24px;font-weight:700;fill:#e6edf3}
  .c{opacity:0;animation:in .45s ease-out forwards}
  .today{stroke:#c4b5fd;stroke-width:1.5;animation:in .45s ease-out forwards,pulse 2.4s ease-in-out 2.2s infinite}
  .line{fill:none;stroke:url(#lg);stroke-width:2;stroke-dasharray:3000;stroke-dashoffset:3000;animation:draw 2.2s ease-out .6s forwards}
  .area{opacity:0;animation:fade 1s ease-out 1.8s forwards}
  .peak{opacity:0;animation:fade .5s ease-out 2.6s forwards}
  @keyframes in{from{opacity:0;transform:translateY(3px)}to{opacity:1;transform:none}}
  @keyframes draw{to{stroke-dashoffset:0}}
  @keyframes fade{to{opacity:1}}
  @keyframes pulse{0%,100%{stroke-opacity:1}50%{stroke-opacity:.15}}
  @media (prefers-reduced-motion:reduce){.c,.today,.line,.area,.peak{animation:none;opacity:1;stroke-dashoffset:0}}
</style>
<defs><linearGradient id="g" x1="0" x2="0" y1="0" y2="1"><stop offset="0" stop-color="#818cf8" stop-opacity=".30"/><stop offset="1" stop-color="#818cf8" stop-opacity="0"/></linearGradient><linearGradient id="lg" x1="0" x2="1"><stop offset="0" stop-color="#818cf8"/><stop offset="1" stop-color="#c084fc"/></linearGradient><linearGradient id="bar" x1="0" x2="0" y1="0" y2="1"><stop offset="0" stop-color="#818cf8"/><stop offset="1" stop-color="#c084fc"/></linearGradient></defs>
<rect width="${W}" height="${H}" rx="14" fill="#0d1117"/>
<rect x=".5" y=".5" width="${W - 1}" height="${H - 1}" rx="14" fill="none" stroke="#30363d"/>
<rect x="40" y="34" width="4" height="46" rx="2" fill="url(#bar)"/>
<text x="60" y="54" class="sans" font-size="20" font-weight="600" fill="#e6edf3">Contribution activity</text>
<text x="60" y="76" class="mono" font-size="12" fill="#7d8590">last 12 months · updated ${updated}</text>
${stat(690, s.total, 'contributions')}${stat(840, s.active, 'active days')}${stat(1000, `${s.longest}d`, 'longest streak')}${stat(1152, `${s.current}d`, 'current streak')}
${monthLabels}
<text x="${offsetX - 12}" y="${gridY + 1 * STEP + 11}" class="lbl" text-anchor="end">Mon</text>
<text x="${offsetX - 12}" y="${gridY + 3 * STEP + 11}" class="lbl" text-anchor="end">Wed</text>
<text x="${offsetX - 12}" y="${gridY + 5 * STEP + 11}" class="lbl" text-anchor="end">Fri</text>
${rects}
<text x="${offsetX - 12}" y="${lineTop + 10}" class="lbl" text-anchor="end">weekly</text>
<line x1="${offsetX}" x2="${offsetX + gridW - GAP}" y1="${lineTop + lineH}" y2="${lineTop + lineH}" stroke="#21262d"/>
<path class="area" d="${area}" fill="url(#g)"/>
<path class="line" d="${path}"/>
<g class="peak"><circle cx="${pts[peak][0].toFixed(1)}" cy="${pts[peak][1].toFixed(1)}" r="4" fill="#c4b5fd"/><text x="${pts[peak][0].toFixed(1)}" y="${(pts[peak][1] - 10).toFixed(1)}" class="lbl" text-anchor="middle">${tmax} in a week</text></g>
<g transform="translate(${offsetX + gridW - GAP - 5 * (CELL - 3 + 3) - 64} ${H - 24})">
<text x="0" y="10" class="lbl">less</text>
${LEVELS.map((c, i) => `<rect x="${32 + i * 15}" y="0" width="12" height="12" rx="2" fill="${c}"/>`).join('')}
<text x="${32 + 5 * 15 + 4}" y="10" class="lbl">more</text>
</g>
</svg>
`;
}

const days = await loadDays();
await writeFile(OUT, render(days));
console.log(`wrote ${OUT}: ${days.length} days`);

// GitHub and browsers cache README images for a few minutes, so a fixed URL can
// show yesterday's graph. Stamp the README's link with a new version each run.
const README = process.env.README || 'README.md';
const stamp = new Date().toISOString().replace(/\D/g, '').slice(0, 12);
const readme = await readFile(README, 'utf8');
const next = readme.replace(/assets\/activity\.svg(\?v=\d+)?/g, `assets/activity.svg?v=${stamp}`);
if (next !== readme) await writeFile(README, next);
