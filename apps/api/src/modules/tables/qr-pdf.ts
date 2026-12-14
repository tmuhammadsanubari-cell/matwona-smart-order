import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import PDFDocument from 'pdfkit';
import QRCode from 'qrcode';
import type { TableQrLayout } from 'shared';

// Warna brand (docs/design/BRAND.md); di PDF tidak ada token Tailwind sehingga hex dipakai langsung.
const BRAND = { primary: '#106f4d', accent: '#069d70', cream: '#ffffca', muted: '#5b6b62', white: '#ffffff' };

/** A6 dalam point PDF (105 × 148 mm). Empat kartu A6 = satu lembar A4. */
const CARD = { width: 297.64, height: 419.53 };
const A4 = { width: CARD.width * 2, height: CARD.height * 2 };
/** Sisi QR ±48 mm (nyaman dipindai dari kursi), ditambah ruang putih di dalam bingkai. */
const QR_SIZE = 136;
const QR_PADDING = 10;

export interface QrTable {
  label: string;
  qrToken: string;
}

export interface QrPdfInput {
  outletName: string;
  outletSlug: string;
  /** Alamat web publik, mis. https://matwona.id (tanpa garis miring di akhir). */
  webBaseUrl: string;
  layout: TableQrLayout;
  tables: QrTable[];
}

/** URL yang dikodekan di QR meja (PRD 2.2.1): <web>/m/<outlet>/t/<token>. */
export function tableQrUrl(webBaseUrl: string, outletSlug: string, token: string): string {
  return `${webBaseUrl.replace(/\/+$/, '')}/m/${encodeURIComponent(outletSlug)}/t/${token}`;
}

/**
 * Logo resmi versi cream (salinan apps/web/public/brand/matwona-logo.png). Path relatif sama dari src/ (Vitest)
 * maupun dist/ (build), dan Dockerfile.api menyalin seluruh apps/api. Bila file hilang, kartu memakai teks.
 */
const LOGO = (() => {
  try {
    return readFileSync(fileURLToPath(new URL('../../../assets/brand/matwona-logo.png', import.meta.url)));
  } catch {
    return null;
  }
})();
const LOGO_RATIO = 168 / 710;

/** Bagian hijau atas dengan tepi bawah bergelombang; `drop` menggeser tepi untuk garis aksen di bawahnya. */
function waveShape(doc: PDFKit.PDFDocument, x: number, y: number, drop: number) {
  const { width } = CARD;
  doc
    .moveTo(x, y)
    .lineTo(x + width, y)
    .lineTo(x + width, y + 158 + drop)
    .bezierCurveTo(x + width * 0.7, y + 148 + drop, x + width * 0.35, y + 180 + drop, x, y + 168 + drop)
    .closePath();
}

/** Satu kartu QR meja berdesain brand ("Dua Dunia") pada posisi (x, y) halaman. */
function drawCard(doc: PDFKit.PDFDocument, x: number, y: number, label: string, qrPng: Buffer) {
  const { width, height } = CARD;
  doc.save();
  doc.rect(x, y, width, height).clip();
  doc.rect(x, y, width, height).fill(BRAND.cream);

  // Dua dunia: hijau (laut) di atas, cream (darat) di bawah, dipisah gelombang dengan garis aksen.
  waveShape(doc, x, y, 5);
  doc.fill(BRAND.accent);
  waveShape(doc, x, y, 0);
  doc.fill(BRAND.primary);

  if (LOGO) {
    const logoWidth = 128;
    doc.image(LOGO, x + (width - logoWidth) / 2, y + 30, { width: logoWidth, height: logoWidth * LOGO_RATIO });
  } else {
    doc.fillColor(BRAND.cream).font('Helvetica-Bold').fontSize(26).text('Matwona', x, y + 30, { width, align: 'center' });
  }
  doc.fillColor(BRAND.cream).font('Helvetica-Bold').fontSize(8.5).text('Two worlds. One table. Simply, makan.', x, y + 67, { width, align: 'center' });

  // Kotak QR putih berbingkai hijau, menumpang di garis gelombang.
  const boxSize = QR_SIZE + 2 * QR_PADDING;
  const boxX = x + (width - boxSize) / 2;
  const boxY = y + 92;
  doc.lineWidth(1.5).roundedRect(boxX, boxY, boxSize, boxSize, 12).fillAndStroke(BRAND.white, BRAND.primary);
  doc.image(qrPng, boxX + QR_PADDING, boxY + QR_PADDING, { width: QR_SIZE, height: QR_SIZE });

  // Label meja sampai 20 karakter: kecilkan font agar selalu satu baris.
  const title = `Meja ${label}`;
  let size = 34;
  doc.font('Helvetica-Bold');
  while (size > 14 && doc.fontSize(size).widthOfString(title) > width - 32) size -= 2;
  doc.fillColor(BRAND.primary).fontSize(size).text(title, x, y + 314 + (34 - size) / 2, { width, align: 'center', lineBreak: false });

  doc.fillColor(BRAND.primary).font('Helvetica-Bold').fontSize(13).text('Scan untuk pesan', x, y + 356, { width, align: 'center' });
  doc.fillColor(BRAND.primary).font('Helvetica').fontSize(8).text('Pilih menu · Kirim pesanan · Bayar di kasir', x, y + 377, { width, align: 'center' });
  doc.restore();
}

/** Garis potong putus-putus di antara kartu pada layout grid A4. */
function drawCutLines(doc: PDFKit.PDFDocument) {
  doc.save().dash(4, { space: 4 }).lineWidth(0.5).strokeColor(BRAND.muted);
  doc.moveTo(CARD.width, 0).lineTo(CARD.width, A4.height).stroke();
  doc.moveTo(0, CARD.height).lineTo(A4.width, CARD.height).stroke();
  doc.restore();
}

/**
 * PDF QR meja siap cetak (FR-011, PRD 2.2.8): logo/nama Matwona, nomor meja, instruksi "Scan untuk pesan",
 * warna brand. Layout `a6` = satu kartu per halaman; `a4grid` = empat kartu per halaman A4.
 */
export async function renderTablesQrPdf(input: QrPdfInput): Promise<Buffer> {
  const pngs = await Promise.all(
    input.tables.map((t) =>
      QRCode.toBuffer(tableQrUrl(input.webBaseUrl, input.outletSlug, t.qrToken), {
        type: 'png',
        errorCorrectionLevel: 'M',
        margin: 1,
        width: 600,
        color: { dark: BRAND.primary, light: BRAND.white },
      }),
    ),
  );

  const grid = input.layout === 'a4grid';
  const doc = new PDFDocument({
    size: grid ? [A4.width, A4.height] : [CARD.width, CARD.height],
    margin: 0,
    autoFirstPage: false,
    info: { Title: `QR meja ${input.outletName}`, Author: 'Matwona Smart Order' },
  });
  const chunks: Buffer[] = [];
  doc.on('data', (chunk: Buffer) => chunks.push(chunk));
  const done = new Promise<Buffer>((resolve, reject) => {
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);
  });

  input.tables.forEach((table, i) => {
    const slot = grid ? i % 4 : 0;
    if (slot === 0) doc.addPage();
    const x = grid ? (slot % 2) * CARD.width : 0;
    const y = grid ? Math.floor(slot / 2) * CARD.height : 0;
    drawCard(doc, x, y, table.label, pngs[i]!);
    // Garis potong digambar setelah kartu terakhir di halaman agar tidak tertutup latar kartu.
    if (grid && (slot === 3 || i === input.tables.length - 1)) drawCutLines(doc);
  });

  doc.end();
  return done;
}
