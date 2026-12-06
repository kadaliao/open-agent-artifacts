# Sheets

A spreadsheet the team edits together: several sheets of cells with values, formulas and formatting. Use it for
budgets, plans, trackers, price lists, small data sets and anything people will want to tweak and recalculate. People
edit it in the app like Google Sheets or Excel (typing, fill handle, insert rows, sort, styles, freeze, merge) and can
export the current sheet as CSV or the whole workbook as XLSX.

You write **inputs and formulas**. The app computes the results when it opens the workbook; they are not stored in the
file. When you read the workbook back you see formulas, not their values — work out a value yourself if you need it,
and keep formulas simple enough that you can.

## Files

The artifact has one file of its own: `content/workbook.json`.

```json
{
  "title": "Q1 budget",
  "locale": "en-US",
  "sheets": [
    {
      "id": "summary",
      "name": "Summary",
      "cols": { "A": { "width": 140 }, "B": { "width": 110 }, "C": { "width": 80 } },
      "freeze": { "rows": 1 },
      "cells": {
        "A1": { "v": "Team", "s": { "bold": true, "bg": "#f1f1ef" } },
        "B1": { "v": "Budget", "s": { "bold": true, "bg": "#f1f1ef", "align": "right" } },
        "C1": { "v": "Share", "s": { "bold": true, "bg": "#f1f1ef", "align": "right" } },
        "A2": { "v": "Engineering" },
        "B2": { "f": "SUMIF(Items!B:B,A2,Items!D:D)", "s": { "fmt": "currency:USD:0" } },
        "C2": { "f": "B2/$B$4", "s": { "fmt": "percent:1" } },
        "A3": { "v": "Marketing" },
        "B3": { "f": "SUMIF(Items!B:B,A3,Items!D:D)", "s": { "fmt": "currency:USD:0" } },
        "C3": { "f": "B3/$B$4", "s": { "fmt": "percent:1" } },
        "A4": { "v": "Total", "s": { "bold": true } },
        "B4": { "f": "SUM(B2:B3)", "s": { "bold": true, "fmt": "currency:USD:0" } }
      }
    },
    {
      "id": "items",
      "name": "Items",
      "freeze": { "rows": 1 },
      "cells": {
        "A1": { "v": "Date", "s": { "bold": true } },
        "B1": { "v": "Team", "s": { "bold": true } },
        "C1": { "v": "Item", "s": { "bold": true } },
        "D1": { "v": "Amount", "s": { "bold": true, "align": "right" } },
        "A2": { "v": "2027-01-15", "s": { "fmt": "date" } },
        "B2": { "v": "Engineering" },
        "C2": { "v": "Laptops" },
        "D2": { "v": 12000, "s": { "fmt": "currency:USD:0" } },
        "A3": { "v": "2027-02-01", "s": { "fmt": "date" } },
        "B3": { "v": "Marketing" },
        "C3": { "v": "Trade show" },
        "D3": { "v": 8500, "s": { "fmt": "currency:USD:0" } }
      }
    }
  ]
}
```

### Workbook

- `title`: string, up to 200 characters (used as the export file name).
- `locale`: optional BCP 47 tag such as `"zh-CN"` or `"en-US"`: how numbers, currencies and dates are shown (thousands
  separators, date order). Leave it out to follow the viewer's language.
- `sheets`: 1–50 sheets, shown as tabs in this order.
- No other fields. The file must match `schema.json`; publishing a file that does not is rejected with
  `invalid_content`. Only paths under `content/` belong to the artifact.

### Sheet

- `id`: 1–64 characters of `A-Z a-z 0-9 _ -`, unique. Keep it when you rename the sheet.
- `name`: 1–31 characters, unique (case-insensitive), no `[ ] * ? / \ :`, not starting or ending with `'`.
  Formulas refer to sheets by name.
- `cells`: object keyed by A1 address (`"A1"`, `"B12"`, `"AB300"`); columns `A`–`ZZ`, rows 1–99999, at most 100 000
  cells per sheet. Leave empty cells out.
- `cols` (optional): `{ "B": { "width": 120 } }`, width in pixels, 16–2000. Default 100.
- `rows` (optional): `{ "1": { "height": 32 } }`, height in pixels, 12–1000. Default 25. Rows with wrapped text grow
  by themselves; you rarely need this.
- `freeze` (optional): `{ "rows": 1, "cols": 1 }` keeps the first rows (≤ 20) / columns (≤ 10) in view while scrolling.
- `merges` (optional): ranges such as `["A1:D1"]`, not overlapping. Only the top-left cell of a merge shows; put the
  content there and leave the others out.

### Cell

Each cell has **either** `v` (a value) **or** `f` (a formula), plus an optional style `s`. A cell with only `s` is an
empty, styled cell (e.g. a filled background in a total row).

