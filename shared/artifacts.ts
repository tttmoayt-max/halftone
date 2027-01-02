// Things an agent makes that open beside the chat: pages, drawings, documents and code.
export const KINDS = ["html", "svg", "markdown", "code"] as const;
export type Kind = (typeof KINDS)[number];
export interface ArtifactInfo { id: string; title: string; kind: Kind; language?: string }
export interface Artifact extends ArtifactInfo {
  /** Every version, oldest first. `step` is where in the chat it was made, so going back in the chat takes it away again. */
  versions: { content: string; step: number }[];
}
export const infoOfArtifact = ({ id, title, kind, language }: ArtifactInfo): ArtifactInfo => ({ id, title, kind, ...(language ? { language } : {}) });

const ENDINGS: Record<string, string> = { javascript: "js", typescript: "ts", python: "py", csharp: "cs", "c#": "cs", ruby: "rb", rust: "rs", shell: "sh", bash: "sh", powershell: "ps1", kotlin: "kt", text: "txt", "c++": "cpp", lua: "lua", luau: "luau" };
/** The ending its file gets when it's downloaded. */
export const endingOf = (a: ArtifactInfo) => {
  if (a.kind !== "code") return { html: "html", svg: "svg", markdown: "md" }[a.kind];
  const name = (a.language ?? "").toLowerCase();
  return ENDINGS[name] ?? (/^[a-z0-9]{1,8}$/.test(name) ? name : "txt");
};
