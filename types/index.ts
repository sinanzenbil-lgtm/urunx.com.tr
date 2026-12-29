export type TransactionType = 'IN' | 'OUT';
export type TransactionKind = 'NORMAL' | 'RETURN' | 'OPENING';

export interface Customer {
    id: string;
    customerCode?: string;
    name: string;
    address?: string;
    phone?: string;
    createdAt?: string;
    openingBalance?: number;   // + alacak açılışı, - borç açılışı
    openingBalanceDate?: string;
    // Yeni borç/alacak kurgusu
    creditTotal?: number;      // toplam satış - satış iade (alacak doğuran)
    collectionTotal?: number;  // toplam tahsilat
    creditBalance?: number;    // kalan alacak = creditTotal - collectionTotal
    debtTotal?: number;        // toplam alış (borç doğuran)
    paymentTotal?: number;     // toplam ödeme
    debtBalance?: number;      // kalan borç = debtTotal - paymentTotal
    // Eski alanlar (geriye dönük): bazı ekranlar sadece var olmasını bekleyebilir
    salesTotal?: number;
    balance?: number;
}

export interface Transaction {
    id: string;
    date: string; // ISO string
    type: TransactionType;
    kind?: TransactionKind;
    quantity: number;
    channel?: 'Pazaryeri' | 'Perakende' | 'Toptan';
    unitPrice?: number;   // gerçekleşen birim satış fiyatı (OUT için)
    totalPrice?: number;  // gerçekleşen toplam tutar (OUT için) => unitPrice * quantity
    customerId?: string;
    customerName?: string;
    customerCode?: string;
}

export type PaymentMethod = 'Banka' | 'Nakit' | 'Diğer';

export interface CustomerPayment {
    id: string;
    customerId: string;
    date: string;
    amount: number;
    direction?: 'IN' | 'OUT'; // IN=tahsilat, OUT=ödeme
    method: PaymentMethod;
    description?: string;
    createdAt?: string;
}

export interface CompanySettings {
    companyName: string;
    tradeName: string;
    address: string;
    phone: string;
    email: string;
    logo?: string;
    stockInterestMonthlyRate?: number; // Aylık faiz oranı (%)
    updatedAt?: string;
}

/** Ayarlar > Yedekleme kutusundaki paket seçenekleri */
export interface BackupOptions {
    /** Ürün görselleri ve logo, pakete ayrı resim dosyaları olarak eklensin */
    images: boolean;
    /** Excel ile açılabilen CSV tabloları eklensin */
    csv: boolean;
    /** Tek dosyadan geri yükleme yapan SQL betiği eklensin (görseller gömülü) */
    sql: boolean;
    /** Üye hesapları (şifre özetleri dahil) eklensin */
    members: boolean;
}

export const DEFAULT_BACKUP_OPTIONS: BackupOptions = {
    images: true,
    csv: true,
    sql: true,
    members: true,
};

export interface StockItem {
    id: string;
    barcode: string;
    stockCode?: string;
    name: string;
    image?: string;
    description?: string;
    brand?: string;
    vatRate: number;
    buyPrice: number;
    sellPrice: number;
    quantity: number;
    transactions: Transaction[];
    createdAt: string;
    updatedAt: string;
}

export type QuoteStatus = 'HAZIRLANDI' | 'GONDERILDI' | 'ONAYLANDI' | 'REDDEDILDI';

export const QUOTE_STATUS_OPTIONS: { key: QuoteStatus; label: string }[] = [
    { key: 'HAZIRLANDI', label: 'Hazırlandı' },
    { key: 'GONDERILDI', label: 'Gönderildi' },
    { key: 'ONAYLANDI', label: 'Onaylandı' },
    { key: 'REDDEDILDI', label: 'Reddedildi' },
];

/** Teklif satırı (ürün bilgileri teklif anında kopyalanır, görsel ürün tablosundan okunur) */
export interface QuoteItem {
    id: string;
    quoteId?: string;
    itemId?: string | null;
    name: string;
    stockCode?: string | null;
    barcode?: string | null;
    brand?: string | null;
    image?: string | null;
    buyPrice: number;   // teklif anındaki alış fiyatı (bilgi amaçlı, PDF'e yazılmaz)
    unitPrice: number;  // teklif edilen KDV hariç birim fiyat
    quantity: number;
    vatRate: number;    // %
    lineSubtotal: number; // unitPrice * quantity
    lineVat: number;      // lineSubtotal * vatRate / 100
    lineTotal: number;    // lineSubtotal + lineVat
    sortOrder?: number;
}

