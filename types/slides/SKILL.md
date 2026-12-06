# Slides

A slide deck people edit, present and export. Use it for reviews, proposals, status updates, talks and training: a
titled sequence of slides, each with a ready-made layout. You fill in the content; the layout takes care of type sizes,
spacing and alignment, and long text shrinks to fit. People can then edit text in place, reorder slides, change
layouts, present full screen with a presenter view (current and next slide, notes, timer), and export PDF or PPTX
(editable text boxes in PowerPoint / Keynote).

## Files

- `content/deck.json`: the deck (below). Required.
- `content/media/…`: images you add (PNG, JPEG, GIF, WebP or SVG). Optional.

Only paths under `content/` belong to the artifact; anything else is rejected with `path_reserved_by_type`. The deck
must match `schema.json`; publishing one that does not is rejected with `invalid_content`.

```json
{
  "title": "Checkout migration review",
  "aspect": "16:9",
  "theme": { "palette": "ink", "font": "sans" },
  "slides": [
    { "id": "cover", "layout": "title", "title": "Moving checkout to the new cluster", "subtitle": "Launch review · Dec 18 · Payments team" },
    { "id": "ask", "layout": "bullets", "title": "Two decisions for today", "body": "- **Start the rollout on Dec 22?**\n  - Load test, drill and rollback plan are done\n- **Two steps or one?**\n  - We recommend two; see slide 6", "notes": "Put the decisions first so the discussion stays on them." },
    { "id": "p99", "layout": "big-number", "title": "Load test", "number": "−38%", "label": "Checkout P99 latency: 412 ms → 255 ms", "body": "12k QPS for 30 minutes, 0.02% errors, same as today." },
    { "id": "compare", "layout": "two-column", "title": "Old and new", "left": "**Old cluster**\n- 48 bare-metal hosts\n- Scaling takes 2 days", "right": "**New cluster**\n- Kubernetes, autoscaling\n- Scales in 5 minutes" },
    { "id": "drill", "layout": "image-right", "title": "Latency during the drill", "body": "- 14:02 moved 30% of traffic\n- 14:06 done, P99 back under 260 ms", "image": { "src": "content/media/latency.png", "alt": "P99 latency chart during the failover drill" } },
    { "id": "plan", "layout": "table", "title": "Rollout plan", "rows": [["Step", "Traffic", "Starts", "Roll back if"], ["1", "5%", "Dec 22", "Errors > 0.1% for 5 min"], ["2", "30%", "Dec 23", "P99 > 400 ms for 10 min"], ["3", "100%", "Jan 5", "Any core metric degrades"]] },
    { "id": "risks", "layout": "section", "title": "Risks", "subtitle": "Three things most likely to go wrong" },
    { "id": "voice", "layout": "quote", "quote": "The second drill took four minutes end to end, not the fifteen the runbook allows.", "by": "Li Xiang, on-call lead" },
    { "id": "next", "layout": "bullets", "title": "What we need from you", "body": "1. Approve the Dec 22 start\n2. Approve the two-step rollout\n3. Ops confirms the on-call rota by Dec 20" }
  ]
}
```

### Deck

- `title`: string, up to 200 characters. The deck's name (file name of exports; not shown on a slide).
- `aspect`: `"16:9"` (default) or `"4:3"`.
- `theme` (optional):
  - `palette`: `paper` (default; white, near-black text, blue accent), `ink` (white slides, deep navy title and section
    slides), `night` (dark slides), `mist` (cool grey, teal accent), `forest` (green accent, dark green title slides),
    `plum` (purple accent, dark plum title slides).
  - `font`: `sans` (default), `serif` or `mono`. All are system fonts, so they look right offline and in exports.
  - `accent`: `#rrggbb`, overrides the palette's accent (bullets, rules, big numbers, links). It is darkened
    automatically if it would be hard to read on the slide background.
- `slides`: up to 500 slides, shown in this order.

### Slides

Every slide has:

- `id`: 1–64 characters of `A-Z a-z 0-9 _ -`, unique in the deck. **Keep a slide's id when you change it or move
  it**; people's edits are merged by id, and a new slide needs a new id.
