// Refresh the README's self-contained chart from GitHub, using the existing gh login.
// Only daily aggregates are saved; account names and credentials never enter assets.
import {execFileSync} from 'node:child_process';
import {mkdir, readFile, writeFile} from 'node:fs/promises';
import {fileURLToPath} from 'node:url';

const repository = 'ShuaiMXu/happyhands';
const directory = fileURLToPath(new URL('../assets/readme/', import.meta.url));
const api = args => execFileSync('gh', ['api', ...args], {encoding: 'utf8', maxBuffer: 32 * 1024 * 1024});
const metadata = JSON.parse(api([`repos/${repository}`]));
const pages = JSON.parse(api([`repos/${repository}/stargazers/history?per_page=30`, '--paginate', '--slurp']));
const now = new Date();
const date = value => new Date(value).toISOString().slice(0, 10);
const lastDay = date(now);
// GitHub's calendar boundaries need not be UTC. A one-day margin accommodates
// offset/DST changes without accepting duplicate or skipped calendar weeks.
const daySeconds = 86400;
const minimumWeekSeconds = 6 * daySeconds;
const maximumWeekSeconds = 8 * daySeconds;
const created = new Date(metadata.created_at);
if (!Number.isFinite(created.getTime()) || !Array.isArray(pages) ||
    pages.some(page => !Array.isArray(page))) {
  throw new Error('Invalid GitHub star history; existing charts were retained.');
}
const rows = pages.flat();
const creationAgeSeconds = created.getTime() / 1000 - rows.at(-1)?.week;
if (!rows.length || now.getTime() / 1000 - rows[0]?.week > maximumWeekSeconds ||
    creationAgeSeconds < 0 || creationAgeSeconds > maximumWeekSeconds || rows.some((row, index) =>
  !Number.isSafeInteger(row?.week) || row.week < 0 || row.week * 1000 > now.getTime() ||
  (index > 0 && (rows[index - 1].week - row.week < minimumWeekSeconds ||
    rows[index - 1].week - row.week > maximumWeekSeconds)) ||
  !Array.isArray(row.days) || row.days.length !== 7 ||
  row.days.some(n => !Number.isSafeInteger(n) || n < 0) ||
  !Number.isSafeInteger(row.total) || row.days.reduce((sum, n) => sum + n, 0) !== row.total
)) {
  throw new Error('Incomplete or invalid GitHub star history; existing charts were retained.');
}
let total = 0;
const series = rows.toReversed().map(row => ({
  date: date(row.week * 1000),
  stars: total += row.total,
}));
const firstDay = series[0].date;
const snapshot = {
  repository, generatedAt: now.toISOString(), totalStars: total,
  method: 'GitHub star history totals by calendar week (including the open week). Not a live count.',
  series,
};
// Keep the first collection time when a same-day refresh finds identical data.
// Otherwise generatedAt alone would create a new commit on every manual rerun.
try {
  const {generatedAt, ...previous} = JSON.parse(await readFile(`${directory}/star-history.json`, 'utf8'));
  const {generatedAt: currentGeneratedAt, ...current} = snapshot;
  if (typeof generatedAt === 'string' && generatedAt.startsWith(`${lastDay}T`) &&
      Number.isFinite(Date.parse(generatedAt)) && JSON.stringify(previous) === JSON.stringify(current)) {
    snapshot.generatedAt = generatedAt;
  }
} catch (error) {
  if (error.code !== 'ENOENT' && !(error instanceof SyntaxError)) throw error;
}

function chart(dark) {
  const palette = dark
    ? {background: '#111111', text: '#f5f5f5', muted: '#a3a3a3', grid: '#343434', accent: '#f79b60'}
    : {background: '#ffffff', text: '#171717', muted: '#666666', grid: '#e5e5e5', accent: '#d65f16'};
  const left = 78, right = 1056, top = 142, bottom = 326;
  const maximum = Math.max(4, Math.ceil(total / 4 / 10) * 10 * 4);
  const x = index => left + index / Math.max(1, series.length - 1) * (right - left);
  const y = count => bottom - count / maximum * (bottom - top);
  const points = series.map((point, index) => `${x(index).toFixed(2)},${y(point.stars).toFixed(2)}`);
  const line = points.map((point, index) => `${index ? 'L' : 'M'}${point}`).join(' ');
  const ticks = [0, 1, 2, 3, 4].map(index => {
    const count = maximum * index / 4;
    return `<path d="M${left} ${y(count)}H${right}" stroke="${palette.grid}" stroke-width="0.7"/><text x="${left - 18}" y="${y(count) + 6}" text-anchor="end">${count}</text>`;
  }).join('');
  const dates = [...new Set([0, Math.floor((series.length - 1) / 2), series.length - 1])].map(index =>
    `<text x="${x(index)}" y="358" text-anchor="${index === 0 ? 'start' : index === series.length - 1 ? 'end' : 'middle'}">${series[index].date}</text>`).join('');
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1120 410" role="img" aria-labelledby="title description">
<title id="title">HappyHands GitHub star growth</title>
<desc id="description">${total} stars in GitHub star history, collected ${lastDay}. Cumulative calendar weeks starting ${firstDay}. The last week may be incomplete.</desc>
<rect width="1120" height="410" fill="${palette.background}"/>
<g font-family="-apple-system,BlinkMacSystemFont,Segoe UI,Arial,sans-serif" font-weight="400">
<text x="78" y="48" font-size="24" fill="${palette.text}">GitHub stars</text>
<text x="78" y="108" font-size="48" fill="${palette.text}">${total}</text>
<text x="186" y="104" font-size="21" fill="${palette.muted}">in GitHub star history</text>
<text x="1056" y="48" text-anchor="end" font-size="18" fill="${palette.muted}">Updated ${lastDay} UTC</text>
<g font-size="18" fill="${palette.muted}">${ticks}${dates}</g>
<path d="${line} L${right},${bottom} L${left},${bottom} Z" fill="${palette.accent}" fill-opacity="0.08"/>
<path d="${line}" fill="none" stroke="${palette.accent}" stroke-width="3" stroke-linejoin="round" stroke-linecap="round"/>
<circle cx="${x(series.length - 1)}" cy="${y(total)}" r="4.5" fill="${palette.accent}"/>
<text x="78" y="395" font-size="16" fill="${palette.muted}">Source: GitHub star history / week starting</text>
</g></svg>\n`;
}

await mkdir(directory, {recursive: true});
await writeFile(`${directory}/star-history.json`, JSON.stringify(snapshot, null, 2) + '\n');
await writeFile(`${directory}/star-history-light.svg`, chart(false));
await writeFile(`${directory}/star-history-dark.svg`, chart(true));
console.log(`Updated ${repository}: ${total} stars in GitHub star history (${lastDay} UTC).`);