export interface Quote {
    id: string;
    quoteNo: string;
    customerId?: string | null;
    customerName: string;
    customerCode?: string | null;
    customerAddress?: string | null;
    customerPhone?: string | null;
    date: string;          // ISO
    validUntil?: string | null;
    note?: string | null;
    status: QuoteStatus;
    subtotal: number;
    vatTotal: number;
    grandTotal: number;
    itemCount?: number;
    items?: QuoteItem[];
    createdAt?: string;
    updatedAt?: string;
}

/** Teklif formu ayarları (liste sayfasındaki Ayarlar düğmesinden düzenlenir, PDF'te kullanılır) */
export interface QuoteSettings {
    /** Küçük üst başlık, örn. "FİYAT TEKLİFİ" */
    subtitle: string;
    /** Ana başlık, örn. "TEKLİF FORMU" */
    title: string;
    /** Yeni teklifte geçerlilik tarihi = teklif tarihi + gün */
    validityDays: number;
    /** Yeni teklif formunda not alanına önceden yazılan metin */
    defaultNote: string;
    /** PDF "Açıklama / Koşullar" bölümündeki maddeler (her satır bir madde). {gecerlilik} yerine geçerlilik tarihi yazılır. */
    terms: string;
    updatedAt?: string;
}

export const DEFAULT_QUOTE_SETTINGS: QuoteSettings = {
    subtitle: 'FİYAT TEKLİFİ',
    title: 'TEKLİF FORMU',
    validityDays: 15,
    defaultNote: '',
    terms: 'Fiyatlar Türk Lirası (₺) cinsindendir; KDV tutarları ayrıca gösterilmiştir.\nBu teklif {gecerlilik} tarihine kadar geçerlidir.',
};

/** Navbar / yetki anahtarları (URL segment ile eşleşir) */
export type MenuRouteKey =
    | 'ozet'
    | 'giris'
    | 'iade'
    | 'cikis'
    | 'satis'
    | 'cari'
    | 'teklif'
    | 'urunler'
    | 'hareketler'
    | 'ara'
    | 'sayim'
    | 'raporlar'
    | 'ayarlar';

export const ALL_MENU_KEYS: MenuRouteKey[] = [
    'ozet',
    'giris',
    'iade',
    'cikis',
    'satis',
    'cari',
    'teklif',
    'urunler',
    'hareketler',
    'ara',
    'sayim',
    'raporlar',
    'ayarlar',
];

/** Sonradan eklenen menüler: eski tam yetkili hesaplara otomatik açılır */
export const LATER_ADDED_MENU_KEYS: MenuRouteKey[] = ['teklif', 'sayim'];

/** Her üyede yetkiden bağımsız açık olan menüler */
export const ALWAYS_ON_MENU_KEYS: MenuRouteKey[] = ['teklif'];

export const MENU_ROUTE_OPTIONS: { key: MenuRouteKey; label: string }[] = [
    { key: 'ozet', label: 'Özet' },
    { key: 'giris', label: 'Stok Giriş' },
    { key: 'iade', label: 'İade' },
    { key: 'cikis', label: 'Hızlı Çıkış' },
    { key: 'satis', label: 'Satış' },
    { key: 'cari', label: 'Cari Takip' },
    { key: 'teklif', label: 'Teklif' },
    { key: 'urunler', label: 'Ürün Listesi' },
    { key: 'hareketler', label: 'Hareketler' },
    { key: 'ara', label: 'Stok Ara' },
    { key: 'sayim', label: 'Sayım' },
    { key: 'raporlar', label: 'Raporlar' },
    { key: 'ayarlar', label: 'Ayarlar' },
];

/** Son bir aydaki en yeni bağımsız sayım. */
export interface RecentCount {
    id: string;
    revision: string;
    lastAddition: CountAddition | null;
    /** Sayım günü, Türkiye saatiyle: YYYY-AA-GG */
    day: string;
    quantity: number;
    countedBy: string;
    countedAt: string;
}

/**
 * Sayım ekranında gösterilen ürün. Stok adedi ve fiyat bilerek yoktur:
 * sayan kişi sistemdeki adedi görmeden sayar (kör sayım).
 */
export interface CountItem {
    description: string;
    id: string;
    name: string;
    barcode: string;
    stockCode: string;
    brand: string;
    image: string;
    recentCount: RecentCount | null;
}

export interface CountSearchResult {
    success: boolean;
    items: CountItem[];
    exactCount: number;
    hasMore: boolean;
    error?: string;
}

