// Modified by Agental: new file in the Agental white-label of Rakazo (Apache-2.0, see NOTICE).
import type { ComputerSize } from "../computers/computer.js";

/** The one own-key plan a brand sells: its price, and the computer time and size it includes. */
export type OwnKeyPlan = {
  name: string;
  monthlyPriceCents: number;
  /** Null offers the plan monthly only. */
  annualPriceCents: number | null;
  /** What the plan may spend on computers each month. */
  computerAllowanceCents: number;
  /** The largest computer size the plan runs. */
  computerSize: ComputerSize;
};

/**
 * The white-label in one place. Everything a person sees that names the product, links to its
 * site or identifies its apps reads from here, so the code underneath stays as upstream wrote it
 * and an upstream sync does not fight a rename. Internal names (packages, storage keys, headers,
 * environment variables, database roles) are deliberately not part of a brand.
 */
export type Brand = {
  /** The product name people see. */
  name: string;
  /** One line under the name: page description, install prompt, store listing. */
  description: string;
  site: string;
  links: { privacy: string; terms: string; support: string };
  /** Native app identifiers. Changing one makes a new app listing, so they are set once. */
  appIds: { ios: string; android: string; desktop: string; scheme: string };
  /** The hosted app the desktop app opens first; "" asks where to connect instead. */
  cloudUrl: string;
  /** Where the mobile apps are listed; "" until a listing exists, which hides its links. */
  stores: { ios: string; android: string; androidApk: string };
  /** Whether the brand ships its own colors, fonts and corners (`brand/theme/theme.json`). */
  themed: boolean;
  /** Folder under the web app's public files holding this brand's icons ("" keeps upstream's). */
  iconPath: string;
  /** The mark beside the name: Agental's ink square or Humanic's red dot. */
  mark: "square" | "dot";
  /** Which ready-made bots it offers; "humanic" also gives a new account the whole team. */
  bots: "agental" | "humanic";
  /** Prompts that ask people to star or support the upstream project. */
  upstreamPromos: boolean;
  /** Where the code this product is built from lives, for the open-source credits. */
  source: { name: string; url: string; license: string };
  /**
   * The one own-key plan this brand sells, in place of the billing configuration's tiers; null
   * sells the configured tiers. It takes Standard's place, the plan every organization starts on.
   */
  ownKeyPlan: OwnKeyPlan | null;
  /** The most credits an organization that has not paid yet may buy at once; null is no limit. */
  firstPurchaseMaxCents: number | null;
};

/** The name the upstream code and its translation catalogs are written in. */
export const UPSTREAM_NAME = "Rakazo";

const UPSTREAM: Brand = {
  name: UPSTREAM_NAME,
  description: "Your team of always-on agents.",
  site: "https://rakazo.com",
  links: {
    privacy: "https://rakazo.com/privacy/",
    terms: "https://rakazo.com/terms/",
    support: "https://rakazo.com/docs/troubleshooting",
  },
  appIds: {
    ios: "com.rakazo.app",
    android: "com.rakazo.app",
    desktop: "dev.rakazo.desktop",
    scheme: "rakazo",
  },
  cloudUrl: "https://app.rakazo.com",
  stores: {
    ios: "https://apps.apple.com/app/rakazo/id6801531099",
    android: "https://play.google.com/store/apps/details?id=com.rakazo.app",
    androidApk: "https://github.com/elie222/rakazo/releases/download/android/rakazo.apk",
  },
  themed: false,
  iconPath: "",
  mark: "square",
  bots: "agental",
  upstreamPromos: true,
  source: { name: UPSTREAM_NAME, url: "https://github.com/elie222/rakazo", license: "Apache-2.0" },
  ownKeyPlan: null,
  firstPurchaseMaxCents: 10_000,
};

const AGENTAL: Brand = {
  name: "Agental",
  description: "Your operator and bots, working on your business.",
  site: "https://agental.com",
  links: {
    privacy: "https://agental.com/privacy",
    terms: "https://agental.com/terms",
    support: "https://agental.com/book-a-call",
  },
  appIds: {
    ios: "com.agental.app",
    android: "com.agental.app",
    desktop: "com.agental.desktop",
    scheme: "agental",
  },
  // Supplied by the deployment once they exist: see `brandAddresses`.
  cloudUrl: "",
  stores: { ios: "", android: "", androidApk: "" },
  themed: true,
  iconPath: "/brand/agental",
  mark: "square",
  bots: "agental",
  upstreamPromos: false,
  source: UPSTREAM.source,
  // $99 a month or ten months a year, with the computer time and size of upstream's $99 tier.
  ownKeyPlan: {
    name: "Own Key",
    monthlyPriceCents: 9900,
    annualPriceCents: 99000,
    computerAllowanceCents: 4000,
    computerSize: "xlarge",
  },
  // The Operator plan is $200 a month, so a first purchase has to reach it.
  firstPurchaseMaxCents: null,
};

