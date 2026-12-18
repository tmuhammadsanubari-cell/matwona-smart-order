/** Katalog acuan dari tiga lembar menu Matwona yang diberikan mitra pada 11 November 2026, disesuaikan dengan lembar yang diterima 15 Desember 2026.
 * Dipakai oleh buku menu publik dan seed lokal agar nama serta harga tidak berbeda.
 * Ketersediaan dan perubahan operasional tetap dikelola lewat API/admin.
 */
export interface CatalogItem {
  sku: string;
  name: string;
  price: number;
  description: string;
  imageUrl?: string;
  spicy?: boolean;
  variantGroup?: string;
  variantLabel?: string;
  spiceLevel?: string;
  /** Default true bila tidak diisi (katalog cetak bawaan). */
  isAvailable?: boolean;
}

export interface CatalogSection {
  id: string;
  name: string;
  printerStation?: 'kitchen' | 'bar' | 'cashier';
  items: CatalogItem[];
}

const photo = (filename: string) => `/menu/${filename}`;
const item = (
  sku: string,
  name: string,
  price: number,
  description: string,
  image?: string,
  spicy?: boolean,
  variantGroup?: string,
  variantLabel?: string,
  spiceLevel?: string,
): CatalogItem => ({
  sku,
  name,
  price,
  description,
  ...(image ? { imageUrl: photo(image) } : {}),
  ...(spicy ? { spicy } : {}),
  ...(variantGroup ? { variantGroup } : {}),
  ...(variantLabel ? { variantLabel } : {}),
  ...(spiceLevel ? { spiceLevel } : {}),
});

