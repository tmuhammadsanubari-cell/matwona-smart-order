import { parse } from 'csv-parse/sync';
import readXlsxFile from 'read-excel-file/node';

export interface ParsedSpreadsheetRow {
  /** Nomor baris 1-based seperti yang tampil di Excel/CSV. */
  rowNum: number;
  record: Record<string, string>;
}

export interface ParsedSpreadsheet {
  format: 'xlsx' | 'csv';
  delimiter?: ',' | ';' | '\t';
  headers: string[];
  rows: ParsedSpreadsheetRow[];
}

/** Magic bytes ZIP (PK\x03\x04) untuk file Excel OOXML (.xlsx). */
export function isXlsxBuffer(buf: Buffer): boolean {
  return buf.length >= 4 && buf[0] === 0x50 && buf[1] === 0x4b && buf[2] === 0x03 && buf[3] === 0x04;
}

/** Magic bytes OLE2 Compound Binary (.xls lama Excel 97-2003). */
export function isLegacyXlsBuffer(buf: Buffer): boolean {
  return buf.length >= 4 && buf[0] === 0xd0 && buf[1] === 0xcf && buf[2] === 0x11 && buf[3] === 0xe0;
}

/** Deteksi delimiter CSV otomatis (`,`, `;` untuk Excel Indonesia, atau `\t` untuk TSV). */
export function detectCsvDelimiter(file: Buffer): ',' | ';' | '\t' {
  const sample = file.subarray(0, 4096).toString('utf-8').replace(/^\uFEFF/, '');
  const firstLine = sample.split(/\r?\n/).find((line) => line.trim().length > 0) ?? '';
  let inQuotes = false;
  let commas = 0;
  let semis = 0;
  let tabs = 0;
  for (const ch of firstLine) {
    if (ch === '"') inQuotes = !inQuotes;
    else if (!inQuotes) {
      if (ch === ',') commas++;
      else if (ch === ';') semis++;
      else if (ch === '\t') tabs++;
    }
  }
  if (semis > commas && semis >= tabs) return ';';
  if (tabs > commas && tabs > semis) return '\t';
  return ',';
}

function formatExcelDate(d: Date): string {
  // Tanggal di Excel tidak memiliki zona waktu; read-excel-file mengembalikan UTC dengan komponen jam lokal.
  const yyyy = d.getUTCFullYear();
  const mm = String(d.getUTCMonth() + 1).padStart(2, '0');
  const dd = String(d.getUTCDate()).padStart(2, '0');
  const hh = String(d.getUTCHours()).padStart(2, '0');
  const mi = String(d.getUTCMinutes()).padStart(2, '0');
  const ss = String(d.getUTCSeconds()).padStart(2, '0');
  return `${yyyy}-${mm}-${dd} ${hh}:${mi}:${ss}`;
}

function cellToString(cell: unknown): string {
  if (cell === null || cell === undefined) return '';
  if (cell instanceof Date) return Number.isNaN(cell.getTime()) ? '' : formatExcelDate(cell);
  if (typeof cell === 'boolean') return cell ? 'true' : 'false';
  return String(cell).trim();
}

/**
 * Temukan baris header tabel sebenarnya di 15 baris pertama (melewati kop/judul laporan Olsera
 * bila file memiliki banner periode di atas tabel).
 */
function detectHeaderRowIndex(rawRows: readonly (readonly unknown[])[], knownHeaders: ReadonlySet<string>): number {
  const scanLimit = Math.min(rawRows.length, 15);
  let bestIdx = 0;
  let bestScore = -1;

  for (let i = 0; i < scanLimit; i++) {
    const cells = (rawRows[i] ?? []).map(cellToString).filter(Boolean);
    if (cells.length < 2) continue;
    let matches = 0;
    for (const c of cells) {
      const norm = c.toLowerCase().replace(/\s+/g, ' ');
      if (knownHeaders.has(norm) || knownHeaders.has(norm.replace(/_/g, ' '))) {
        matches++;
      }
    }
    const score = matches * 100 + Math.min(cells.length, 50);
    if (matches > 0 && score > bestScore) {
      bestScore = score;
      bestIdx = i;
    }
  }

  if (bestScore > 0) return bestIdx;
  for (let i = 0; i < scanLimit; i++) {
    const nonEmpty = (rawRows[i] ?? []).map(cellToString).filter(Boolean);
    if (nonEmpty.length >= 2) return i;
  }
  return 0;
}

