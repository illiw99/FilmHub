// Accept the UTF-8 session export and tab-separated rows from a spreadsheet.
// Treat pasted content as plain text, including anything starting with '='.
export function readTable(text: string, separator: string) {
  if (text.length > 1000000 || ![",", ";", "\t"].includes(separator) || text.includes("\0"))
    throw new Error();
  const rows: string[][] = [];
  let row: string[] = [],
    value = "",
    quoted = false,
    closed = false;
  function cell() {
    if (row.length >= 120 || value.length > 16000) throw new Error();
    row.push(value);
    value = "";
    closed = false;
  }
  function line() {
    cell();
    if (row.some((x) => x.trim())) {
      if (rows.length >= 251 || (rows.length && row.length !== rows[0].length)) throw new Error();
      rows.push(row);
    }
    row = [];
  }
  for (let index = Number(text.startsWith("\ufeff")); index < text.length; index++) {
    const c = text[index];
    if (quoted) {
      if (c !== '"') value += c;
      else if (text[index + 1] === '"') {
        value += '"';
        index++;
      } else {
        quoted = false;
        closed = true;
      }
    } else if (c === separator) cell();
    else if (c === "\r" || c === "\n") {
      if (c === "\r" && text[index + 1] === "\n") index++;
      line();
    } else if (closed) throw new Error();
    else if (c === '"' && !value) quoted = true;
    else value += c;
  }
  if (quoted) throw new Error();
  line();
  if (rows.length < 2 || rows[0].length < 2) throw new Error();
  return { headers: rows[0].map((s, i) => i + 1 + " · " + s.trim()), rows: rows.slice(1) };
}
