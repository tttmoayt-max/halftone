export interface Upload { name: string; type: string; data: string; /** For showing pictures before they're sent. */ src?: string }

const MAX_SIDE = 1600;

const base64 = (b: Blob) => new Promise<string>((done, fail) => {
  const r = new FileReader();
  r.onload = () => done(String(r.result).split(",")[1] ?? "");
  r.onerror = () => fail(new Error("That file couldn't be read."));
  r.readAsDataURL(b);
});

/** Makes a picture small enough to send. Bigger ones cost more and Claude sees no more in them. */
export async function shrink(file: Blob, side = MAX_SIDE): Promise<{ type: string; data: string }> {
  const picture = await createImageBitmap(file).catch(() => { throw new Error("That picture couldn't be opened."); });
  const scale = Math.min(1, side / Math.max(picture.width, picture.height));
  if (scale === 1 && file.size < 1_500_000 && /^image\/(jpeg|png|webp)$/.test(file.type)) return { type: file.type, data: await base64(file) };
  const canvas = document.createElement("canvas");
  canvas.width = Math.round(picture.width * scale); canvas.height = Math.round(picture.height * scale);
  const g = canvas.getContext("2d")!;
  g.fillStyle = "#fff"; g.fillRect(0, 0, canvas.width, canvas.height); // JPEG has no see-through
  g.drawImage(picture, 0, 0, canvas.width, canvas.height);
  const small = await new Promise<Blob | null>((r) => canvas.toBlob(r, "image/jpeg", 0.88));
  if (!small) throw new Error("That picture couldn't be opened.");
  return { type: "image/jpeg", data: await base64(small) };
}

export async function readUpload(file: File): Promise<Upload> {
  const { name } = file;
  if (file.type.startsWith("image/") && file.type !== "image/svg+xml") {
    const p = await shrink(file);
    return { name, ...p, src: `data:${p.type};base64,${p.data}` };
  }
  if (file.size > 10_000_000) throw new Error(`${name} is too large. The limit is 10 MB.`);
  if (file.type === "application/pdf" || /\.pdf$/i.test(name)) return { name, type: "application/pdf", data: await base64(file) };
  const data = await file.text();
  if (data.includes("\0") || data.includes("\ufffd")) throw new Error(`${name} isn't a picture, PDF or text file.`);
  if (data.length > 1_000_000) throw new Error(`${name} is too long to attach.`);
  if (!data) throw new Error(`${name} is empty.`);
  return { name, type: "text/plain", data };
}

export function saveFile(name: string, text: string | string[], type = "application/json") {
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob([text].flat(), { type }));
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}
export const fileName = (s: string) => s.replace(/[^\p{L}\p{N}]+/gu, "-").replace(/^-|-$/g, "").toLowerCase() || "halftone";
