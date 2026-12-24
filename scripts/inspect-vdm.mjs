import { chromium } from 'playwright';
import fs from 'node:fs/promises';

const baseUrl = 'https://vdm.cprvbm.rs.gov.br/';
const outDir = 'artifacts/vdm';
await fs.mkdir(outDir, { recursive: true });

const browser = await chromium.launch({ headless: true });
const page = await browser.newPage({ viewport: { width: 1440, height: 1000 }, acceptDownloads: true });
const requests = [];
const failures = [];

page.on('request', request => {
  const url = request.url();
  if (url.startsWith('https://vdm.cprvbm.rs.gov.br/')) {
    requests.push({ method: request.method(), url, resourceType: request.resourceType(), postData: request.postData() ?? null });
  }
});
page.on('response', response => {
  const req = response.request();
  const item = requests.findLast(x => x.url === req.url() && x.method === req.method());
  if (item) {
    item.status = response.status();
    item.contentType = response.headers()['content-type'] ?? null;
  }
});
page.on('requestfailed', request => failures.push({ url: request.url(), error: request.failure()?.errorText ?? 'unknown' }));

try {
  const response = await page.goto(baseUrl, { waitUntil: 'domcontentloaded', timeout: 60000 });
  await page.waitForTimeout(12000);
  const report = await page.evaluate(() => ({
    title: document.title,
    url: location.href,
    text: document.body.innerText.slice(0, 20000),
    buttons: [...document.querySelectorAll('button, a[role="button"], input[type="button"], input[type="submit"]')].map(el => ({
      tag: el.tagName, text: (el.innerText || el.value || '').trim(), aria: el.getAttribute('aria-label'),
      disabled: Boolean(el.disabled), type: el.getAttribute('type')
    })),
    fields: [...document.querySelectorAll('input, select, textarea')].map(el => ({
      tag: el.tagName, type: el.type || null, name: el.name || null, id: el.id || null,
      value: el.value || null, aria: el.getAttribute('aria-label'), placeholder: el.getAttribute('placeholder')
    })),
    scripts: [...document.scripts].map(s => s.src).filter(Boolean),
    forms: [...document.forms].map(f => ({ action: f.action, method: f.method }))
  }));
  report.httpStatus = response?.status() ?? null;
  report.requests = requests;
  report.failedRequests = failures;
  await fs.writeFile(`${outDir}/inspection.json`, JSON.stringify(report, null, 2));
  await page.screenshot({ path: `${outDir}/panel.png`, fullPage: true });
  console.log(JSON.stringify({ status: report.httpStatus, title: report.title, requests: requests.length, buttons: report.buttons.length, fields: report.fields.length, scripts: report.scripts.length }));
  if (!response?.ok()) process.exitCode = 1;
} finally {
  await browser.close();
}
