const STORE_ORIGIN = "https://store.steampowered.com";

export const isSteamAppId = (appid: number) => Number.isInteger(appid) && appid > 0 && appid <= 0xffffffff;

export const steamAppUrl = (appid: number) => `${STORE_ORIGIN}/app/${appid}`;

export const parseWishlistLinks = (input: string) => {
  const appids = new Set<number>();
  const invalid: { line: number; text: string }[] = [];
  for (const [index, value] of input.split(/\r\n?|\n/).entries()) {
    const text = value.trim();
    if (!text) continue;
    let appid = 0;
    try {
      const url = new URL(text);
      if (url.origin === STORE_ORIGIN && !url.username && !url.password) {
        appid = Number(url.pathname.match(/^\/app\/([1-9]\d*)(?:\/[^/]+)?\/?$/)?.[1]);
      }
    } catch {
      // The import field accepts one complete Steam store URL per line.
    }
    if (isSteamAppId(appid)) appids.add(appid);
    else invalid.push({ line: index + 1, text });
  }
  return { appids: [...appids], invalid };
};
