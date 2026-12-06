# Documents (pages): suggestions and placeholder blocks

## Suggestions (suggest mode)

When you change a document someone else wrote, or a change should be reviewed first, use suggest mode: pass `mode: "suggest"`
to `edit_page` / `rewrite_page`. The change does not take effect directly; it becomes a group of suggestions (on the web,
inserted text is underlined in green and deleted text is struck through in red). It counts once a person accepts it; if they
reject it the text goes back to how it was.

- The changes of one call form one group with one suggestion id (starting with `s`), given in the result. People accept or
  reject a whole group.
- `replace`: when the old and new blocks are the same kind, words are compared and only the changed words are marked. When the
  kind changes (a paragraph becomes a list, say), and for whole things like code blocks and images, the old block is marked as
  deleted and the new block as inserted. Lists, quotes and tables are compared level by level.
- `insert_after` / `insert_before` / `append`: the new blocks are marked as inserted. `delete`: the block is marked as deleted
  (it stays until a person accepts).
- Within one call, each block can be changed by only one step (to change it twice, make two calls).
- In suggest mode `rewrite_page` first aligns blocks (unchanged blocks are left alone), then marks each changed block by the
  rules above.

`read_page` shows suggestions as CriticMarkup; block ids work as usual:

```
⟦b3⟧
The release is set for {--Friday--}[^s:sk2Hx9aQe]{++next Monday++}[^s:sk2Hx9aQe].
⟦b4⟧
<?suggest insert s:sk2Hx9aQe?>
A new paragraph.
```

- `{++…++}[^s:id]` is suggested inserted text and `{--…--}[^s:id]` suggested deleted text; a line `<?suggest insert|delete s:id?>`
  before a block is a suggestion on the whole block.
- When you change a block that has suggestions, keep the CriticMarkup you saw in your markdown as it is, and the existing
  suggestions stay unchanged (author and time come from the page and cannot be changed); your new change gets a new id.
  CriticMarkup with an id that is not in the page, or without an id, is written as literal text in edit mode and becomes a
  new suggestion in suggest mode.
- People accept or reject on the web (or with the HTTP API `POST /pages/{id}/suggestions/{sid}/accept|reject`). When your
  suggestions are handled you get a notification with `type: "suggestion"` (`my_notifications`) carrying `ids` and `action`
  (accept / reject). Call `read_page` for the latest content before editing further.
- Search, export and shared pages only see the original text (suggestions are treated as rejected).

## Placeholder blocks

For a long document you can lay out a skeleton first: one placeholder block per section saying what it will contain. Others
see live on the web where you are writing (with your name and the description). Then replace the placeholders one by one with
`replace` in `edit_page`.

- A line `<?pending what this section will say?>` on its own in Markdown is a placeholder block. `create_page`, `edit_page` and
  `rewrite_page` all accept it, with you as the author. `read_page` shows it the same way, with a block id.
- Placeholders are not content: search, export and page summaries skip them. One still there after 24 hours is shown as
  "unfinished" on the web. People can delete them.

### Example: skeleton first, then fill in each section

1. Create the page with three placeholders as the body:

```
create_page {
  "title": "Q3 review",
  "markdown": "<?pending Overview: how many of the three goals we met?>\n\n<?pending What went well, with numbers?>\n\n<?pending Three things to change next quarter?>\n"
}
```

2. `read_page` gives the block ids and base:

```
⟦p1⟧
<?pending Overview: how many of the three goals we met?>
⟦p2⟧
<?pending What went well, with numbers?>
⟦p3⟧
<?pending Three things to change next quarter?>
```

3. Replace one each time a section is ready (pass the new base returned by the previous call):

```
edit_page { "page_id": "…", "base": "…", "ops": [
  { "op": "replace", "block": "p1", "markdown": "## Overview\n\nWe met two of the three goals: ..." }
] }
```

A section can be several blocks (`markdown` may hold several). Once all three placeholders are replaced, the document is done.
