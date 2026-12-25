// Millrace in the page: a flow you can edit, step by step, with the data visible at every point.
import {el, svg, button, select, rich, num, INK} from '../kit.js';
import {SAMPLES} from '../../samples.js';

const KINDS = {
  source: 'File',
  clean: 'Clean',
  example: 'By example',
  formula: 'Formula',
  filter: 'Filter',
  check: 'Check',
  dedupe: 'Merge duplicates',
  join: 'Look up',
  stack: 'Stack',
  group: 'Summarize',
  sort: 'Sort',
  pick: 'Choose columns',
  output: 'Save'
};
const BLANK = {
  clean: {cols: []},
  example: {to: 'New column', examples: []},
  formula: {to: 'New column', expr: ''},
  filter: {expr: ''},
  check: {rules: [{expr: '', say: ''}]},
  dedupe: {keys: [], near: .95},
  join: {left: [], right: [], kind: 'left'},
  stack: {},
  group: {by: [], aggs: [{fn: 'count', as: 'Count'}]},
  sort: {},
  pick: {cols: []},
  output: {file: 'result.csv'}
};
const W = 172, H = 66, GX = 206, GY = 106;

// Builds the editor inside the given element.
export default function(root, options) {
  const worker = new Worker(new URL('./lib/millrace.worker.js', import.meta.url), {type: 'module'}),
        waiting = new Map();
  let tag = 0;
  const ask = msg => new Promise(ok => {
    waiting.set(++tag, ok);
    worker.postMessage({...msg, tag});
  });
  worker.onmessage = ({data}) => {
    waiting.get(data.tag)?.(data);
    waiting.delete(data.tag);
  };
  let steps = [], files = {}, out = {}, on = null, showBad = false, name = '', history = [], traced = null,
      newest = 0, fresh = true;
  const step = id => steps.find(s => s.id === id),
        table =
            id => {
              const [a, b] = id.split(':');
              return b ? out[a]?.bad : out[a]?.table;
            },
        cols = id => (id && table(id)?.cols) || [],
        label = id => step(id.split(':')[0]).title + (id.endsWith(':bad') ? ' (set aside)' : '');

  const board = el('div', {class: 'mill-board'}),
        wires = svg('svg', {class: 'mill-wires', 'aria-hidden': 'true'}),
        panel = el('div', {class: 'mill-panel'}), data = el('div', {class: 'mill-data'}),
        status = el('p', {class: 'say', 'aria-live': 'polite'});
  const chooser = select({
    label: 'Example',
    value: 'invoices',
    options: Object.entries(SAMPLES).map(([k, s]) => [k, s.name]),
    on: k => open(SAMPLES[k], SAMPLES[k].files(), SAMPLES[k].look)
  });
  const upload = el('input', {
    type: 'file',
    hidden: true,
    onchange: async () => {
      const f = upload.files[0];
      if (!f) return;
      const body = await f.text(), s = step(on);
      upload.value = '';
      if (s?.op === 'source') {
        files[f.name] = body;
        change(() => {
          s.file = f.name;
        }, true);
      }
    }
  });
  const opener = el('input', {
    type: 'file',
    accept: '.json',
    hidden: true,
    onchange: async () => {
      const f = opener.files[0];
      opener.value = '';
      try {
        const flow = JSON.parse(await f.text());
        if (!Array.isArray(flow.steps) ||
            !flow.steps.every(
                s => typeof s.id === 'string' && (s.op === 'source' || Object.hasOwn(BLANK, s.op))))
          throw 0;
        open(flow, {});
      } catch {
        status.textContent = 'That file is not a Millrace flow.';
      }
    }
  });
  const save = (body, file, type) => {
    const a = el('a', {href: URL.createObjectURL(new Blob([body], {type})), download: file});
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1e4);
  };
  const adder = select({
    label: 'Add a step after this one',
    value: '',
    options: [
      ['', 'Choose…'], ...Object.entries(KINDS).filter(([k]) => k !== 'source'), ['source', 'Another file']
    ],
    on: op => {
      if (op) add(op);
      adder.set('');
    }
  });
  const undo = button('Undo', () => {
    const h = history.pop();
    if (h) {
      steps = JSON.parse(h);
      if (!step(on)) on = steps[0].id;
      refresh(true);
    }
  });

  function open(flow, given) {
    name = flow.name || 'My flow';
    steps = structuredClone(flow.steps);
    steps.forEach((s, i) => {
      s.x ??= i;
      s.y ??= 0;
      s.title ??= KINDS[s.op];
    });
    files = given;
    history = [];
    showBad = false;
    const pick = steps.find(s => s.op === 'output') ?? steps[0];
    on = options.compact ? pick.id : (steps.find(s => s.op === 'example') ?? pick).id;
    fresh = true;
    board.scrollLeft = 0;
    refresh(true);
  }
  function change(f, sendFiles) {
    history.push(JSON.stringify(steps));
    if (history.length > 80) history.shift();
    f();
    refresh(sendFiles);
  }
  async function refresh(sendFiles, quiet) {
    const mine = ++newest;
    const r = await ask({do: 'run', steps, ...((sendFiles || fresh) && {files})});
    if (mine !== newest) return;
    fresh = false;
    traced = null;
    if (r.error) {
      status.textContent = r.error;
      return;
    }
    out = r.out;
    undo.disabled = !history.length;
    const all = Object.values(out), ran = all.filter(x => !x.cached),
          bad = all.reduce((n, x) => n + (x.bad?.total || 0), 0),
          broken = all.find(x => x.error && !x.waiting);
    broken ? rich(status, ['A step needs attention: ', 'warn'], broken.error)
           : rich(
                 status, `${ran.length} of ${all.length} steps ran in `,
                 [num(all.reduce((s, x) => s + x.ms, 0), 1) + ' ms', ''],
                 ran.length < all.length ? '. The others did not depend on the change.' : '.',
                 bad ? ` ${bad} rows were set aside for a person to look at.` : '');
    drawBoard();
    if (!quiet) drawPanel();
    drawData();
  }
  function add(op) {
    const id = op + Date.now().toString(36), a = step(on), feeds = steps.filter(s => s.from?.includes(on)),
          end = a.op === 'output';
    change(() => {
      if (op === 'source') {
        steps.push({id, op, title: 'New file', file: '', x: 0, y: Math.max(...steps.map(s => s.y)) + 1});
        on = id;
        return;
      }
      const from = end ? a.from[0] : on, s = {
        id,
        op,
        title: KINDS[op],
        from: [from],
        x: a.x + (end ? 0 : 1),
        y: a.y,
        ...structuredClone(BLANK[op])
      };
      if (op === 'sort') s.col = cols(from)[0];
      if (op === 'dedupe') s.keys = cols(from).slice(0, 1);
      if (op === 'output' || feeds.length > 1)
        s.y = Math.max(...steps.map(t => t.y)) + 1;
      else {
        for (const t of steps)
          if (t.y === a.y && t.x >= s.x) t.x++;
        for (const t of end ? [a] : feeds) t.from = t.from.map(f => f === from ? id : f);
      }
      steps.push(s);
      on = id;
      showBad = false;
    });
  }
  function remove() {
    const s = step(on);
    if (steps.length < 2) return;
    change(() => {
      const up = s.from?.[0];
      for (const t of steps)
        if (t.from) t.from = [...new Set(t.from.map(f => f.split(':')[0] === s.id ? up : f).filter(Boolean))];
      steps = steps.filter(t => t !== s);
      on = up?.split(':')[0] ?? steps[0].id;
    });
  }

  function drawBoard() {
    const wide = Math.max(...steps.map(s => s.x)) * GX + W + 24,
          tall = Math.max(...steps.map(s => s.y)) * GY + H + 24;
    wires.setAttribute('width', wide);
    wires.setAttribute('height', tall);
    wires.replaceChildren();
    board.style.height = tall + 14 + 'px';
    for (const s of steps)
      for (const f of s.from ?? []) {
        const a = step(f.split(':')[0]);
        if (!a) continue;
        const x = a.x * GX + 12 + W, y = a.y * GY + 12 + H / 2, u = s.x * GX + 12, v = s.y * GY + 12 + H / 2,
              c = Math.max(18, (u - x) / 2), live = s.id === on || a.id === on;
        wires.append(svg('path', {
          d: `M${x} ${y}C${x + c} ${y} ${u - c} ${v} ${u} ${v}`,
          fill: 'none',
          stroke: f.endsWith(':bad') ? '#f0b04c'
              : live                 ? INK.peach
                                     : '#5e5461',
          'stroke-width': live ? 2.5 : 1.8,
          'stroke-dasharray': f.endsWith(':bad') ? '5 4' : undefined
        }));
      }
    const nodes = steps.map(s => {
      const r = out[s.id] ?? {}, note = r.issues?.some(i => i.kind === 'warn'),
            n = el(
                'button', {
                  type: 'button',
                  class: 'mill-node' + (r.error && !r.waiting ? ' broken' : ''),
                  'aria-pressed': String(s.id === on),
                  style: {left: s.x * GX + 12 + 'px', top: s.y * GY + 12 + 'px'},
                  title: r.error || ''
                },
                el('span', {class: 'mill-kind'}, KINDS[s.op],
                   note ? el('i', {class: 'mill-dot', title: 'This step has a note'}) : null),
                el('strong', {}, s.title),
                el('small', {},
                   r.error
                       ? r.waiting ? 'waiting' : 'needs attention'
                       : `${num(r.table?.total ?? 0)} rows${r.bad?.total ? ` · ${r.bad.total} aside` : ''}`,
                   r.cached ? null : el('i', {class: 'mill-ran'}, r.error ? '' : ' ran')));
      let p = null;
      n.addEventListener('pointerdown', e => {
        if (e.pointerType !== 'mouse' || e.button) return;
        p = [e.clientX, e.clientY, s.x, s.y, false];
        n.setPointerCapture(e.pointerId);
      });
      n.addEventListener('pointermove', e => {
        if (!p) return;
        const dx = e.clientX - p[0], dy = e.clientY - p[1];
        if (Math.hypot(dx, dy) > 6) p[4] = true;
        if (p[4]) {
          n.style.left = p[2] * GX + 12 + dx + 'px';
          n.style.top = p[3] * GY + 12 + dy + 'px';
          n.style.zIndex = 3;
        }
      });
      n.addEventListener('pointerup', e => {
        const q = p;
        p = null;
        if (!q?.[4]) return;
        const x = Math.max(0, Math.round(q[2] + (e.clientX - q[0]) / GX)),
              y = Math.max(0, Math.round(q[3] + (e.clientY - q[1]) / GY)),
              there = steps.find(t => t !== s && t.x === x && t.y === y);
        if (there) {
          there.x = s.x;
          there.y = s.y;
        }
        s.x = x;
        s.y = y;
        n.dataset.moved = '1';
        drawBoard();
      });
      n.addEventListener('click', () => {
        if (n.dataset.moved) return;
        on = s.id;
        showBad = false;
        traced = null;
        drawBoard();
        drawPanel();
        drawData();
        board.querySelector('[aria-pressed=true]')?.focus({preventScroll: true});
      });
      return n;
    });
    board.replaceChildren(wires, ...nodes);
  }

  // One small form per kind of step. Every edit runs the flow again.
  const field = (label, value, set, extra = {}) => {
    const i =
        el('input', {class: 'field', value: value ?? '', spellcheck: 'false', autocomplete: 'off', ...extra});
    i.addEventListener('change', () => change(() => set(i.value)));
    return el('label', {class: 'ctl'}, el('span', {}, label), i);
  };
  const pickOne = (label, value, list, set) => select(
      {label, value, options: list.map(o => Array.isArray(o) ? o : [o, o]), on: v => change(() => set(v))});
  const pickCols =
      (label, all, value = [], set) =>
          el('fieldset', {class: 'ctl'}, el('legend', {}, label),
             el('div', {class: 'chips'},
                all.map(
                    c =>
                        el('button',
                           {
                             type: 'button',
                             class: 'chip',
                             'aria-pressed': String(value.includes(c)),
                             onclick: () => change(
                                 () => set(value.includes(c) ? value.filter(x => x !== c) : [...value, c]))
                           },
                           c))));
  const drop = (list, i) =>
      el('button', {
        type: 'button',
        class: 'btn mill-x',
        'aria-label': 'Remove',
        onclick: () => change(() => list.splice(i, 1))
      },
         '×');
  function drawPanel() {
    const s = step(on), r = out[on] ?? {}, input = s.from?.[0], have = cols(input), body = [];
    const sourcesFor = steps.filter(t => t !== s && t.op !== 'output' && !after(s.id, t.id))
                           .flatMap(
                               t => [
                                   [t.id, t.title],
                                   ...(t.op === 'check' ? [[t.id + ':bad', t.title + ' (set aside)']] : [])]);
    if (s.op === 'source')
      body.push(
          el('p', {}, s.file ? el('code', {}, s.file) : 'No file chosen yet.'),
          button('Use my own file', () => upload.click(), !s.file),
          el('p', {class: 'mill-small'}, 'CSV, TSV or JSON. It is read in this tab and is not uploaded.'));
    else if (s.op !== 'stack')
      body.push(pickOne(s.op === 'join' ? 'Rows to complete' : 'Input', input, sourcesFor, v => {
        s.from[0] = v;
      }));
    if (s.op === 'stack')
      body.push(
          el('fieldset', {class: 'ctl'}, el('legend', {}, 'Tables to put together'),
             el('div', {class: 'chips'},
                sourcesFor.map(
                    ([id, t]) =>
                        el('button', {
                          type: 'button',
                          class: 'chip',
                          'aria-pressed': String(s.from.includes(id)),
                          onclick: () => change(() => {
                            s.from = s.from.includes(id) ? s.from.filter(f => f !== id) : [...s.from, id];
                          })
                        },
                           t)))));
    if (s.op === 'clean') {
      s.cols.forEach(
          (c, i) => body.push(
              el('div', {class: 'mill-row'},
                 pickOne(
                     'Column', c.col, have,
                     v => {
                       c.col = v;
                     }),
                 pickOne(
                     'Turn into', c.as,
                     [
                       ['number', 'Number'], ['date', 'Date'], ['title', 'Capitalized Words'],
                       ['lower', 'lowercase'], ['upper', 'CAPITALS'], ['text', 'Text']
                     ],
                     v => {
                       c.as = v;
                     }),
                 c.as === 'date' ? pickOne(
                                       'Order', c.order ?? '',
                                       [['', 'Work it out'], ['mdy', 'Month first'], ['dmy', 'Day first']],
                                       v => {
                                         v ? c.order = v : delete c.order;
                                       })
                                 : null,
                 drop(s.cols, i))));
      body.push(button('Add a column', () => change(() => s.cols.push({col: have[0], as: 'text'}))));
    }
    if (s.op === 'formula')
      body.push(field('New column', s.to, v => {
                  s.to = v;
                }), field('Formula', s.expr, v => {
                  s.expr = v;
                }, {placeholder: 'round(Amount * 1.1, 2)'}), hint(have));
    if (s.op === 'filter')
      body.push(field('Keep rows where', s.expr, v => {
                  s.expr = v;
                }, {placeholder: 'Amount > 100'}), hint(have));
    if (s.op === 'check') {
      s.rules.forEach(
          (c, i) => body.push(el('div', {class: 'mill-row'}, field('Must be true', c.expr, v => {
                                   c.expr = v;
                                 }, {placeholder: 'not blank(Email)'}), field('Otherwise say', c.say, v => {
                                   c.say = v;
                                 }), drop(s.rules, i))));
      body.push(
          button('Add a rule', () => change(() => s.rules.push({expr: '', say: ''}))),
          el('p', {class: 'mill-small'}, 'Rows that break a rule are set aside, never dropped.'));
    }
    if (s.op === 'dedupe')
      body.push(pickCols('Same record when these match', have, s.keys, v => {
                  s.keys = v;
                }), nearness(s, 'near'));
    if (s.op === 'join')
      body.push(
          pickOne(
              'Look up in', s.from[1] ?? '', [['', 'Choose…'], ...sourcesFor],
              v => {
                s.from = [s.from[0], ...(v ? [v] : [])];
                s.right = [];
              }),
          pickOne(
              'Match this column', s.left[0] ?? '', ['', ...have],
              v => {
                s.left = [v];
              }),
          pickOne(
              'with', s.right[0] ?? '', ['', ...cols(s.from[1])],
              v => {
                s.right = [v];
              }),
          pickOne(
              'Keep', s.kind,
              [
                ['left', 'Every row'], ['inner', 'Only rows with a match'],
                ['missing', 'Only rows without a match']
              ],
              v => {
                s.kind = v;
              }),
          nearness(s, 'near'));
    if (s.op === 'group') {
      body.push(pickCols('One row for each', have, s.by, v => {
        s.by = v;
      }));
      s.aggs.forEach((a, i) => body.push(el('div', { class: 'mill-row' }, pickOne('Work out', a.fn, [['sum', 'Total'], ['count', 'Number of rows'], ['average', 'Average'], ['min', 'Smallest'], ['max', 'Largest'], ['first', 'First'], ['unique', 'Different values']], v => { a.fn = v; if (v !== 'count') a.col ??= have[0]; delete a.as; }), a.fn === 'count' ? null : pickOne('of', a.col, have, v => { a.col = v; delete a.as; }), field('Call it', a.as, v => { a.as = v; }), drop(s.aggs, i))));
      body.push(button('Add a summary', () => change(() => s.aggs.push({fn: 'sum', col: have[0]}))));
    }
    if (s.op === 'sort')
      body.push(
          pickOne(
              'Sort by', s.col ?? '', ['', ...have],
              v => {
                s.col = v;
              }),
          pickOne(
              'Direction', s.down ? 'down' : 'up',
              [['up', 'Smallest or A first'], ['down', 'Largest or Z first']], v => {
                s.down = v === 'down';
              }));
    if (s.op === 'pick')
      body.push(
          pickCols(
              'Keep these columns', have, s.cols.map(c => c.split('=')[0]),
              v => {
                s.cols = v.map(c => s.cols.find(x => x.split('=')[0] === c) ?? c);
              }),
          ...s.cols.map(
              (c, i) => field(`Rename ${c.split('=')[0]} to`, c.split('=')[1] ?? c.split('=')[0], v => {
                s.cols[i] = c.split('=')[0] + '=' + v;
              })));
    if (s.op === 'output')
      body.push(field('File name', s.file, v => {
                  s.file = v;
                }), button('Download the result', async () => {
                  const a = await ask({do: 'csv', id: on});
                  if (a.csv) save('\ufeff' + a.csv, s.file || 'result.csv', 'text/csv');
                }, true));
    if (s.op === 'example') {
      const look = s.look?.length ? s.look : have, ex = i => table(input)?.rows[i],
            preview = [0, 1, 2, 3, 4, 5],
            same = (e, row) => look.every(c => String(e.row[c] ?? '') === String(row[c] ?? ''));
      if (r.doubt)
        for (const d of r.doubt)
          if (d < 60 && !preview.includes(d)) preview.push(d);
      body.push(
          field(
              'New column', s.to,
              v => {
                s.to = v;
              }),
          pickCols(
              'Look at', have, s.look,
              v => {
                s.look = v;
              }),
          el('p', {class: 'mill-small'},
             'Type the result you want in one or two rows. Millrace works out the rule and fills in the rest.'));
      const k = r.table?.cols.indexOf(s.to) ?? -1;
      body.push(
          el('div', {class: 'mill-examples'}, preview.filter(i => ex(i)).slice(0, 8).map(i => {
            const row = Object.fromEntries(look.map(c => [c, ex(i)[have.indexOf(c)]])),
                  mine = s.examples.find(e => same(e, row)), doubt = r.doubt?.includes(i);
            const box = el('input', {
              class: 'field' + (mine ? ' given' : ''),
              value: mine?.out ?? (k >= 0 ? r.table.rows[i]?.[k] ?? '' : ''),
              'aria-label': `Result for row ${i + 1}`,
              spellcheck: 'false'
            });
            box.addEventListener('change', () => change(() => {
                                             s.examples = s.examples.filter(e => !same(e, row));
                                             if (box.value) s.examples.push({row, out: box.value});
                                           }));
            return el(
                'div', {class: doubt ? 'doubt' : undefined},
                el('span', {}, look.slice(0, 3).map(c => row[c] ?? '').join(' · ')), box);
          })),
          s.examples.length ? button('Forget all examples', () => change(() => {
                                                              s.examples = [];
                                                            }))
                            : '');
    }
    const notes = [...(r.error ? [{say: r.error, kind: 'error'}] : []), ...(r.issues ?? [])];
    panel.replaceChildren(
        el('div', {class: 'mill-title'}, el('span', {class: 'mill-kind'}, KINDS[s.op]),
           field(
               'Step name', s.title,
               v => {
                 s.title = v || KINDS[s.op];
               })),
        ...notes.map(n => el('p', {class: 'mill-note ' + n.kind}, n.say)), ...body.filter(Boolean),
        el('div', {class: 'mill-foot'}, adder, button('Delete step', remove)));
  }
  const hint = have =>
      el('p', {class: 'mill-small'},
         'Columns: ' + have.map(c => /^[\p{L}_][\p{L}\p{N}_]*$/u.test(c) ? c : `[${c}]`).join(', ') +
             '. Functions: if, round, contains, coalesce, blank, days, month and more.');
  const nearness = (s, k) => pickOne(
      'How strict', String(s[k] ?? 1),
      [['1', 'Exactly the same'], ['0.95', 'Allow a typing mistake'], ['0.88', 'Allow bigger differences']],
      v => {
        s[k] = +v;
      });
  const after = (a, b) => {
    const s = step(b);
    return !!s?.from?.some(f => f.split(':')[0] === a || after(a, f.split(':')[0]));
  };

  function drawData() {
    const r = out[on], t = showBad ? r?.bad : r?.table;
    if (!t) {
      data.replaceChildren(el('p', {class: 'mill-small'}, r?.error || 'Nothing to show yet.'));
      return;
    }
    const numeric = t.cols.map((_, c) => t.rows.some(q => typeof q[c] === 'number')),
          made = on && ['formula', 'example'].includes(step(on).op) ? t.cols.indexOf(step(on).to) : -1;
    const tabs = r.bad
        ? el('div', {class: 'seg'},
             [[false, `Passed (${num(r.table.total)})`], [true, `Set aside (${num(r.bad.total)})`]].map(
                 ([v, l]) =>
                     el('button', {
                       type: 'button',
                       'aria-pressed': String(showBad === v),
                       onclick: () => {
                         showBad = v;
                         traced = null;
                         drawData();
                       }
                     },
                        l)))
        : null;
    const rows = t.rows.map((q, i) => {
      const tr =
          el('tr', {tabindex: 0, class: traced?.row === i ? 'on' : undefined},
             q.map(
                 (v, c) =>
                     el('td', {
                       class: [numeric[c] && 'num', c === made && 'made', v === null && 'none']
                                  .filter(Boolean)
                                  .join(' ') ||
                           undefined
                     },
                        v === null                  ? 'empty'
                            : typeof v === 'number' ? num(v, Number.isInteger(v) ? 0 : 2)
                                                    : v)));
      const go = async () => {
        const a = await ask({do: 'trace', id: on, bad: showBad, row: i});
        traced = {row: i, ...a};
        drawData();
      };
      tr.addEventListener('click', go);
      tr.addEventListener('keydown', e => {
        if (e.key === 'Enter') go();
      });
      return tr;
    });
    const keep = data.querySelector('.table-wrap')?.scrollTop ?? 0,
          wrap =
              el('div', {class: 'table-wrap', tabindex: 0},
                 el('table', {},
                    el('thead', {},
                       el('tr', {},
                          t.cols.map(
                              (c, i) => el('th', {scope: 'col', class: numeric[i] ? 'num' : undefined}, c)))),
                    el('tbody', {}, rows)));
    const from = traced
        ? el('div', {class: 'mill-trace'},
             el('strong', {},
                `Row ${traced.row + 1} was made from ${num(traced.total)} source line${
                    traced.total === 1 ? '' : 's'}`),
             el('ul', {},
                (traced.from ?? [])
                    .map(
                        f =>
                            el('li', {}, el('code', {}, `${f.file}:${f.line}`),
                               ' ' + f.values.filter(v => v !== null).join(' · ')))),
             traced.total > 12 ? el('p', {class: 'mill-small'}, `and ${num(traced.total - 12)} more`) : null)
        : el('p', {class: 'mill-small'}, 'Select a row to see which lines of your files it came from.');
    data.replaceChildren(
        el('div', {class: 'mill-datahead'}, el('strong', {}, step(on).title),
           el('span', {},
              t.total > t.rows.length ? `first ${t.rows.length} of ${num(t.total)} rows`
                                      : `${num(t.total)} rows`),
           tabs),
        wrap, from);
    if (traced) wrap.scrollTop = keep;
  }
  root.append(el('div', { class: 'controls' }, chooser, ...(options.compact ? [] : [undo, button('Open a flow', () => opener.click()), button('Save this flow', () => save(JSON.stringify({ name, steps }, null, 1), 'flow.json', 'application/json'))])), board, status, el('div', { class: 'mill-split' + (options.compact ? ' compact' : '') }, ...(options.compact ? [data] : [panel, data])), upload, opener);
  open(SAMPLES.invoices, SAMPLES.invoices.files());
}
