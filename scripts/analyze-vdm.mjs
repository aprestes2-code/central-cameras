import fs from 'node:fs/promises';

const latest = JSON.parse(await fs.readFile('data/vdm/latest.json', 'utf8'));
const history = JSON.parse(await fs.readFile('data/vdm/history.json', 'utf8'));
if (!latest.validation?.endpoints_http_200 || !latest.metricas) {
  throw new Error('Snapshot VDM sem validação completa.');
}
const metrics = latest.metricas;
const series = metrics.serie || {};
const today = latest.reference_date;
const daily = (history.days || []).map(day => ({
  ...day,
  complete: day.date < today
}));
const completeDays = daily.filter(day => day.complete);
const peakDay = completeDays.reduce((best, day) => !best || day.total > best.total ? day : best, null);
const hourly = (metrics.perfil_hora?.entrada || []).map((entry, hour) => ({
  hour,
  entry: Number(entry || 0),
  exit: Number(metrics.perfil_hora?.saida?.[hour] || 0),
  total: Number(entry || 0) + Number(metrics.perfil_hora?.saida?.[hour] || 0)
}));
const peakHours = [...hourly].sort((a,b) => b.total-a.total).slice(0,5);
const points = (metrics.locais || []).map(point => {
  const entry = Number(point.entrada || 0);
  const exit = Number(point.saida || 0);
  const total = Number(point.total || entry + exit);
  const speedValues = [point.transito?.entrada?.vel_media,point.transito?.saida?.vel_media]
    .filter(value => value !== null && value !== undefined && Number.isFinite(Number(value)))
    .map(Number);
  return {
    local: point.local,
    via: point.via,
    entry,
    exit,
    total,
    entry_share_pct: total ? Number((entry/total*100).toFixed(1)) : null,
    directional_difference: entry-exit,
    avg_speed_kmh: speedValues.length ? Number((speedValues.reduce((a,b)=>a+b,0)/speedValues.length).toFixed(1)) : null,
    entry_status: point.transito?.entrada?.situacao ?? 'Sem informação',
    exit_status: point.transito?.saida?.situacao ?? 'Sem informação'
  };
}).sort((a,b)=>b.total-a.total);
const currentWindow = latest.agora?.regiao || {};
const metricsLastHour = metrics.ultima_hora || {};
const windowComparison = {
  current_window_label: latest.agora?.janela ?? null,
  current_window_minutes: Number(currentWindow.minutos ?? currentWindow.vpm_minutos ?? 0) || null,
  current_window_entry: Number(currentWindow.entrada ?? 0),
  current_window_exit: Number(currentWindow.saida ?? 0),
  current_window_total: Number(currentWindow.total ?? (Number(currentWindow.entrada ?? 0) + Number(currentWindow.saida ?? 0))),
  metrics_last_hour_entry: Number(metricsLastHour.entrada ?? 0),
  metrics_last_hour_exit: Number(metricsLastHour.saida ?? 0),
  metrics_last_hour_total: Number(metricsLastHour.entrada ?? 0) + Number(metricsLastHour.saida ?? 0),
  comparable: false,
  note: 'Os campos vêm de respostas distintas do VDM e não devem ser tratados como a mesma janela até que a semântica e os horários de referência sejam confirmados.'
};
windowComparison.entry_difference = windowComparison.current_window_entry - windowComparison.metrics_last_hour_entry;
windowComparison.exit_difference = windowComparison.current_window_exit - windowComparison.metrics_last_hour_exit;
windowComparison.total_difference = windowComparison.current_window_total - windowComparison.metrics_last_hour_total;
const report = {
  source: latest.source,
  generated_at_utc: new Date().toISOString(),
  captured_at_utc: latest.captured_at_utc,
  reference_date: today,
  period: metrics.filtro?.descricao ?? null,
  coverage: {
    days_available: daily.length,
    complete_days_used_for_peak: completeDays.length,
    current_day_excluded_from_peak: true,
    hourly_profile: 'perfil agregado por hora do dia no período consultado; não representa contagem de uma hora específica'
  },
  window_comparison: windowComparison,
  totals: {
    entry: Number(metrics.entrada || 0),
    exit: Number(metrics.saida || 0),
    total: Number(metrics.total || 0),
    entry_share_pct: metrics.total ? Number((metrics.entrada/metrics.total*100).toFixed(1)) : null
  },
  peak_completed_day: peakDay ? { date: peakDay.date, entry: peakDay.entry, exit: peakDay.exit, total: peakDay.total } : null,
  peak_hours: peakHours,
  points,
  caveats: [
    'Contagens representam passagens nos sensores, não veículos únicos.',
    'O dia de referência pode estar incompleto e foi excluído da identificação do dia de maior movimento.',
    'O perfil horário é agregado pelo painel oficial e não permite atribuir uma hora de pico a uma data específica.',
    'Os cinco pontos não devem ser somados como veículos únicos; um veículo pode passar por mais de um sensor.',
    'A janela atual de agora.regiao e metricas.ultima_hora são campos de respostas distintas e não devem ser comparados como equivalentes sem validação da janela temporal.'
  ]
};
await fs.writeFile('data/vdm/analysis.json', JSON.stringify(report, null, 2) + '\n');
console.log(JSON.stringify({
  captured_at_utc: report.captured_at_utc,
  total_passages: report.totals.total,
  peak_completed_day: report.peak_completed_day,
  peak_hours: report.peak_hours.slice(0,3),
  point_ranking: report.points.map(p=>({local:p.local,total:p.total}))
}, null, 2));
