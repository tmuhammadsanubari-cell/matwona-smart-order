import net from 'node:net';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

export const ALLOWED_LAN_PORT = 9100;
const DEDUP_MAX_SIZE = 500;

/**
 * Validasi IPv4 LAN privat (RFC1918: 192.168.x.x, 10.x.x.x, 172.16–31.x.x).
 * Mencegah agen meneruskan paket TCP ke alamat non-LAN.
 */
export function isPrivateLanIp(host) {
  if (typeof host !== 'string') return false;
  const match = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(host.trim());
  if (!match) return false;
  const octets = match.slice(1).map(Number);
  if (octets.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) return false;
  const [a, b] = octets;
  if (a === 192 && b === 168) return true;
  if (a === 10) return true;
  if (a === 172 && b >= 16 && b <= 31) return true;
  return false;
}

/** Kirim byte mentah ESC/POS ke printer thermal LAN (raw TCP port 9100). */
export function sendRawEscPos(host, port, buffer, timeoutMs = 3000) {
  return new Promise((resolve) => {
    const socket = new net.Socket();
    let settled = false;
    const finish = (ok, message) => {
      if (settled) return;
      settled = true;
      socket.destroy();
      resolve({ ok, message });
    };

    socket.setTimeout(timeoutMs);
    socket.once('timeout', () => finish(false, `Timeout menghubungi ${host}:${port}`));
    socket.once('error', (err) => finish(false, `Error ${host}:${port}: ${err.message}`));
    socket.connect(port, host, () => {
      socket.write(buffer, (err) => {
        if (err) finish(false, `Gagal tulis ${host}:${port}: ${err.message}`);
        else socket.end(() => finish(true, `Terkirim ke ${host}:${port} (${buffer.length} byte)`));
      });
    });
  });
}

/** Proses payload event Socket.IO `print.tickets` secara aman & idempoten. */
export async function handlePrintEvent(event, options = {}) {
  const {
    stationFilter = null,
    dryRun = false,
    timeoutMs = 3000,
    seenJobs = new Set(),
    sender = sendRawEscPos,
    logger = console,
  } = options;

  const tickets = Array.isArray(event?.tickets) ? event.tickets : [];
  const results = [];

  for (const ticket of tickets) {
    if (ticket.type !== 'NETWORK_LAN') continue;
    if (stationFilter && stationFilter.size > 0 && !stationFilter.has(ticket.stationId)) continue;

    const jobKey = `${event.orderId}:${ticket.stationId}:${event.trigger}:${event.triggeredAt}`;
    if (seenJobs.has(jobKey)) {
      logger.log(`[SKIP] Duplikat job ${jobKey}`);
      continue;
    }

    const host = ticket.host?.trim();
    const port = Number(ticket.port ?? ALLOWED_LAN_PORT);
    if (!isPrivateLanIp(host) || port !== ALLOWED_LAN_PORT) {
      const message = `Ditolak: target printer tidak valid (${host}:${port}).`;
      logger.warn(`[BLOCK] ${event.orderCode} [${ticket.stationId}] -> ${message}`);
      results.push({ stationId: ticket.stationId, ok: false, message });
      continue;
    }

    if (typeof ticket.escPosBase64 !== 'string' || !ticket.escPosBase64) {
      const message = 'Payload escPosBase64 kosong.';
      logger.warn(`[SKIP] ${event.orderCode} [${ticket.stationId}] -> ${message}`);
      results.push({ stationId: ticket.stationId, ok: false, message });
      continue;
    }

    const raw = Buffer.from(ticket.escPosBase64, 'base64');
    seenJobs.add(jobKey);
    if (seenJobs.size > DEDUP_MAX_SIZE) {
      const oldest = seenJobs.values().next().value;
      if (oldest) seenJobs.delete(oldest);
    }

    if (dryRun) {
      const message = `DRY_RUN: akan kirim ${raw.length} byte ke ${host}:${port}`;
      logger.log(`[DRY] ${event.orderCode} [${ticket.stationId}] (${event.trigger}) -> ${message}`);
      results.push({ stationId: ticket.stationId, ok: true, message });
      continue;
    }

    const res = await sender(host, port, raw, timeoutMs);
    if (res.ok) {
      logger.log(`[OK] ${event.orderCode} [${ticket.stationId}] (${event.trigger}) -> ${res.message}`);
    } else {
      logger.error(`[ERR] ${event.orderCode} [${ticket.stationId}] (${event.trigger}) -> ${res.message}`);
    }
    results.push({ stationId: ticket.stationId, ...res });
  }

  return results;
}

