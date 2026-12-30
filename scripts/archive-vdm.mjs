import fs from 'node:fs/promises';

const input = 'data/vdm/latest.json';
const output = 'data/vdm/history.json';
const latest = JSON.parse(await fs.readFile(input, 'utf8'));

if (!latest.validation?.endpoints_http_200 || !latest.metricas?.serie?.rotulos) {
  throw new Error('Snapshot VDM não passou pela validação ou não contém série diária.');
}

let history = { days: [], snapshots: [] };
try {
  history = JSON.parse(await fs.readFile(output, 'utf8'));
} catch (error) {
  if (error.code !== 'ENOENT') throw error;
}

const byDay = new Map((history.days || []).map(day => [day.date, day]));
const series = latest.metricas.serie;
for (let i = 0; i < series.rotulos.length; i++) {
  const date = series.rotulos[i];
  const entry = Number(series.entrada?.[i] ?? 0);
  const exit = Number(series.saida?.[i] ?? 0);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !Number.isFinite(entry) || !Number.isFinite(exit)) continue;
  const previous = byDay.get(date);
  if (!previous || latest.captured_at_utc >= previous.updated_at) {
    byDay.set(date, {
      date,
      entry,
      exit,
      total: entry + exit,
      updated_at: latest.captured_at_utc,
      reference_date: latest.reference_date
    });
  }
}

const days = [...byDay.values()].sort((a, b) => a.date.localeCompare(b.date)).slice(-366);

// Preserve the official rolling window independently of seven-day totals.
// The provider gives a label and read time, not a verified timezone or
// fixed calendar-hour bucket. Do not infer missing counts or unique vehicles.
const numeric = value => typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : null;
const agora = latest.agora || {};
const sourceLabel = typeof agora.janela === 'string' ? agora.janela : null;
const sourceClock = typeof agora.agora === 'string' ? agora.agora : null;
const sourceWindowPoints = Array.isArray(agora.locais) ? agora.locais.map(point => ({
  local: point.local ?? null,
  via: point.via ?? null,
  entry: numeric(point.entrada),
  exit: numeric(point.saida),
  entry_speed_kmh: numeric(point.transito?.entrada?.velocidade),
  exit_speed_kmh: numeric(point.transito?.saida?.velocidade),
  entry_route_label: point.transito?.entrada?.trecho ?? null,
  exit_route_label: point.transito?.saida?.trecho ?? null,
  entry_route_url: point.transito?.entrada?.mapa ?? null,
  exit_route_url: point.transito?.saida?.mapa ?? null
})) : [];
const sourceWindow = {
  source: '/api/agora',
  reference_date: latest.reference_date ?? null,
  label: sourceLabel,
  source_clock: sourceClock,
  waze_read_clock: agora.waze_lido ?? null,
  minutes: numeric(agora.regiao?.minutos),
  raw_sha256: latest.sha256?.now ?? null,
  // A stable key for de-duplicating repeat reads of the same labeled window.
  key: latest.reference_date && sourceLabel && sourceClock
    ? JSON.stringify([latest.reference_date, sourceLabel, sourceClock]) : null,
  timezone_verified: false,
  comparable_to_metricas_ultima_hora: false,
  points: sourceWindowPoints
};

const snapshot = {
  captured_at_utc: latest.captured_at_utc,
  reference_date: latest.reference_date,
  totals_7d: {
    entry: latest.metricas.entrada,
    exit: latest.metricas.saida,
    total: latest.metricas.total
  },
  points: (latest.metricas.locais || []).map(point => ({
    local: point.local,
    via: point.via,
    entry: point.entrada,
    exit: point.saida,
    total: point.total,
    entry_speed_kmh: point.transito?.entrada?.vel_media ?? null,
    exit_speed_kmh: point.transito?.saida?.vel_media ?? null,
    entry_status: point.transito?.entrada?.situacao ?? null,
    exit_status: point.transito?.saida?.situacao ?? null
  })),
  source_window: sourceWindow,
  current_window: {
    start: latest.agora?.janela ?? null,
    entry: latest.agora?.regiao?.entrada ?? null,
    exit: latest.agora?.regiao?.saida ?? null,
    total: latest.agora?.regiao?.total ?? null
  }
};

const snapshots = (history.snapshots || []).filter(item => item.captured_at_utc !== snapshot.captured_at_utc);
snapshots.push(snapshot);
snapshots.sort((a, b) => a.captured_at_utc.localeCompare(b.captured_at_utc));

const result = {
  source: latest.source,
  generated_at_utc: new Date().toISOString(),
  retention: { daily_days: 366, hourly_snapshots: 720 },
  days,
  snapshots: snapshots.slice(-720)
};
await fs.writeFile(output, JSON.stringify(result, null, 2) + '\n');
console.log(JSON.stringify({
  daily_records: result.days.length,
  hourly_snapshots: result.snapshots.length,
  first_day: result.days[0]?.date ?? null,
  last_day: result.days.at(-1)?.date ?? null,
  last_snapshot: result.snapshots.at(-1)?.captured_at_utc ?? null
}, null, 2));
