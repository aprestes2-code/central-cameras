import { chromium } from 'playwright';
import fs from 'node:fs/promises';

const targets = [
  {
    id: 'buson-poa-tramandai',
    url: 'https://www.buson.com.br/passagem-de-onibus/porto-alegre-rs/tramandai-rs',
    operator: 'Buson'
  },
  {
    id: 'expresso-sao-jose',
    url: 'https://saojose.clickbus.com.br/',
    operator: 'Expresso São José'
  },
  {
    id: 'ouro-e-prata-via-buson',
    url: 'https://www.viacaoouroeprata.com.br/passagem/PORTO-ALEGRE-RS',
    operator: 'Viação Ouro e Prata — rota oficial Porto Alegre'
  }
];

const outputDir = 'artifacts/bus-seat-probe';
await fs.mkdir(outputDir, { recursive: true });
const browser = await chromium.launch({ headless: true });
const results = [];

try {
  for (const target of targets) {
    const context = await browser.newContext({
      locale: 'pt-BR',
      timezoneId: 'America/Sao_Paulo'
    });
    const page = await context.newPage();
    const network = [];
    page.on('response', response => {
      const url = new URL(response.url());
      if (url.hostname === new URL(target.url).hostname ||
          /buson|clickbus|saojose|ouro|prata/i.test(url.hostname)) {
        network.push({
          host: url.hostname,
          path: url.pathname,
          status: response.status(),
          content_type: response.headers()['content-type'] || ''
        });
      }
    });

    const record = {
      id: target.id,
      operator: target.operator,
      requested_url: target.url,
      captured_at_utc: new Date().toISOString()
    };

    try {
      const response = await page.goto(target.url, {
        waitUntil: 'domcontentloaded',
        timeout: 60000
      });
      await page.waitForTimeout(5000);
      record.http_status = response?.status() ?? null;
      record.final_url = page.url().split('?')[0];
      record.title = await page.title();
      record.body_text = (await page.locator('body').innerText({ timeout: 15000 }).catch(() => '')).slice(0, 18000);
      record.links = await page.locator('a').evaluateAll(els => els.slice(0, 120).map(a => ({
        text: (a.innerText || a.getAttribute('aria-label') || '').trim().slice(0, 160),
        href: a.href ? new URL(a.href).origin + new URL(a.href).pathname : ''
      })));
      record.controls = await page.locator('input,button,select,[role="button"],[role="combobox"]').evaluateAll(els => els.slice(0, 120).map(el => ({
        tag: el.tagName.toLowerCase(),
        type: el.getAttribute('type') || '',
        name: el.getAttribute('name') || '',
        label: (el.innerText || el.getAttribute('aria-label') || el.getAttribute('placeholder') || '').trim().slice(0, 120)
      })));
      record.seat_terms_found = /poltrona|assento|lugares disponíveis|assentos livres|mapa de assentos/i.test(record.body_text);
      record.body_excerpt = record.body_text.slice(0, 4500);
      record.network = network.slice(-250);
    } catch (error) {
      record.error = String(error?.message || error);
      record.network = network.slice(-250);
    }

    results.push(record);
    await context.close();
  }
} finally {
  await browser.close();
}

const manifest = {
  method: 'Playwright + Chromium',
  purpose: 'Diagnóstico de páginas públicas de consulta de passagens e disponibilidade de assentos; nenhuma seleção, reserva ou compra é realizada.',
  captured_at_utc: new Date().toISOString(),
  targets: results
};
await fs.writeFile(`${outputDir}/manifest.json`, JSON.stringify(manifest, null, 2) + '\n');
console.log(JSON.stringify({
  captured_at_utc: manifest.captured_at_utc,
  targets: results.map(item => ({
    id: item.id,
    http_status: item.http_status ?? null,
    title: item.title ?? null,
    seat_terms_found: item.seat_terms_found ?? false,
    excerpt: item.body_excerpt ?? item.body_text?.slice(0, 1200) ?? '',
    error: item.error ?? null,
    network_responses: item.network?.length ?? 0
  }))
}, null, 2));