- `v`: a number (`1234.5`, never `"1,234.5"`), a boolean, or a string. A string that looks like a date,
  `"YYYY-MM-DD"`, is a **date**: it sorts and calculates like Excel's date serial number (`A2+30`, `MONTH(A2)`,
  `B2-A2` for days between). Use `"fmt": "text"` on a cell to keep such a string as plain text.
  Store percentages as fractions (`0.25` with `"fmt": "percent"`), money as plain numbers with a currency format.
- `f`: the formula **without** the leading `=` (e.g. `"SUM(B2:B9)"`), up to 8192 characters. Write function names
  in English capitals. Do not put a `v` next to it: the app computes the value.
- `s` (optional style):
  - `bold`, `italic`, `wrap`: `true` (leave out when false)
  - `color` (text) and `bg` (fill): `"#rrggbb"`. Light fills read best: `#f1f1ef` gray, `#fbf3db` yellow,
    `#edf3ec` green, `#e7f3f8` blue, `#fdebec` red, `#f6f3f9` purple. Muted text: `#787774`. In dark mode the app
    adapts these colors automatically.
  - `align`: `"left" | "center" | "right"`. By default numbers and dates align right, text left, booleans center.
  - `fmt`: number format (below).

### Number formats (`fmt`)

| fmt | 1234.5 / 0.125 / 2027-03-01 shows as (en-US) |
| --- | --- |
| *(none)* or `general` | `1234.5`, `0.125` (up to 10 significant digits); dates as short dates |
| `number` | `1,234.50` (2 decimals) — `number:0` … `number:10` choose the decimals |
| `percent` | `13%` (0 decimals) — `percent:1` → `12.5%` |
| `currency:USD` | `$1,234.50` — any ISO 4217 code (`CNY`, `EUR`, `JPY`, …); `currency:CNY:0` → `¥1,235` |
| `date` | `3/1/2027` (zh-CN: `2027/3/1`) |
| `date:iso` | `2027-03-01` |
| `date:long` | `March 1, 2027` (zh-CN: `2027年3月1日`) |
| `text` | shows the value as typed; numbers typed into a text cell stay text |

## Formulas

Syntax as in Excel / Google Sheets:

- References: `B3`, `$B$3`, `B$3`, ranges `A2:D9`, whole columns `B:B` / `B:D`, whole rows `2:2`, other sheets
  `Items!B2:B9`, names with spaces or non-ASCII letters work bare (`明细!B:B`) or quoted (`'Q1 plan'!C4`).
- Operators by precedence: `:` range; `-` negation; `%` (`50%` = 0.5); `^`; `*` `/`; `+` `-`; `&` (join text);
  `=` `<>` `<` `>` `<=` `>=`. `-2^2` is 4, like Excel.
- Literals: numbers, `"text"` (`""` for a quote inside), `TRUE` / `FALSE`, error values like `#N/A`.
- An empty cell is 0 in arithmetic and `""` in text; a formula that refers to an empty cell alone shows as empty.
- Errors: `#DIV/0!`, `#VALUE!`, `#REF!` (deleted or misspelled reference), `#NAME?` (unknown function),
  `#N/A` (lookup found nothing), `#NUM!`, `#CYCLE!` (circular reference), `#ERROR!` (formula can't be parsed or a
  function got the wrong number of arguments). Errors flow through formulas; catch them with `IFERROR` / `IFNA`.

### Supported functions

- **Math**: `SUM` `AVERAGE` `MIN` `MAX` `MEDIAN` `PRODUCT` `COUNT` `COUNTA` `COUNTBLANK` `SUMPRODUCT` `LARGE` `SMALL`
  `RANK` `RANK.EQ` `ROUND` `ROUNDUP` `ROUNDDOWN` `ABS` `INT` `SIGN` `MOD` `POWER` `SQRT` `EXP` `LN` `LOG` `LOG10` `PI`
  `CEILING` `FLOOR`
- **Conditional**: `COUNTIF` `COUNTIFS` `SUMIF` `SUMIFS` `AVERAGEIF` `AVERAGEIFS` `MAXIFS` `MINIFS` — criteria like
  `">100"`, `"<>done"`, `"=apple"`, wildcards `"app*"` / `"?x"`, or a cell value
- **Logic**: `IF` `IFS` `IFERROR` `IFNA` `SWITCH` `CHOOSE` `AND` `OR` `XOR` `NOT` `TRUE` `FALSE` `ISBLANK` `ISNUMBER`
  `ISTEXT` `ISLOGICAL` `ISERROR` `ISNA` `NA`
