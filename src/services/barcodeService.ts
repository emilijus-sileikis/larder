import { GROCERY_CATEGORY_MAP } from '@/constants/categories';
import {
  getLocalBarcodeProduct,
  saveLocalBarcodeProduct,
} from '@/db/database';
import type { Language } from '@/i18n/translations';
import type { GroceryCategory, PantryLocation } from '@/types/larder';
import { guessGroceryCategory } from '@/utils/recipeParser';

export interface BarcodeLookupResult {
  barcode: string;
  found: boolean;
  source: 'local' | 'openfoodfacts' | 'none';
  name: string;
  category: GroceryCategory;
  location: PantryLocation;
  quantity: number | null;
  unit: string;
  expiresAt: string | null;
}

function parseGs1YyMmDd(yymmdd: string): string | null {
  if (!/^\d{6}$/.test(yymmdd)) return null;
  const yy = Number(yymmdd.slice(0, 2));
  const mm = Number(yymmdd.slice(2, 4));
  let dd = Number(yymmdd.slice(4, 6));
  if (mm < 1 || mm > 12) return null;
  const year = 2000 + yy;
  const lastDay = new Date(year, mm, 0).getDate();
  // GS1 allows day "00" to signify the last day of the month
  if (dd === 0) dd = lastDay;
  if (dd < 1 || dd > lastDay) return null;
  return `${year}-${String(mm).padStart(2, '0')}-${String(dd).padStart(2, '0')}`;
}

/**
 * Extracts a clean product GTIN/barcode and optional expiration date from
 * GS1-128, GS1 DataMatrix, or GS1 Digital Link QR codes (AI 01 + AI 17/15).
 * Standard retail EAN-13/UPC-A barcodes do not encode expiration dates.
 */
export function parseGs1Barcode(raw: string): {
  barcode: string;
  expiresAt: string | null;
} {
  const cleaned = raw.trim().replace(/^\]C1|^\]d2|^\]Q3/, '');

  // 1. GS1 Digital Link URL: https://.../01/04770123456789?17=261231 or /17/261231
  if (/^https?:\/\//i.test(cleaned)) {
    const gtinMatch = cleaned.match(/\/01\/(\d{8,14})/);
    const expMatch = cleaned.match(/[/?&](?:17|15)[=/](\d{6})(?=$|[^\d])/);
    if (gtinMatch) {
      const gtin = gtinMatch[1].replace(/^0(?=\d{13}$)/, '');
      return {
        barcode: gtin,
        expiresAt: expMatch ? parseGs1YyMmDd(expMatch[1]) : null,
      };
    }
  }

  // 2. Human-readable parenthesized GS1: (01)04770123456789(17)261231
  const parenGtin = cleaned.match(/\(01\)(\d{8,14})/);
  const parenExp = cleaned.match(/\((?:17|15)\)(\d{6})/);
  if (parenGtin || parenExp) {
    const gtin = parenGtin
      ? parenGtin[1].replace(/^0(?=\d{13}$)/, '')
      : cleaned;
    return {
      barcode: gtin,
      expiresAt: parenExp ? parseGs1YyMmDd(parenExp[1]) : null,
    };
  }

  // 3. Raw FNC1 / unparenthesized GS1-128 starting with 01 + 14-digit GTIN
  //    followed by AI 17 (expiry) or AI 15 (best before)
  const rawStripped = cleaned.replace(/[\x1d\u001d]/g, '|');
  const rawGtin = rawStripped.match(/^01(\d{14})(.*)$/);
  if (rawGtin) {
    const gtin = rawGtin[1].replace(/^0(?=\d{13}$)/, '');
    const rest = rawGtin[2];
    const expMatch = rest.match(/(?:^|\|)(?:17|15)(\d{6})/);
    return {
      barcode: gtin,
      expiresAt: expMatch ? parseGs1YyMmDd(expMatch[1]) : null,
    };
  }

  return { barcode: cleaned, expiresAt: null };
}

function parseOpenFoodFactsQuantity(raw: unknown): {
  quantity: number | null;
  unit: string;
} {
  if (typeof raw !== 'string') return { quantity: null, unit: '' };
  const match = raw.trim().match(/^(\d+(?:[.,]\d+)?)\s*(g|kg|ml|l|oz|lb)\b/i);
  if (!match) return { quantity: null, unit: '' };
  const qty = Number(match[1].replace(',', '.'));
  if (!Number.isFinite(qty) || qty <= 0) return { quantity: null, unit: '' };
  return { quantity: Math.round(qty * 100) / 100, unit: match[2].toLowerCase() };
}

/**
 * Resolves a scanned barcode:
 * 1. Checks local SQLite barcode_catalog first (100% offline, instant).
 * 2. If not cached locally, tries the free public Open Food Facts API (5s timeout)
 *    and caches any match locally for offline reuse.
 */
export async function lookupBarcodeProduct(
  rawCode: string,
  lang: Language = 'en'
): Promise<BarcodeLookupResult> {
  const { barcode, expiresAt } = parseGs1Barcode(rawCode);
  if (!/^[A-Za-z0-9._-]{3,48}$/.test(barcode)) {
    return {
      barcode,
      found: false,
      source: 'none',
      name: '',
      category: 'pantry_dry',
      location: 'pantry',
      quantity: null,
      unit: '',
      expiresAt,
    };
  }
  const local = await getLocalBarcodeProduct(barcode);
  if (local) {
    return {
      barcode,
      found: true,
      source: 'local',
      name: local.name,
      category: local.category,
      location: local.location,
      quantity: null,
      unit: local.unit,
      expiresAt,
    };
  }

  // Optional online lookup via free Open Food Facts API
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 5000);
  try {
    const url = `https://world.openfoodfacts.org/api/v2/product/${encodeURIComponent(barcode)}.json?fields=product_name,product_name_lt,product_name_en,categories_tags,quantity`;
    const res = await fetch(url, {
      signal: controller.signal,
      headers: {
        'User-Agent': 'LarderApp/1.1 (local-first personal pantry app)',
      },
    });
    if (res.ok) {
      const json = (await res.json()) as {
        status?: number;
        product?: {
          product_name?: string;
          product_name_lt?: string;
          product_name_en?: string;
          categories_tags?: string[];
          quantity?: string;
        };
      };
      const prod = json?.product;
      const rawName =
        (lang === 'lt' ? prod?.product_name_lt : prod?.product_name_en) ||
        prod?.product_name ||
        prod?.product_name_en ||
        prod?.product_name_lt ||
        '';
      const name = rawName.trim();
      if (json.status === 1 && name) {
        const hintText = [name, ...(prod?.categories_tags ?? [])].join(' ');
        const category = guessGroceryCategory(hintText);
        const location = GROCERY_CATEGORY_MAP[category].defaultPantryLocation;
        const { quantity, unit } = parseOpenFoodFactsQuantity(prod?.quantity);

        await saveLocalBarcodeProduct({
          barcode,
          name,
          category,
          location,
          unit,
        });

        return {
          barcode,
          found: true,
          source: 'openfoodfacts',
          name,
          category,
          location,
          quantity,
          unit,
          expiresAt,
        };
      }
    }
  } catch {
    // Offline or timeout — gracefully fall back to manual entry
  } finally {
    clearTimeout(timer);
  }

  return {
    barcode,
    found: false,
    source: 'none',
    name: '',
    category: 'pantry_dry',
    location: 'pantry',
    quantity: null,
    unit: '',
    expiresAt,
  };
}
