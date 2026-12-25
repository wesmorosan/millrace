// Millrace engine: runs a flow (a graph of steps) over tables. Used unchanged by the browser app and the
// command line. No dependencies. A table is { cols, rows, src }: column names, rows of values (string, number
// or null), and for every row the source rows it came from. Dates are ISO strings, so they sort and compare
// correctly as text.

/* Reading and writing -------------------------------------------------------- */
export function parseDelimited(text) {
  text = text.replace(/^\uFEFF/, '');
  const first = text.slice(0, 5000), count = d => {
    let n = 0, q = false;
    for (const c of first) {
      if (c === '"')
        q = !q;
      else if (!q && c === d)
        n++;
      else if (!q && c === '\n')
        break;
    }
    return n;
  };
  const sep = [',', ';', '\t', '|'].reduce((a, d) => count(d) > count(a) ? d : a, ','), out = [];
  let row = [], cell = '', quoted = false, i = 0;
  const end = () => {
    row.push(cell);
    cell = '';
  }, line = () => {
    end();
    if (row.length > 1 || row[0].trim() !== '') out.push(row);
    row = [];
  };
  for (; i < text.length; i++) {
    const c = text[i];
    if (quoted) {
      if (c === '"') {
        if (text[i + 1] === '"') {
          cell += '"';
          i++;
        } else
          quoted = false;
      } else
        cell += c;
    } else if (c === '"' && cell.trim() === '') {
      quoted = true;
      cell = '';
    } else if (c === sep)
      end();
    else if (c === '\n')
      line();
    else if (c !== '\r')
      cell += c;
  }
  if (quoted) throw Error('A quoted value is never closed. The file may be cut off.');
  if (cell !== '' || row.length) line();
  return out;
}

// Numbers that can be converted without losing information.
const PLAIN = /^-?(0|[1-9]\d{0,14})(\.\d+)?$/;  // 007 and 16-digit card or account numbers stay text

