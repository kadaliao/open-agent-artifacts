// 输入公式时的提示：函数的参数（和 Excel、Google 表格的写法一样，英文参数名）。
const RAW = `SUM:number1, [number2, …]
AVERAGE:number1, [number2, …]
MIN:number1, [number2, …]
MAX:number1, [number2, …]
MEDIAN:number1, [number2, …]
PRODUCT:number1, [number2, …]
COUNT:value1, [value2, …]
COUNTA:value1, [value2, …]
COUNTBLANK:range
COUNTIF:range, criterion
COUNTIFS:range1, criterion1, [range2, criterion2, …]
SUMIF:range, criterion, [sum_range]
SUMIFS:sum_range, range1, criterion1, [range2, criterion2, …]
AVERAGEIF:range, criterion, [average_range]
AVERAGEIFS:average_range, range1, criterion1, […]
MAXIFS:max_range, range1, criterion1, […]
MINIFS:min_range, range1, criterion1, […]
SUMPRODUCT:array1, [array2, …]
LARGE:data, k
SMALL:data, k
RANK:value, data, [ascending]
RANK.EQ:value, data, [ascending]
ROUND:value, [places]
ROUNDUP:value, [places]
ROUNDDOWN:value, [places]
ABS:value
INT:value
SIGN:value
MOD:dividend, divisor
POWER:base, exponent
SQRT:value
EXP:value
LN:value
LOG:value, [base]
LOG10:value
PI:
CEILING:value, [factor]
FLOOR:value, [factor]
IF:condition, value_if_true, [value_if_false]
IFS:condition1, value1, [condition2, value2, …]
IFERROR:value, value_if_error
IFNA:value, value_if_na
SWITCH:expression, case1, value1, […], [default]
CHOOSE:index, choice1, [choice2, …]
AND:logical1, [logical2, …]
OR:logical1, [logical2, …]
XOR:logical1, [logical2, …]
NOT:logical
TRUE:
FALSE:
ISBLANK:value
ISNUMBER:value
ISTEXT:value
ISLOGICAL:value
ISERROR:value
ISNA:value
NA:
ROWS:range
COLUMNS:range
ROW:[cell]
COLUMN:[cell]
LEN:text
LEFT:text, [count]
RIGHT:text, [count]
MID:text, start, count
UPPER:text
LOWER:text
PROPER:text
TRIM:text
CONCAT:value1, [value2, …]
CONCATENATE:text1, [text2, …]
TEXTJOIN:delimiter, ignore_empty, text1, [text2, …]
SUBSTITUTE:text, search, replacement, [occurrence]
REPT:text, times
EXACT:text1, text2
FIND:search, text, [start]
SEARCH:search, text, [start]
VALUE:text
TEXT:value, format
N:value
T:value
VLOOKUP:key, range, index, [is_sorted]
HLOOKUP:key, range, index, [is_sorted]
XLOOKUP:key, lookup_range, result_range, [if_not_found], [match_mode], [search_mode]
MATCH:key, range, [type]
INDEX:range, row, [column]
TODAY:
NOW:
DATE:year, month, day
YEAR:date
MONTH:date
DAY:date
WEEKDAY:date, [type]
EDATE:start, months
EOMONTH:start, months
DAYS:end, start
DATEVALUE:text`

/** 函数名 → 参数列表（数组） */
export const SIGS = new Map(
  RAW.split('\n').map((l) => {
    const i = l.indexOf(':')
    const args = l.slice(i + 1).trim()
    return [l.slice(0, i), args ? args.split(/,\s*(?![^[]*\])/) : []]
  }),
)

/**
 * 光标前的文字里正在写哪个函数的第几个参数：{ name, arg } 或 null。
 * 只认括号和逗号（引号里的不算）。
 */
export function callAt(text) {
  const stack = []
  let inStr = false
  let word = ''
  for (let i = 0; i < text.length; i++) {
    const ch = text[i]
    if (inStr) {
      if (ch === '"') inStr = false
      continue
    }
    if (ch === '"') {
      inStr = true
      word = ''
    } else if (ch === '(') {
      stack.push({ name: word.toUpperCase(), arg: 0 })
      word = ''
    } else if (ch === ')') {
      stack.pop()
      word = ''
    } else if (ch === ',') {
      if (stack.length) stack[stack.length - 1].arg++
      word = ''
    } else if (/[\p{L}\p{N}_.]/u.test(ch)) word += ch
    else word = ''
  }
  for (let i = stack.length - 1; i >= 0; i--) if (SIGS.has(stack[i].name)) return stack[i]
  return null
}
