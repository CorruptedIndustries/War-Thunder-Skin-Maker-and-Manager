import { CompressedTexture, DataTexture, LinearFilter, LinearMipmapLinearFilter, NoColorSpace, RGBA_BPTC_Format, RGBA_S3TC_DXT1_Format, RGBA_S3TC_DXT3_Format, RGBA_S3TC_DXT5_Format, RGBAFormat, RepeatWrapping, Texture, UnsignedByteType, type CompressedPixelFormat } from "three";
import { bytes } from "../api.ts";

export const BLOCKS: Record<string, CompressedPixelFormat> = { DXT1: RGBA_S3TC_DXT1_Format, DXT3: RGBA_S3TC_DXT3_Format, DXT5: RGBA_S3TC_DXT5_Format, "BC7 ": RGBA_BPTC_Format };

function finish<T extends Texture>(t: T): T {
  t.colorSpace = NoColorSpace;
  t.minFilter = t.magFilter = LinearFilter;
  t.wrapS = t.wrapT = RepeatWrapping;
  t.generateMipmaps = false;
  t.flipY = false;
  t.needsUpdate = true;
  return t;
}

function texture(name: string, b: ArrayBuffer): Texture & { image: { width: number; height: number } } {
  const d = new DataView(b);
  const [w, h] = [d.getUint32(0, true), d.getUint32(4, true)];
  const code = String.fromCharCode(...new Uint8Array(b, 8, 4));
  const data = new Uint8Array(b, 16);
  if (code === "RGBA") return finish(new DataTexture(data, w, h, RGBAFormat, UnsignedByteType)) as never;
  if (!BLOCKS[code]) throw new Error(`${name} uses a texture format this app cannot show (${code}).`);
  return finish(new CompressedTexture([{ data, width: w, height: h }], w, h, BLOCKS[code])) as never;
}

/** One of the game's own textures with its smaller sizes, as the game stores it. For what is only looked at: it takes an eighth of the room. */
export async function packed(name: string, most = 4096): Promise<Texture & { image: { width: number; height: number } }> {
  const b = await bytes("surface", { name, size: most }), d = new DataView(b), [w, h, levels] = [d.getUint32(0, true), d.getUint32(4, true), Math.max(1, d.getUint32(12, true))], code = String.fromCharCode(...new Uint8Array(b, 8, 4));
  if (code === "RGBA") { const t = texture(name, b); t.generateMipmaps = true; t.minFilter = LinearMipmapLinearFilter; return t; }
  if (!BLOCKS[code]) throw new Error(`${name} uses a texture format this app cannot show (${code}).`);
  const mips: { data: Uint8Array; width: number; height: number }[] = [];
  for (let i = 0, at = 16; i < levels; i++) {
    const [mw, mh] = [Math.max(1, w >> i), Math.max(1, h >> i)], size = Math.ceil(mw / 4) * Math.ceil(mh / 4) * (code === "DXT1" ? 8 : 16);
    if (at + size > b.byteLength) break;
    mips.push({ data: new Uint8Array(b, at, size), width: mw, height: mh }); at += size;
  }
  const t = finish(new CompressedTexture(mips, w, h, BLOCKS[code]));
  if (mips.length > 1) t.minFilter = LinearMipmapLinearFilter;
  t.anisotropy = 8;
  return t as never;
}

/** One of the game's own textures. */
export const stock = async (name: string) => texture(name, await bytes("texture", { name }));

/** A texture file from an installed skin, whatever its kind: the shell reads it, so there is one reader for all of them. */
export async function fromSkin(id: string, name: string, live = false): Promise<Texture & { image: { width: number; height: number } }> {
  return texture(name, await bytes("skin_look", { id, name, live, size: 16384 }));
}
