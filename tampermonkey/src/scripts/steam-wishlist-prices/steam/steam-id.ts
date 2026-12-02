const STEAM_ID_RE = /^7656119\d{10}$/;

const steamId = (value: unknown) =>
  typeof value === "string" && STEAM_ID_RE.test(value) ? value : null;

type StorePage = {
  loaderData?: string[];
  UserConfig?: { logged_in?: boolean; steamid?: string; country_code?: string };
};

type StoreHeader = { steamid?: string; storeBrowseContext?: { country?: string } };

const parseJson = <T>(text?: string | null): T | undefined => {
  try {
    return text ? JSON.parse(text) : undefined;
  } catch {
    return undefined;
  }
};

let pageText: string | null | undefined;
let pageData: StorePage | undefined;
const storePage = () => {
  const text = globalThis.document?.getElementById("valve-ssr-data")?.textContent;
  if (text !== pageText) {
    pageText = text;
    pageData = parseJson<StorePage>(text);
  }
  return pageData;
};

const loaderData = () => {
  const page = (typeof unsafeWindow === "undefined" ? globalThis.window : unsafeWindow) as
    (Window & { SSR?: StorePage }) | undefined;
  // Steam removes the bootstrap element after hydration but keeps the loaders on the page window.
  return page?.SSR?.loaderData ?? storePage()?.loaderData ?? [];
};

let headerText: string | undefined;
let headerData: StoreHeader | undefined;
const storeHeader = () => {
  const text = loaderData()[0];
  if (text !== headerText) {
    headerText = text;
    headerData = parseJson<StoreHeader>(text);
  }
  return headerData;
};

export const loggedInSteamId = () => {
  const headerId = storeHeader()?.steamid;
  if (headerId !== undefined) return steamId(headerId);
  const user = storePage()?.UserConfig;
  return user?.logged_in ? steamId(user.steamid) : null;
};

export const wishlistPageCountry = () =>
  storeHeader()?.storeBrowseContext?.country || storePage()?.UserConfig?.country_code || "US";

export const resolveSteamId = () => {
  const pathname = location.pathname;
  const fromUrl = steamId(pathname.match(/^\/wishlist\/profiles\/(\d+)(?:\/|$)/)?.[1]);
  if (fromUrl) return fromUrl;

  if (/^\/wishlist(?:\/|$)/.test(pathname)) {
    for (const entry of loaderData()) {
      const data = parseJson<{ steamid?: string; filters?: object }>(entry);
      const owner = data?.filters && steamId(data.steamid);
      if (owner) return owner;
    }
  }
  const account = /^\/wishlist\/?$/.test(pathname) && loggedInSteamId();
  if (account) return account;
  throw new Error("当前页找不到 Steam ID，请打开愿望单页面后再试");
};