/** Login staf ke API Matwona dan ekstrak cookie `mtw_access` + `mtw_refresh`. */
async function loginAndExtractCookies(apiOrigin, email, password) {
  const res = await fetch(`${apiOrigin}/api/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email, password }),
  });
  if (!res.ok) {
    throw new Error(`Login gagal (HTTP ${res.status}): ${await res.text()}`);
  }
  return extractCookieHeader(res);
}

async function refreshCookies(apiOrigin, cookieHeader) {
  const res = await fetch(`${apiOrigin}/api/auth/refresh`, {
    method: 'POST',
    headers: { cookie: cookieHeader },
  });
  if (!res.ok) return null;
  return extractCookieHeader(res);
}

function extractCookieHeader(res) {
  const raw = typeof res.headers.getSetCookie === 'function' ? res.headers.getSetCookie() : [];
  const pairs = raw.map((c) => c.split(';')[0].trim()).filter(Boolean);
  return pairs.join('; ');
}

async function startCli() {
  const { io } = await import('socket.io-client');

  const apiOrigin = (process.env.PRINT_AGENT_API_URL ?? 'http://localhost:4000').replace(/\/+$/, '');
  const email = process.env.PRINT_AGENT_EMAIL;
  const password = process.env.PRINT_AGENT_PASSWORD;
  const bearerToken = process.env.PRINT_AGENT_TOKEN;
  const dryRun = String(process.env.DRY_RUN ?? 'false').toLowerCase() === 'true';
  const stationFilterRaw = (process.env.STATION_FILTER ?? '').trim();
  const stationFilter = stationFilterRaw
    ? new Set(stationFilterRaw.split(',').map((s) => s.trim()).filter(Boolean))
    : null;

  if (!bearerToken && (!email || !password)) {
    console.error(
      'Konfigurasi kurang: isi PRINT_AGENT_EMAIL + PRINT_AGENT_PASSWORD (atau PRINT_AGENT_TOKEN).',
    );
    process.exit(1);
  }

  let cookieHeader = bearerToken ? '' : await loginAndExtractCookies(apiOrigin, email, password);
  const seenJobs = new Set();

  const socket = io(`${apiOrigin}/realtime`, {
    transports: ['websocket'],
    reconnection: true,
    reconnectionDelay: 2000,
    reconnectionDelayMax: 15000,
    auth: {
      ...(bearerToken ? { token: bearerToken } : {}),
      clientType: 'print-agent',
    },
    extraHeaders: cookieHeader ? { cookie: cookieHeader } : {},
  });

  socket.on('connect', () => {
    console.log(
      `[AGENT] Terhubung ke ${apiOrigin}/realtime (id=${socket.id}, dryRun=${dryRun}, filter=${stationFilterRaw || 'semua'})`,
    );
  });

  socket.on('disconnect', (reason) => {
    console.warn(`[AGENT] Terputus: ${reason}`);
  });

  socket.on('connect_error', async (err) => {
    console.warn(`[AGENT] Gagal konek: ${err.message} (${err?.data?.code ?? '-'})`);
    if (err?.data?.code === 'UNAUTHORIZED' && !bearerToken) {
      try {
        const refreshed = cookieHeader ? await refreshCookies(apiOrigin, cookieHeader) : null;
        cookieHeader = refreshed || (await loginAndExtractCookies(apiOrigin, email, password));
        socket.io.opts.extraHeaders = { cookie: cookieHeader };
        console.log('[AGENT] Sesi diperbarui, mencoba sambung ulang...');
      } catch (loginErr) {
        console.error(`[AGENT] Gagal perbarui sesi: ${loginErr.message}`);
      }
    }
  });

  socket.on('print.tickets', (event) => {
    void handlePrintEvent(event, { stationFilter, dryRun, seenJobs });
  });

  const shutdown = () => {
    console.log('\n[AGENT] Mematikan agen cetak lokal...');
    socket.disconnect();
    process.exit(0);
  };
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}

const isDirectRun =
  process.argv[1] && path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));
if (isDirectRun) {
  await startCli();
}