/** Chosen with `RAKAZO_BRAND=humanic`: the same app for Humanic, beside Agental. */
const HUMANIC: Brand = {
  ...AGENTAL,
  name: "Humanic",
  description: "Your podcast and content team, working from your conversations.",
  site: "https://www.humanicspace.com",
  links: {
    privacy: "https://www.humanicspace.com/privacy",
    terms: "https://www.humanicspace.com/terms",
    support: "https://www.humanicspace.com",
  },
  appIds: {
    ios: "com.humanicspace.app",
    android: "com.humanicspace.app",
    desktop: "com.humanicspace.desktop",
    scheme: "humanic",
  },
  iconPath: "/brand/humanic",
  mark: "dot",
  bots: "humanic",
  // Humanic's prices are not decided. Until they are, billing offers upstream's plans and limit.
  ownKeyPlan: null,
  firstPurchaseMaxCents: UPSTREAM.firstPurchaseMaxCents,
};

/** Set by the web build (`define` in apps/web/vite.config.ts); absent everywhere else. */
declare const __RAKAZO_BRAND__: string | undefined;
/** Node and the mobile bundler have it; a browser does not. */
declare const process: { env: Record<string, string | undefined> } | undefined;

type Settings = Record<string, string | undefined>;
const httpsUrl = (value: string | undefined): string => {
  const url = value?.trim() ?? "";
  return /^https:\/\/\S+$/.test(url) ? url : "";
};

/**
 * Where a white-label's hosted app and store listings are. They do not exist when the code is
 * written, so the deployment names them: `RAKAZO_CLOUD_URL`, `BRAND_IOS_STORE_URL`,
 * `BRAND_ANDROID_STORE_URL` and `BRAND_ANDROID_APK_URL`. Anything unset, or not an https
 * address, stays "", which hides the links that would open it.
 */
export function brandAddresses(settings: Settings = {}): Pick<Brand, "cloudUrl" | "stores"> {
  return {
    cloudUrl: httpsUrl(settings.RAKAZO_CLOUD_URL),
    stores: {
      ios: httpsUrl(settings.BRAND_IOS_STORE_URL),
      android: httpsUrl(settings.BRAND_ANDROID_STORE_URL),
      androidApk: httpsUrl(settings.BRAND_ANDROID_APK_URL),
    },
  };
}

/**
 * The same settings as the mobile app carries them. Its bundler builds in only variables named
 * `EXPO_PUBLIC_*`, and only where each is written out in full, so they are listed one by one.
 */
function mobileSettings(): Settings {
  if (typeof process === "undefined") return {};
  return {
    RAKAZO_CLOUD_URL: process.env.EXPO_PUBLIC_API_URL,
    BRAND_IOS_STORE_URL: process.env.EXPO_PUBLIC_BRAND_IOS_STORE_URL,
    BRAND_ANDROID_STORE_URL: process.env.EXPO_PUBLIC_BRAND_ANDROID_STORE_URL,
    BRAND_ANDROID_APK_URL: process.env.EXPO_PUBLIC_BRAND_ANDROID_APK_URL,
  };
}

/**
 * `RAKAZO_BRAND=upstream` keeps the upstream identity. The repository's own unit and end-to-end
 * suites run that way (vitest.config.ts and the testkit harness), so tests written upstream keep
 * passing after every sync; builds and deployments of this branch leave it unset and get the
 * white-label. Servers read the variable when they start; the web app has it built in.
 */
function selectedBrand(): Brand {
  const built = typeof __RAKAZO_BRAND__ === "string" ? __RAKAZO_BRAND__ : "";
  const env = (globalThis as { process?: { env?: Record<string, string | undefined> } }).process
    ?.env;
  const chosen = built || env?.RAKAZO_BRAND;
  if (chosen === "upstream") return UPSTREAM;
  const mobile = mobileSettings();
  const named = Object.fromEntries(
    Object.keys(mobile).map((name) => [name, env?.[name] ?? mobile[name]]),
  );
  return { ...(chosen === "humanic" ? HUMANIC : AGENTAL), ...brandAddresses(named) };
}

export const BRAND: Brand = selectedBrand();
export const BRANDS = { upstream: UPSTREAM, agental: AGENTAL, humanic: HUMANIC } as const;

