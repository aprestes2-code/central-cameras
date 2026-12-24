import { chromium } from 'playwright';
import fs from 'node:fs/promises';

const baseUrl = 'https://vdm.cprvbm.rs.gov.br/';
const outDir = 'artifacts/vdm';
await fs.mkdir(outDir, { recursive: true });
const browser = await chromium.launch({ headless: true });
try {
  const page = await browser.newPage({ viewport: { width: 1440, height: 1000 } });
  const response = await page.goto(baseUrl, { waitUntil: 'domcontentloaded', timeout: 60000 });
  await page.waitForTimeout(8000);
  const result = await page.evaluate(async () => {
    const get = async path => {
      const r = await fetch(path, { cache: 'no-store' });
      const body = await r.text();
      let parsed = null;
      try { parsed = JSON.parse(body); } catch {}
      return { status: r.status, contentType: r.headers.get('content-type'), body, parsed };
    };
    const meta = await get('/api/meta');
    const agora = await get('/api/agora');
    const scriptResponse = await fetch('/app.js?v=55');
    const script = await scriptResponse.text();
    const matches = ['function lerFiltros', 'api/metricas?', 'api/csv?', 'api/pdf?'].map(key => {
      const i = script.indexOf(key);
      return { key, context: i < 0 ? null : script.slice(Math.max(0, i - 500), i + 700) };
    });
    return { meta, agora, matches, title: document.title, visibleText: document.body.innerText.slice(0, 12000) };
  });
  const report = { captured_at: new Date().toISOString(), page_status: response?.status() ?? null, ...result };
  await fs.writeFile(`${outDir}/inspection.json`, JSON.stringify(report, null, 2));
  await page.screenshot({ path: `${outDir}/panel.png`, fullPage: true });
  console.log(JSON.stringify({
    page_status: report.page_status,
    meta_status: report.meta.status,
    agora_status: report.agora.status,
    meta_preview: report.meta.parsed,
    agora_preview: report.agora.parsed
  }, null, 2));
  if (!response?.ok() || report.meta.status !== 200 || report.agora.status !== 200) process.exitCode = 1;
} finally {
  await browser.close();
}
