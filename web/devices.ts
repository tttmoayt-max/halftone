/** Microphones and speakers, by name. Names stay hidden until the person has allowed the microphone once. */
export async function deviceNames(kind: "audioinput" | "audiooutput"): Promise<string[]> {
  const all = await navigator.mediaDevices?.enumerateDevices().catch(() => []) ?? [];
  return [...new Set(all.filter((d) => d.kind === kind && d.label && !["default", "communications"].includes(d.deviceId)).map((d) => d.label))];
}
export async function deviceId(kind: "audioinput" | "audiooutput", name: string): Promise<string | undefined> {
  if (!name) return undefined;
  const all = await navigator.mediaDevices?.enumerateDevices().catch(() => []) ?? [];
  return all.find((d) => d.kind === kind && d.label === name && !["default", "communications"].includes(d.deviceId))?.deviceId;
}
/** Opens the chosen microphone, or the default one if it isn't connected. */
export async function openMic(name: string): Promise<{ mic: MediaStream; missing: boolean }> {
  const id = await deviceId("audioinput", name);
  const mic = await navigator.mediaDevices.getUserMedia({ audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true, autoGainControl: true, ...(id ? { deviceId: { exact: id } } : {}) } });
  return { mic, missing: !!name && !id };
}
