import { chromium } from 'playwright';
import fs from 'node:fs/promises';
import crypto from 'node:crypto';

const baseUrl = 'https://vdm.cprvbm.rs.gov.br/';
const outDir = 'artifacts/vdm-collection';
await fs.mkdir(outDir, { recursive: true });
const browser = await chromium.launch({ headless: true });

const sha256 = value => crypto.createHash('sha256').update(value).digest('hex');
const isoDate = date => date.getFullYear() + '-' +
  String(date.getMonth() + 1).padStart(2, '0') + '-' +
  String(date.getDate()).padStart(2, '0');

try {
  const page = await browser.newPage();
  const pageResponse = await page.goto(baseUrl, { waitUntil: 'domcontentloaded', timeout: 60000 });
  if (!pageResponse?.ok()) throw new Error(`Painel VDM indisponível: HTTP ${pageResponse?.status() ?? 'sem resposta'}`);

  const collected = await page.evaluate(async () => {
    const get = async path => {
      const response = await fetch(path, { cache: 'no-store' });
      const text = await response.text();
      return {
        status: response.status,
        contentType: response.headers.get('content-type') || '',
        disposition: response.headers.get('content-disposition') || '',
        text
      };
    };

    const metaResponse = await get('/api/meta');
    if (metaResponse.status !== 200) throw new Error('api/meta HTTP ' + metaResponse.status);
    const meta = JSON.parse(metaResponse.text);
    if (!meta.hoje) throw new Error('api/meta não informou a data de referência');

    const end = new Date(meta.hoje + 'T12:00:00');
    const start = new Date(end);
    start.setDate(start.getDate() - 6);
    const query = new URLSearchParams({
      de: [
        start.getFullYear(),
        String(start.getMonth() + 1).padStart(2, '0'),
        String(start.getDate()).padStart(2, '0')
      ].join('-'),
      ate: meta.hoje,
      h0: '00:00',
      h1: '24:00'
    });

    const [nowResponse, metricsResponse, csvResponse] = await Promise.all([
      get('/api/agora'),
      get('/api/metricas?' + query.toString()),
      get('/api/csv?' + query.toString())
    ]);

    if (nowResponse.status !== 200) throw new Error('api/agora HTTP ' + nowResponse.status);
    if (metricsResponse.status !== 200) throw new Error('api/metricas HTTP ' + metricsResponse.status);
    if (csvResponse.status !== 200) throw new Error('api/csv HTTP ' + csvResponse.status);

    const now = JSON.parse(nowResponse.text);
    const metrics = JSON.parse(metricsResponse.text);
    if (!csvResponse.text.trim() || /<!doctype html|<html/i.test(csvResponse.text.slice(0, 500))) {
      throw new Error('Exportação CSV retornou conteúdo vazio ou HTML');
    }
    return {
      meta,
      now,
      metrics,
      csv: csvResponse.text,
      query: query.toString(),
      responseInfo: {
        meta: { status: metaResponse.status, contentType: metaResponse.contentType },
        now: { status: nowResponse.status, contentType: nowResponse.contentType },
        metrics: { status: metricsResponse.status, contentType: metricsResponse.contentType },
        csv: {
          status: csvResponse.status,
          contentType: csvResponse.contentType,
          disposition: csvResponse.disposition,
          bytes: new TextEncoder().encode(csvResponse.text).length
        }
      }
    };
  });

  const capturedAt = new Date().toISOString();
  const csvBytes = Buffer.from(collected.csv, 'utf8');
  const bundle = {
    source: baseUrl,
    captured_at_utc: capturedAt,
    reference_date: collected.meta.hoje,
    period: collected.query,
    validation: {
      page_http_status: pageResponse.status(),
      endpoints_http_200: true,
      metrics_json_valid: true,
      current_json_valid: true,
      csv_nonempty: csvBytes.length > 0
    },
    response_info: collected.responseInfo,
    sha256: {
      meta: sha256(JSON.stringify(collected.meta)),
      now: sha256(JSON.stringify(collected.now)),
      metrics: sha256(JSON.stringify(collected.metrics)),
      csv: sha256(csvBytes)
    },
    meta: collected.meta,
    agora: collected.now,
    metricas: collected.metrics
  };

  await fs.writeFile(`${outDir}/manifest.json`, JSON.stringify(bundle, null, 2));
  await fs.writeFile(`${outDir}/agora.json`, JSON.stringify(collected.now, null, 2));
  await fs.writeFile(`${outDir}/metricas-ultimos-7-dias.json`, JSON.stringify(collected.metrics, null, 2));
  await fs.writeFile(`${outDir}/historico-ultimos-7-dias.csv`, csvBytes);
  console.log(JSON.stringify({
    captured_at_utc: capturedAt,
    reference_date: collected.meta.hoje,
    query: collected.query,
    endpoints: collected.responseInfo,
    hashes: bundle.sha256,
    output_files: ['manifest.json', 'agora.json', 'metricas-ultimos-7-dias.json', 'historico-ultimos-7-dias.csv']
  }, null, 2));
} finally {
  await browser.close();
}
