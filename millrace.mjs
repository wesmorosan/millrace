#!/usr/bin/env node
// Command line: run a flow once, or watch a folder and run it whenever a new file arrives. Input files are
// never changed or deleted.
import {readFileSync, writeFileSync, appendFileSync, mkdirSync, existsSync, readdirSync, renameSync, statSync, watch} from 'node:fs';
import {basename, dirname, extname, join, resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
import {run, trace, writeCsv, hash} from './engine.js';

const HELP = `Millrace: run a saved flow over your files.

  node millrace.mjs run <flow.json> [name=path ...] [--out folder]
  node millrace.mjs watch <flow.json> <inbox> --on <name> [name=path ...] [--out folder]
  node millrace.mjs trace <flow.json> <step> <row> [name=path ...]

name=path replaces a source file of the flow, for example bank.csv=C:/Downloads/october.csv.
Sources that are not replaced are read from the folder of the flow.

Exit codes: 0 finished, 1 something failed, 2 finished with rows set aside by a check.`;

// File names come from the flow and are reduced to plain names, so they cannot leave the folder.
const safe = s => basename(String(s)).replace(/[^\p{L}\p{N}._ -]/gu, '_');

// Reads a flow and its source files. "swaps" replaces files by name.
export function load(path, swaps = {}) {
  const flow = JSON.parse(readFileSync(path, 'utf8')), files = {};
  if (!Array.isArray(flow.steps)) throw Error(`${path} is not a flow.`);
  for (const s of flow.steps)
    if (s.op === 'source') {
      const p = swaps[s.file] ?? join(dirname(path), safe(s.file));
      if (!existsSync(p)) throw Error(`Source “${s.file}” not found at ${p}. Pass ${s.file}=path.`);
      files[s.file] = readFileSync(p, 'utf8');
    }
  return {flow, files};
}

// Runs a flow, writes its results and appends one line to runs.jsonl. Returns the exit code.
export function execute(path, {swaps = {}, out = '.', cache = new Map(), log = console.log} = {}) {
  const began = Date.now(), {flow, files} = load(path, swaps), done = run(flow, files, cache),
        failed = flow.steps.filter(s => done.results[s.id].error && !done.results[s.id].waiting),
        aside = flow.steps.reduce((n, s) => n + (done.results[s.id].table?.bad?.rows.length || 0), 0);
  for (const s of flow.steps) {
    const r = done.results[s.id];
    log(`${
        r.error        ? 'x'
            : r.cached ? '='
                       : '+'} ${(s.title || s.id).padEnd(26)} ${r.error || `${r.table.rows.length} rows`}${
        r.table?.bad?.rows.length ? `, ${r.table.bad.rows.length} set aside` : ''}`);
    for (const i of r.issues) log(`    ${i.say}`);
  }
  const written = [];
  if (!failed.length) {  // all outputs or none, each moved into place when complete
    mkdirSync(out, {recursive: true});
    const ready = flow.steps.filter(s => s.op === 'output').map(s => {
      const to = join(out, safe(s.file || s.id + '.csv'));
      writeFileSync(to + '.part', '\ufeff' + writeCsv(done.results[s.id].table));
      return to;
    });
    for (const to of ready) {
      renameSync(to + '.part', to);
      written.push(to);
      log(`-> ${to}`);
    }
  }
  mkdirSync(out, {recursive: true});
  appendFileSync(join(out, 'runs.jsonl'), JSON.stringify({
    at: new Date().toISOString(),
    flow: flow.name,
    inputs: Object.fromEntries(Object.entries(files).map(([k, v]) => [k, hash(v)])),
    ms: Date.now() - began,
    aside,
    errors: failed.map(s => `${s.title || s.id}: ${done.results[s.id].error}`),
    written
  }) + '\n');
  return {code: failed.length ? 1 : aside ? 2 : 0, done, flow, written};
}
const pause = ms => new Promise(ok => setTimeout(ok, ms));

// Runs the flow for each new file in a folder. Files that were processed are remembered by their content.
export function watcher(path, inbox, {on, swaps = {}, out = 'out', log = console.log, settle = 400}) {
  mkdirSync(inbox, {recursive: true});
  mkdirSync(out, {recursive: true});
  const cache = new Map(), memory = join(out, 'seen.json'),
        seen = new Set(existsSync(memory) ? JSON.parse(readFileSync(memory, 'utf8')) : []);
  let busy = false, again = false;
  async function sweep() {
    if (busy) {
      again = true;
      return;
    }
    busy = true;
    try {
      for (const name of readdirSync(inbox).filter(n => /\.(csv|tsv|txt|json)$/i.test(n)).sort()) {
        const file = join(inbox, name);
        let a = statSync(file);
        if (!a.isFile()) continue;
        for (;;) {
          await pause(settle);
          const b = statSync(file);
          if (b.size === a.size && b.mtimeMs === a.mtimeMs) break;
          a = b;
        }  // wait until the copy or download is complete
        const mark = hash(name + readFileSync(file, 'utf8'));
        if (seen.has(mark)) continue;  // the same file twice is one job
        log(`\n${name}`);
        let code = 1;
        try {
          code = execute(path, {
                   swaps: {...swaps, [on]: file},
                   out: join(out, safe(name.slice(0, -extname(name).length))),
                   cache,
                   log
                 }).code;
        } catch (e) {
          log(`x ${e.message}`);
        }
        if (code !== 1) {
          seen.add(mark);
          writeFileSync(memory, JSON.stringify([...seen]));
        }  // a failed job is tried again next time
      }
    } catch (e) {
      log(`x ${e.message}`);
    } finally {
      busy = false;
      if (again) {
        again = false;
        sweep();
      }
    }
  }
  const w = watch(inbox, sweep);
  const first = sweep();
  return {close: () => w.close(), first, sweep};
}

// Command line interface.
function main(argv) {
  const [cmd, ...rest] = argv, swaps = {}, plain = [], opt = {};
  for (let i = 0; i < rest.length; i++) {
    const a = rest[i];
    if (a.startsWith('--'))
      opt[a.slice(2)] = rest[++i];
    else if (/^[^=\\/]+\.\w+=/.test(a))
      swaps[a.slice(0, a.indexOf('='))] = resolve(a.slice(a.indexOf('=') + 1));
    else
      plain.push(a);
  }
  if (cmd === 'run' && plain[0]) return execute(plain[0], {swaps, out: opt.out || 'out'}).code;
  if (cmd === 'watch' && plain[1]) {
    const names =
        JSON.parse(readFileSync(plain[0], 'utf8')).steps.filter(s => s.op === 'source').map(s => s.file);
    if (!names.includes(opt.on))
      throw Error(`Say which source new files replace: --on ${names.join(' or --on ')}`);
    watcher(plain[0], plain[1], {on: opt.on, swaps, out: opt.out || 'out'});
    console.log(`Watching ${resolve(plain[1])}. Press Ctrl+C to stop.`);
    return;
  }
  if (cmd === 'trace' && plain[2]) {
    const {flow, files} = load(plain[0], swaps), done = run(flow, files), r = done.results[plain[1]];
    if (!r) throw Error(`No step “${plain[1]}”. Steps: ${flow.steps.map(s => s.id).join(', ')}`);
    if (r.error) throw Error(r.error);
    const row = r.table.rows[plain[2] - 1];
    if (!row) throw Error(`That step has ${r.table.rows.length} rows.`);
    console.log(r.table.cols.map((c, i) => `${c}: ${row[i] ?? ''}`).join('\n'));
    for (const t of trace(done, r.table, plain[2] - 1)) console.log(`  from ${t.file}, line ${t.line}`);
    return 0;
  }
  console.log(HELP);
  return cmd && cmd !== 'help' ? 1 : 0;
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    const code = main(process.argv.slice(2));
    if (code !== undefined) process.exitCode = code;
  } catch (e) {
    console.error(e.message);
    process.exitCode = 1;
  }
}
