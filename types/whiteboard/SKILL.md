# Whiteboard

An infinite canvas the team works on together: sticky notes, shapes, free text, arrows, frames and images. People pan,
zoom, drag, connect and retype things in the app, and see each other's cursors live. Use it for planning boards,
retrospectives, brainstorms, user-journey maps, process and architecture sketches, decision trees: anything that is
better laid out in space than written top to bottom. For prose use a document; for rows of data use a database or
sheet; for a talk use slides.

## Files

The artifact's own files live under `content/`:

- `content/board.json` — the board (required, checked against `schema.json`).
- `content/media/…` — images you add (PNG, JPEG, GIF, WebP or SVG), uploaded with `content_base64` (SVG can be
  plain `content`). People's own uploads from the app are stored as `__oaa/files/<id>/<name>`.

```json
{
  "title": "Sprint 14 retro",
  "elements": [
    { "id": "f-good", "kind": "frame", "x": 0, "y": 0, "w": 480, "h": 520, "title": "Went well", "color": "green" },
    { "id": "n1", "kind": "note", "x": 40, "y": 72, "w": 180, "h": 180, "text": "Release went out on Friday", "color": "green" },
    { "id": "s1", "kind": "shape", "shape": "rect", "x": 600, "y": 72, "w": 200, "h": 100, "text": "Ship", "color": "blue" },
    { "id": "a1", "kind": "arrow", "from": { "id": "n1" }, "to": { "id": "s1" }, "label": "then" },
    { "id": "t1", "kind": "text", "x": 600, "y": -80, "text": "Next steps", "size": "l" }
  ]
}
```

### Coordinates and order

- Canvas pixels: `x` grows to the right, `y` grows downwards; `(x, y)` is an element's top-left corner. Negative
  coordinates are fine. The app opens zoomed to fit everything, so absolute position does not matter, only layout.
- The order of `elements` is the stacking order (later is on top). Frames are always drawn beneath everything else,
  whatever their position in the list; put them first anyway.
- Numbers may have decimals; keep them to whole numbers on a 20 px grid when you lay things out.

### Elements

Every element has `id` (1–64 of `A-Z a-z 0-9 _ -`, unique on the board) and `kind`. No other fields than the ones
below are allowed.

