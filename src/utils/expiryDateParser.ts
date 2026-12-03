export interface ExpiryDateOcrResult {
  bestDate: string | null;
  candidates: string[];
}

interface ScoredCandidate {
  iso: string;
  score: number;
}

const MONTH_MAP: Record<string, number> = {
  // English
  jan: 1,
  january: 1,
  feb: 2,
  february: 2,
  mar: 3,
  march: 3,
  apr: 4,
  april: 4,
  may: 5,
  jun: 6,
  june: 6,
  jul: 7,
  july: 7,
  aug: 8,
  august: 8,
  sep: 9,
  sept: 9,
  september: 9,
  oct: 10,
  october: 10,
  nov: 11,
  november: 11,
  dec: 12,
  december: 12,
  // Lithuanian (short + nominative + genitive)
  sau: 1,
  saus: 1,
  sausis: 1,
  sausio: 1,
  vas: 2,
  vasaris: 2,
  vasario: 2,
  kov: 3,
  kovas: 3,
  kovo: 3,
  bal: 4,
  balandis: 4,
  balandzio: 4,
  balandžio: 4,
  geg: 5,
  geguze: 5,
  geguzes: 5,
  gegužė: 5,
  gegužės: 5,
  bir: 6,
  birz: 6,
  birž: 6,
  birzelis: 6,
  birzelio: 6,
  birželis: 6,
  birželio: 6,
  lie: 7,
  liep: 7,
  liepa: 7,
  liepos: 7,
  rgp: 8,
  rugp: 8,
  rugpjutis: 8,
  rugpjucio: 8,
  rugpjūtis: 8,
  rugpjūčio: 8,
  rgs: 9,
  rug: 9,
  rugs: 9,
  rugsejis: 9,
  rugsejo: 9,
  rugsėjis: 9,
  rugsėjo: 9,
  spa: 10,
  spal: 10,
  spalis: 10,
  spalio: 10,
  lap: 11,
  lapkr: 11,
  lapkritis: 11,
  lapkricio: 11,
  lapkričio: 11,
  gru: 12,
  gruod: 12,
  gruodis: 12,
  gruodzio: 12,
  gruodžio: 12,
};

const MONTH_NAME_PATTERN = Object.keys(MONTH_MAP)
  .sort((a, b) => b.length - a.length)
  .join('|');

const NAMED_MONTH_DATE_RE = new RegExp(
  `(?<!\\d)(?:(\\d{1,4})\\s*[./\\-\\s]+)?(?<!\\p{L})(${MONTH_NAME_PATTERN})\\.?(?!\\p{L})\\s*[./\\-,\\s]+(\\d{1,4})(?:\\s*[./\\-,\\s]+(\\d{2,4}))?(?!\\d)`,
  'giu'
);

const EXPIRY_KEYWORD_RE =
  /(?:tinka|vartoti|geriausias|galioja|galioj|iki\b|exp\b|expiry|best\s*before|use\s*by|\bbb\b|\bbbe\b|\bmhd\b|mindestens|valid|consume)/i;

const MFG_KEYWORD_RE =
  /(?:pagaminta|\bpag\.?\b|\bmfg\b|\bprod\b|packed|packaged|manufactured|\blot\b|\bbatch\b)/i;

