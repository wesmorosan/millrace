# Millrace

**Author:** [Wes Morosan](https://github.com/WesMorosan) · **Built with:** JavaScript, Node.js, no dependencies

Automates recurring spreadsheet work. You connect steps on a board to clean, match, check and summarize files, and the same flow then runs in the browser, from the command line, or whenever a new file arrives. Files never leave the computer.

![The Millrace editor with a flow, a learned rule and a table](docs/millrace.webp)

## Features

- **Visual editor** with live data at every step
- **Rules from examples:** type the result you want for a few rows, and Millrace finds the simplest rule that produces it
- **Incremental execution:** only the steps affected by a change run again
- **Row-level lineage:** every result row can be traced to the lines of the files it came from
- **Checks** that set suspicious rows aside instead of passing them on
- **No dependencies**

## Get started

Node.js 20 or later is needed for the command line tool. The editor needs a browser and any local web server.

**Editor**

```sh
python -m http.server 8000
```

Open `http://localhost:8000/web/`, build a flow or start from an example, and choose **Save this flow**.

**Command line**

```sh
node millrace.mjs run examples/invoices/flow.json --out results
node millrace.mjs run flow.json bank.csv=october.csv --out results
node millrace.mjs watch flow.json inbox --on bank.csv --out results
node millrace.mjs trace flow.json <step> <row>
```

| Command | Purpose |
|---|---|
| `run` | Runs a flow. `name=path` replaces one of its source files |
| `watch` | Runs the flow for every file that arrives in a folder |
| `trace` | Shows which lines of which files a result row came from. Step names are the `id` values in the flow file |

| Exit code | Meaning |
|---|---|
| 0 | Finished |
| 1 | Something failed |
| 2 | Finished, with rows set aside by a check |

## Steps

File, Clean, By example, Formula, Filter, Check, Merge duplicates, Look up, Stack, Summarize, Sort, Choose columns, Save.

A step is a function in `STEPS` in `engine.js`. It receives tables and settings and returns a table with `cols`, `rows` and `src`, the source lines of each row. Steps never change their input.

## Development

```sh
node --test      # engine and command line tests
node bench.mjs   # the invoice flow with 180,000 rows
```

| Path | Contents |
|---|---|
| `engine.js` | The engine, shared by the browser and the command line |
| `millrace.mjs` | The command line tool |
| `web/` | The editor |
| `samples.js`, `examples/` | Three sample flows. All data in them is invented |

## Limits

Millrace reads CSV, TSV and simple JSON files and holds them in memory. It works on files and does not operate other programs or online services.

## References

1. S. Gulwani. [*Automating String Processing in Spreadsheets Using Input-Output Examples*](https://doi.org/10.1145/1926385.1926423). POPL 2011
2. W. E. Winkler. *String Comparator Metrics and Enhanced Decision Rules in the Fellegi-Sunter Model of Record Linkage*. American Statistical Association, 1990