export interface CountAddition {
    day: string;
    at: string;
    by: string;
    before: number;
    quantity: number;
}

/** Tek bir sayım kaydı. Üstüne ekleme ilk sayımın tarihini korur. */
export interface StockCountEntry {
    additions: CountAddition[];
    id: string;
    /** Sayım günü, Türkiye saatiyle: YYYY-AA-GG */
    day: string;
    itemId: string | null;
    name: string;
    barcode: string;
    stockCode: string;
    brand: string;
    quantity: number;
    countedBy: string;
    createdAt: string;
}

/**
 * Geçmiş Sayımlar'daki satır: sayım kaydı + stok karşılaştırması. Stok bilgisi yalnızca
 * bu ekrana gönderilir; sayım yapılan ekranda (kör sayım) kullanılmaz.
 */
export interface StockCountReportEntry extends StockCountEntry {
    revision: string;
    /** Bu kayıt son eşitlendiğinde sayılan adet. */
    matchedQuantity: number | null;
    /** Kaydedildiği andaki sistem stoğu; bu bilgi tutulmadan önceki kayıtlarda null */
    stockAtCount: number | null;
    /** Şu anki sistem stoğu; ürün silinmişse null */
    currentStock: number | null;
}

export interface StockSyncPreview {
    entryId: string;
    itemId: string;
    name: string;
    barcode: string;
    stockCode: string;
    day: string;
    countedAt: string;
    quantity: number;
    stockAtCount: number;
    movementCount: number;
    incoming: number;
    outgoing: number;
    before: number;
    after: number;
    revision: string;
    blockedReason: string | null;
}

export interface DailySyncPreview {
    day: string;
    ready: StockSyncPreview[];
    skipped: { entryId: string; name: string; code: string; reason: string }[];
    synced: number;
    aligned: number;
}

export interface StockSyncRecord extends StockSyncPreview {
    id: string;
    syncedAt: string;
    syncedBy: string;
}

export interface CountDifference extends StockSyncRecord {
    unitCost: number | null;
    amount: number | null;
    estimated: boolean;
}

export interface DifferenceFilters {
    from?: string;
    to?: string;
    basis?: string;
    direction?: string;
    order?: string;
}

export interface DifferenceSummary {
    count: number;
    products: number;
    plusCount: number;
    minusCount: number;
    plus: number;
    minus: number;
    net: number;
    cost: {
        plus: number | null;
        minus: number | null;
        net: number | null;
        missing: number;
        estimated: number;
    } | null;
}

export interface UndoSyncPreview {
    id: string;
    itemId: string;
    revision: string;
    before: number;
    after: number;
    current: number;
    restored: number;
    incoming: number;
    outgoing: number;
    blockedReason: string | null;
}

/** Geçmiş Sayımlar listesindeki bir gün. */
export interface StockCountDay {
    pendingCount: number;
    skippedCount: number;
    mergedCount: number;
    day: string;
    entryCount: number;
    productCount: number;
    totalQuantity: number;
    lastAt: string;
}

export interface User {
    id?: string;
    email?: string;
    username?: string;
    firstName?: string;
    lastName?: string;
    companyName: string;
    /** Tanımlı değil veya boş: tüm menüler (eski oturumlar) */
    menuRoutes?: MenuRouteKey[];
    salesPerakende?: boolean;
    salesToptan?: boolean;
}

export type AdminRole = 'owner' | 'admin' | 'member';

export type MemberPublic = {
    adminRole: AdminRole;
    id: string;
    username: string;
    firstName: string;
    lastName: string;
    menuRoutes: MenuRouteKey[];
    salesPerakende: boolean;
    salesToptan: boolean;
};

export interface StockStore {
    items: StockItem[];
    /** items[].transactions dolu mu? (hafif senkronizasyonda boş gelir) */
    itemsHaveTransactions: boolean;
    user: User | null;
    isAuthenticated: boolean;
    dbSyncStatus: 'idle' | 'syncing' | 'synced' | 'error';
    addItem: (item: StockItem) => void;
    updateItem: (id: string, updates: Partial<StockItem>) => void;
    removeItem: (id: string) => void;
    addTransaction: (itemId: string, transaction: Transaction) => void;
    getItemByBarcode: (barcode: string) => StockItem | undefined;
    searchItems: (query: string) => StockItem[];
    login: (user: User) => void;
    logout: () => void;
    setItems: (items: StockItem[], withTransactions?: boolean) => void;
    setDbSyncStatus: (status: StockStore['dbSyncStatus']) => void;
    removeTransactions: (ids: string[]) => void;
}
