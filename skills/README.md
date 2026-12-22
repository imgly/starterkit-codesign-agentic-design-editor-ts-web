# Styles for the Agentic Design Editor

Each folder here is one style in the composer's style picker. Add a folder and it appears in the picker; no code changes.

## The format

```
skills/
  my-style/
    SKILL.md        # required
    texture.png     # optional files: images, SVGs, fonts
```

`SKILL.md` starts with a frontmatter, then the style in plain Markdown:

```markdown
---
name: My style
description: One line the picker shows under the name.
---

# My style

The rules the agent follows: colours (as hex), typefaces, sizes, layout, what to avoid.
```

- `name` is the picker's label; `description` is the line under it. Both are required: a folder without them is left out, with a warning in the browser console. So is a SKILL.md that contains the text `</agentic-design-editor-style>`, which the page uses to mark where a style ends.
- The folder name is the style's id. The page remembers the picked id across reloads; rename a folder and people's pick falls back to "No style".
- This is the same frontmatter as the CoDesign SDK's own skills.

## What the agent gets

While a style is picked, every message the person sends carries the whole of `SKILL.md` after its frontmatter, plus the URL of each other file in the folder. The agent can place a file by its URL (an image fill, a typeface). The chat shows "Style: <name>" above the message.

Write the rules as you would for a designer: short, concrete, with hex colours and font names. Keep it under about one page: it is sent with every message. Name a file in the text (`texture.png`) when the agent should use it, and say when.

Fonts: a Google Fonts family works by its name. A font file of your own (`.ttf`, `.otf`, `.woff2`) reaches the agent by URL like any file; nobody has tried that yet.

`photobook/` is a full example: a `SKILL.md` and the SVGs it places by URL.

## Try it locally

```sh
npm install
cp .env.template .env   # then fill in the two keys
npm run dev
```

Open the page, pick your style left of the model name in the composer, and send a brief. Edit `SKILL.md` and reload: the dev server serves the new text.