/**
 * The link schemes the mobile app answers to. The brand's own scheme comes first: it is the one
 * people, other apps and the app's own native links use. The upstream scheme stays registered
 * until a build has been tested on devices, so a link made by an older build still opens.
 */
export function appSchemes(brand: Brand = BRAND): string[] {
  return [...new Set([brand.appIds.scheme, UPSTREAM.appIds.scheme])];
}

const UPSTREAM_WORD = new RegExp(`\\b${UPSTREAM_NAME}\\b`, "g");

/** Text written upstream, with the product named as this brand names it. */
export function brandText(text: string, brand: Brand = BRAND): string {
  return brand.name === UPSTREAM_NAME ? text : text.replace(UPSTREAM_WORD, brand.name);
}

/**
 * A compiled translation, branded. A compiled message is a string, or a list of strings and
 * placeholders `[name, type, options]` whose options hold more compiled messages; only the
 * strings a person reads are touched, never a placeholder's name or type.
 */
function brandCompiledMessage<T>(message: T, brand: Brand = BRAND): T {
  if (brand.name === UPSTREAM_NAME) return message;
  if (typeof message === "string") return brandText(message, brand) as T;
  if (!Array.isArray(message)) return message;
  return message.map((part: unknown) => {
    if (typeof part === "string") return brandText(part, brand);
    if (!Array.isArray(part)) return part;
    const [name, type, options] = part as [unknown, unknown, unknown];
    if (!options || typeof options !== "object" || Array.isArray(options)) return part;
    const branded = Object.fromEntries(
      Object.entries(options).map(([key, value]) => [key, brandCompiledMessage(value, brand)]),
    );
    return [name, type, branded];
  }) as T;
}

/** A whole catalog (`{ id: compiled message }`), branded. */
export function brandCatalog<T extends Record<string, unknown>>(
  catalog: T,
  brand: Brand = BRAND,
): T {
  if (brand.name === UPSTREAM_NAME) return catalog;
  return Object.fromEntries(
    Object.entries(catalog).map(([id, message]) => [id, brandCompiledMessage(message, brand)]),
  ) as T;
}

/** The parts of an Expo config a brand changes. Everything else passes through as written. */
type MobileConfig = {
  name?: string;
  slug?: string;
  owner?: string;
  scheme?: string | string[];
  android?: unknown;
  extra?: { eas?: { projectId?: string } } & Record<string, unknown>;
  updates?: { url?: string } & Record<string, unknown>;
};

/** The Expo account and project a brand's builds and over-the-air updates belong to. */
type MobileProject = { owner?: string; projectId?: string };

/**
 * `apps/mobile/app.json` as this brand ships it: its name, link schemes, app and extension
 * identifiers, and the permission prompts that name the product. The file itself stays as
 * upstream wrote it. The upstream Expo project is never carried over: a build of another brand
 * that kept it would take upstream's over-the-air updates.
 */
export function brandMobileConfig<T extends MobileConfig>(
  config: T,
  project: MobileProject = {},
  brand: Brand = BRAND,
): T {
  if (brand.name === UPSTREAM_NAME) return config;
  const upstream = UPSTREAM.appIds;
  const { android, ...rest } = config;
  const result = {
    ...(renamed(rest, upstream.ios, brand.appIds.ios, brand) as T),
    ...(android === undefined
      ? {}
      : { android: renamed(android, upstream.android, brand.appIds.android, brand) }),
    name: brand.name,
    slug: brand.appIds.scheme,
    scheme: appSchemes(brand),
  };
  // Never upstream's project: its identifier is dropped whether or not this brand has one yet.
  const eas = { ...result.extra?.eas, projectId: project.projectId };
  if (!project.projectId) delete eas.projectId;
  result.extra = { ...result.extra, eas };
  if (project.projectId) {
    result.updates = { ...result.updates, url: `https://u.expo.dev/${project.projectId}` };
  } else {
    delete result.updates;
  }
  if (project.owner) result.owner = project.owner;
  else delete result.owner;
  return result;
}

/** Every string in `value`, with app identifiers swapped and product sentences renamed. */
function renamed(value: unknown, from: string, to: string, brand: Brand): unknown {
  if (typeof value === "string") {
    const swapped = value.split(from).join(to);
    // A sentence names the product; a path or identifier that happens to contain it does not.
    return /\s/.test(swapped) ? brandText(swapped, brand) : swapped;
  }
  if (Array.isArray(value)) return value.map((item) => renamed(item, from, to, brand));
  if (value && typeof value === "object") {
    return Object.fromEntries(
      Object.entries(value).map(([key, item]) => [key, renamed(item, from, to, brand)]),
    );
  }
  return value;
}