function toValidIsoDate(year: number, month: number, day: number): string | null {
  if (!Number.isInteger(year) || !Number.isInteger(month) || !Number.isInteger(day)) {
    return null;
  }
  if (month < 1 || month > 12) return null;
  const maxDay = new Date(year, month, 0).getDate();
  if (day < 1 || day > maxDay) return null;
  return `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

function normalizeYear(rawYear: number, minYear: number, maxYear: number): number | null {
  const full = rawYear < 100 ? 2000 + rawYear : rawYear;
  if (full < minYear || full > maxYear) return null;
  return full;
}

/**
 * Fixes common inkjet/dot-matrix OCR digit confusions ONLY inside numeric date-like runs
 * (e.g. "2O26.12.O5" -> "2026.12.05", "15.l2.26" -> "15.12.26") without mangling month names.
 */
function normalizeOcrDigitsInNumericSpans(line: string): string {
  return line.replace(
    /(?<![A-Za-zÀ-ž])[0-9OoIl|]{1,4}(?:[./\-\s][0-9OoIl|]{1,4}){1,2}(?![A-Za-zÀ-ž])/g,
    (span) => {
      // Only fix if the span already contains at least two real digits
      const digitCount = (span.match(/\d/g) ?? []).length;
      if (digitCount < 2) return span;
      return span.replace(/[Oo]/g, '0').replace(/[Il|]/g, '1');
    }
  );
}

function extractDatesFromLine(
  rawLine: string,
  minYear: number,
  maxYear: number
): { iso: string; specificity: number }[] {
  const line = normalizeOcrDigitsInNumericSpans(rawLine);
  const found: { iso: string; specificity: number }[] = [];

  const pushIfValid = (y: number | null, m: number, d: number, specificity: number) => {
    if (y === null) return;
    const iso = toValidIsoDate(y, m, d);
    if (iso) found.push({ iso, specificity });
  };

  // 1. ISO / Year-first: YYYY-MM-DD, YYYY.MM.DD, YYYY/MM/DD, YYYY MM DD
  for (const m of line.matchAll(/(?<!\d)(20\d{2})\s*[./\-\s]\s*(\d{1,2})\s*[./\-\s]\s*(\d{1,2})(?!\d)/g)) {
    const y = normalizeYear(Number(m[1]), minYear, maxYear);
    pushIfValid(y, Number(m[2]), Number(m[3]), 3);
  }

  // 2. European / Lithuanian Day-first: DD.MM.YYYY, DD/MM/YYYY, DD-MM-YYYY, DD.MM.YY, DD/MM/YY, DD MM YYYY
  for (const m of line.matchAll(/(?<!\d)(\d{1,2})\s*[./\-]\s*(\d{1,2})\s*[./\-]\s*(\d{2,4})(?!\d)/g)) {
    const a = Number(m[1]);
    const b = Number(m[2]);
    const y = normalizeYear(Number(m[3]), minYear, maxYear);
    if (y === null) continue;
    if (b >= 1 && b <= 12 && a >= 1 && a <= 31) {
      pushIfValid(y, b, a, 3);
    } else if (a >= 1 && a <= 12 && b >= 1 && b <= 31) {
      // Fallback for US MM/DD/YYYY when second number > 12
      pushIfValid(y, a, b, 2);
    }
  }

  // 2b. Space-separated DD MM YYYY or DD MM YY (common on inkjet milk/bread stamps: "15 12 2026" or "15 12 26")
  for (const m of line.matchAll(/(?<!\d)(\d{2})\s+(\d{2})\s+(20\d{2}|\d{2})(?!\d)/g)) {
    const a = Number(m[1]);
    const b = Number(m[2]);
    const y = normalizeYear(Number(m[3]), minYear, maxYear);
    if (y !== null && b >= 1 && b <= 12 && a >= 1 && a <= 31) {
      pushIfValid(y, b, a, 2);
    }
  }

  // 3. Named months: "15 DEC 2026", "15 GRU 26", "DEC 15 2026", "2026 GRU 15", "DEC 2026", "GRU 26"
  for (const m of line.matchAll(NAMED_MONTH_DATE_RE)) {
    const monthKey = m[2].toLowerCase();
    const month = MONTH_MAP[monthKey];
    if (!month) continue;

    const leadNum = m[1] ? Number(m[1]) : null;
    const n1 = Number(m[3]);
    const n2 = m[4] ? Number(m[4]) : null;

    if (leadNum !== null && leadNum >= 1 && leadNum <= 31) {
      // "15 DEC 2026" or "15 DEC 26"
      const y = normalizeYear(n1, minYear, maxYear);
      pushIfValid(y, month, leadNum, 3);
    } else if (leadNum !== null && leadNum >= 2020) {
      // "2026 DEC 15"
      const y = normalizeYear(leadNum, minYear, maxYear);
      pushIfValid(y, month, n1, 3);
    } else if (n2 !== null) {
      // "DEC 15 2026"
      const y = normalizeYear(n2, minYear, maxYear);
      pushIfValid(y, month, n1, 3);
    } else {
      // "DEC 2026" or "DEC 26" -> last day of month
      const y = normalizeYear(n1, minYear, maxYear);
      if (y !== null) {
        const lastDay = new Date(y, month, 0).getDate();
        pushIfValid(y, month, lastDay, 1);
      }
    }
  }

  // 4. Compact 8-digit YYYYMMDD (e.g. "20261215")
  for (const m of line.matchAll(/(?<!\d)(20\d{2})(\d{2})(\d{2})(?!\d)/g)) {
    const y = normalizeYear(Number(m[1]), minYear, maxYear);
    pushIfValid(y, Number(m[2]), Number(m[3]), 2);
  }

  // 5. Month/Year only (only if no full date was matched on the same token): "12/2026", "05.2027", "12/26"
  if (found.length === 0) {
    for (const m of line.matchAll(/(?<!\d)(\d{2})\s*[./\-]\s*(20\d{2}|\d{2})(?!\d)/g)) {
      const month = Number(m[1]);
      const rawY = Number(m[2]);
      // Avoid matching "12.05" (day.month without year) when second part is <= 12
      if (rawY < 100 && rawY <= 23) continue;
      const y = normalizeYear(rawY, minYear, maxYear);
      if (y !== null && month >= 1 && month <= 12) {
        const lastDay = new Date(y, month, 0).getDate();
        pushIfValid(y, month, lastDay, 1);
      }
    }
  }

  return found;
}

/**
 * Extracts and ranks probable expiration dates from OCR lines recognized on food packaging.
 * Handles English, Lithuanian, and European/ISO printed date formats, and distinguishes
 * expiration dates from manufacture/packed dates.
 */
export function extractExpiryDatesFromOcrLines(
  lines: string[],
  referenceDate: Date = new Date()
): ExpiryDateOcrResult {
  const refYear = referenceDate.getFullYear();
  const minYear = refYear - 1;
  const maxYear = refYear + 12;

  const refMidnight = new Date(
    referenceDate.getFullYear(),
    referenceDate.getMonth(),
    referenceDate.getDate()
  ).getTime();

  const bestScoreByIso = new Map<string, number>();

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]?.trim();
    if (!line) continue;

    // Look at current line + immediately preceding line for label context (e.g. "Tinka iki:" above "15.12.2026")
    const context = `${i > 0 ? lines[i - 1] : ''} ${line}`;
    const hasExpiryKeyword = EXPIRY_KEYWORD_RE.test(context);
    const hasMfgKeyword = MFG_KEYWORD_RE.test(line);

    const extracted = extractDatesFromLine(line, minYear, maxYear);
    for (const item of extracted) {
      const [y, mo, d] = item.iso.split('-').map(Number);
      const ts = new Date(y, mo - 1, d).getTime();
      const diffDays = Math.round((ts - refMidnight) / 86_400_000);

      let score = item.specificity * 10;
      if (hasExpiryKeyword) score += 25;
      if (hasMfgKeyword && !hasExpiryKeyword) score -= 30;

      // Realistic expiry window: recently expired (-7d) to +5 years gets a strong boost
      if (diffDays >= 0 && diffDays <= 1825) {
        score += 20;
      } else if (diffDays >= -7 && diffDays < 0) {
        score += 5;
      } else if (diffDays < -30) {
        score -= 25;
      }

      const prev = bestScoreByIso.get(item.iso);
      if (prev === undefined || score > prev) {
        bestScoreByIso.set(item.iso, score);
      }
    }
  }

  const scored: ScoredCandidate[] = Array.from(bestScoreByIso.entries()).map(
    ([iso, score]) => ({ iso, score })
  );

  // Sort by score descending; break ties by latest date (expiry > manufacture date)
  scored.sort((a, b) => {
    if (b.score !== a.score) return b.score - a.score;
    return b.iso.localeCompare(a.iso);
  });

  const candidates = scored.map((s) => s.iso);
  return {
    bestDate: candidates[0] ?? null,
    candidates: candidates.slice(0, 4),
  };
}
