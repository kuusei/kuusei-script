import { BinaryReader, BinaryWriter, WireType } from "@bufbuild/protobuf/wire";

type Scalar = "uint32" | "int32" | "uint64" | "int64" | "fixed64" | "bool" | "string";
type Field = readonly [name: string, format: Scalar | Message, repeated?: true];
type Message = Readonly<Record<number, Field>>;

const wireType = (format: Field[1]) => {
  if (format === "fixed64") return WireType.Bit64;
  if (typeof format === "object" || format === "string") return WireType.LengthDelimited;
  return WireType.Varint;
};

export const encodeSteamMessage = (schema: Message, input: object) => {
  const values = input as Record<string, unknown>;
  const writer = new BinaryWriter();
  for (const [number, [name, format, repeated]] of Object.entries(schema)) {
    const value = values[name];
    if (value == null) continue;
    for (const entry of repeated ? value as unknown[] : [value]) {
      writer.tag(Number(number), wireType(format));
      if (typeof format === "object") writer.bytes(encodeSteamMessage(format, entry as object));
      else if (format === "string") writer.string(entry as string);
      else if (format === "bool") writer.bool(entry as boolean);
      else if (format === "uint32" || format === "int32") writer[format](entry as number);
      else writer[format](entry as string);
    }
  }
  return writer.finish();
};

export const decodeSteamMessage = <T>(schema: Message, data: Uint8Array): T => {
  const reader = new BinaryReader(data);
  const output: Record<string, unknown> = {};
  while (reader.pos < reader.len) {
    const [number, wire] = reader.tag();
    const field = schema[number];
    if (!field) {
      reader.skip(wire, number);
      continue;
    }
    const [name, format, repeated] = field;
    // Wishlist category IDs can be encoded as a packed or unpacked array.
    if (repeated && (format === "uint64" || format === "uint32") && wire === WireType.LengthDelimited) {
      const packed = new BinaryReader(reader.bytes());
      const values = (output[name] ??= []) as unknown[];
      while (packed.pos < packed.len) values.push(format === "uint64" ? packed.uint64().toString() : packed.uint32());
      continue;
    }
    if (wire !== wireType(format)) throw new Error("Steam protobuf 字段格式异常");
    const value = typeof format === "object" ? decodeSteamMessage(format, reader.bytes())
      : format === "uint64" || format === "int64" || format === "fixed64" ? reader[format]().toString()
      : reader[format]();
    if (repeated) ((output[name] ??= []) as unknown[]).push(value);
    else output[name] = value;
  }
  return output as T;
};

// Field numbers and scalar types follow Steam's StoreBrowse and Wishlist browser API descriptors.
const context = { 1: ["language", "string"], 3: ["country_code", "string"] } satisfies Message;
const dataRequest = {
  1: ["include_assets", "bool"], 2: ["include_release", "bool"],
  4: ["include_all_purchase_options", "bool"], 10: ["include_basic_info", "bool"],
} satisfies Message;
const assets = {
  1: ["asset_url_format", "string"], 2: ["main_capsule", "string"],
  3: ["small_capsule", "string"], 4: ["header", "string"],
} satisfies Message;
const release = {
  1: ["steam_release_date", "uint32"], 2: ["original_release_date", "uint32"], 4: ["is_coming_soon", "bool"],
} satisfies Message;
const discount = { 3: ["discount_end_date", "uint32"] } satisfies Message;
const purchaseOption = {
  1: ["packageid", "int32"], 2: ["bundleid", "int32"], 3: ["purchase_option_name", "string"],
  5: ["final_price_in_cents", "int64"], 6: ["original_price_in_cents", "int64"],
  8: ["formatted_final_price", "string"], 10: ["discount_pct", "int32"],
  20: ["active_discounts", discount, true], 43: ["included_game_count", "int32"],
} satisfies Message;
const storeItem = {
  2: ["id", "uint32"], 3: ["success", "uint32"], 4: ["visible", "bool"],
  5: ["unvailable_for_country_restriction", "bool"], 6: ["name", "string"],
  9: ["appid", "uint32"], 13: ["is_free", "bool"], 30: ["assets", assets], 31: ["release", release],
  40: ["best_purchase_option", purchaseOption], 41: ["purchase_options", purchaseOption, true],
} satisfies Message;
const app = { 1: ["appid", "uint32"] } satisfies Message;
const sortedItem = { ...app, 4: ["store_item", storeItem], 5: ["category_ids", "uint64", true] } satisfies Message;
const wishlistOwner = { 1: ["steamid", "fixed64"] } satisfies Message;
const category = { 1: ["categoryid", "uint64"], 2: ["name", "string"] } satisfies Message;
const categoryItem = { ...app, 2: ["categoryid", "uint64"] } satisfies Message;
const categories = { 1: ["categories", category, true] } satisfies Message;

type SteamRpc = { request: Message; response: Message; write?: true };
export const steamRpcs: Record<string, SteamRpc> = {
  "Wishlist/GetWishlist": { request: wishlistOwner, response: { 1: ["items", app, true] } },
  "Wishlist/AddToWishlist": { request: app, response: { 1: ["wishlist_count", "uint32"] }, write: true },
  "Wishlist/RemoveFromWishlist": { request: app, response: { 1: ["wishlist_count", "uint32"] }, write: true },
  "Wishlist/GetWishlistSortedFiltered": {
    request: {
      ...wishlistOwner, 2: ["context", context], 3: ["data_request", dataRequest],
      6: ["start_index", "int32"], 7: ["page_size", "int32"], 8: ["share_token", "string"],
    },
    response: { 1: ["items", sortedItem, true] },
  },
  "StoreBrowse/GetItems": {
    request: { 1: ["ids", app, true], 2: ["context", context], 3: ["data_request", dataRequest] },
    response: { 1: ["store_items", storeItem, true] },
  },
  "Wishlist/GetWishlistCategories": { request: {}, response: categories },
  "Wishlist/GetSharedWishlistCategories": { request: { ...wishlistOwner, 2: ["share_token", "string"] }, response: categories },
  "Wishlist/AddWishlistItemCategory": {
    request: { ...categoryItem, 3: ["category_name", "string"] }, response: category, write: true,
  },
  "Wishlist/RemoveWishlistItemCategory": { request: categoryItem, response: category, write: true },
  "Wishlist/RenameWishlistCategory": {
    request: category, response: { 1: ["appids", "uint32", true] }, write: true,
  },
};