- **Lookup**: `VLOOKUP` `HLOOKUP` `XLOOKUP` `MATCH` `INDEX` `ROWS` `COLUMNS` `ROW` `COLUMN`
- **Text**: `LEN` `LEFT` `RIGHT` `MID` `UPPER` `LOWER` `PROPER` `TRIM` `CONCAT` `CONCATENATE` `TEXTJOIN` `SUBSTITUTE`
  `REPT` `EXACT` `FIND` `SEARCH` `VALUE` `TEXT` `N` `T`
- **Date**: `TODAY` `NOW` `DATE` `YEAR` `MONTH` `DAY` `WEEKDAY` `EDATE` `EOMONTH` `DAYS` `DATEVALUE`

`TEXT(value, "0.00")`, `"#,##0"`, `"0%"`, `"yyyy-mm-dd"`, `"m/d"` and similar Excel patterns work.

### Not supported

`INDIRECT`, `OFFSET`, named ranges, array literals (`{1,2,3}`), dynamic arrays / spills (`FILTER`, `SORT`,
`UNIQUE`, `SEQUENCE`; `XLOOKUP` returning several columns gives only the first), `LAMBDA`/`LET`, R1C1 references,
3-D references across sheets (`Sheet1:Sheet3!A1`), statistical and financial functions not listed above (`PMT`,
`STDEV`, …), charts, conditional formatting, data validation, comments, images. A function that isn't listed shows
`#NAME?`. Compute such things with the supported functions, or write the value.

## Making it look good

People judge the workbook in the first second. Do this every time:

- **Header row**: bold, light gray fill (`#f1f1ef`), and `"freeze": { "rows": 1 }`. Freeze the first column too
  (`"cols": 1`) when rows are labelled and the sheet is wide.
- **Numbers**: real numbers with a format, never preformatted strings. Money `currency:XXX` (`:0` for whole amounts),
  shares `percent:1`, quantities `general` or `number:0`. Right-align the headers of numeric columns
  (`"align": "right"`) so they sit over their numbers.
- **Column widths**: set `cols` for every used column: ~60–80 for short codes and numbers, 100–130 for amounts and
  dates, 160–260 for names and notes. Text spills into empty neighbors, but not into filled ones.
- **Totals**: a bold total row (light yellow `#fbf3db` fill) directly under the data, using `SUM` over the column.
  Style every cell of the row (also the empty ones, with only `s`) so the fill is continuous.
- **One table per sheet**, starting at `A1`, no blank rows inside the table; put inputs/raw data on their own sheet and
  a summary sheet first that refers to it with cross-sheet formulas.
- **Formulas over constants**: derive totals, shares, differences and lookups with formulas so the sheet stays right
  when people change numbers. Use `$` on references that must stay fixed when someone fills a formula across
  (`B2/$B$8`, `SUMIFS(Items!$D:$D,Items!$B:$B,$A2)`).
- Notes and secondary text in muted gray (`"color": "#787774"`). Use color sparingly: one accent for emphasis.
- Merge only for titles above a table (`"merges": ["A1:F1"]`), never inside the data.

## Editing an existing workbook

1. `read_artifact` (path `content/workbook.json`) to get the file and its version. The file is written with **one cell
   per line**, sorted by row and column, so `edit_artifact` can replace single lines:
   `"B7": { "v": 1200 },` → `"B7": { "v": 1500 },`. Keep the JSON valid (commas between cells; no comma after the last
   cell of a sheet).
2. To add rows, append them below the last row and extend the ranges that should include them
   (`SUM(B2:B9)` → `SUM(B2:B12)`); whole-column ranges (`B:B`) need no change.
3. Inserting a row in the middle means renumbering every cell below it **and** every reference to them in every
   sheet. Prefer appending (sorting is the people's job in the app), or rewrite the whole sheet consistently.
4. People may have edited since you last read — always start from a fresh `read_artifact` and pass its version as
   `base_version`.

## Common mistakes

- Writing `"f": "=SUM(A1:A3)"` is accepted (the `=` is dropped), but `"v": "=SUM(A1:A3)"` is just text.
- Both `v` and `f` in one cell: rejected by the schema. Computed values never go in the file.
- Numbers as strings (`"v": "1,200"`, `"v": "15%"`) are text: they don't add up and align left.
- Dates as anything other than `"YYYY-MM-DD"` (`"3/1/2027"`, `"2027年3月1日"`) are text.
- Referring to a sheet by its `id` instead of its `name`, or a renamed sheet by its old name → `#REF!`.
- Ranges that include the formula's own cell (`B10: SUM(B2:B10)`) → `#CYCLE!`.
- Localized function names (`求和`) or semicolons as argument separators → `#NAME?` / `#ERROR!`.
- Lower-case cell addresses as keys (`"a1"`) or rows past 99999 / columns past `ZZ`: rejected by the schema.