- `layout`: one of the layouts below.
- `notes` (optional): speaker notes, plain text up to 20000 characters. Shown under the slide in the editor and in the
  presenter view, and written into the PPTX notes.
- `elements` (optional): free-positioned boxes on top of the layout (see below).

Each layout uses only some fields. A field a layout does not use is allowed by the schema but not shown, so do not
rely on it.

| `layout` | Fields | Use it for |
| --- | --- | --- |
| `title` | `title`, `subtitle` | The opening slide. Large title, smaller line under it (date, team, occasion). |
| `section` | `title`, `subtitle` | A divider between parts of the talk. |
| `bullets` | `title`, `body` | The workhorse: a heading and a short list or paragraph. |
| `two-column` | `title`, `left`, `right` | Before / after, options A / B, pros / cons. Start each column with a `**bold line**` to get a column heading with a rule under it. |
| `image` | `title`, `image`, `caption` | A screenshot, chart or diagram as large as possible. `title` and `caption` are optional. |
| `image-left`, `image-right` | `title`, `body`, `image` | Picture on one half (full bleed), text on the other. |
| `big-number` | `title`, `number`, `label`, `body` | One figure that matters. `title` is a small kicker above it, `label` says what the number is, `body` one line of context. |
| `quote` | `quote`, `by` | A customer, user or colleague in their own words. |
| `table` | `title`, `rows` | A small table. `rows` is an array of rows of strings; the first row is the header. Columns that are all numbers are right-aligned. Up to 30 rows × 10 columns. |
| `blank` | (none) | A slide made only of `elements`: timelines, simple diagrams. |

Field limits: `title` 300 characters, `subtitle` 500, `body` 6000, `left` / `right` 4000, `caption` 500, `number` 40,
`label` 300, `quote` 1200, `by` 200, table cell 400.

`image`: `{ "src": "content/media/chart.png", "alt": "what the picture shows", "fit": "cover" }`. `src` is a path in
this artifact: `content/…` for files you add, or `__oaa/files/…` for files people upload in the editor (keep those as
they are). `fit` is `cover` (default; fills the area, crops the edges) or `contain` (whole picture, may leave margins;
use it for diagrams and screenshots with text near the edges). Always write `alt`.

### Text

All text fields take light Markdown:

- a blank line starts a new paragraph; a single newline is a line break;
- `- item` or `* item` for a bulleted list, `1. item` for a numbered one; indent by two spaces for a second level
  (rendered smaller and muted);
- `**bold**`, `*italic*`, `` `code` ``, `[link text](https://…)` (http, https and mailto only).

No headings, images, tables or HTML inside text: use layouts for those. `\*` writes a literal asterisk.

Each text area has a designed size. When text does not fit it shrinks, down to a floor (about 55% for body text);
past that the editor shows **"Too much text"** on the slide and the overflow is cut off in presentations and
exports. Treat shrinking as a safety net, not a goal.

### Elements

`elements` are absolutely positioned on a 1600×900 canvas (1600×1200 for 4:3), drawn above the layout. Up to 60 per
slide.

```json
{ "id": "step1", "kind": "shape", "shape": "round", "x": 120, "y": 400, "w": 280, "h": 140,
  "text": "**Dec 22**\n5% of traffic", "size": 30, "fill": "accent", "color": "bg" }
```

- `id` (unique within the slide), `kind`: `text`, `shape` or `image`; `x`, `y`, `w`, `h` in canvas pixels.
- `text` (Markdown), `size` (font size in canvas pixels, 8–400; default 32), `bold`, `align` (`left` / `center` /
  `right`; shapes default to center), `valign` (`top` / `middle` / `bottom`; shapes default to middle).
- `color` (text, or the line colour for lines) and `fill` (shapes; `none` for no fill): a theme colour name —
  `fg`, `muted`, `accent`, `bg`, `surface`, `line` — or `#rrggbb`. Prefer theme names: they follow palette changes.
- `shape`: `rect`, `round`, `ellipse` or `line` (a line goes from (x, y) to (x + w, y + h)).
- Images: `src` (required), `alt`, `fit`. Only images have `src`.