// Reads a CSV, TSV or JSON file into a table. "id" is the number of the file in the lineage.
export function readTable(text, name = '', id = 0) {
  let cols, rows;
  if (/^\s*[[{]/.test(text) && !/\.(csv|tsv|txt)$/i.test(name)) {
    let list = JSON.parse(text);
    if (!Array.isArray(list)) list = Object.values(list).find(Array.isArray) ?? [list];
    cols = [...new Set(list.flatMap(r => Object.keys(r)))];
    rows = list.map(
        r => cols.map(
            c => r[c] == null              ? null
                : typeof r[c] === 'number' ? r[c]
                : typeof r[c] === 'object' ? JSON.stringify(r[c])
                                           : String(r[c])));
  } else {
    const all = parseDelimited(text);
    if (!all.length) throw Error('The file is empty.');
    const seen = new Map();
    cols = all[0].map((h, i) => {
      h = h.trim() || `Column ${i + 1}`;
      const n = (seen.get(h) || 0) + 1;
      seen.set(h, n);
      return n > 1 ? `${h} ${n}` : h;
    });
    const wide = Math.max(...all.slice(0, 1e5).map(r => r.length));
    while (cols.length < wide) cols.push(`Column ${cols.length + 1}`);
    rows = all.slice(1).map(r => cols.map((_, i) => {
      const v = r[i];
      return v === undefined || v.trim() === '' ? null : v;
    }));
    cols.forEach((_, c) => {
      if (rows.some(r => r[c] !== null) && rows.every(r => r[c] === null || PLAIN.test(r[c].trim())))
        for (const r of rows)
          if (r[c] !== null) r[c] = +r[c];
    });
  }
  return {cols, rows, src: rows.map((_, i) => [id * STRIDE + i])};
}
const STRIDE = 2 ** 32;
// Text that a spreadsheet would run as a formula gets a leading apostrophe.
export function writeCsv({cols, rows}) {
  const cell = v => {
    if (v == null) return '';
    if (typeof v === 'number') return String(v);
    let s = String(v);
    if (/^[=+@\t\r]|^-(?![\d.]+$)/.test(s)) s = "'" + s;
    return /[",\n\r]/.test(s) ? '"' + s.replaceAll('"', '""') + '"' : s;
  };
  return [cols, ...rows].map(r => r.map(cell).join(',')).join('\r\n') + '\r\n';
}

/* Values --------------------------------------------------------------------- */
export function toNumber(v) {
  if (v == null || typeof v === 'number') return v;
  let s = v.trim();
  const neg = /^\(.*\)$/.test(s) || /^-|-$/.test(s), pct = /%$/.test(s);
  s = s.replace(/[()\s%$€£¥\u00a0'-]|\b[A-Z]{3}\b/g, '');
  if (/,\d{1,2}$/.test(s) && !/,.*,/.test(s) && !/\..*,.*\./.test(s))
    s = s.replaceAll('.', '').replace(',', '.');
  else
    s = s.replaceAll(',', '');  // 1.234,50 and 1,234.50
  return /^(\d+\.?\d*|\.\d+)$/.test(s) ? (neg ? -1 : 1) * +s / (pct ? 100 : 1) : undefined;
}
const MONTHS = 'jan feb mar apr may jun jul aug sep oct nov dec'.split(' ');

// Builds an ISO date. Returns undefined for days that do not exist, such as February 30.
const iso = (y, m, d) => {
  y = +y;
  if (y < 100) y += y < 70 ? 2000 : 1900;
  const t = new Date(Date.UTC(y, m - 1, d));
  return t.getUTCMonth() === m - 1 && t.getUTCDate() === +d ? t.toISOString().slice(0, 10) : undefined;
};

// Reads the common ways to write a date. "order" decides whether 3/4 is in March or April.
export function toDate(v, order) {
  if (v == null) return v;
  const s = String(v).trim();
  let m;
  if (m = s.match(/^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})(?:[T ].*)?$/)) return iso(m[1], +m[2], m[3]);
  if (m = s.match(/^(\d{1,2})[-/. ]([a-z]{3})[a-z]*\.?[-/., ]+(\d{2,4})$/i))
    return iso(m[3], MONTHS.indexOf(m[2].toLowerCase()) + 1, m[1]);
  if (m = s.match(/^([a-z]{3})[a-z]*\.? (\d{1,2}),? (\d{4})$/i))
    return iso(m[3], MONTHS.indexOf(m[1].toLowerCase()) + 1, m[2]);
  if (m = s.match(/^(\d{1,2})[-/.](\d{1,2})[-/.](\d{4}|\d{2})(?: .*)?$/))
    return order === 'dmy' ? iso(m[3], +m[2], m[1]) : iso(m[3], +m[1], m[2]);
}
// 03/04 is March or April. One date with a part above 12 settles it for the whole column; without one, the
// caller is told.
export function dateOrder(values) {
  let day1 = 0, day2 = 0, unclear = 0;
  for (const v of values) {
    const m = typeof v === 'string' && v.trim().match(/^(\d{1,2})[-/.](\d{1,2})[-/.](?:\d{4}|\d{2})\b/);
    if (m) +m[1] > 12 ? day1++ : +m[2] > 12 ? day2++ : m[1] !== m[2] && unclear++;
  }
  return {
    order: day1 > day2 ? 'dmy' : 'mdy',
    sure: !(unclear && !day1 && !day2) && !(day1 && day2),
    mixed: !!(day1 && day2)
  };
}

// Capitalizes every word.
const title = s => s.toLowerCase().replace(/(^|[\s'’(-])\p{L}/gu, c => c.toUpperCase());

// Reduces text to a form for comparison: no accents, case or punctuation.
const fold = s => String(s ?? '')
                      .normalize('NFKD')
                      .replace(/\p{M}/gu, '')
                      .toLowerCase()
                      .replace(/&/g, ' and ')
                      .replace(/[^\p{L}\p{N}@.]+/gu, ' ')
                      .trim();

/* Formulas: a small language with its own parser. Nothing is ever passed to eval ------------- */
const text = v => v == null ? '' : String(v), days = v => Date.parse(toDate(v)) / 864e5,
      round = (v, d = 0) => {
        const k = 10 ** d;
        return Math.round((v + Number.EPSILON * Math.sign(v)) * k) / k;
      };
const FN = {
  round: (v, d) => v == null ? null : round(v, d ?? 0),
  abs: v => v == null ? null : Math.abs(v),
  min: (...a) => Math.min(...a.filter(v => v != null)),
  max: (...a) => Math.max(...a.filter(v => v != null)),
  len: v => text(v).length,
  upper: v => text(v).toUpperCase(),
  lower: v => text(v).toLowerCase(),
  title: v => title(text(v)),
  trim: v => text(v).trim(),
  left: (v, n) => text(v).slice(0, n),
  right: (v, n) => n > 0 ? text(v).slice(-n) : '',
  contains: (v, ...a) => a.some(x => text(v).toLowerCase().includes(text(x).toLowerCase())),
  startswith: (v, x) => text(v).toLowerCase().startsWith(text(x).toLowerCase()),
  replace: (v, a, b) => text(v).replaceAll(text(a), text(b)),
  number: v => toNumber(v) ?? null,
  text,
  date: v => toDate(v) ?? null,
  days: (a, b) => {
    const d = days(b) - days(a);
    return Number.isFinite(d) ? d : null;
  },
  year: v => +text(v).slice(0, 4) || null,
  month: v => /^\d{4}-\d\d/.test(text(v)) ? text(v).slice(0, 7) : null,
  coalesce: (...a) => a.find(v => v != null && v !== '') ?? null,
  blank: v => v == null || v === '',
  isemail: v => /^[^\s@]+@[^\s@]+\.[^\s@.]{2,}$/.test(text(v)),
};
export const FUNCTIONS = ['if', ...Object.keys(FN)];

// Compiles a formula into a function of a row. Errors name the part that was not understood.
export function compile(source, cols) {
  if (!source.trim()) throw Error('Write a formula first.');
  const tokens = [];
  const re =
      /\s*(?:(\d+\.?\d*|\.\d+)|"((?:[^"]|"")*)"|'((?:[^']|'')*)'|\[([^\]]+)\]|([\p{L}_][\p{L}\p{N}_]*)|(<=|>=|<>|!=|==|[-+*/%&=<>(),]))/uy;
  let m, p = 0;
  while (re.lastIndex < source.length && (m = re.exec(source))) {
    p = re.lastIndex;
    tokens.push(
        m[1] !== undefined       ? ['num', +m[1]]
            : m[2] !== undefined ? ['str', m[2].replaceAll('""', '"')]
            : m[3] !== undefined ? ['str', m[3].replaceAll("''", "'")]
            : m[4] !== undefined ? ['col', m[4]]
            : m[5] !== undefined ? ['id', m[5]]
                                 : ['op', m[6]]);
  }
  if (source.slice(p).trim())
    throw Error(`I can’t read “${source.slice(p).trim().slice(0, 12)}” in the formula.`);
  let i = 0;
  const peek = v => tokens[i]?.[0] === 'op' && tokens[i][1] === v ||
      tokens[i]?.[0] === 'id' && tokens[i][1].toLowerCase() === v,
        eat = v => peek(v) && ++i, need = v => {
          if (!eat(v)) throw Error(`The formula is missing “${v}”.`);
        };
  const column = name => {
    let k = cols.indexOf(name);
    if (k < 0) k = cols.findIndex(c => c.toLowerCase() === name.toLowerCase());
    if (k < 0) throw Error(`There is no column called “${name}”. Available: ${cols.join(', ')}.`);
    return r => r[k];
  };
  const num = (a, b, f) => r => {
    const x = a(r), y = b(r);
    if (x == null || y == null || x === '' || y === '') return null;
    const p = +x, q = +y;
    if (Number.isNaN(p) || Number.isNaN(q))
      throw Error(`“${Number.isNaN(p) ? x : y}” is not a number. Convert the column in a Clean step first.`);
    const v = f(p, q);
    return Number.isFinite(v) ? v : null;
  };
  const cmp = (a, b, f) => r => {
    const x = a(r), y = b(r);
    if (x == null || y == null) return f === EQ ? x == y : f === NE ? x != y : false;
    return typeof x === 'number' && typeof y === 'number'        ? f(x, y)
        : typeof x === 'number' && y !== '' && !Number.isNaN(+y) ? f(x, +y)
        : typeof y === 'number' && x !== '' && !Number.isNaN(+x)
        ? f(+x, y)
        : f(text(x).toLowerCase(), text(y).toLowerCase());
  };
  const EQ = (a, b) => a === b, NE = (a, b) => a !== b;
  const or = () => {
    let a = and();
    while (eat('or')) {
      const x = a, y = and();
      a = r => !!x(r) || !!y(r);
    }
    return a;
  };
  const and = () => {
    let a = not();
    while (eat('and')) {
      const x = a, y = not();
      a = r => !!x(r) && !!y(r);
    }
    return a;
  };
  const not = () => {
    if (eat('not')) {
      const a = not();
      return r => !a(r);
    }
    return compare();
  };
  const compare = () => {
    const a = join();
    for (const [op, f] of [
             ['<=', (x, y) => x <= y], ['>=', (x, y) => x >= y], ['<>', NE], ['!=', NE], ['==', EQ],
             ['=', EQ], ['<', (x, y) => x < y], ['>', (x, y) => x > y]])
      if (eat(op)) return cmp(a, join(), f);
    return a;
  };
  const join = () => {
    let a = add();
    while (eat('&')) {
      const x = a, y = add();
      a = r => text(x(r)) + text(y(r));
    }
    return a;
  };
  const add = () => {
    let a = mul();
    for (;;) {
      const x = a;
      if (eat('+'))
        a = num(x, mul(), (p, q) => p + q);
      else if (eat('-'))
        a = num(x, mul(), (p, q) => p - q);
      else
        return a;
    }
  };
  const mul = () => {
    let a = unary();
    for (;;) {
      const x = a;
      if (eat('*'))
        a = num(x, unary(), (p, q) => p * q);
      else if (eat('/'))
        a = num(x, unary(), (p, q) => p / q);
      else if (eat('%'))
        a = num(x, unary(), (p, q) => p % q);
      else
        return a;
    }
  };
  const unary = () => eat('-') ? num(() => 0, unary(), (p, q) => p - q) : atom();
  const atom = () => {
    if (eat('(')) {
      const a = or();
      need(')');
      return a;
    }
    const t = tokens[i++];
    if (!t) throw Error('The formula ends too early.');
    if (t[0] === 'num' || t[0] === 'str') return () => t[1];
    if (t[0] === 'col') return column(t[1]);
    if (t[0] === 'op') throw Error(`I did not expect “${t[1]}” here.`);
    if (!peek('('))
      return ({true: () => true, false: () => false, blank: () => null})[t[1].toLowerCase()] ?? column(t[1]);
    i++;
    const args = [];
    if (!eat(')')) {
      do args.push(or());
      while (eat(','));
      need(')');
    }
    const name = t[1].toLowerCase();
    if (name === 'if') {
      const [c, a, b = () => null] = args;
      if (!a) throw Error('if needs a condition and a value.');
      return r => c(r) ? a(r) : b(r);
    }
    if (!Object.hasOwn(FN, name))
      throw Error(`There is no function called “${t[1]}”. Available: ${FUNCTIONS.join(', ')}.`);
    return r => FN[name](...args.map(a => a(r)));
  };
  const run = or();
  if (i < tokens.length) throw Error(`I did not expect “${tokens[i][1]}” here.`);
  return run;
}

/* Matching names that are almost equal ---------------------------------------- */
export function jaro(a, b) {
  if (a === b) return 1;
  const n = a.length, m = b.length;
  if (!n || !m) return 0;
  const reach = Math.max(0, (Math.max(n, m) >> 1) - 1), A = new Uint8Array(n), B = new Uint8Array(m);
  let hit = 0, swap = 0;
  for (let i = 0; i < n; i++)
    for (let j = Math.max(0, i - reach); j < Math.min(m, i + reach + 1); j++)
      if (!B[j] && a[i] === b[j]) {
        A[i] = B[j] = 1;
        hit++;
        break;
      }
  if (!hit) return 0;
  for (let i = 0, j = 0; i < n; i++)
    if (A[i]) {
      while (!B[j]) j++;
      if (a[i] !== b[j]) swap++;
      j++;
    }
  const s = (hit / n + hit / m + (hit - swap / 2) / hit) / 3;
  let k = 0;
  while (k < 4 && a[k] === b[k]) k++;
  return s + k * .1 * (1 - s);
}
const LEGAL = new Set('inc llc ltd co corp corporation company gmbh plc the and'.split(' '));

// Company names without legal forms, with their words in alphabetical order.
const keyText = v => {
  const w = fold(v).split(' ').map(x => x.replace(/^\.+|\.+$/g, '')).filter(Boolean),
        kept = w.filter(x => !LEGAL.has(x));
  return (kept.length ? kept : w).sort().join(' ');
};
export const similarity = (a, b) => jaro(keyText(a), keyText(b));

// Keys under which a name is filed, so that not every pair has to be compared.
const blocks = k => {
  const out = new Set(k.split(' ').map(w => w.slice(0, 3)));
  out.add(k.slice(0, 2));
  return out;
};  // only names that share a word start are compared

// Maps every block key to the rows that have it.
function index(keys) {
  const map = new Map();
  keys.forEach((k, i) => {
    if (k)
      for (const b of blocks(k)) (map.get(b) ?? map.set(b, []).get(b)).push(i);
  });
  return map;
}

/* Learning a text step from examples -------------------------------------------- */
// A program is a list of parts: fixed text, or a piece of a column (nth word, number or segment) with a
// letter case and an optional cut.
const SPLITS = {
  word: s => s.match(/\p{L}+/gu),
  number: s => s.match(/\d+/g),
  code: s => s.match(/[\p{L}\d]+/gu),
  space: s => s.split(/\s+/),
  comma: s => s.split(/\s*,\s*/),
  at: s => s.split('@'),
  dash: s => s.split(/\s*[-–]\s*/),
  slash: s => s.split('/'),
  dot: s => s.split('.')
};
const CASES = {
  same: s => s,
  lower: s => s.toLowerCase(),
  upper: s => s.toUpperCase(),
  title
};
const CUTS = {
  all: s => s,
  first: s => s.slice(0, 1),
  three: s => s.slice(0, 3),
  last4: s => s.length > 4 ? s.slice(-4) : undefined,
  plain: s => /^0+\d/.test(s) ? s.replace(/^0+(?=\d)/, '') : undefined,
  two: s => /^\d$/.test(s) ? '0' + s : undefined
};

// Evaluates one part of a program. Returns undefined when it does not apply to the row.
function part(p, row) {
  if (p.text !== undefined) return p.text;
  let s = row[p.col];
  if (s == null) return undefined;
  s = String(s).trim();
  if (p.split) {
    const list = (SPLITS[p.split](s) ?? []).map(x => x.trim()).filter(Boolean);
    s = list.at(p.n);
    if (s === undefined) return undefined;
  }
  s = CUTS[p.cut ?? 'all'](s);
  return s === undefined ? undefined : CASES[p.case ?? 'same'](s);
}

// Runs a learned program on a row.
export const apply = (program, row) => {
  let out = '';
  for (const p of program) {
    const s = part(p, row);
    if (s === undefined) return null;
    out += s;
  }
  return out;
};
// examples: [{ row: {column: value}, out }]. Returns up to `keep` programs, simplest first, that reproduce
// every example.
export function learn(examples, columns, keep = 5) {
  examples = examples.filter(e => e.out);
  if (!examples.length) return [];
  const pieces = new Map(), offer = (p, cost) => {
    const vals = examples.map(e => part(p, e.row));
    if (vals.some((v, i) => !v || !examples[i].out.includes(v))) return;
    const k = vals.join('\0'), list = pieces.get(k) ?? pieces.set(k, {vals, options: []}).get(k);
    list.options.push([cost, p]);
  };
  for (const col of columns)
    for (const [split, n, base] of [
             [null, 0, 1],
             ...Object.keys(SPLITS).flatMap(
                 (s, k) => [0, -1, 1, -2, 2, 3].map((n, i) => [s, n, 1.3 + i * .22 + k * .04]))])
      for (const [cut, c1] of [
               ['all', 0], ['first', .7], ['three', 1.1], ['last4', 1.1], ['plain', .8], ['two', .8]])
        for (const [kase, c2] of [['same', 0], ['lower', .3], ['upper', .3], ['title', .3]])
          offer(
              {
                col,
                ...(split && {split, n}),
                ...(cut !== 'all' && {cut}),
                ...(kase !== 'same' && {case: kase})
              },
              base + c1 + c2);
  const moves = [...pieces.values()].map(
      m => ({vals: m.vals, options: m.options.sort((a, b) => a[0] - b[0]).slice(0, keep)}));
  // Shortest paths through the outputs of all examples at once: a state is how far each output has been
  // explained.
  const goal = examples.map(e => e.out.length).join(), best = new Map(),
        queue = [{cost: 0, at: examples.map(() => 0), program: []}], done = [];
  let steps = 0;
  while (queue.length && done.length < keep && steps++ < 6000) {
    let k = 0;
    for (let i = 1; i < queue.length; i++)
      if (queue[i].cost < queue[k].cost) k = i;
    const s = queue[k];
    queue[k] = queue.at(-1);
    queue.pop();
    const key = s.at.join(), seen = best.get(key) || 0;
    if (seen >= keep) continue;
    best.set(key, seen + 1);
    if (key === goal) {
      done.push(s.program);
      continue;
    }
    for (const m of moves)
      if (m.vals.every((v, i) => examples[i].out.startsWith(v, s.at[i])))
        for (const [c, p] of m.options)
          queue.push(
              {cost: s.cost + c, at: s.at.map((a, i) => a + m.vals[i].length), program: [...s.program, p]});
    const ch = examples[0].out[s.at[0]];
    if (ch !== undefined && examples.every((e, i) => e.out[s.at[i]] === ch)) {
      const last = s.program.at(-1), glue = last?.text !== undefined;
      queue.push({
        cost: s.cost + (/[\p{L}\d]/u.test(ch) ? 1.6 : .45) + (glue ? 0 : .3),
        at: s.at.map(a => a + 1),
        program: glue ? [...s.program.slice(0, -1), {text: last.text + ch}] : [...s.program, {text: ch}]
      });
    }
  }
  return done;
}
const ORD = {
  0: 'first',
  1: 'second',
  2: 'third',
  3: 'fourth',
  '-1': 'last',
  '-2': 'second to last'
},
      UNIT = {
        word: 'word',
        number: 'number',
        code: 'code',
        space: 'part between spaces',
        comma: 'part between commas',
        at: 'part around @',
        dash: 'part between dashes',
        slash: 'part between slashes',
        dot: 'part between dots'
      };

// Puts a learned program into words, so that the user can check it.
export const describe = program => program.map(p => p.text !== undefined ? `“${p.text}”` : [{ first: 'initial of', three: 'first 3 letters of', last4: 'last 4 characters of', plain: 'without leading zeros,', two: 'padded to 2 digits,' }[p.cut], p.split ? `the ${ORD[p.n]} ${UNIT[p.split]} of ${p.col}` : p.col, { lower: 'in lowercase', upper: 'in capitals', title: 'capitalized' }[p.case]].filter(Boolean).join(' ')).join(' + ');

/* Steps ---------------------------------------------------------------------------- */
const at = (t, name) => {
  const k = t.cols.indexOf(name);
  if (k < 0) throw Error(`There is no column called “${name || '(none chosen)'}”.`);
  return k;
};

// Accepts lists and comma-separated text.
const list = v => Array.isArray(v) ? v : String(v ?? '').split(',').map(s => s.trim()).filter(Boolean);

// Union of several lists of source lines.
const merge = arrays => {
  if (arrays.length === 1) return arrays[0];
  const s = new Set();
  for (const a of arrays)
    for (const v of a) s.add(v);
  return [...s];
};

// Comparison key of a row over the given columns.
const keyOf = (r, ks) => ks.map(
                               k => r[k] == null              ? ''
                                   : typeof r[k] === 'number' ? r[k]
                                                              : fold(r[k]))
                             .join('\0');
const AGG = {
  sum: v => {
    let s = 0, any = false;
    for (const x of v)
      if (x != null) {
        if (typeof x !== 'number')
          throw Error(`“${x}” is not a number. Convert the column in a Clean step first.`);
        s += x;
        any = true;
      }
    return any ? round(s, 6) : null;
  },
  count: v => v.length,
  average: v => {
    const n = v.filter(x => x != null);
    return n.length ? round(AGG.sum(n) / n.length, 6) : null;
  },
  min: v => v.reduce(
      (a, b) => b == null      ? a
          : a == null || b < a ? b
                               : a,
      null),
  max: v => v.reduce(
      (a, b) => b == null      ? a
          : a == null || b > a ? b
                               : a,
      null),
  first: v => v.find(x => x != null) ?? null,
  unique: v => new Set(v.filter(x => x != null)).size
};
export const STEPS = {
  clean([t], {cols = []}, note) {
    const rows =
        t.rows.map(r => r.map(v => typeof v === 'string' ? v.replace(/\s+/g, ' ').trim() || null : v));
    for (const {col, as, order} of cols) {
      const k = at(t, col);
      let bad = 0, sample;
      const known = as === 'date' && !order ? dateOrder(rows.map(r => r[k])) : {order, sure: true};
      if (known.mixed)
        note(`${col} mixes day-first and month-first dates. Rows that cannot be a ${
            known.order === 'dmy' ? 'day-first' : 'month-first'} date were left empty.`);
      else if (!known.sure)
        note(`${col} could be day-first or month-first. I read it as month-first. Set the order to be sure.`);
      const f = {
        number: toNumber,
        date: v => toDate(v, known.order),
        lower: v => text(v).toLowerCase(),
        upper: v => text(v).toUpperCase(),
        title: v => title(text(v)),
        text: v => text(v)
      }[as];
      if (!f) throw Error(`Unknown conversion “${as}”.`);
      for (const r of rows)
        if (r[k] !== null) {
          const v = f(r[k]);
          if (v === undefined) {
            bad++;
            sample ??= r[k];
            r[k] = null;
          } else
            r[k] = v;
        }
      if (bad)
        note(`${bad} value${bad > 1 ? 's' : ''} in ${col} could not be read as a ${as} and ${
            bad > 1 ? 'are' : 'is'} now empty, for example “${sample}”.`);
    }
    return {cols: t.cols, rows, src: t.src};
  },
  example([t], {to, examples = [], look}, note) {
    const cols = look?.length ? list(look) : t.cols, ks = cols.map(c => at(t, c)),
          row = r => Object.fromEntries(cols.map((c, i) => [c, r[ks[i]]])),
          programs = learn(
              examples.map(e => ({row: Object.fromEntries(cols.map(c => [c, e.row[c]])), out: e.out})), cols);
    if (!to) throw Error('Name the new column.');
    if (!examples.some(e => e.out)) throw Error('Type the result you want for one or two rows.');
    if (!programs.length)
      throw Error(
          'I found no rule that explains every example. Check them for typing mistakes, or use a Formula step.');
    const made = t.rows.map(r => apply(programs[0], row(r))), blank = made.filter(v => v === null).length;
    let doubt = [];
    t.rows.forEach((r, i) => {
      if (doubt.length < 5 && programs.slice(1).some(p => {
            const v = apply(p, row(r));
            return v !== null && v !== made[i];
          }))
        doubt.push(i);
    });
    note(`Rule: ${describe(programs[0])}.`, 'rule');
    if (blank) note(`${blank} row${blank > 1 ? 's do' : ' does'} not fit the rule and stayed empty.`);
    if (doubt.length)
      note(`Another rule fits your examples too, and gives a different answer in row ${
          doubt[0] + 1}. Check that row and add it as an example.`);
    return {...put(t, to, i => made[i]), doubt};
  },
  formula([t], {to, expr}) {
    if (!to) throw Error('Name the new column.');
    const f = compile(expr || '', t.cols);
    return put(t, to, i => {
      const v = f(t.rows[i]);
      return typeof v === 'boolean' ? v ? 'yes' : 'no' : v === '' ? null : v;
    });
  },
  filter([t], {expr}) {
    const f = compile(expr || '', t.cols), keep = t.rows.map(r => !!f(r));
    return {cols: t.cols, rows: t.rows.filter((_, i) => keep[i]), src: t.src.filter((_, i) => keep[i])};
  },
  check([t], {rules = []}) {
    const tests = rules.filter(r => r.expr).map(r => [compile(r.expr, t.cols), r.say || r.expr]),
          good = {cols: t.cols, rows: [], src: []}, bad = {cols: [...t.cols, 'Problem'], rows: [], src: []};
    t.rows.forEach((r, i) => {
      const fail = tests.filter(([f]) => !f(r)).map(x => x[1]);
      if (fail.length) {
        bad.rows.push([...r, fail.join('; ')]);
        bad.src.push(t.src[i]);
      } else {
        good.rows.push(r);
        good.src.push(t.src[i]);
      }
    });
    return {...good, bad};
  },
  dedupe([t], {keys, near = 1}, note) {
    const ks = list(keys).map(k => at(t, k));
    if (!ks.length) throw Error('Choose the columns that identify a record.');
    const boss = t.rows.map((_, i) => i), find = i => {
      while (boss[i] !== i) i = boss[i] = boss[boss[i]];
      return i;
    }, link = (a, b) => {
      a = find(a);
      b = find(b);
      if (a !== b) boss[Math.max(a, b)] = Math.min(a, b);
    };
    const seen = new Map();
    t.rows.forEach((r, i) => {
      const k = keyOf(r, ks);
      if (!k.replaceAll('\0', '')) return;
      seen.has(k) ? link(seen.get(k), i) : seen.set(k, i);
    });
    if (near < 1) {
      const own = [...seen.values()],
            names = own.map(i => keyText(ks.map(k => text(t.rows[i][k])).join(' '))), idx = index(names);
      let close = 0;
      names.forEach((n, a) => {
        const tried = new Set();
        if (n)
          for (const b of blocks(n))
            for (const j of idx.get(b))
              if (j > a && !tried.has(j)) {
                tried.add(j);
                if (jaro(n, names[j]) >= near) {
                  link(own[a], own[j]);
                  close++;
                }
              }
      });
      if (close)
        note(`${close} pair${
            close > 1 ? 's were'
                      : ' was'} merged because the names are nearly the same. Check them in the result.`);
    }
    const groups = new Map();
    t.rows.forEach((_, i) => {
      const g = find(i);
      (groups.get(g) ?? groups.set(g, []).get(g)).push(i);
    });
    const sets = [...groups.values()];
    return {
      cols: [...t.cols, 'Copies'],
      rows: sets.map(
          g =>
              [...t.cols.map((_, c) => {
                for (const i of g)
                  if (t.rows[i][c] != null) return t.rows[i][c];
                return null;
              }),
               g.length]),
      src: sets.map(g => merge(g.map(i => t.src[i])))
    };
  },
  join([a, b], {left, right, kind = 'left', near = 1}, note) {
    if (!b) throw Error('Choose a second input to look up.');
    const L = list(left).map(k => at(a, k)), R = list(right).map(k => at(b, k));
    if (!L.length || L.length !== R.length) throw Error('Choose the matching column on each side.');
    const map = new Map();
    b.rows.forEach((r, i) => {
      const k = keyOf(r, R);
      if (k.replaceAll('\0', '')) (map.get(k) ?? map.set(k, []).get(k)).push(i);
    });
    const names = near < 1 ? b.rows.map(r => keyText(R.map(k => text(r[k])).join(' '))) : null,
          idx = names && index(names), add = b.cols.map((_, i) => i).filter(i => !R.includes(i));
    let close = 0, multi = 0;
    const cols = kind === 'missing' ? a.cols : [...a.cols, ...add.map(i => { let n = b.cols[i]; while (a.cols.includes(n)) n += ' (2)'; return n; })], rows = [], src = [];
    a.rows.forEach((r, i) => {
      let hits = map.get(keyOf(r, L));
      if (!hits && names) {
        const n = keyText(L.map(k => text(r[k])).join(' '));
        let best = near, pick = -1;
        if (n)
          for (const w of blocks(n))
            for (const j of idx.get(w) ?? []) {
              const s = jaro(n, names[j]);
              if (s > best || s === best && pick < 0) {
                best = s;
                pick = j;
              }
            }
        if (pick >= 0) {
          hits = [pick];
          close++;
        }
      }
      if (kind === 'missing') {
        if (!hits) {
          rows.push(r);
          src.push(a.src[i]);
        }
        return;
      }
      if (hits) {
        if (hits.length > 1) multi++;
        for (const j of hits) {
          rows.push([...r, ...add.map(c => b.rows[j][c])]);
          src.push(merge([a.src[i], b.src[j]]));
        }
      } else if (kind === 'left') {
        rows.push([...r, ...add.map(() => null)]);
        src.push(a.src[i]);
      }
    });
    if (close) note(`${close} row${close > 1 ? 's' : ''} matched on a similar name instead of an exact one.`);
    if (multi)
      note(`${multi} row${multi > 1 ? 's' : ''} matched more than once and ${
          multi > 1 ? 'were' : 'was'} repeated. Amounts would be counted twice.`);
    return {cols, rows, src};
  },
  stack(tables) {
    const cols = [...new Set(tables.flatMap(t => t.cols))];
    return {
      cols,
      rows: tables.flatMap(t => {
        const ks = cols.map(c => t.cols.indexOf(c));
        return t.rows.map(r => ks.map(k => k < 0 ? null : r[k]));
      }),
      src: tables.flatMap(t => t.src)
    };
  },
  group([t], {by, aggs = []}) {
    const ks = list(by).map(k => at(t, k)),
          used = aggs.filter(a => a.fn), as = used.map(a => a.fn === 'count' ? -1 : at(t, a.col)),
          groups = new Map();
    used.forEach(a => {
      if (!Object.hasOwn(AGG, a.fn)) throw Error(`Unknown summary “${a.fn}”.`);
    });
    t.rows.forEach((r, i) => {
      const k = ks.map(c => text(r[c])).join('\0');
      (groups.get(k) ?? groups.set(k, []).get(k)).push(i);
    });
    const sets = [...groups.values()];
    return {
      cols: [
        ...ks.map(k => t.cols[k]),
        ...used.map(a => a.as || (a.fn === 'count' ? 'Count' : `${a.col} (${a.fn})`))
      ],
      rows: sets.map(
          g =>
              [...ks.map(k => t.rows[g[0]][k]),
               ...used.map((a, n) => AGG[a.fn](g.map(i => as [n] < 0 ? 1 : t.rows[i][as [n]])))]),
      src: sets.map(g => merge(g.map(i => t.src[i])))
    };
  },
  sort([t], {col, down}) {
    const k = at(t, col), o = t.rows.map((_, i) => i), s = down ? -1 : 1;
    o.sort((i, j) => {
      const a = t.rows[i][k], b = t.rows[j][k];
      if (a == null || b == null) return (a == null) - (b == null) || i - j;
      return (typeof a === 'number' && typeof b === 'number' ? a - b
                  : text(a) < text(b)                        ? -1
                  : text(a) > text(b)                        ? 1
                                                             : 0) *
          s ||
          i - j;
    });
    return {cols: t.cols, rows: o.map(i => t.rows[i]), src: o.map(i => t.src[i])};
  },
  pick([t], {cols}) {
    const want = list(cols).map(c => {
      const [a, b] = c.split('=').map(s => s.trim());
      return [at(t, a), b || a];
    });
    if (!want.length) throw Error('Choose at least one column.');
    return {cols: want.map(w => w[1]), rows: t.rows.map(r => want.map(w => r[w[0]])), src: t.src};
  },
  output([t]) { return t;},
};

// Returns a table with the column "to" set to f(row). The column is added when it is missing.
function put(t, to, f) {
  const k = t.cols.indexOf(to);
  return {
    cols: k < 0 ? [...t.cols, to] : t.cols,
    rows: t.rows.map((r, i) => {
      const c = r.slice();
      c[k < 0 ? r.length : k] = f(i);
      return c;
    }),
    src: t.src
  };
}

/* Running ------------------------------------------------------------------------------ */
export function hash(s) {
  let a = 0xdeadbeef, b = 0x41c6ce57;
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    a = Math.imul(a ^ c, 2654435761);
    b = Math.imul(b ^ c, 1597334677);
  }
  a = Math.imul(a ^ a >>> 16, 2246822507) ^ Math.imul(b ^ b >>> 13, 3266489909);
  b = Math.imul(b ^ b >>> 16, 2246822507) ^ Math.imul(a ^ a >>> 13, 3266489909);
  return (4294967296 * (2097151 & b) + (a >>> 0)).toString(36);
}

// Sorts the steps so that each one comes after its inputs. Throws on loops.
export function order(steps) {
  const by = new Map(steps.map(s => [s.id, s])), out = [], state = new Map();
  if (by.size !== steps.length) throw Error('Two steps have the same id.');
  const visit = s => {
    if (state.get(s.id) === 2) return;
    if (state.get(s.id) === 1) throw Error('The steps form a loop.');
    state.set(s.id, 1);
    for (const f of s.from ?? []) {
      const p = by.get(f.split(':')[0]);
      if (p) visit(p);
    }
    state.set(s.id, 2);
    out.push(s);
  };
  steps.forEach(visit);
  return out;
}
// files: { name: text }. cache: a Map kept between runs. A step runs again only if its own settings or
// anything before it changed.
export function run(flow, files, cache = new Map(), clock = () => performance.now()) {
  const results = {}, sources = [], used = new Set(), prints = new Map();
  for (const step of order(flow.steps)) {
    const {id, op, x, y, title: _, ...config} = step,
                                   r = results[id] = {op, issues: [], ms: 0, cached: false}, began = clock();
    try {
      if (op === 'source') {
        const body = files[step.file];
        const n = sources.push({id, file: step.file}) - 1;
        if (body === undefined) throw Error(`Choose a file${step.file ? ` for “${step.file}”` : ''}.`);
        if (!prints.has(step.file)) prints.set(step.file, hash(body));
        r.key = hash(`source ${n} ${step.file} ${prints.get(step.file)}`);
      } else {
        if (!Object.hasOwn(STEPS, op)) throw Error(`Unknown step type “${op}”.`);
        if (!step.from?.length) throw Error('Connect this step to an input.');
        for (const f of step.from)
          if (!results[f.split(':')[0]])
            throw Error('An input of this step no longer exists.');
          else if (results[f.split(':')[0]].error)
            throw Object.assign(Error('Waiting for an earlier step.'), {waiting: true});
        r.key = hash(JSON.stringify([
          op, config, step.from.map(f => results[f.split(':')[0]].key + (f.includes(':') ? ':bad' : ''))
        ]));
      }
      const old = cache.get(r.key);
      if (old)
        Object.assign(r, old, {cached: true});
      else {
        const note = (say, kind = 'warn') => r.issues.push({say, kind});
        r.table = op === 'source'
            ? readTable(files[step.file], step.file, sources.length - 1)
            : STEPS[op](
                  step.from.map(
                      f => f.endsWith(':bad') ? results[f.split(':')[0]].table.bad : results[f].table),
                  config, note);
        cache.set(r.key, {table: r.table, issues: r.issues});
      }
      used.add(r.key);
    } catch (e) {
      r.error = e.message;
      r.waiting = !!e.waiting;
    }
    r.ms = clock() - began;
  }
  for (const k of cache.keys())
    if (!used.has(k) && cache.size > 60) cache.delete(k);  // keep recent results, so undo is instant
  return {results, sources};
}
// Which lines of which files a result row was made from. Line 1 is the header.
export const trace = ({sources}, table, row) =>
    table.src[row].map(v => ({...sources[Math.floor(v / STRIDE)], row: v % STRIDE, line: v % STRIDE + 2}));
