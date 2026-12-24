import { chromium } from 'playwright';
import fs from 'node:fs/promises';

const baseUrl = 'https://vdm.cprvbm.rs.gov.br/';
const outDir = 'artifacts/vdm';
await fs.mkdir(outDir, { recursive: true });

const browser = await chromium.launch({ headless: true });
const context = await browser.newContext({ viewport: { width: 1440, height: 1000 }, acceptDownloads: true });
const page = await context.newPage();
const requests = [];
const failures = [];
const responseBodies = [];

page.on('request', request => {
  const url = request.url();
  const type = request.resourceType();
  if (new URL(url).hostname.endsWith('cprvbm.rs.gov.br') || ['xhr', 'fetch'].includes(type)) {
    requests.push({
      method: request.method(),
      url,
      resourceType: type,
      postData: request.postData() ?? null
    });
  }
});
page.on('response', async response => {
  const req = response.request();
  const item = requests.findLast(x => x.url === req.url() && x.method === req.method());
  if (!item) return;
  item.status = response.status();
  item.contentType = response.headers()['content-type'] ?? null;
  const ct = item.contentType || '';
  if (/json|text|javascript|xml|csv/i.test(ct)) {
    try {
      const body = await response.text();
      if (body.length <= 150000) {
        item.bodyLength = body.length;
        if (/json|csv|xml/i.test(ct) || req.resourceType() === 'xhr' || req.resourceType() === 'fetch') {
          responseBodies.push({ url: req.url(), status: response.status(), contentType: ct, body });
        }
      } else item.bodyLength = body.length;
    } catch {}
  }
});
page.on('requestfailed', request => failures.push({
  url: request.url(),
  error: request.failure()?.errorText ?? 'unknown'
}));

try {
  const response = await page.goto(baseUrl, { waitUntil: 'domcontentloaded', timeout: 60000 });
  await page.waitForTimeout(15000);
  const report = await page.evaluate(() => ({
    title: document.title,
    url: location.href,
    text: document.body.innerText.slice(0, 30000),
    buttons: [...document.querySelectorAll('button, a[role="button"], input[type="button"], input[type="submit"]')].map(el => ({
      tag: el.tagName,
      text: (el.innerText || el.value || '').trim(),
      aria: el.getAttribute('aria-label'),
      disabled: Boolean(el.disabled),
      type: el.getAttribute('type'),
      href: el.href || null,
      onclick: el.getAttribute('onclick')
    })),
    fields: [...document.querySelectorAll('input, select, textarea')].map(el => ({
      tag: el.tagName,
      type: el.type || null,
      name: el.name || null,
      id: el.id || null,
      value: el.value || null,
      aria: el.getAttribute('aria-label'),
      placeholder: el.getAttribute('placeholder'),
      options: el.tagName === 'SELECT' ? [...el.options].map(o => ({ text: o.text, value: o.value })) : undefined
    })),
    scripts: [...document.scripts].map(s => ({ src: s.src || null, type: s.type || null, inline: s.src ? null : (s.textContent || '').slice(0, 30000) })),
    forms: [...document.forms].map(f => ({ action: f.action, method: f.method }))
  }));
  report.httpStatus = response?.status() ?? null;
  report.requests = requests;
  report.failedRequests = failures;
  report.responseBodies = responseBodies;
  await fs.writeFile(`${outDir}/historical-metrics-preview.txt`, report.historicalTest.metricsPreview || '');
  await fs.writeFile(`${outDir}/historical-export-preview.csv`, report.historicalTest.csvPreview || '');
  report.applicationScript = await page.evaluate(async () => { const r = await fetch('/app.js?v=55'); return await r.text(); });
  report.historicalTest = await page.evaluate(async () => {
    const meta = await fetch('/api/meta', { cache: 'no-store' }).then(r => r.json());
    const end = new Date(meta.hoje + 'T12:00:00');
    const start = new Date(end); start.setDate(start.getDate() - 6);
    const iso = d => d.getFullYear() + '-' + String(d.getMonth()+1).padStart(2,'0') + '-' + String(d.getDate()).padStart(2,'0');
    const q = new URLSearchParams({ de: iso(start), ate: meta.hoje, h0: '00:00', h1: '24:00' });
    const [mr, cr] = await Promise.all([
      fetch('/api/metricas?' + q.toString(), { cache: 'no-store' }),
      fetch('/api/csv?' + q.toString(), { cache: 'no-store' })
    ]);
    const metricsText = await mr.text();
    const csvText = await cr.text();
    return {
      meta,
      query: q.toString(),
      metricsStatus: mr.status,
      metricsContentType: mr.headers.get('content-type'),
      metricsPreview: metricsText.slice(0, 5000),
      csvStatus: cr.status,
      csvContentType: cr.headers.get('content-type'),
      csvDisposition: cr.headers.get('content-disposition'),
      csvPreview: csvText.slice(0, 3000),
      csvLength: csvText.length
    };
  });
  await fs.writeFile(`${outDir}/inspection.json`, JSON.stringify(report, null, 2));
  await fs.writeFile(`${outDir}/network-summary.txt`, requests.map(x =>
    [x.method, x.status ?? '-', x.resourceType, x.contentType ?? '-', x.url, x.postData ?? ''].join(' | ')
  ).join('\\n'));
  await page.screenshot({ path: `${outDir}/panel.png`, fullPage: true });
  console.log('VDM NETWORK DETAILS');\n  console.log('HISTORICAL API TEST ' + JSON.stringify(report.historicalTest, null, 2));
  console.log(JSON.stringify({
    status: report.httpStatus,
    title: report.title,
    requests,
    failures,
    fields: report.fields,
    buttons: report.buttons.map(({tag,text,aria,href,onclick}) => ({tag,text,aria,href,onclick})),
    scripts: report.scripts.map(s => ({src:s.src,inlineLength:s.inline?.length ?? 0})),
    responseBodies: responseBodies.map(x => ({url:x.url,status:x.status,contentType:x.contentType,length:x.body.length,preview:x.body.slice(0,1500)})),
    applicationScriptMatches: ['function lerFiltros', 'function salvarNaUrl', 'api/csv?', 'api/metricas?', 'api/pdf?'].map(k => { const i = report.applicationScript.indexOf(k); return { key:k, index:i, context:i >= 0 ? report.applicationScript.slice(Math.max(0,i-900), i+500) : null }; })
  }, null, 2));
  if (!response?.ok()) process.exitCode = 1;
} finally {
  await browser.close();
}