Use the layouts first. Reach for `elements` when a slide needs a timeline, a simple process, or a label on top of a
picture.

## Creating one

`describe_type` gives you this text and the schema. Then `create_from_type` with type `slides`, a title, and in
`files`:

- `content/deck.json` with `content` (the JSON text);
- each image as `content/media/<name>.png` with `content_base64`.

Without `files` the artifact starts from a short three-slide sample; replace it.

## Making it look good

- **One idea per slide.** The title says the point ("P99 dropped 38%"), not the topic ("Performance").
- **Lengths that fit without shrinking** (16:9):
  - `title` slide: up to ~20 Chinese characters or ~40 Latin characters; `subtitle` one line.
  - Content slide `title`: one line, ~20 Chinese / ~45 Latin characters (two lines at most).
  - `bullets`: 3–6 items of up to ~30 Chinese / ~70 Latin characters; second-level items for detail, at most two
    under one item. A list of 8 one-liners still fits; a page of paragraphs does not.
  - `two-column`: 3–5 short lines per column.
  - `image-left` / `image-right`: 2–4 short bullets; the text half is narrow.
  - `big-number`: `number` up to ~6 characters (`−38%`, `8 ms`, `$1.2M`, `3×`); the label one line.
  - `quote`: up to ~60 Chinese / ~140 Latin characters.
  - `table`: up to ~6 rows × 5 columns of short cells. More than that belongs in a sheet or an appendix.
  - 4:3 slides are as wide as 16:9 ones (1600 canvas pixels) but taller: the same per line, a few more lines.
- **Vary the rhythm.** Use at least four or five layouts in a deck of ten: open with `title`, divide parts with
  `section`, put a key figure on `big-number`, comparisons on `two-column`, evidence on `image` / `image-right`, and
  end with a clear ask. Avoid ten `bullets` slides in a row.
- **Pick one palette** and stay with it. `paper` and `ink` suit work reviews, `night` a talk on a big screen, `mist`,
  `forest` and `plum` a softer tone. Set `accent` only to match a brand colour.
- **Emphasise sparingly**: bold the few words that carry the slide, not whole lists.
- **Put the talk track in `notes`**, not on the slide.
- Images: wide charts and screenshots on `image`; tall or square pictures on `image-left` / `image-right`. Export
  charts at least 1600 px wide.

## Changing it

Publish a new version of `content/deck.json` (patch mode is enough; add new images in the same publish). Read the
current file first: people may have edited text, reordered, added or removed slides, changed layouts or uploaded
images in the editor, and every change they make there is a new version too.

- Keep their slides, wording and ids unless you are asked to change them. Edit the fields you need and leave the rest.
- Keep `image.src` values that start with `__oaa/files/` as they are.
- To move a slide, move its object in `slides`; to change a layout, change `layout` and fill the fields the new layout
  uses.
- New slides get new ids that are not used anywhere in the deck.

## Presenting and following

Anyone who can open the artifact can present it (full screen; arrows / space / click to advance, `S` for the presenter
view, `Esc` to leave) and export it. While someone presents, others with the artifact open see who is presenting and
can follow along. Presenting does not change the file.

## Common mistakes

- Missing or duplicate slide `id`s, or ids with spaces or dots → `invalid_content`.
- Fields the schema does not know (`subtitle2`, `bullets`, `image_url`, `background`…) → `invalid_content`. There is
  no per-slide colour or background: use the theme.
- `body` written as an array of strings. It is one Markdown string: `"- a\n- b"`.
- `rows` with numbers instead of strings (`["Q1", 42]`) → `invalid_content`; write `"42"`.
- Image `src` pointing to a URL (`https://…`). Images must be files in the artifact: add them under `content/media/`
  with `content_base64`.
- Putting a heading in the body (`# Title`): the `#` is shown literally. Use `title`.
- Text written for a document: long paragraphs shrink to the floor and get cut. Split the slide or move detail to
  `notes`.
- Changing a slide's `id` when editing it, or regenerating the whole deck from scratch: people lose the edits they made
  in the editor.
