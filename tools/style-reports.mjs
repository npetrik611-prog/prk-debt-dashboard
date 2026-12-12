// После генерации проверенного выпуска: node tools/style-reports.mjs
// Даты, значения и контрольные проверки публикации остаются прежними.
import { readFileSync, writeFileSync, readdirSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';

const site = fileURLToPath(new URL('../site/', import.meta.url));
const css = readFileSync(new URL('./prk-tables.css', import.meta.url), 'utf8').trim();
const read = file => readFileSync(join(site, file), 'utf8');
const hash = s => createHash('sha256').update(s).digest('hex');
const status = read('status.json');
const index = read('index.html');
const oldHash = JSON.parse(status).sha256;
if (hash(index) !== oldHash) throw Error('Сначала проверьте контрольную сумму исходного отчёта');
const pages = readdirSync(site).filter(f => /-roz(?:-\d{4}-\d{2}-\d{2})?\.html$/.test(f));
if (!pages.length) throw Error('Не найдены страницы РОЗ');
const updates = new Map();
for (const name of ['index.html', ...pages]) {
  const original = read(name);
  let page = original.replace(/<style id="np-tables">[\s\S]*?<\/style>\n?/, '');
  const sheet = '<style id="np-tables">\n' + css + '\n</style>\n';
  if (!page.includes('</head>')) throw Error(name + ' — нет head');
  if (name === 'index.html') {
    // В дашборде основной style находится в body. Помещаем правила после него.
    page = page.replace('</style>', '</style>' + sheet);
    page = page.replace(/<div class="panel wrap(?: np-report)?"(?: tabindex="0")?>(\s*<table id="(?:funnel|nodebt)">)/g,
      '<div class="panel wrap np-report" tabindex="0">$1');
    if ((page.match(/class="panel wrap np-report"/g) || []).length !== 2)
      throw Error(name + ' — проверьте разметку сводок');
  } else {
    page = page.replace('</head>', sheet + '</head>');
    page = page.replace(/<div class="scroll(?: np-report)?"(?: tabindex="0")?><table(?: class="np-\w+")?>(<thead>.*?<\/thead>)/gs,
      (_, heading) => {
        const type = heading.includes('<th>Срок</th>') ? 'tasks'
          : heading.includes('<th>Подтверждено АШК</th>') ? 'payments'
          : heading.includes('<th>Что изменилось</th>') ? 'changes' : 'plain';
        return '<div class="scroll np-report" tabindex="0"><table class="np-' + type + '">' + heading;
      });
    if ((page.match(/<table\b/g) || []).length !== (page.match(/<table class="np-/g) || []).length)
      throw Error(name + ' — проверьте разметку таблиц');
  }
  if (!page.includes(sheet)) throw Error(name + ' — не найдено место для стилей');
  if (page !== original) updates.set(name, page);
}
if (updates.has('index.html')) updates.set('status.json', status.replace(oldHash, hash(updates.get('index.html'))));
for (const [file, content] of updates) writeFileSync(join(site, file), content);
console.log('Изменено файлов:', updates.size);
