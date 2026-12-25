// Times the invoice flow at a larger size: once from scratch, once with nothing changed, once with one late
// step changed.
import {run} from './engine.js';
import {SAMPLES} from './samples.js';
const N = 100000, s = structuredClone({steps: SAMPLES.invoices.steps}), pad = i => String(i).padStart(7, '0'),
      a = ['Invoice,Customer,Issued,Due,Amount'], b = ['Date,Description,Amount'];
for (let i = 0; i < N; i++) {
  a.push(`INV-${pad(i)},Customer ${i % 5000},01/${i % 28 + 1}/2026,02/${i % 28 + 1}/2026,"$${(i % 900) + 1},${
      pad(i).slice(-3)}.50"`);
  if (i % 5) b.push(`2026-01-20,ACH CREDIT C${i % 5000} INV-${pad(i)},${(i % 900) + 1}.25`);
}
const files = {
  'invoices.csv': a.join('\n'),
  'bank.csv': b.join('\n')
},
      times = [];
for (let k = 0; k < 5; k++) {
  const cache = new Map(), t = f => {
    const x = performance.now();
    f();
    return performance.now() - x;
  };
  const go = () => {
    const r = run(s, files, cache).results;
    for (const x of Object.values(r))
      if (x.error) throw Error(x.error);
  };
  const full = t(go), same = t(go);
  s.steps.find(x => x.id === 'open').expr = `Open > ${k + 1}`;
  times.push([full, same, t(go)]);
}
const mid = i => times.map(t => t[i]).sort((x, y) => x - y)[2];
console.log(`${a.length + b.length - 2} rows, ${s.steps.length} steps: full ${
    mid(0).toFixed(0)} ms, unchanged ${mid(1).toFixed(0)} ms, one late step changed ${mid(2).toFixed(0)} ms`);
