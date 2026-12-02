import assert from "node:assert/strict";
import { decodeSteamMessage, encodeSteamMessage, steamRpcs } from "../../steam/steam-protobuf";

const rpcName = (url: URL) => {
  assert.equal(url.origin, "https://store.steampowered.com");
  assert.ok(url.pathname.startsWith("/um/"));
  return url.pathname.slice(4, -1);
};

export const steamInput = (url: URL, init?: RequestInit) => {
  const rpc = steamRpcs[rpcName(url)];
  const query = url.searchParams.get("input_protobuf_encoded");
  const binary = init?.body instanceof Uint8Array ? init.body : new Uint8Array(Buffer.from(query ?? "", "base64"));
  return decodeSteamMessage<{
    appid?: number;
    categoryid?: string;
    category_name?: string;
    name?: string;
    share_token?: string;
    context: { country_code: string };
    ids: { appid: number }[];
    start_index: number;
    page_size: number;
  }>(rpc.request, binary);
};

export const steamReply = (url: URL | string, data: object, result = "1") => {
  const rpc = steamRpcs[typeof url === "string" ? url : rpcName(url)];
  return new Response(encodeSteamMessage(rpc.response, data), {
    headers: { "content-type": "application/octet-stream", ...(result && { "x-eresult": result }) },
  });
};
