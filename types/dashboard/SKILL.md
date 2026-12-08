# Dashboard

Numbers and charts for a team: a weekly sales report, a support queue overview, a launch scorecard, OKR progress.
Every number on a dashboard has a source the reader can click: a **workspace database** (queried live, with the
viewer's own permissions), the artifact's **own data** (rows you write with `artifact_db`), or a figure you write
yourself with a **citation**. The page draws the charts, recomputes within seconds when the data changes, and lets
people edit titles and notes, reorder and resize widgets, switch chart types, and export PNG / CSV.

Use it when people will come back to the numbers. For a one-off analysis, write a document instead.

## Files

The artifact has one file of its own: `content/dashboard.json`.

```json
{
  "title": "Sales weekly",
  "subtitle": "Last 7 days · live from the Sales leads database",
  "widgets": [
    { "id": "won-7d", "kind": "kpi", "title": "Won, last 7 days", "w": 3,
      "source": { "database": "<db_id>", "filter": { "op": "and", "items": [
        { "prop": "Stage", "cond": "eq", "value": "Won" },
        { "prop": "Close date", "cond": "is_within", "value": "past_6_days" } ] } },
      "value": { "op": "sum", "prop": "Amount" },
      "format": { "style": "currency", "currency": "USD" } },
    { "id": "by-owner", "kind": "bar", "title": "Won by owner", "w": 6,
      "source": { "database": "<db_id>", "filter": { "op": "and", "items": [{ "prop": "Stage", "cond": "eq", "value": "Won" }] } },
      "groupBy": "Owner", "value": { "op": "sum", "prop": "Amount" }, "sort": "value-desc",
      "format": { "style": "currency", "currency": "USD" } },
    { "id": "nps", "kind": "kpi", "title": "NPS", "w": 3,
      "data": { "value": 42 }, "cite": { "text": "Q4 customer survey (n = 186)", "url": "https://…" } },
    { "id": "how", "kind": "text", "w": 12, "text": "Amounts include signed contracts that are not paid yet." }
  ]
}
```

### Top level

- `title` (required, ≤ 200 chars), `subtitle` (optional, ≤ 300): one line each. Put the period in the subtitle
  ("Week 49 · Dec 1–7", "Last 7 days"), not in every widget title.
- `widgets` (required, ≤ 60): drawn in this order on a 12-column grid, left to right, wrapping to a new row when the
  next widget does not fit. On phones every widget takes the full width.

### Every widget

| Field | Meaning |
|---|---|
| `id` | 1–64 chars of `A-Z a-z 0-9 _ -`, unique. **Keep ids stable** when you edit; people's edits are merged by id |
| `kind` | `kpi`, `bar`, `line`, `area`, `donut`, `table`, `text` |
| `title` | ≤ 160 chars. Short, says what is measured: "Won, last 7 days", not "KPI 1" |
| `note` | optional, ≤ 1000 chars, small print under the widget: definitions, caveats |
| `w` | columns out of 12. Defaults: kpi 3, bar / line / area 6, donut 4, table 6, text 12 |
| `source` **or** `data` + `cite` | where the numbers come from (every widget but `text` needs exactly one) |

### Source 1: a workspace database

```json
"source": { "database": "<db_id>", "view": "<view id or name>", "filter": { … }, "sort": [{ "prop": "Close date", "dir": "desc" }] }
```

- `database`: the database's page id (`db_id` from `db_create`, or the id of an existing database).
- `filter` (optional): the same format as `db_query` and the app's views:
  `{ "op": "and", "items": [{ "prop": "Stage", "cond": "eq", "value": "Won" }, { "prop": "Amount", "cond": "gt", "value": 1000 }] }`.
  Groups nest: `{ "op": "or", "items": [ …, { "op": "and", "items": [ … ] } ] }`. Write property and option **names**.
  `cond`: `eq`, `neq`, `contains`, `not_contains`, `starts_with`, `gt`, `gte`, `lt`, `lte`, `empty`, `not_empty`,
  `checked`, `unchecked`, `is_within`.
- Dates: `is_within` takes `today`, `this_week`, `this_month`, `this_year`, `past_week`, `past_month`, `past_year`,
  `next_week`, `next_month`, `past_N_days`, `next_N_days`; `gt` / `gte` / `lt` / `lte` take a date (`2026-12-01`) or
  `one_week_ago`, `one_month_ago`. Recipes:
  - last 7 days including today: `{ "prop": "Date", "cond": "is_within", "value": "past_6_days" }`
  - the 7 days before that: `is_within past_13_days` **and** `{ "cond": "lte", "value": "one_week_ago" }`
  - a fixed week: `gte 2026-11-30` and `lte 2026-12-06`
- `view` (optional): start from one of the database's views (its filter and sort).
- `sort` (optional): row order; matters for `table`.
- **Declare the databases when you create the dashboard** (see "Creating one"), otherwise the page cannot read them.
- The page queries with the **viewer's** permissions: someone who cannot read the database sees "No access" instead
  of the number. On a public link the widget shows its number only when the database is part of the same share (the
  person shares a page with its subpages that holds both the dashboard and the database); otherwise visitors see "Sign
  in to see this". There, person / created-by / last-edited-by properties have no values (grouping or filtering by them
  doesn't work); the numbers still follow changes while the page is open. Numbers you want on a public link whose database won't be shared belong in
  `data` or in the artifact's own data.

### Source 2: the artifact's own data

```json
"source": { "collection": "calls", "filter": { "op": "and", "items": [{ "prop": "rep", "cond": "eq", "value": "Ana" }] } }
```

Rows you write with `artifact_db(artifact_id, action: "insert", collection: "calls", data: { … })`. Use it for numbers
that live outside the workspace: an export you were given, figures you collected, a weekly snapshot. One row per
record, flat JSON with consistent field names and types: numbers as numbers, dates as `"2026-12-01"` strings.
`prop` in filters, `value.prop`, `groupBy` and `series` are field names; `created_at` / `updated_at` are the rows'
own times. Filters here support `eq`, `neq`, `contains`, `not_contains`, `starts_with`, `gt`, `gte`, `lt`, `lte`,
`empty`, `not_empty`, `checked`, `unchecked` (no `is_within`). Declare each collection when you create the dashboard;
with `"read": "all"` the widget also shows on public links.

### Source 3: numbers you write, with a citation

```json
"data": { "value": 42 }, "cite": { "text": "Q4 customer survey (n = 186)", "url": "https://…" }
```

- `cite.text` (required, ≤ 300) says where the numbers come from: report, survey, system and date. `cite.url`
  (optional, `http(s)://`) links to it. Never invent numbers; if you do not know the source, ask.
- `data` by kind:
  - `kpi`: `{ "value": 42, "trend": [35, 38, 40, 42] }` (`trend` optional, oldest first, draws a sparkline)
  - `bar` / `line` / `area` / `donut`: `{ "labels": ["Q1", "Q2", "Q3"], "series": [{ "name": "Revenue", "values": [120, 135, 150] }] }`
    (up to 8 series, same length as `labels`, `null` for a gap). Labels like `2026-11` or `2026-11-30` are read as
    months / days.
  - `table`: `{ "columns": ["Region", "Revenue"], "rows": [["North", 120], ["South", 98]] }`

### What to compute (database and collection sources)

| Field | Meaning |
|---|---|
| `value` | `{ "op": "count" }` (rows), `"sum"`, `"avg"`, `"min"`, `"max"` (need `prop`, a number property), `"distinct"` (different values of `prop`), `"share"` (fraction of the rows that also match `where`, e.g. win rate). Default `count` |
| `groupBy` | property to group by (required for bar / line / area / donut). Select and status options keep the database's option order; multi-select rows count in each of their options |
| `bucket` | for a date `groupBy`: `day`, `week` (weeks start on Monday) or `month`. Empty periods in between show as 0 |
| `series` | a second property to split each group by (bar, line, area): one bar segment / line per value, up to 8, the rest folds into "Other" |
| `stack` | bar / area: stack the series instead of putting them side by side |
| `orient` | bar: `vertical` (columns) or `horizontal`. Default: columns for dates and short labels, horizontal bars for long labels or more than 12 groups |
| `sort` | `value-desc`, `value-asc`, `label-asc`, `label-desc`. Default: dates in time order, options in the database's order, other text by value (largest first) |
| `limit` | keep the first N groups (for dates: the most recent N); `other: true` folds the rest into "Other" (bar). Donuts show at most 6 slices and fold the rest |
| `format` | `{ "style": "number" \| "currency" \| "percent", "currency": "CNY", "decimals": 1, "compact": false, "prefix": "", "suffix": " / 5" }`. `percent` expects a **fraction**: 0.184 → 18.4%. Big numbers are shortened on KPIs and axes (12.8K, 1.2万) unless `compact: false`; hovering shows the full value |

Kind-specific fields:

- `kpi`: one big number (`value` over all rows of the source).
  - `compare`: `{ "label": "vs. prior 7 days", "source": { …same shape as source… }, "value": { … } }` (defaults to the
    widget's `value`) or `{ "label": "vs. Q3", "data": { "value": 38 } }`. Shows ↑ 12% / ↓ 3.1%; `"good": "down"` when
    lower is better (churn, response time). Percent KPIs show the change in points.
  - `target`: `{ "value": 1200000, "label": "Monthly target" }`: a progress bar under the number.
  - `trend`: `{ "groupBy": "Close date", "bucket": "week", "points": 8 }`: sparkline of the same value per period.
- `table`: without `groupBy`, the first `limit` rows (default 10) of the source, `columns`: property names (default:
  the first 5 properties); the first column links to the row. Put the order in `source.sort`
  (`[{ "prop": "Close date", "dir": "desc" }]`). `format` applies to every number column, so give a money table
  `{ "style": "currency", "currency": "CNY" }`. With `groupBy`, one row per group with the value and its share.
- `text`: `text` (required, ≤ 10000), light Markdown: paragraphs, `- ` lists, `**bold**`, `*italic*`, `` `code` ``,
  `[links](https://…)`, `### headings`. For definitions, context and next steps; no `source`.

## Creating one

1. Find or create the data. For a database: `db_query` it first to learn the exact property and option names (case
   doesn't matter, typos do). Create databases with `db_create` / `db_add` only when the user asks you to keep the
   data in the workspace.
2. `create_from_type` with type `dashboard`, a title, `content/dashboard.json` in `files`, **and the capabilities the
   page needs**:

```json
{
  "type": "dashboard",
  "title": "Sales weekly",
  "files": [{ "path": "content/dashboard.json", "content": "{ …the dashboard… }" }],
  "capabilities": {
    "databases": { "ids": ["<db_id>", "<other db_id>"] },
    "db": { "collections": { "calls": { "read": "all", "write": "editors" } } }
  }
}
```

   - `databases.ids`: every database any widget (or `compare`) reads. A database missing here shows "No access".
   - `db.collections`: every collection a widget reads. `read: "all"` lets everyone who can see the dashboard (and
     public links) read it; `write: "editors"` keeps the page from changing it. Omit `db` when no widget uses one.
   - Omit `capabilities` entirely when every widget uses `data` + `cite`.
   - To add a database later, call `declare_capabilities` with the **full** list again (it replaces the old one).
3. If widgets use the artifact's own data, write the rows with `artifact_db` (action `insert`) after creating it.
   The page picks them up live.
4. Open the dashboard (`read_artifact` gives the URL) or tell the user it is ready; a widget whose property name is
   wrong says so on the page ("No property “Amonut”").

Without `files` the dashboard starts from a sample with made-up numbers; always replace it.

## Making it good

- **Lead with 3–4 KPIs** in the first row (`w: 3` each), the numbers someone checks first. Then 2–4 charts that
  explain them, then detail (a table), then a short text widget with definitions. 6–12 widgets is the sweet spot;
  past 16 nobody reads them.
- **Rows add up to 12**: `3+3+3+3`, `6+6`, `8+4`, `7+5`, `4+4+4`. A row that does not add up leaves a hole.
- **Pick the chart for the question**: change over time → `line` (or `area` for one volume series) with a date
  `groupBy` and a `bucket`; ranking → `bar` with `sort: "value-desc"` and a `limit`; composition of one whole with
  ≤ 6 parts → `donut`; composition across groups → stacked `bar` with `series`; a single number → `kpi`, never a
  one-bar chart.
- **Titles say what and when**: "New leads per week", "Won by owner, this quarter". Put the shared period in the
  subtitle. Units go in `format` (currency, percent, suffix), not in the title.
- **Format every money and rate widget**: `{ "style": "currency", "currency": "CNY" }`, `{ "style": "percent" }`.
  Unformatted 1234567.891 is the most common ugly dashboard.
- **Write notes** for anything that can be read two ways (what "won" means, which date counts, what's excluded).
- **Compare** KPIs with the previous period or a target; a lone number has no meaning.
- Keep series ≤ 5 when you can; colors are assigned in a fixed order and the 9th category folds into "Other".
- Use the language the team uses for titles, notes and text (the database's names stay as they are).

## Changing it

Read `content/dashboard.json` first (`read_artifact`): people reorder, resize, retitle, switch chart types and delete
widgets in the page, and every change is a new version. Keep their changes, keep widget ids, and add new widgets
with new ids. Publish the whole file with `publish_artifact` / `edit_artifact` (only paths under `content/` are
allowed). To add a data widget that reads a new database, also re-declare the databases (`declare_capabilities`,
full list). Changing rows in a database or collection needs no new version: the page recomputes by itself.

## Common mistakes

- Forgetting `capabilities.databases` (or `db.collections`) → the widget says "No access".
- Property or option names that don't match the database (`"Amount"` vs `"金额"`, `"won"` vs `"Won"` is fine, a typo is
  not) → "No property …" or a query error on the widget. Check with `db_query` first.
- `filter` as a plain object `{ "Stage": "Won" }` or with `field` / `operator` keys: it must be
  `{ "op": "and", "items": [{ "prop", "cond", "value" }] }`.
- `percent` with 18.4 instead of 0.184 → 1840%.
- A chart without `groupBy`, or `sum` / `avg` without `value.prop`.
- `source` and `data` on the same widget, or `data` without `cite`.
- Copying computed numbers into `data` when they are in a database: use a `source` so they stay live.
- Changing ids of existing widgets, or rewriting the file from memory instead of reading it first.
- Unknown fields: the file must match `schema.json`; publishing one that does not is rejected with `invalid_content`
  and the error lists what is wrong.
