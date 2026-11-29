import { getDomain, getPublicSuffix } from "tldts";

/**
 * Curated brands that phishing commonly imitates.
 * - `domains`: organizational domains that may earn the verified-brand trust
 *   signal. Exact match only: trust is never granted by a name pattern.
 * - `label`: the registrable label used only to *avoid* false risk findings
 *   for regional domains (amazon.sa, dhl.de, ...). It never grants trust.
 * - `names`: display-name patterns (whole words, case-insensitive).
 */
export type Brand = {
  name: string;
  domains: string[];
  labels: string[];
  names: RegExp;
};

export const BRANDS: Brand[] = [
  {
    name: "Google",
    domains: ["google.com", "youtube.com", "withgoogle.com"],
    labels: ["google", "youtube"],
    names: /\b(google|gmail|youtube)\b/i,
  },
  {
    name: "Microsoft",
    domains: [
      "microsoft.com",
      "microsoftonline.com",
      "office.com",
      "office365.com",
      "microsoft365.com",
      "azure.com",
      "xbox.com",
      "skype.com",
    ],
    labels: ["microsoft", "office365", "microsoftonline"],
    names: /\b(microsoft|office\s?365|outlook|onedrive|sharepoint|azure)\b/i,
  },
  {
    name: "Apple",
    domains: ["apple.com"],
    labels: ["apple"],
    names: /\b(apple|icloud|app store|itunes)\b/i,
  },
  {
    name: "Amazon",
    domains: [
      "amazon.com",
      "amazon.sa",
      "amazon.ae",
      "amazon.co.uk",
      "amazon.de",
      "amazon.fr",
      "amazon.in",
      "amazon.ca",
      "amazon.co.jp",
      "amazonaws.com",
    ],
    labels: ["amazon", "amazonaws"],
    names: /\b(amazon|aws|prime video)\b/i,
  },
  {
    name: "PayPal",
    domains: ["paypal.com"],
    labels: ["paypal"],
    names: /\bpaypal\b/i,
  },
  {
    name: "Netflix",
    domains: ["netflix.com"],
    labels: ["netflix"],
    names: /\bnetflix\b/i,
  },
  {
    name: "Meta",
    domains: [
      "facebook.com",
      "facebookmail.com",
      "instagram.com",
      "whatsapp.com",
      "meta.com",
      "metamail.com",
    ],
    labels: ["facebook", "facebookmail", "instagram", "whatsapp"],
    names: /\b(facebook|instagram|whatsapp)\b/i,
  },
  {
    name: "LinkedIn",
    domains: ["linkedin.com"],
    labels: ["linkedin"],
    names: /\blinkedin\b/i,
  },
  {
    name: "GitHub",
    domains: ["github.com"],
    labels: ["github"],
    names: /\bgithub\b/i,
  },
  {
    name: "Dropbox",
    domains: ["dropbox.com", "dropboxmail.com"],
    labels: ["dropbox", "dropboxmail"],
    names: /\bdropbox\b/i,
  },
  {
    name: "DocuSign",
    domains: ["docusign.com", "docusign.net"],
    labels: ["docusign"],
    names: /\bdocu\s?sign\b/i,
  },
  {
    name: "Adobe",
    domains: ["adobe.com", "adobesign.com"],
    labels: ["adobe", "adobesign"],
    names: /\badobe\b/i,
  },
  {
    name: "DHL",
    domains: ["dhl.com"],
    labels: ["dhl"],
    names: /\bdhl\b/i,
  },
  {
    name: "FedEx",
    domains: ["fedex.com"],
    labels: ["fedex"],
    names: /\bfedex\b/i,
  },
  {
    name: "Binance",
    domains: ["binance.com"],
    labels: ["binance"],
    names: /\bbinance\b/i,
  },
  {
    name: "Coinbase",
    domains: ["coinbase.com"],
    labels: ["coinbase"],
    names: /\bcoinbase\b/i,
  },
];

/**
 * Free mailbox providers. Passing DMARC here proves only that a real free
 * mailbox sent the message, never that an organization did.
 */
export const FREEMAIL_DOMAINS = new Set([
  "gmail.com",
  "googlemail.com",
  "outlook.com",
  "hotmail.com",
  "live.com",
  "msn.com",
  "yahoo.com",
  "ymail.com",
  "icloud.com",
  "me.com",
  "mac.com",
  "aol.com",
  "proton.me",
  "protonmail.com",
  "gmx.com",
  "gmx.net",
  "mail.com",
  "yandex.com",
  "yandex.ru",
  "zoho.com",
]);

/** Registrable (organizational) domain, using the Public Suffix List. */
export function orgDomain(host: string | null | undefined) {
  if (!host) return null;
  const clean = host.trim().toLowerCase().replace(/\.$/, "");
  return getDomain(clean) || clean || null;
}

function registrableLabel(org: string) {
  return org.split(".")[0];
}

/** Brand whose verified domains include this organizational domain. */
export function brandForDomain(org: string | null) {
  if (!org) return null;
  return BRANDS.find((brand) => brand.domains.includes(org)) || null;
}

