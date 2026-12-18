import 'reflect-metadata';
import { randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import bcrypt from 'bcrypt';
import { CSRF_HEADER, ErrorCode } from 'shared';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import { AppModule } from '../src/app.module.js';
import { configureApp } from '../src/app.setup.js';
import { PrismaService } from '../src/prisma/prisma.service.js';

// Jabatan karyawan, karyawan tanpa login, dan perubahan hak akses dari ujung ke ujung (FR-021, FR-030, S3-32).
process.env.JWT_ACCESS_SECRET ??= 'e2e-access-secret';
process.env.JWT_REFRESH_SECRET ??= 'e2e-refresh-secret';
process.env.BCRYPT_COST ??= '4';

const PASSWORD = 'Rahasia123!';
const run = randomUUID().slice(0, 8);
const email = (name: string) => `e2e-pos-${run}-${name}@test.local`;

let app: INestApplication<App>;
let prisma: PrismaService;
let outletId: string;

type Session = { agent: ReturnType<typeof request.agent>; csrf: string };

async function loginAs(who: string, password = PASSWORD): Promise<Session> {
  const agent = request.agent(app.getHttpServer());
  const res = await agent.post('/api/auth/login').send({ email: email(who), password });
  expect(res.status).toBe(200);
  return { agent, csrf: res.body.data.csrfToken as string };
}

const post = (s: Session, url: string, body: object) => s.agent.post(url).set(CSRF_HEADER, s.csrf).send(body);
const patch = (s: Session, url: string, body: object = {}) => s.agent.patch(url).set(CSRF_HEADER, s.csrf).send(body);
const del = (s: Session, url: string) => s.agent.delete(url).set(CSRF_HEADER, s.csrf);

beforeAll(async () => {
  const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
  app = configureApp(moduleRef.createNestApplication());
  await app.init();
  prisma = app.get(PrismaService);

  const outlet = await prisma.outlet.create({
    data: { slug: `e2e-pos-${run}`, name: 'Outlet E2E Jabatan', address: '-', openingHours: {} },
  });
  outletId = outlet.id;
  const passwordHash = await bcrypt.hash(PASSWORD, 4);
  const pinHash = await bcrypt.hash('1234', 4);
  await prisma.user.createMany({
    data: [
      { outletId, name: 'Admin E2E', email: email('admin'), passwordHash, role: 'ADMIN', pinHash },
      { outletId, name: 'Kasir E2E', email: email('kasir'), passwordHash, role: 'CASHIER', pinHash },
    ],
  });
});

afterAll(async () => {
  if (outletId) {
    await prisma.staffAttendance.deleteMany({ where: { outletId } });
    await prisma.user.deleteMany({ where: { outletId } });
    await prisma.position.deleteMany({ where: { outletId } });
    await prisma.outlet.delete({ where: { id: outletId } });
  }
  await app?.close();
});

describe('Jabatan & karyawan tanpa login (e2e) — FR-021, FR-030', () => {
  let admin: Session;
  let kasir: Session;
  let dapurId: string;
  let budiId: string;

  it('admin membuat jabatan; nama kembar (beda huruf besar/kecil) ditolak; kasir tidak boleh mengelola jabatan', async () => {
    admin = await loginAs('admin');
    kasir = await loginAs('kasir');

    const created = await post(admin, '/api/positions', { name: 'Dapur' });
    expect(created.status).toBe(201);
    expect(created.body.data).toMatchObject({ name: 'Dapur', isActive: true, staffCount: 0 });
    dapurId = created.body.data.id;

    const dup = await post(admin, '/api/positions', { name: 'dapur' });
    expect(dup.status).toBe(400);
    expect(dup.body.error.code).toBe(ErrorCode.VALIDATION_ERROR);

    expect((await kasir.agent.get('/api/positions')).status).toBe(403);
    expect((await post(kasir, '/api/positions', { name: 'Bar' })).status).toBe(403);
  });

  it('admin membuat karyawan dapur tanpa email/password, dan karyawan itu tidak punya jalan untuk login', async () => {
    const res = await post(admin, '/api/staff', { name: 'Budi Dapur', access: 'NONE', positionId: dapurId, pin: '4321' });

    expect(res.status).toBe(201);
    expect(res.body.data).toMatchObject({
      name: 'Budi Dapur',
      access: 'NONE',
      email: null,
      role: null,
      positionName: 'Dapur',
      hasPin: true,
    });
    budiId = res.body.data.id;

    const row = await prisma.user.findUniqueOrThrow({ where: { id: budiId } });
    expect(row).toMatchObject({ email: null, passwordHash: null, role: null });

    // Tidak ada email yang bisa dipakai; percobaan dengan email/password kosong atau sembarang gagal.
    const anyLogin = await request(app.getHttpServer()).post('/api/auth/login').send({ email: 'budi@test.local', password: PASSWORD });
    expect(anyLogin.status).toBe(401);
  });

  it('validasi: tanpa PIN, tanpa jabatan, atau membawa email ditolak', async () => {
    const noPin = await post(admin, '/api/staff', { name: 'Tanpa Pin', access: 'NONE', positionId: dapurId });
    expect(noPin.status).toBe(400);
    const noPosition = await post(admin, '/api/staff', { name: 'Tanpa Jabatan', access: 'NONE', pin: '1234' });
    expect(noPosition.status).toBe(400);
    const withEmail = await post(admin, '/api/staff', {
      name: 'Pakai Email',
      access: 'NONE',
      positionId: dapurId,
      pin: '1234',
      email: email('x'),
    });
    expect(withEmail.status).toBe(400);
  });

  it('karyawan tanpa login muncul di perangkat kasir dan bisa absen masuk lalu pulang dengan PIN', async () => {
    const options = await kasir.agent.get('/api/attendance/staff-options');
    expect(options.status).toBe(200);
    expect(options.body.data).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ id: budiId, name: 'Budi Dapur', role: null, positionName: 'Dapur', hasPin: true, clockedIn: false }),
      ]),
    );

    const wrong = await post(kasir, '/api/attendance/clock', { userId: budiId, pin: '0000', action: 'IN' });
    expect(wrong.status).toBe(401);

    const masuk = await post(kasir, '/api/attendance/clock', { userId: budiId, pin: '4321', action: 'IN', note: 'Shift pagi' });
    expect(masuk.status).toBe(201);
    expect(masuk.body.data).toMatchObject({ userName: 'Budi Dapur', userRole: null, userPositionName: 'Dapur', clockOutAt: null });

    const ganda = await post(kasir, '/api/attendance/clock', { userId: budiId, pin: '4321', action: 'IN' });
    expect(ganda.status).toBe(400);

    const pulang = await post(kasir, '/api/attendance/clock', { userId: budiId, pin: '4321', action: 'OUT' });
    expect(pulang.status).toBe(201);
    expect(pulang.body.data.clockOutAt).toEqual(expect.any(String));

    const logs = await admin.agent.get('/api/attendance');
    expect(logs.body.data).toEqual(
      expect.arrayContaining([expect.objectContaining({ userId: budiId, userPositionName: 'Dapur', userRole: null })]),
    );
  });

  it('karyawan yang punya riwayat absensi tidak bisa dihapus, hanya dinonaktifkan', async () => {
    const res = await del(admin, `/api/staff/${budiId}`);
    expect(res.status).toBe(400);
    expect(res.body.error.message).toMatch(/riwayat absensi/);
    expect(await prisma.staffAttendance.count({ where: { userId: budiId } })).toBe(1);

    const off = await patch(admin, `/api/staff/${budiId}/toggle`);
    expect(off.status).toBe(200);
    expect(off.body.data.isActive).toBe(false);
  });

  it('reset password dan reset 2FA untuk karyawan tanpa login ditolak', async () => {
    const pw = await patch(admin, `/api/staff/${budiId}/password`, { password: 'PasswordBaru123' });
    expect(pw.status).toBe(400);
    const mfa = await patch(admin, `/api/staff/${budiId}/mfa/reset`);
    expect(mfa.status).toBe(400);
  });

  it('menaikkan karyawan ke Kasir memberinya login; menurunkannya mencabut sesi lama seketika', async () => {
    const dapur = await post(admin, '/api/staff', { name: 'Siti Waitress', access: 'NONE', positionId: dapurId, pin: '5678' });
    const sitiId = dapur.body.data.id as string;

    const needEmail = await patch(admin, `/api/staff/${sitiId}/access`, { access: 'CASHIER' });
    expect(needEmail.status).toBe(400);

    const up = await patch(admin, `/api/staff/${sitiId}/access`, { access: 'CASHIER', email: email('siti'), password: PASSWORD });
    expect(up.status).toBe(200);
    expect(up.body.data).toMatchObject({ access: 'CASHIER', role: 'CASHIER', email: email('siti'), mustChangePassword: true });

    // Akun baru wajib ganti password dulu (ACCOUNT_SETUP_REQUIRED); setup pertama dianggap selesai di sini.
    const siti = await loginAs('siti');
    expect((await siti.agent.get('/api/attendance/staff-options')).status).toBe(403);
    await prisma.user.update({ where: { id: sitiId }, data: { mustChangePassword: false } });
    expect((await siti.agent.get('/api/auth/me')).status).toBe(200);
    expect((await siti.agent.get('/api/attendance/staff-options')).status).toBe(200);

    const down = await patch(admin, `/api/staff/${sitiId}/access`, { access: 'NONE' });
    expect(down.status).toBe(200);
    expect(down.body.data).toMatchObject({ access: 'NONE', email: null, role: null, hasPin: true });

    // Sesi yang sedang berjalan langsung tidak berlaku, dan login ulang tidak mungkin.
    expect((await siti.agent.get('/api/auth/me')).status).toBe(401);
    expect((await siti.agent.get('/api/attendance/staff-options')).status).toBe(401);
    const relogin = await request(app.getHttpServer()).post('/api/auth/login').send({ email: email('siti'), password: PASSWORD });
    expect(relogin.status).toBe(401);

    // PIN tetap ada, jadi Siti masih bisa absen.
    const masuk = await post(kasir, '/api/attendance/clock', { userId: sitiId, pin: '5678', action: 'IN' });
    expect(masuk.status).toBe(201);
  });

  it('admin tidak bisa mengubah hak akses akunnya sendiri; kasir tidak bisa mengubah hak akses siapa pun', async () => {
    const me = await admin.agent.get('/api/auth/me');
    const self = await patch(admin, `/api/staff/${me.body.data.id}/access`, { access: 'CASHIER' });
    expect(self.status).toBe(400);

    const byKasir = await patch(kasir, `/api/staff/${budiId}/access`, { access: 'ADMIN', email: email('hack') });
    expect(byKasir.status).toBe(403);
  });

  it('jabatan yang masih dipakai hanya dinonaktifkan; jabatan nonaktif tidak bisa dipilih lagi', async () => {
    const off = await patch(admin, `/api/positions/${dapurId}/toggle`);
    expect(off.status).toBe(200);
    expect(off.body.data).toMatchObject({ isActive: false, staffCount: 2 });

    const listActive = await admin.agent.get('/api/positions');
    expect(listActive.body.data.map((p: { id: string }) => p.id)).not.toContain(dapurId);
    const listAll = await admin.agent.get('/api/positions?includeInactive=true');
    expect(listAll.body.data.map((p: { id: string }) => p.id)).toContain(dapurId);

    const pick = await post(admin, '/api/staff', { name: 'Dina', access: 'NONE', positionId: dapurId, pin: '1111' });
    expect(pick.status).toBe(400);
  });

  it('constraint database menjaga email, password, dan role terisi bersamaan', async () => {
    await expect(
      prisma.user.create({ data: { outletId, name: 'Setengah', email: email('half'), role: 'CASHIER' } }),
    ).rejects.toThrow();
  });
});
