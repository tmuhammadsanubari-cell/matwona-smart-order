// Production UI regression with controlled API fixtures. Run `pnpm --filter web start` first.
// Real database/API integration is covered separately by `pnpm --filter api test:e2e`.
import { createServer } from 'node:http';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import assert from 'node:assert/strict';
import { chromium } from '@playwright/test';

const token = 'FE1RegressionTableToken0001';
const code = 'MTW-261212-0001';
const outletId = '0192f0aa-1111-7000-8000-000000000001';
const itemId = '0192f0aa-1111-7000-8000-000000000002';
const item = { id: itemId, name: 'Tuna Sambal Matah', description: null, price: 45000, imageUrl: null, isAvailable: true, stock: null };
let serviceMode = 'SELF_PICKUP_PAGER';
let qrisEnabled = false;
let paid = false;
let submitted;
const outlet = () => ({ id: outletId, slug: 'matwona', name: 'Matwona', serviceMode, qrisEnabled });
const order = () => ({
  orderCode: code, table: '5', customerName: 'Penguji FE1', status: 'NEW',
  paymentMethod: 'CASHIER', paymentStatus: paid ? 'PAID' : 'UNPAID',
  serviceMode, pagerNumber: paid ? 'P-017' : null,
  subtotalAmount: 45000, discountAmount: 0, totalAmount: 45000,
  items: [{ menuItemId: itemId, name: item.name, quantity: 1, unitPrice: 45000, discountAmount: 0, lineTotal: 45000, note: null }],
  createdAt: new Date().toISOString(),
});
const server = createServer(async (req, res) => {
  res.setHeader('Access-Control-Allow-Origin', 'http://localhost:3000');
  res.setHeader('Access-Control-Allow-Credentials', 'true');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, X-Table-Token, Idempotency-Key');
  if (req.method === 'OPTIONS') { res.writeHead(204).end(); return; }
  let body = '';
  for await (const chunk of req) body += chunk;
  const path = new URL(req.url, 'http://localhost').pathname;
  let data;
  if (path === `/api/public/tables/${token}`) data = { table: { id: itemId, label: '5' }, outlet: outlet() };
  else if (path.endsWith('/menu')) data = { outlet: outlet(), categories: [{ id: itemId, name: 'Olahan Tuna', items: [item] }] };
  else if (path.endsWith('/preview')) data = { subtotalAmount: 45000, discountAmount: 0, totalAmount: 45000 };
  else if (path === '/api/public/orders' && req.method === 'POST') { submitted = JSON.parse(body); data = order(); }
  else if (path === `/api/public/orders/${code}`) data = order();
  else data = [];
  res.setHeader('Content-Type', 'application/json');
  res.end(JSON.stringify({ success: true, data }));
});
await new Promise((resolve, reject) => { server.once('error', reject); server.listen(4000, '127.0.0.1', resolve); });
const browser = await chromium.launch();
const output = join(tmpdir(), 'matwona-fe1-mobile');
mkdirSync(output, { recursive: true });
const results = [];
async function inspect(page, name) {
  assert.equal(await page.evaluate(() => Math.max(0, document.documentElement.scrollWidth - innerWidth)), 0, `${name}: horizontal overflow`);
  await page.screenshot({ path: join(output, `${name}.png`), fullPage: true });
}
try {
  for (const width of [360, 390]) {
    for (serviceMode of ['SELF_PICKUP_PAGER', 'TABLE_SERVICE']) {
      for (qrisEnabled of [false, true]) {
        const context = await browser.newContext({ viewport: { width, height: 740 } });
        await context.addInitScript(({ token, item }) => {
          localStorage.setItem('matwona-cart', JSON.stringify({ state: { tableToken: token, lines: [{ menuItemId: item.id, name: item.name, unitPrice: item.price, quantity: 1 }] }, version: 0 }));
        }, { token, item });
        const page = await context.newPage();
        const errors = [];
        page.on('pageerror', (error) => errors.push(error.message));
        paid = false;
        submitted = undefined;
        await page.goto(`http://localhost:3000/m/matwona/t/${token}/checkout`);
        await page.getByLabel('Nama kamu').waitFor();
        assert.equal(await page.getByRole('radio', { name: /^QRIS/ }).count(), 0);
        assert.equal(await page.getByText(/mengambil pager antrean/).count(), serviceMode === 'SELF_PICKUP_PAGER' ? 1 : 0);
        await inspect(page, `checkout-${width}-${serviceMode}-${qrisEnabled}`);
        await page.getByLabel('Nama kamu').fill('Penguji FE1');
        await page.getByRole('button', { name: /^Pesan Sekarang/ }).click();
        await page.waitForURL(`**/order/${code}`);
        await page.getByRole('heading', { name: `Pesanan ${code}`, exact: true }).waitFor();
        assert.equal(submitted.paymentMethod, 'CASHIER');
        assert.equal(await page.getByText(/pengambilan pager/).count(), serviceMode === 'SELF_PICKUP_PAGER' ? 1 : 0);
        assert.deepEqual(errors, []);
        results.push({ kind: 'checkout-submit', width, serviceMode, qrisEnabled, passed: true });
        await context.close();

        for (paid of [false, true]) {
          const statusContext = await browser.newContext({ viewport: { width, height: 740 } });
          await statusContext.addInitScript(({ code, token }) => localStorage.setItem('matwona-orders', JSON.stringify([{ code, tableToken: token, outlet: 'matwona', createdAt: new Date().toISOString() }])), { code, token });
          const statusPage = await statusContext.newPage();
          const statusErrors = [];
          statusPage.on('pageerror', (error) => statusErrors.push(error.message));
          await statusPage.goto(`http://localhost:3000/m/matwona/order/${code}`);
          await statusPage.getByRole('heading', { name: `Pesanan ${code}`, exact: true }).waitFor();
          assert.equal(await statusPage.getByText(/pengambilan pager/).count(), !paid && serviceMode === 'SELF_PICKUP_PAGER' ? 1 : 0);
          assert.equal(await statusPage.getByText('P-017', { exact: true }).count(), paid && serviceMode === 'SELF_PICKUP_PAGER' ? 1 : 0);
          await inspect(statusPage, `status-${width}-${serviceMode}-${qrisEnabled}-${paid}`);
          assert.deepEqual(statusErrors, []);
          results.push({ kind: 'order-status', width, serviceMode, qrisEnabled, paid, passed: true });
          await statusContext.close();
        }
      }
    }
  }
  writeFileSync(join(output, 'results.json'), JSON.stringify(results, null, 2));
  console.log(`${results.length} production UI scenarios passed. Screenshots: ${output}`);
} finally {
  await browser.close();
  await new Promise((resolve) => server.close(resolve));
}