| kind | fields | notes |
|---|---|---|
| `frame` | `x, y, w, h`, `title?`, `color?` | A titled area. Everything lying **fully inside** its rectangle moves with it. The title is drawn inside the top-left corner: keep the first 64 px of the frame free. |
| `note` | `x, y, w, h`, `text?`, `color?`, `author?` | A sticky note. Text wraps and shrinks to fit (from about `min(w, h) / 9` px down to 8 px). Default color `yellow`. `author` is shown small at the bottom (people's names on retro notes). |
| `shape` | `shape`, `x, y, w, h`, `text?`, `color?` | `shape` is `rect`, `ellipse` or `diamond`. Text is centered and shrinks to fit. Without `color` it is a white box with a gray outline. |
| `text` | `x, y`, `text`, `w?`, `size?`, `color?` | Free text, no background. `size`: `s` 14 px, `m` 20 px (default), `l` 30 px bold, `xl` 44 px bold. Without `w` each paragraph is one line; with `w` it wraps at that width. Height follows the text (line height 1.32). |
| `arrow` | `from`, `to`, `label?`, `color?`, `route?`, `line?`, `heads?` | `from` / `to` are `{ "id": "<element id>" }` (bound: follows the element when it moves, attaches to its outline) or `{ "x": 0, "y": 0 }` (a free point). Bind both ends whenever there is something to connect. `route`: `straight` (default) or `elbow` (right angles between facing sides). `line`: `solid` (default) or `dashed`. `heads`: `end` (default), `both`, `none`. `label` sits on the middle of the line. Arrows cannot bind to arrows. |
| `image` | `x, y, w, h`, `src`, `alt?` | `src` is a path in the artifact: `content/media/<file>` or `__oaa/files/…`. No URLs. The image fills the box (cropped to it if the proportions differ), so give `w`/`h` the image's aspect ratio. |

Colors (`color`): `yellow`, `orange`, `red`, `pink`, `purple`, `blue`, `teal`, `green`, `gray`. Notes use soft paper
tones, shapes a light tint with an outline of the same hue, text and arrows the strong hue. Light and dark themes are
handled by the app.

Text is plain text: no Markdown. `\n` makes a new line. Limits: 5000 elements, 5000 characters of text per element,
200 for titles and labels.

## Making a good board

Lay the board out like a designer would, on a grid. These sizes look right at 100 % zoom:

- **Notes** 200 × 200 (square, the default), or 400 × 96 for one-line action items. Leave 20 px between notes. Keep
  a note to one thought: ≤ 60 characters of English or ≤ 30 Chinese characters reads at full size; longer text
  shrinks. Put long explanations in a `text` element with `w` instead.
- **Frames** around each group: 40 px padding on the sides and bottom, and 72 px from the frame's top to the first
  row (the title sits in the top 64 px). Frames side by side 60 px apart, in rows 60 px apart. Give every frame a
  short title (2–5 words).
- **A heading** above everything: a `text` with size `xl` at the top-left, and a `s` / `gray` line under it with the
  date, people and purpose (about 70 px below the heading's `y`).
- **Flows**: shapes 200–240 × 100–110 in a row, 100 px apart, centers on one line; connect consecutive steps with
  arrows. Decisions are `diamond` (220 × 140, centered on the same line), start/end or people `ellipse`, steps
  `rect`. Use `route: "elbow"` for arrows that go around a corner, `line: "dashed"` for optional or informational
  links, a `label` of one or two words on branches ("yes", "no", "input").
- **Color carries meaning, not decoration.** Pick 3–5 colors and keep them consistent: e.g. green = goals / went
  well, red / orange = risks / problems, blue = facts / decisions, yellow = ideas / actions, purple = questions /
  research, gray = notes and context. One color per frame where it helps (`frame.color` tints the frame).
- **Size of a board**: a useful board has 15–80 elements in 3–6 frames. Do not draw the whole document as notes; one
  note per idea, one frame per question.
- Keep elements apart: nothing should overlap except elements inside frames. Check that every element of a frame
  fits fully inside it (otherwise it will not move with the frame).

### Recipes

- **Retrospective**: frames "Went well" (green), "To improve" (orange), "Ideas" (yellow), "Actions" (blue, notes
  400 × 96 with `author`). Notes 200 × 200 in 2–3 columns.
- **Planning**: frames for goals, risks, actions, plus a wide roadmap frame below with a left-to-right flow of
  shapes per month or milestone; arrows from risks to the actions that address them.
- **User journey**: one frame per stage left to right, each with a `text` (`m`) describing the stage, notes for
  pain points (red) and opportunities (green) below it.
- **Architecture / process**: shapes for components (rect), stores (ellipse), decisions (diamond); arrows with
  labels for calls or data; frames for boundaries (services, teams).

## A complete example

```json
{
  "title": "Sprint 14 retro",
  "elements": [
    { "id": "f-well", "kind": "frame", "x": 0, "y": 140, "w": 480, "h": 540, "title": "Went well", "color": "green" },
    { "id": "f-improve", "kind": "frame", "x": 540, "y": 140, "w": 480, "h": 540, "title": "To improve", "color": "orange" },
    { "id": "f-actions", "kind": "frame", "x": 1080, "y": 140, "w": 480, "h": 540, "title": "Actions", "color": "blue" },
    { "id": "t-title", "kind": "text", "x": 0, "y": 0, "text": "Sprint 14 retro", "size": "xl" },
    { "id": "t-sub", "kind": "text", "x": 2, "y": 72, "text": "Dec 6 · Ana, Bo, Chen, Dee · 45 min", "size": "s", "color": "gray" },
    { "id": "w1", "kind": "note", "x": 40, "y": 212, "w": 190, "h": 190, "text": "Release went out on Friday as planned", "color": "green", "author": "Ana" },
    { "id": "w2", "kind": "note", "x": 250, "y": 212, "w": 190, "h": 190, "text": "Pairing on the importer", "color": "green", "author": "Bo" },
    { "id": "w3", "kind": "note", "x": 40, "y": 422, "w": 190, "h": 190, "text": "On-call was quiet", "color": "green", "author": "Dee" },
    { "id": "i1", "kind": "note", "x": 580, "y": 212, "w": 190, "h": 190, "text": "Flaky e2e tests blocked merges twice", "color": "orange", "author": "Chen" },
    { "id": "i2", "kind": "note", "x": 790, "y": 212, "w": 190, "h": 190, "text": "Specs changed after work started", "color": "red", "author": "Bo" },
    { "id": "i3", "kind": "note", "x": 580, "y": 422, "w": 190, "h": 190, "text": "Too many meetings on Wednesday", "color": "orange", "author": "Ana" },
    { "id": "x1", "kind": "note", "x": 1120, "y": 212, "w": 400, "h": 96, "text": "Quarantine flaky tests, fix two per week", "color": "blue", "author": "Chen" },
    { "id": "x2", "kind": "note", "x": 1120, "y": 324, "w": 400, "h": 96, "text": "Freeze the spec at sprint planning", "color": "blue", "author": "Bo" },
    { "id": "x3", "kind": "note", "x": 1120, "y": 436, "w": 400, "h": 96, "text": "Make Wednesday meeting-free", "color": "blue", "author": "Ana" },
    { "id": "e1", "kind": "arrow", "from": { "id": "i1" }, "to": { "id": "x1" }, "color": "orange" },
    { "id": "e2", "kind": "arrow", "from": { "id": "i2" }, "to": { "id": "x2" }, "color": "red", "label": "fix" }
  ]
}
```

## Creating one

`create_from_type` with type `whiteboard`, a title, and `content/board.json` (plus any `content/media/…` images) in
`files`. Without files the board starts empty.

## Changing it

People move, add, recolor and retype elements in the app, and every change is a new version. So:

1. Read the current `content/board.json` first (`read_artifact`) and publish your change on top of that version
   (`base_version`).
2. **Keep ids.** Change an element in place; do not delete and re-create it (people's arrows bind to ids, and
   concurrent edits are merged by id). New elements get new ids.
3. **Keep people's layout.** Do not move or resize what people placed unless asked. Put new things in free space
   (to the right of or below the existing content) or inside the frame they belong to, growing the frame if needed.
4. To remove an element, remove it and every arrow bound to it.
5. Publish in patch mode with only `content/board.json` (and new media files).

## Common mistakes

- Arrows whose `from` / `to` id does not exist, or points to another arrow: the arrow is not drawn. Bind to real
  element ids.
- Elements meant to be in a frame that stick out of it by a few pixels: they do not move with the frame. Make the
  frame big enough (padding 40, top 72).
- Overlapping notes, or text placed in a frame's title area (the top 64 px).
- Notes holding a paragraph. Split it into several notes, or use a `text` with `w`.
- Missing `w` / `h` on notes, shapes, frames and images (only `text` may omit `w`, and has no `h`).
- Fields that are not listed above (`type`, `fill`, `fontSize`, `points`…), colors not in the list, `shape` on
  a note, URLs (`https://…`, `data:`) in `src`. The file is rejected with `invalid_content`.
- Using too many colors: the board looks noisy. 3–5 with a clear meaning.

## In the app

People with edit rights can do everything above with the mouse and keyboard (N note, R rectangle, O ellipse,
D diamond, T text, A arrow, F frame; drag from the dots on a selected element's sides to connect it), undo their own
changes, upload or paste images, and export the board or the selection as PNG or SVG. Read-only members and visitors
of a public link can pan, zoom, select and export, but not change anything. While several people have the board
open, each sees the others' cursors, selections, and drags as they happen.