export const MATWONA_CATALOG: CatalogSection[] = [
  {
    id: 'tuna',
    name: 'Olahan Tuna',
    printerStation: 'kitchen',
    items: [
      item(
        'TN-SMT-R',
        'Matwona Sambal Matah Reguler',
        19000,
        'Tuna suwir berbumbu khas dengan nasi, jukut goreng, dan kremesan (porsi reguler).',
        'tuna-matah-reguler.png',
        true,
        'Matwona Tuna Reguler',
        'Sambal Matah',
        'Pedas Level 1',
      ),
      item(
        'TN-SMT-J',
        'Matwona Sambal Matah Jumbo',
        29000,
        'Tuna suwir berbumbu khas dalam porsi jumbo dengan nasi, jukut goreng, dan kremesan.',
        'tuna-matah-jumbo.png',
        true,
        'Matwona Tuna Jumbo',
        'Sambal Matah',
        'Pedas Level 1',
      ),
      item(
        'TN-DAB-R',
        'Matwona Sambal Dabu-Dabu Reguler',
        19000,
        'Tuna suwir dengan sambal dabu-dabu segar, nasi, jukut goreng, dan kremesan.',
        'tuna-dabu-reguler.png',
        true,
        'Matwona Tuna Reguler',
        'Sambal Dabu-Dabu',
        'Pedas Level 1',
      ),
      item(
        'TN-DAB-J',
        'Matwona Sambal Dabu-Dabu Jumbo',
        29000,
        'Tuna suwir dengan sambal dabu-dabu segar dalam porsi jumbo, nasi, jukut goreng, dan kremesan.',
        'tuna-dabu-jumbo.png',
        true,
        'Matwona Tuna Jumbo',
        'Sambal Dabu-Dabu',
        'Pedas Level 1',
      ),
      item(
        'TN-LDG-R',
        'Matwona Lada Garam Reguler',
        19000,
        'Tuna suwir berbumbu lada garam dengan nasi, jukut goreng, dan kremesan.',
        'tuna-lada-reguler.png',
        true,
        'Matwona Tuna Reguler',
        'Lada Garam',
        'Pedas Level 1',
      ),
      item(
        'TN-LDG-J',
        'Matwona Lada Garam Jumbo',
        29000,
        'Tuna suwir berbumbu lada garam dalam porsi jumbo dengan nasi, jukut goreng, dan kremesan.',
        'tuna-lada-jumbo.png',
        true,
        'Matwona Tuna Jumbo',
        'Lada Garam',
        'Pedas Level 1',
      ),
    ],
  },
  {
    id: 'non-spicy',
    name: 'Non-Spicy',
    printerStation: 'kitchen',
    items: [
      item(
        'TN-MYO-R',
        'Matwona Mayo Reguler',
        17000,
        'Olahan tuna dengan mayo, pilihan non-pedas.',
        undefined,
        false,
        'Matwona Mayo',
        'Reguler',
        'Non-Pedas',
      ),
      item(
        'TN-MYO-J',
        'Matwona Mayo Jumbo',
        26000,
        'Olahan tuna dengan mayo, pilihan non-pedas dalam porsi jumbo.',
        undefined,
        false,
        'Matwona Mayo',
        'Jumbo',
        'Non-Pedas',
      ),
    ],
  },
  {
    id: 'bakmie',
    name: 'Bakmie Series',
    printerStation: 'kitchen',
    items: [
      item(
        'BM-AY-LDG',
        'Bakmie Ayam Kampung Lada Garam',
        35000,
        'Mi homemade berbahan tepung mocaf, dengan ayam kampung suwir berbumbu lada garam dan jukut goreng.',
        'bakmie-ayam.png',
        true,
        'Bakmie Ayam Kampung',
        'Original Lada Garam',
        'Pedas Level 1',
      ),
      item(
        'BM-AY-CHO',
        'Bakmie Chilli Oil Ayam Kampung Lada Garam',
        38000,
        'Mi homemade berbahan tepung mocaf, ayam kampung lada garam, jukut goreng, dan chilli oil.',
        'bakmie-ayam-chilli.png',
        true,
        'Bakmie Ayam Kampung',
        'Chilli Oil',
        'Pedas Level 2',
      ),
      item(
        'BM-TN-ORI',
        'Bakmie Tuna Lada Garam',
        35000,
        'Mi homemade berbahan tepung mocaf, dengan tuna suwir berbumbu lada garam dan jukut goreng.',
        'bakmie-tuna.png',
        true,
        'Bakmie Tuna',
        'Original Lada Garam',
        'Pedas Level 1',
      ),
      item(
        'BM-TN-CHO',
        'Bakmie Chilli Oil Tuna Lada Garam',
        38000,
        'Mi homemade berbahan tepung mocaf, tuna lada garam, jukut goreng, dan chilli oil.',
        'bakmie-tuna-chilli.png',
        true,
        'Bakmie Tuna',
        'Chilli Oil',
        'Pedas Level 2',
      ),
      item(
        'BM-AY-ABN',
        'Bakmie Abon Ayam Kampung',
        33000,
        'Bakmie dengan topping abon ayam kampung.',
      ),
    ],
  },
  {
    id: 'nasi-telur',
    name: 'Paket Nasi Telur Barendo',
    printerStation: 'kitchen',
    items: [
      item('TL-NSP', 'Paket Nasi Telur Barendo', 13000, 'Nasi dengan telur barendo renyah.', 'paket-nasi-telur-barendo.png', false, 'Paket Nasi Telur Barendo', 'Original', 'Non-Pedas'),
      item(
        'TL-SMT',
        'Paket Nasi Telur Barendo Matah',
        15000,
        'Nasi dan telur barendo dengan sambal matah.',
        undefined,
        true,
        'Paket Nasi Telur Barendo',
        'Sambal Matah',
        'Pedas Level 2',
      ),
      item(
        'TL-DAB',
        'Paket Nasi Telur Barendo Dabu-Dabu',
        15000,
        'Nasi dan telur barendo dengan sambal dabu-dabu.',
        undefined,
        true,
        'Paket Nasi Telur Barendo',
        'Sambal Dabu-Dabu',
        'Pedas Level 1',
      ),
    ],
  },
  {
    id: 'camilan',
    name: 'Camilan & Dessert',
    printerStation: 'kitchen',
    items: [
      item('CM-SC-ORI', 'Soft Cookies Chocolate', 10000, 'Soft cookies rasa cokelat.'),
      item('CM-RS-GRG', 'Risol Tuna Melt', 10000, 'Risol dengan isian tuna melt.'),
      item(
        'CM-RS-FRZ',
        'Risol Tuna Melt Frozen (Isi 3)',
        28000,
        'Risol tuna melt beku, satu kemasan isi tiga.',
      ),
    ],
  },
  {
    id: 'tambahan',
    name: 'Alacarte & Tambahan',
    printerStation: 'kitchen',
    items: [
      item(
        'TB-TWN-MTH',
        'Xtra Twona Matah',
        12000,
        'Tambahan olahan tuna sambal matah tanpa nasi.',
        undefined,
        true,
        'Xtra Olahan Tuna',
        'Sambal Matah',
        'Pedas Level 2',
      ),
      item(
        'TB-TWN-DAB',
        'Xtra Twona Dabu',
        12000,
        'Tambahan olahan tuna sambal dabu-dabu tanpa nasi.',
        undefined,
        true,
        'Xtra Olahan Tuna',
        'Sambal Dabu-Dabu',
        'Pedas Level 1',
      ),
      item(
        'TB-TWN-LDG',
        'Xtra Twona Lada Garam',
        12000,
        'Tambahan olahan tuna lada garam tanpa nasi.',
        undefined,
        true,
        'Xtra Olahan Tuna',
        'Lada Garam',
        'Pedas Level 1',
      ),
      item('TB-NSP', 'Xtra Nasi', 6000, 'Tambahan nasi putih.'),
      item('TB-CHIPS', 'Xtra Chips', 5000, 'Tambahan chips renyah.'),
      item('TB-SB-MTH', 'Xtra Sambal Matah', 6000, 'Tambahan sambal matah.', undefined, true, 'Xtra Sambal', 'Sambal Matah', 'Pedas Level 2'),
      item('TB-SB-DAB', 'Xtra Sambal Dabu', 6000, 'Tambahan sambal dabu-dabu.', undefined, true, 'Xtra Sambal', 'Sambal Dabu-Dabu', 'Pedas Level 1'),
      item('TB-CHO', 'Xtra Chilli Oil', 6000, 'Tambahan chilli oil.', undefined, true, 'Xtra Sambal', 'Chilli Oil', 'Pedas Level 2'),
      item('TB-JKT-GRG', 'Jukut Goreng', 7000, 'Tambahan jukut goreng.'),
      item('TB-KRM', 'Xtra Kremesan', 3000, 'Tambahan kremesan renyah.'),
    ],
  },
  {
    id: 'kopi',
    name: 'Signature Coffee',
    printerStation: 'bar',
    items: [
      item(
        'MN-KSB',
        'Kopi Susu Butter',
        18000,
        'Kopi susu hangat dengan butter.',
        'kopi-butter.png',
      ),
      item('MN-KSC', 'Kopi Susu Classic', 15000, 'Kopi susu classic hangat.', 'kopi-susu.png', false, 'Kopi Susu Classic', 'Hot (Hangat)'),
      item(
        'MN-KSCI',
        'Kopi Susu Classic Ice',
        17000,
        'Kopi susu classic dingin.',
        'kopi-susu-ice.png',
        false,
        'Kopi Susu Classic',
        'Ice (Dingin)',
      ),
      item('MN-KHC', 'Kopi Hitam Classic', 10000, 'Kopi hitam classic hangat.', 'kopi-hitam.webp', false, 'Kopi Hitam Classic', 'Hot (Hangat)'),
      item(
        'MN-KHCI',
        'Kopi Hitam Classic Ice',
        12000,
        'Kopi hitam classic dingin.',
        'kopi-hitam-ice.png',
        false,
        'Kopi Hitam Classic',
        'Ice (Dingin)',
      ),
      item('MN-KL', 'Kopi Lemon', 17000, 'Kopi dengan lemon.', 'kopi-lemon.png'),
    ],
  },
  {
    id: 'black-tea',
    name: 'Signature Black Tea',
    printerStation: 'bar',
    items: [
      item('MN-BMTH', 'Black Milk Tea Hot', 16000, 'Black milk tea hangat.', 'black-tea-hot.png', false, 'Black Milk Tea', 'Hot (Hangat)'),
      item('MN-BMTI', 'Black Milk Tea Ice', 18000, 'Black milk tea dingin.', 'black-tea-ice.png', false, 'Black Milk Tea', 'Ice (Dingin)'),
    ],
  },
  {
    id: 'minuman',
    name: 'Minuman Segar',
    printerStation: 'bar',
    items: [
      item('MN-IL', 'Ice Lemonade Sweetened', 16000, 'Lemonade dingin, tersedia manis atau original.', undefined, false, 'Ice Lemonade', 'Sweetened (Manis)'),
      item('MN-IL-ORI', 'Ice Lemonade Original', 16000, 'Lemonade dingin, tersedia manis atau original.', undefined, false, 'Ice Lemonade', 'Original'),
      item('MN-LMT', 'Ice Lemon Tea', 16000, 'Teh lemon dingin.', undefined, false, 'Lemon Tea', 'Ice (Dingin)'),
      item('MN-HLT', 'Hot Lemon Tea', 14000, 'Teh lemon hangat.', undefined, false, 'Lemon Tea', 'Hot (Hangat)'),
      item('MN-ETM', 'Sweet Iced Tea', 8000, 'Es teh manis.', undefined, false, 'Sweet Tea', 'Ice (Dingin)'),
      item('MN-HST', 'Hot Sweet Tea', 7000, 'Teh manis hangat.', undefined, false, 'Sweet Tea', 'Hot (Hangat)'),
      item('MN-ETT', 'Plain Iced Tea', 6000, 'Es teh tawar.', undefined, false, 'Plain Tea', 'Ice (Dingin)'),
      item('MN-HPT', 'Hot Plain Tea', 5000, 'Teh tawar hangat.', undefined, false, 'Plain Tea', 'Hot (Hangat)'),
      item('MN-AIR', 'Mineral Water', 6000, 'Air mineral.'),
    ],
  },
];
