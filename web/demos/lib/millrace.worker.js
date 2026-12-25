// Keeps files, cache and full tables off the main thread. The page only receives counts, notes and the rows
// it shows.
import {run, trace, writeCsv} from '../../../engine.js';
const cache = new Map();
let last = null, files = {};

// First rows of a table, which is all that the page shows.
const view = (t, n = 60) => t && {cols: t.cols, rows: t.rows.slice(0, n), total: t.rows.length};
onmessage = ({data}) => {
  try {
    if (data.files) files = data.files;
    if (data.do === 'run') {
      last = run({steps: data.steps}, files, cache);
      const out = {};
      for (const [id, r] of Object.entries(last.results))
        out[id] = {
          op: r.op,
          error: r.error,
          waiting: r.waiting,
          issues: r.issues,
          ms: r.ms,
          cached: r.cached,
          table: view(r.table),
          bad: view(r.table?.bad),
          doubt: r.table?.doubt
        };
      postMessage({tag: data.tag, out});
    } else {
      const t = last.results[data.id].table, table = data.bad ? t.bad : t;
      if (data.do === 'csv') postMessage({tag: data.tag, csv: writeCsv(table)});
      if (data.do === 'trace') {
        const from = trace(last, table, data.row);
        postMessage({
          tag: data.tag,
          total: from.length,
          from: from.slice(0, 12).map(f => {
            const s = last.results[f.id].table;
            return {file: f.file, line: f.line, cols: s.cols, values: s.rows[f.row]};
          })
        });
      }
    }
  } catch (e) {
    postMessage({tag: data.tag, error: e.message});
  }
};
