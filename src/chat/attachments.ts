// Images attached in the chat: the lines that tell the agent their upload uris, read back to show a sent message.

export interface Attached {
  name: string;
  /** Its address in the upload library, `agentic-design-editor-upload:…`. */
  uri: string;
}

export const MAX_ATTACH_BYTES = 25 * 1024 * 1024;

const HEADER =
  "Attached photos (also in the person's uploads, `ly.img.image.upload`; place them by this uri):";
const LINE = /^- (.+): (agentic-design-editor-upload:\S+)$/;

const TYPE_NAMES: Record<string, string> = {
  'image/jpeg': 'JPEG',
  'image/png': 'PNG',
  'image/webp': 'WebP',
  'image/svg+xml': 'SVG',
  'image/bmp': 'BMP',
  'image/gif': 'GIF'
};

const oneLine = (name: string) => name.replace(/\s+/g, ' ').trim() || 'image';

export function withAttachments(
  text: string,
  files: readonly Attached[]
): string {
  if (files.length === 0) return text;
  const block = [
    HEADER,
    ...files.map((f) => `- ${oneLine(f.name)}: ${f.uri}`)
  ].join('\n');
  return text === '' ? block : `${text}\n\n${block}`;
}

export function splitAttachments(message: string): {
  text: string;
  files: Attached[];
} {
  const at = message.lastIndexOf(HEADER);
  if (at === -1 || (at !== 0 && !message.slice(0, at).endsWith('\n\n')))
    return { text: message, files: [] };
  const lines = message.slice(at + HEADER.length + 1).split('\n');
  const matches = lines.map((l) => LINE.exec(l));
  if (lines.length === 0 || matches.some((m) => m === null))
    return { text: message, files: [] };
  return {
    text: message.slice(0, Math.max(0, at - 2)),
    files: matches.map((m) => ({ name: m![1]!, uri: m![2]! }))
  };
}

/** One line of a pasted text names the file: the name itself, or a path ending in it. */
const namesFile = (text: string, name: string) =>
  text
    .split(/\r\n|\r|\n/)
    .some(
      (line) =>
        line === name || line.endsWith(`/${name}`) || line.endsWith(`\\${name}`)
    );

/** A paste is text when its text is more than the pasted files' names or paths: copied cells or slides carry a picture too. */
export function pasteIsText(text: string, fileNames: readonly string[]) {
  const words = text.trim();
  let decoded = words;
  try {
    decoded = decodeURIComponent(words);
  } catch {
    // Not a URI: the text as it is.
  }
  return (
    words !== '' &&
    !fileNames.some((n) => namesFile(words, n) || namesFile(decoded, n))
  );
}

const megabytes = (n: number) => `${(n / 1024 / 1024).toFixed(1)} MB`;

/** Why this file cannot be attached, for the person; none when it can. */
export function attachProblem(
  file: { name: string; type: string; size: number },
  accepted: readonly string[]
): string | undefined {
  if (!accepted.includes(file.type)) {
    const kinds = [
      ...new Set(accepted.map((t) => TYPE_NAMES[t]).filter((t) => t))
    ];
    const list =
      kinds.length > 1
        ? `${kinds.slice(0, -1).join(', ')} or ${kinds.at(-1)}`
        : (kinds[0] ?? 'supported');
    return `${file.name} is not an image. Attach a ${list} image.`;
  }
  if (file.size > MAX_ATTACH_BYTES)
    return `${file.name} is too large (${megabytes(file.size)}). Attach images up to ${MAX_ATTACH_BYTES / 1024 / 1024} MB.`;
  return undefined;
}
