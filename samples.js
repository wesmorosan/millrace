// Three example flows with made-up data. Every person, company and amount is invented.
const rng = seed => () => { seed = seed + 0x6D2B79F5 | 0; let t = Math.imul(seed ^ seed >>> 15, 1 | seed); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; };
const money = v => (v < 0 ? '-' : '') + '$' + Math.abs(v).toFixed(2).replace(/\B(?=(\d{3})+(?!\d))/g, ','), q = s => /[",]/.test(s) ? '"' + s.replaceAll('"', '""') + '"' : s, csv = rows => rows.map(r => r.map(v => q(String(v ?? ''))).join(',')).join('\n') + '\n';
const day = (n, style) => { const d = new Date(Date.UTC(2026, 7, 3 + n)), m = d.getUTCMonth(), x = d.getUTCDate(), p = v => String(v).padStart(2, '0'); return style === 'us' ? `${p(m + 1)}/${p(x)}/2026` : style === 'long' ? `${x} ${'Jan Feb Mar Apr May Jun Jul Aug Sep Oct Nov Dec'.split(' ')[m]} 2026` : d.toISOString().slice(0, 10); };

function invoices() {
  const r = rng(11), who = ['Harbor Lane Bakery', 'Northfield Dental', 'Tamarack Outfitters', 'Quill & Sons Printing', 'Bluebell Nursery', 'Orchard Street Yoga', 'Kestrel Bike Repair', 'Maple Row Daycare'], a = [['Invoice', 'Customer', 'Issued', 'Due', 'Amount']], b = [['Date', 'Description', 'Amount']];
  for (let i = 0; i < 48; i++) {
    const no = 1040 + i, c = who[Math.floor(r() * who.length)], total = Math.round((80 + r() * r() * 2400) * 100) / 100, d = Math.floor(i * 1.7);
    a.push([`INV-${no}`, i % 9 === 4 ? c.toUpperCase() : i % 11 === 6 ? c + ' ' : c, day(d, 'us'), i === 30 ? '' : day(d + 30, 'us'), i === 17 ? 'tbd' : money(total)]);
    const u = r(), say = ['ACH CREDIT', 'CHECK DEP', 'CARD PMT', 'WIRE IN'][Math.floor(r() * 4)] + ' ' + c.split(' ')[0].toUpperCase() + ` INV-${no}`;
    if (u < .62) b.push([day(d + 10 + Math.floor(r() * 25), 'iso'), say, total]); else if (u < .76) { const half = Math.round(total * 50) / 100; b.push([day(d + 12, 'iso'), say, half]); if (u < .69) b.push([day(d + 29, 'iso'), say, Math.round((total - half) * 100) / 100]); }
  }
  return { 'invoices.csv': csv(a), 'bank.csv': csv(b) };
}
function contacts() {
  const r = rng(5), first = 'Amara Bruno Chidi Dana Elif Farid Greta Hana Ivo Jonas Kavya Lucia Milan Noor Otis Priya Quentin Rosa Stefan Tariq'.split(' '), last = 'Okafor Lindqvist Moreau Castellanos Yilmaz Haddad Novak Petrov Abernathy Whitcombe Desai Marchetti'.split(' '), a = [['Name', 'Email', 'Phone', 'Joined']], b = [['Full name', 'E-mail', 'City']], city = ['Redmond', 'Kirkland', 'Bothell', 'Renton'];
  const slip = s => { const i = 2 + Math.floor(r() * (s.length - 4)); return s.slice(0, i) + s.slice(i + 1); };
  for (let i = 0; i < 40; i++) {
    const f = first[i % 20], l = last[(i * 7 + Math.floor(i / 20)) % 12], n = `${f} ${l}`, mail = `${f}.${l}@example.${i % 3 ? 'com' : 'org'}`.toLowerCase();
    if (i % 4 !== 3) a.push([i % 6 === 1 ? n.toUpperCase() : i % 7 === 2 ? n.toLowerCase() : n, i === 9 ? mail.replace('@', ' at ') : i % 5 === 1 ? mail.toUpperCase() : mail, i % 3 ? `(425) 555-01${String(i).padStart(2, '0')}` : '', day(i, 'long')]);
    if (i % 3 !== 1) b.push([i % 8 === 5 ? slip(n) : n, i === 21 ? 'unknown' : i % 8 === 5 ? '' : mail, city[i % 4]]);
  }
  return { 'signups.csv': csv(a), 'members.csv': csv(b) };
}
function spending() {
  const r = rng(23), shops = [['GREENLEAF GROCERY', 30, 90], ['CORNER MARKET', 6, 30], ['PIKE ST COFFEE', 4, 9], ['CITY TRANSIT ORCA', 10, 40], ['SHELL OIL', 35, 60], ['STREAMFLIX', 15.99, 15.99], ['PUGET POWER CO', 60, 120], ['NOODLE HOUSE', 14, 48], ['RIVER RX PHARMACY', 8, 45], ['PAGES BOOKSHOP', 9, 38]], a = [['Date', 'Payee', 'Debit', 'Credit']];
  for (let i = 0; i < 130; i++) { const [n, lo, hi] = shops[Math.floor(r() * shops.length)]; a.push([day(Math.floor(i * .7), 'us'), `${n} #${100 + Math.floor(r() * 899)}`, (lo + r() * (hi - lo)).toFixed(2), '']); if (i % 20 === 19) a.push([day(Math.floor(i * .7), 'us'), 'PAYROLL DEPOSIT', '', '2150.00']); }
  return { 'statement.csv': csv(a) };
}
const S = (id, op, from, x, y, title, rest = {}) => ({ id, op, ...(from.length && { from }), x, y, title, ...rest });
export const SAMPLES = {
  invoices: { name: 'Which invoices are still unpaid?', files: invoices, steps: [
    S('inv', 'source', [], 0, 0, 'Invoices', { file: 'invoices.csv' }), S('bank', 'source', [], 0, 1, 'Bank export', { file: 'bank.csv' }),
    S('tidy', 'clean', ['inv'], 1, 0, 'Fix names, dates, money', { cols: [{ col: 'Customer', as: 'title' }, { col: 'Issued', as: 'date' }, { col: 'Due', as: 'date' }, { col: 'Amount', as: 'number' }] }),
    S('ref', 'example', ['bank'], 1, 1, 'Find the invoice number', { to: 'Invoice', look: ['Description'], examples: [{ row: { Description: 'ACH CREDIT HARBOR INV-1042' }, out: 'INV-1042' }, { row: { Description: 'WIRE IN QUILL INV-1055' }, out: 'INV-1055' }] }),
    S('ok', 'check', ['tidy'], 2, 0, 'Set aside bad rows', { rules: [{ expr: 'Amount > 0', say: 'Amount is missing' }, { expr: 'not blank(Due)', say: 'Due date is missing' }] }),
    S('paid', 'group', ['ref'], 2, 1, 'Add up part payments', { by: ['Invoice'], aggs: [{ col: 'Amount', fn: 'sum', as: 'Paid' }] }),
    S('match', 'join', ['ok', 'paid'], 3, 0, 'Match payments', { left: ['Invoice'], right: ['Invoice'], kind: 'left' }),
    S('rest', 'formula', ['match'], 4, 0, 'What is left to pay', { to: 'Open', expr: 'round(Amount - coalesce(Paid, 0), 2)' }), S('open', 'filter', ['rest'], 5, 0, 'Keep unpaid', { expr: 'Open > 0' }),
    S('who', 'group', ['open'], 6, 0, 'Total per customer', { by: ['Customer'], aggs: [{ fn: 'count', as: 'Invoices' }, { col: 'Open', fn: 'sum', as: 'Owed' }, { col: 'Due', fn: 'min', as: 'Oldest due date' }] }),
    S('top', 'sort', ['who'], 7, 0, 'Largest first', { col: 'Owed', down: true }), S('out', 'output', ['top'], 8, 0, 'Reminders to send', { file: 'reminders.csv' }), S('fix', 'output', ['ok:bad'], 3, 1, 'Rows to fix by hand', { file: 'to-fix.csv' })] },
  contacts: { name: 'Merge two contact lists', files: contacts, steps: [
    S('a', 'source', [], 0, 0, 'Newsletter signups', { file: 'signups.csv' }), S('b', 'source', [], 0, 1, 'Member list', { file: 'members.csv' }), S('b2', 'pick', ['b'], 1, 1, 'Use the same headings', { cols: ['Full name=Name', 'E-mail=Email', 'City'] }),
    S('all', 'stack', ['a', 'b2'], 2, 0, 'Put them together'), S('tidy', 'clean', ['all'], 3, 0, 'Same style everywhere', { cols: [{ col: 'Name', as: 'title' }, { col: 'Email', as: 'lower' }, { col: 'Joined', as: 'date' }] }),
    S('one', 'dedupe', ['tidy'], 4, 0, 'One row per person', { keys: ['Name'], near: .95 }), S('ok', 'check', ['one'], 5, 0, 'Check the address', { rules: [{ expr: 'isemail(Email)', say: 'Email address is missing or wrong' }] }),
    S('hi', 'example', ['ok'], 6, 0, 'Make a greeting', { to: 'Greeting', look: ['Name'], examples: [{ row: { Name: 'Amara Okafor' }, out: 'Hello Amara,' }, { row: { Name: 'Elif Haddad' }, out: 'Hello Elif,' }] }),
    S('out', 'output', ['hi'], 7, 0, 'Clean list', { file: 'contacts-clean.csv' }), S('fix', 'output', ['ok:bad'], 6, 1, 'People to ask', { file: 'to-ask.csv' })] },
  spending: { name: 'Where did the money go?', files: spending, steps: [
    S('bank', 'source', [], 0, 0, 'Bank statement', { file: 'statement.csv' }), S('tidy', 'clean', ['bank'], 1, 0, 'Read the dates', { cols: [{ col: 'Date', as: 'date' }] }), S('spent', 'filter', ['tidy'], 2, 0, 'Money out only', { expr: 'Debit > 0' }),
    S('kind', 'formula', ['spent'], 3, 0, 'Choose a category', { to: 'Category', expr: 'if(contains(Payee, "grocery", "market"), "Groceries", if(contains(Payee, "coffee", "noodle"), "Eating out", if(contains(Payee, "transit", "oil"), "Transport", if(contains(Payee, "power", "streamflix"), "Bills", "Other"))))' }),
    S('month', 'formula', ['kind'], 4, 0, 'Which month', { to: 'Month', expr: 'month(Date)' }), S('sum', 'group', ['month'], 5, 0, 'Add it up', { by: ['Month', 'Category'], aggs: [{ col: 'Debit', fn: 'sum', as: 'Spent' }, { fn: 'count', as: 'Payments' }] }),
    S('sort', 'sort', ['sum'], 6, 0, 'Largest first', { col: 'Spent', down: true }), S('out', 'output', ['sort'], 7, 0, 'Spending report', { file: 'spending.csv' })] },
};
