// The composer's styles: one folder each under skills/, and how a picked one reaches the agent in the turn's text.

import { parseSkillFrontmatter } from './frontmatter.js';

export interface Skill {
  /** The folder's name: what the pick stores. */
  id: string;
  /** The picker's line, from the frontmatter's `name`. */
  name: string;
  description: string;
  /** SKILL.md after its frontmatter. */
  body: string;
  /** The folder's other files, each with the absolute URL the page serves it at. */
  files: Array<{ path: string; url: string }>;
}

const TAG = 'agentic-design-editor-style';
const FOLDER = /(?:^|\/)skills\/([^/]+)\/(.+)$/;

/**
 * The skills from `skills/<id>/SKILL.md` texts and the URLs of their other files (both keyed by path, as Vite's glob
 * gives them), sorted by name. A SKILL.md without `name` and `description`, or holding the closing tag, is left out with a warning.
 */
export function skillsFrom(
  texts: Readonly<Record<string, string>>,
  urls: Readonly<Record<string, string>>,
  base: string
): Skill[] {
  const skills: Skill[] = [];
  for (const [path, text] of Object.entries(texts)) {
    const id = FOLDER.exec(path)?.[1];
    const meta = parseSkillFrontmatter(text);
    if (id === undefined || meta === null) {
      console.warn(
        `agentic design editor: ${path} is left out: it needs a frontmatter with name and description`
      );
      continue;
    }
    if (text.includes(`</${TAG}>`)) {
      console.warn(
        `agentic design editor: ${path} is left out: it contains </${TAG}>`
      );
      continue;
    }
    const files = Object.entries(urls)
      .map(([p, url]) => ({ match: FOLDER.exec(p), url }))
      .filter(({ match }) => match?.[1] === id && match[2] !== 'SKILL.md')
      .map(({ match, url }) => ({
        path: match![2],
        url: new URL(url, base).href
      }))
      .sort((a, b) => a.path.localeCompare(b.path));
    skills.push({
      id,
      name: meta.name,
      description: meta.description,
      body: text.replace(/^---\r?\n[\s\S]*?\r?\n---\r?\n?/, '').trim(),
      files
    });
  }
  return skills.sort((a, b) => a.name.localeCompare(b.name));
}

const KEY = 'agentic-design-editor.style';

/** The kept pick while its folder is still there; else none. */
export function startStyle(
  stored: string | null,
  skills: readonly Skill[]
): string | null {
  return skills.some((s) => s.id === stored) ? stored : null;
}

export function storedStyle(storage: Pick<Storage, 'getItem'>): string | null {
  try {
    return storage.getItem(KEY);
  } catch {
    return null;
  }
}

export function storeStyle(
  storage: Pick<Storage, 'setItem' | 'removeItem'>,
  id: string | null
): void {
  try {
    if (id === null) storage.removeItem(KEY);
    else storage.setItem(KEY, id);
  } catch {
    // Storage refused (private mode, quota): the pick holds until the page closes.
  }
}

const LEAD = new RegExp(
  `^<${TAG} (?:name="([^"]*)"|none)>[\\s\\S]*?</${TAG}>\\n\\n`
);

const label = (name: string) => name.replace(/["\r\n]+/g, ' ').trim();

/**
 * What the agent receives for a message: the typed text alone, or after a block with the picked skill, or, the turn
 * after the person dropped a style, after one line that says so. `stated` is the style the conversation last carried.
 */
export function turnText(
  text: string,
  skill: Skill | undefined,
  stated: string | null | undefined
): string {
  if (skill !== undefined) {
    const files =
      skill.files.length === 0
        ? ''
        : `\n\nThe style's files, to use by URL in edit:\n${skill.files.map((f) => `- ${f.path}: ${f.url}`).join('\n')}`;
    return `<${TAG} name="${label(skill.name)}">\nThe person picked this style in the composer. Follow it for this design unless their message asks otherwise.\n\n${skill.body}${files}\n</${TAG}>\n\n${text}`;
  }
  if (typeof stated === 'string')
    return `<${TAG} none>\nThe person removed the style "${label(stated)}". From now on, follow only their messages; keep the design as it stands unless they ask for a change.\n</${TAG}>\n\n${text}`;
  return text;
}

/** A user message as the agent received it: the typed text, and the style it carried (null: removed; absent: none). */
export function splitTurnText(sent: string): {
  text: string;
  style?: string | null;
} {
  const lead = LEAD.exec(sent);
  if (lead === null) return { text: sent };
  return {
    text: sent.slice(lead[0].length),
    style: lead[1] ?? null
  };
}

/** The style the newest message that named one carried: its name, null for a removal, undefined if none did. */
export function statedStyle(
  messages: readonly unknown[]
): string | null | undefined {
  for (let i = messages.length - 1; i >= 0; i--) {
    const m = messages[i] as { role?: unknown; content?: unknown };
    if (m.role !== 'user') continue;
    const text =
      typeof m.content === 'string'
        ? m.content
        : Array.isArray(m.content)
          ? m.content
              .map((p: { type?: unknown; text?: unknown }) =>
                p.type === 'text' && typeof p.text === 'string' ? p.text : ''
              )
              .join('')
          : '';
    const { style } = splitTurnText(text);
    if (style !== undefined) return style;
  }
  return undefined;
}