/**
 * True when the domain plausibly belongs to the brand. Used only to suppress
 * risk findings, never to grant trust. Besides the exact brand domains, a
 * brand label on a country-code domain (amazon.sa, dhl.de, amazon.co.uk)
 * counts; a brand label on another generic TLD (paypal.xyz) does not.
 */
export function domainMatchesBrand(org: string | null, brand: Brand) {
  if (!org) return false;
  if (brand.domains.includes(org)) return true;
  const suffix = getPublicSuffix(org) || "";
  const countryCode = /^[a-z]{2}$/.test(suffix.split(".").at(-1) || "");
  return countryCode && brand.labels.includes(registrableLabel(org));
}

export function brandInDisplayName(name: string | null) {
  if (!name) return null;
  return BRANDS.find((brand) => brand.names.test(name)) || null;
}

/** Cyrillic and Greek letters that look like Latin ones. */
const CONFUSABLES: Record<string, string> = {
  а: "a",
  в: "b",
  е: "e",
  к: "k",
  м: "m",
  н: "h",
  о: "o",
  р: "p",
  с: "c",
  т: "t",
  у: "y",
  х: "x",
  і: "i",
  ј: "j",
  ѕ: "s",
  ԁ: "d",
  һ: "h",
  ӏ: "l",
  ԛ: "q",
  ԝ: "w",
  ɡ: "g",
  А: "A",
  В: "B",
  Е: "E",
  К: "K",
  М: "M",
  Н: "H",
  О: "O",
  Р: "P",
  С: "C",
  Т: "T",
  Х: "X",
  У: "Y",
  І: "I",
  Ј: "J",
  Ѕ: "S",
  α: "a",
  ο: "o",
  ν: "v",
  ρ: "p",
  τ: "t",
  υ: "u",
  ι: "i",
  κ: "k",
  ε: "e",
  Α: "A",
  Β: "B",
  Ε: "E",
  Η: "H",
  Ι: "I",
  Κ: "K",
  Μ: "M",
  Ν: "N",
  Ο: "O",
  Ρ: "P",
  Τ: "T",
  Χ: "X",
  Υ: "Y",
  Ζ: "Z",
};

/** Single letters joined by spaces or dots ("P a y P a l", "P.a.y.P.a.l"). */
const SPACED_LETTERS = /(?:\b\p{L}[\s.\-_*·]+){2,}\p{L}\b/gu;

/**
 * Brand named in a display name, also when it is disguised with look-alike
 * letters, invisible characters, spacing, or digits (G00gle, PayPaI).
 * `obfuscated` is true when the brand appears only after normalization, which
 * is a deliberate trick, not an accident.
 */
export function displayNameBrandMatch(name: string | null) {
  if (!name) return null;
  const direct = brandInDisplayName(name);
  if (direct) return { brand: direct, obfuscated: false };
  const base = name
    .normalize("NFKC")
    .replace(/\p{Cf}/gu, "")
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .replace(/./gu, (char) => CONFUSABLES[char] || char);
  const despaced = base.replace(SPACED_LETTERS, (run) =>
    run.replace(/[\s.\-_*·]+/g, ""),
  );
  const digits = (value: string) =>
    value
      .replace(/(?<=\p{Ll})I|I(?=\p{Ll})/gu, "l")
      .replace(/0/g, "o")
      .replace(/1/g, "l")
      .replace(/3/g, "e")
      .replace(/5/g, "s")
      .replace(/\$/g, "s")
      .replace(/@/g, "a");
  for (const variant of [base, despaced, digits(base), digits(despaced)]) {
    const brand = brandInDisplayName(variant);
    if (brand) return { brand, obfuscated: true };
  }
  return null;
}

/**
 * A brand label inside a domain that is not the brand's own domain, for
 * example paypal-security.example or google-verify.example (combosquatting).
 */
export function brandEmbeddedInDomain(org: string | null) {
  if (!org) return null;
  const label = registrableLabel(org);
  return (
    BRANDS.find(
      (brand) =>
        !domainMatchesBrand(org, brand) &&
        brand.labels.some(
          (item) => item.length >= 4 && label.includes(item) && label !== item,
        ),
    ) || null
  );
}

export function isFreemail(org: string | null) {
  return Boolean(org && FREEMAIL_DOMAINS.has(org));
}

/**
 * Punycode, non-ASCII, or a brand-like spelling on a domain that does not
 * belong to that brand. The brand's own domains (google.com, paypal.com, ...)
 * are never look-alikes, even though the patterns match their names.
 */
export function likelyLookalike(host: string) {
  if (/xn--/i.test(host) || /[^\x00-\x7F]/.test(host)) return true;
  if (
    !/(?:paypa[1l]|micr[o0]s[o0]ft|g[o0]{2}gle|app1e|amaz[o0]n|netf[1l]ix)/i.test(
      host,
    )
  )
    return false;
  const org = orgDomain(host);
  return !BRANDS.some((brand) => domainMatchesBrand(org, brand));
}
