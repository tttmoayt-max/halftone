/** The files in a .zip, unpacked one at a time so a big export isn't all in memory. */
export async function zipFiles(zip: Blob): Promise<{ name: string; size: number; text: () => Promise<string> }[]> {
  const view = async (from: number, to: number) => new DataView(await zip.slice(from, to).arrayBuffer());
  const broken = () => new Error("That zip file is damaged or didn't finish downloading. Download it again.");
  const big = (d: DataView, i: number) => Number(d.getBigUint64(i, true));

  const tailAt = Math.max(0, zip.size - 65_600);
  const tail = await view(tailAt, zip.size);
  let end = tail.byteLength - 22;
  while (end >= 0 && tail.getUint32(end, true) !== 0x06054b50) end--;
  if (end < 0) throw broken();
  let size = tail.getUint32(end + 12, true), start = tail.getUint32(end + 16, true);
  if ((size === 0xffffffff || start === 0xffffffff || tail.getUint16(end + 10, true) === 0xffff) && end >= 20 && tail.getUint32(end - 20, true) === 0x07064b50) {
    const at = big(tail, end - 12); // very large zips keep the real numbers in a second record
    const more = await view(at, at + 56);
    size = big(more, 40); start = big(more, 48);
  }
  const d = await view(start, start + size);
  const files = [];
  for (let i = 0; i + 46 <= d.byteLength && d.getUint32(i, true) === 0x02014b50;) {
    const flags = d.getUint16(i + 8, true), method = d.getUint16(i + 10, true);
    let packed = d.getUint32(i + 20, true), full = d.getUint32(i + 24, true), at = d.getUint32(i + 42, true);
    const nameEnd = i + 46 + d.getUint16(i + 28, true), extraEnd = nameEnd + d.getUint16(i + 30, true);
    const name = new TextDecoder().decode(new Uint8Array(d.buffer, i + 46, nameEnd - i - 46));
    for (let x = nameEnd; x + 4 <= extraEnd; x += 4 + d.getUint16(x + 2, true)) {
      if (d.getUint16(x, true) !== 1) continue;
      let v = x + 4;
      if (full === 0xffffffff) { full = big(d, v); v += 8; }
      if (packed === 0xffffffff) { packed = big(d, v); v += 8; }
      if (at === 0xffffffff) at = big(d, v);
    }
    files.push({ name, size: full, text: async () => {
      if (flags & 1) throw new Error("That zip file has a password. Unpack it first, then choose the .json file inside.");
      const head = await view(at, at + 30);
      if (head.byteLength < 30 || head.getUint32(0, true) !== 0x04034b50) throw broken();
      const from = at + 30 + head.getUint16(26, true) + head.getUint16(28, true);
      const data = zip.slice(from, from + packed);
      if (method === 0) return data.text();
      if (method !== 8) throw broken();
      return new Response(data.stream().pipeThrough(new DecompressionStream("deflate-raw"))).text().catch(() => { throw broken(); });
    } });
    i = extraEnd + d.getUint16(i + 32, true);
  }
  return files;
}
