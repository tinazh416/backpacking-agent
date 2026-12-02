/**
 * Split a CSV file into records of text fields. Structure only: no trimming,
 * no typing, no unit stripping. Whatever is between the commas is kept.
 *
 * Two things happen to the bytes, both of them decoding rather than cleaning:
 * - The file is decoded with the encoding its source declares. latin-1 maps
 *   every byte to one character, so nothing is ever lost or replaced.
 * - A UTF-8 byte-order mark is consumed by the decoder. It is a marker of the
 *   encoding, not part of the first column's name.
 *
 * Line endings may be CRLF, LF or a bare CR (old Mac files). All three end a
 * record; inside quotes they are kept as part of the value.
 */

export type Encoding = 'utf-8' | 'latin1';

export function decode(bytes: Uint8Array, encoding: Encoding): string {
  // Node's 'latin1' is true ISO-8859-1, one byte to one code point. The WHATWG
  // TextDecoder label of the same name is windows-1252, which is not.
  if (encoding === 'latin1') return Buffer.from(bytes).toString('latin1');
  return new TextDecoder('utf-8', { ignoreBOM: false }).decode(bytes);
}

export function parseCsv(text: string): string[][] {
  const records: string[][] = [];
  let field = '';
  let record: string[] = [];
  let inQuotes = false;
  let i = 0;

  const endRecord = () => {
    record.push(field);
    records.push(record);
    record = [];
    field = '';
  };

  while (i < text.length) {
    const c = text[i];
    if (inQuotes) {
      if (c === '"' && text[i + 1] === '"') {
        field += '"';
        i += 2;
        continue;
      }
      if (c === '"') inQuotes = false;
      else field += c;
      i += 1;
      continue;
    }
    if (c === '"' && field.length === 0) {
      inQuotes = true;
    } else if (c === ',') {
      record.push(field);
      field = '';
    } else if (c === '\r') {
      endRecord();
      if (text[i + 1] === '\n') i += 1;
    } else if (c === '\n') {
      endRecord();
    } else {
      field += c;
    }
    i += 1;
  }
  // A file that does not end in a newline still has a last record.
  if (field.length > 0 || record.length > 0) endRecord();
  return records;
}
