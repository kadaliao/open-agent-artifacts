# Checklist

A checklist the team ticks off together. Use it for launch checks, onboarding steps, packing lists, meeting
follow-ups: a titled list of short items that people tick in the app. You write the items; people tick them.

## Files

The artifact has one file of its own: `content/checklist.json`.

```json
{
  "title": "Launch checks",
  "items": [
    { "id": "notes", "text": "Write the release notes" },
    { "id": "tests", "text": "All tests pass" },
    { "id": "backup", "text": "Back up the database" }
  ]
}
```

- `title`: string, up to 200 characters. Shown as the heading.
- `items`: up to 1000 items, shown in this order.
  - `id`: 1–64 characters of `A-Z a-z 0-9 _ -`, unique in the list. Ticks are stored by id, so **keep the id of an item
    when you change its text or move it**, and use a new id for a new item. Reusing the id of a deleted item brings
    its tick back.
  - `text`: plain text, 1–2000 characters (no Markdown).
- No other fields. The file must match `schema.json`; publishing a file that does not is rejected with
  `invalid_content`.
- Only paths under `content/` belong to the artifact; anything else is rejected with `path_reserved_by_type`.

## Creating one

`create_from_type` with type `checklist`, a title, and `content/checklist.json` in `files`. Without `files` the
artifact starts from a short sample list; replace it.

## Changing it

Publish a new version of `content/checklist.json` (patch mode is enough). Read the current file first: people may
have added, removed or edited items in the app, and every change they make there is a new version too. Keep their
items and ids unless you are asked to remove them.

## Ticks

Ticks are not in the file. They live in the artifact's shared state:

- key `checks/<item id>`, value `{ "done": true }` when the item is ticked;
- no key (or `done` not `true`) when it is not.

Each entry also says who ticked it (`updated_by`) and when (`updated_at`). To report progress, read the state keys
under `checks/` and match them to the ids in the file. You can tick or untick items for people by writing or deleting
these keys; only do that when asked.

In the app only people who can edit the artifact can tick items and change the list; read-only members and visitors of
a public link can only look.