/** Baca file `.xlsx` maupun `.csv` menjadi daftar baris terstruktur dengan nomor baris asli. */
export async function parseSpreadsheetFile(
  file: Buffer,
  knownHeaders: ReadonlySet<string>,
): Promise<ParsedSpreadsheet> {
  if (isLegacyXlsBuffer(file)) {
    throw new Error(
      'Format Excel lama (.xls) belum didukung langsung. Buka di Excel lalu pilih "Save As" ke format .xlsx atau .csv.',
    );
  }

  if (isXlsxBuffer(file)) {
    const sheets = await readXlsxFile(file);
    if (sheets.length === 0) {
      return { format: 'xlsx', headers: [], rows: [] };
    }

    // Pilih sheet terbaik (yang paling banyak cocok dengan kolom Olsera), fallback ke sheet pertama yang berisi data.
    let bestData: readonly (readonly unknown[])[] = [];
    let bestHeaderIdx = 0;
    let bestSheetScore = -1;

    for (const s of sheets) {
      if (!s.data || s.data.length === 0) continue;
      const idx = detectHeaderRowIndex(s.data, knownHeaders);
      const headerCells = (s.data[idx] ?? []).map(cellToString).filter(Boolean);
      let matches = 0;
      for (const c of headerCells) {
        const norm = c.toLowerCase().replace(/\s+/g, ' ');
        if (knownHeaders.has(norm) || knownHeaders.has(norm.replace(/_/g, ' '))) matches++;
      }
      const score = matches * 1000 + s.data.length;
      if (score > bestSheetScore) {
        bestSheetScore = score;
        bestData = s.data;
        bestHeaderIdx = idx;
      }
    }

    if (bestData.length === 0) {
      return { format: 'xlsx', headers: [], rows: [] };
    }

    const rawHeaderRow = bestData[bestHeaderIdx] ?? [];
    const headers: string[] = rawHeaderRow.map((cell, colIdx) => {
      const label = cellToString(cell);
      return label || `__col_${colIdx}`;
    });

    const rows: ParsedSpreadsheetRow[] = [];
    for (let r = bestHeaderIdx + 1; r < bestData.length; r++) {
      const cells = bestData[r] ?? [];
      const record: Record<string, string> = {};
      let hasAnyValue = false;
      for (let c = 0; c < headers.length; c++) {
        const key = headers[c]!;
        if (key.startsWith('__col_')) continue;
        const val = cellToString(cells[c]);
        if (val !== '') hasAnyValue = true;
        record[key] = val;
      }
      if (hasAnyValue) {
        rows.push({ rowNum: r + 1, record });
      }
    }

    return {
      format: 'xlsx',
      headers: headers.filter((h) => !h.startsWith('__col_')),
      rows,
    };
  }

  const delimiter = detectCsvDelimiter(file);
  const records = parse(file, {
    columns: true,
    delimiter,
    skip_empty_lines: true,
    trim: true,
    bom: true,
    relax_column_count: true,
  }) as Array<Record<string, string>>;

  const headers = Object.keys(records[0] ?? {});
  const rows: ParsedSpreadsheetRow[] = records.map((record, idx) => ({
    rowNum: idx + 2,
    record,
  }));

  return { format: 'csv', delimiter, headers, rows };
}

/** Normalisasi nama menu untuk pencocokan longgar (tanpa beda kapital, strip, atau spasi ganda). */
export function normalizeMenuName(name: string): string {
  return name
    .trim()
    .toLowerCase()
    .replace(/[-–—_/()]+/g, ' ')
    .replace(/\s+/g, ' ');
}

/**
 * Pemetaan nama item POS Olsera Matwona ke SKU katalog resmi Matwona.
 * Memastikan riwayat transaksi Olsera langsung terhubung ke menu aktif untuk Analitik & AI FP-Growth,
 * sementara item non-menu (mis. Takeaway/packaging) tetap terarsip aman agar tidak muncul di menu pelanggan.
 */
export const OLSERA_ITEM_NAME_TO_SKU: Record<string, string> = {
  'reg nasi tuna sambal matah': 'TN-SMT-R',
  'jumbo nasi tuna sambal matah': 'TN-SMT-J',
  'reg nasi tuna dabu dabu': 'TN-DAB-R',
  'jumbo nasi tuna dabu dabu': 'TN-DAB-J',
  'reg nasi tuna lada garam': 'TN-LDG-R',
  'jumbo nasi tuna lada garam': 'TN-LDG-J',
  'reg matwona mayo': 'TN-MYO-R',
  'jumbo matwona mayo': 'TN-MYO-J',
  'bakmie ayam kampung lada garam': 'BM-AY-LDG',
  'chilli oil bakmie ayam kampung lada garam': 'BM-AY-CHO',
  'bakmie tuna lada garam': 'BM-TN-ORI',
  'chilli oil bakmie tuna lada garam': 'BM-TN-CHO',
  'bakmie abon ayam': 'BM-AY-ABN',
  'paket nasi telur barendo': 'TL-NSP',
  'paket nasi telur barendo sambal matah': 'TL-SMT',
  'paket nasi telur barendo dabu dabu': 'TL-DAB',
  'soft cookies': 'CM-SC-ORI',
  'soft cokies': 'CM-SC-ORI',
  cookies: 'CM-SC-ORI',
  risol: 'CM-RS-GRG',
  'xtra tuna matah': 'TB-TWN-MTH',
  'xtra tuna dabu': 'TB-TWN-DAB',
  'xtra tuna lada garam': 'TB-TWN-LDG',
  'xtra nasi': 'TB-NSP',
  nasi: 'TB-NSP',
  nas: 'TB-NSP',
  'xtra chips': 'TB-CHIPS',
  'extra chips': 'TB-CHIPS',
  chips: 'TB-CHIPS',
  keripik: 'TB-CHIPS',
  'xtra sambal matah': 'TB-SB-MTH',
  'xtra sambal dabu': 'TB-SB-DAB',
  dabu: 'TB-SB-DAB',
  'xtra jukut': 'TB-JKT-GRG',
  jukut: 'TB-JKT-GRG',
  kremesan: 'TB-KRM',
  'kopi susu butter panas': 'MN-KSB',
  'kopi susu panas': 'MN-KSC',
  'es kopi susu': 'MN-KSCI',
  'kopi hitam panas': 'MN-KHC',
  'es kopi hitam': 'MN-KHCI',
  'es kopi lemon': 'MN-KL',
  'black milk tea panas': 'MN-BMTH',
  'ice black milk tea': 'MN-BMTI',
  'ice lemonade': 'MN-IL',
  'es lemon tea': 'MN-LMT',
  'teh lemon panas': 'MN-HLT',
  'es teh manis': 'MN-ETM',
  'teh manis panas': 'MN-HST',
  'es teh tawar': 'MN-ETT',
  'teh tawar panas': 'MN-HPT',
  'mineral water': 'MN-AIR',
  'air mineral': 'MN-AIR',
  'mineral cleo': 'MN-AIR',
  cleo: 'MN-AIR',
};
