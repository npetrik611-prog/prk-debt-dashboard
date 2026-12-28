"use strict";

const cities = {
  omsk:   {name:"Омск", norm:101, time:1, check:1, exams:1630812630, categories:["B","A","CDE"]},
  tyumen: {name:"Тюмень", norm:102, time:2, check:2, exams:1630812633, categories:["B","A"]},
  spb:    {name:"Санкт-Петербург", norm:103, time:3, check:3, exams:1630812631, categories:["B","A"]},
  sochi:  {name:"Сочи", norm:104, time:4, check:4, exams:1630812632, categories:["B","A"]},
  ekb:    {name:"Екатеринбург", norm:105, time:5, check:5, exams:1630812634, categories:["B"]}
};
const requestedCity = new URLSearchParams(location.search).get("city");
const cityKey = Object.hasOwn(cities, requestedCity) ? requestedCity : "omsk";
const city = cities[cityKey];

const reports = {
  norm: {title:"Норма занятий", cadence:"Еженедельно. Занятия, часы и допуск — из АШК, назначения мастеров — из Ленты АШК.", metric:"drivenLessons", label:"К первой попытке внутренней практики", unit:" зан.", id:"1q0TFWDdNQ_zSavERAKLaURosL_E5XFqnRy4x2ofO_2A", gid:101},
  time: {title:"Сроки для директора", cadence:"Назначение мастера — еженедельно по Ленте АШК. Месячные сроки назначения, вождения и обучения — до 5-го числа за предыдущий месяц по Ленте и данным АШК.", metric:"days", label:"До первого назначения мастера · основные тарифы", unit:" дн.", id:"1m3u59A-g32kjpu4pLhyJX8BIV9ojamijYofJJCsLgnY", gid:1},
  cancel: {title:"Расторжение договоров", cadence:"Еженедельно по воскресенье. С декабря 2026 года выплаты и выручка — из бюджета города. За неделю показаны семь дней, за месяц — итог на указанную дату.", metric:"share", label:"Выплаты по расторжениям от выручки", unit:"%", id:"12sgcTeLPYTivSa9RT81rNedlf8r1-Tx4WCGJxeAr08c", gid:167263901},
  check: {title:"Средний чек на выходе", cadence:"Ежемесячно, до 5-го числа за предыдущий месяц. Из АШК берём оплаты с учётом возвратов по день первой успешной сдачи практики ГИБДД включительно.", metric:"exit", label:"На день сдачи практики ГИБДД", unit:" р.", id:"1_98yXYtRnNtcZ9fiOTR-_kx70Y2JB0S0R-nsddbWBS8", gid:1},
  exams: {title:"Сдача экзаменов", cadence:"Ежемесячно, до 5-го числа за предыдущий месяц. Из журнала экзаменов АШК берём результаты первых попыток. В сводке — только категория B.", id:"1BK59tgNecFtjFObu3sJDV_1MBj_pHjM3SvEwUuMqZ9s", gid:1630812630}
};
reports.arrears = {title:"Долг по графику"};
const keys = ["norm","time","cancel","check"];
const examNames = {internalTheory:"Внутренняя теория",internalPractice:"Внутренняя практика",stateTheory:"Теория ГИБДД",statePractice:"Практика ГИБДД"};
const examCategories = {all:"Все категории",B:"B",A:"A",CDE:"C / D / E"};
const $ = id => document.getElementById(id);
const fmt = new Intl.NumberFormat("ru-RU", {maximumFractionDigits:2});
const monthFmt = new Intl.DateTimeFormat("ru-RU", {month:"long",year:"numeric",timeZone:"UTC"});
const current = new Intl.DateTimeFormat("sv-SE", {timeZone:"Asia/Omsk",year:"numeric",month:"2-digit"}).format(new Date());
let db = {}, sel = "", period = "", tab = "overview", exam = "internalTheory";
const empty = () => ({finals:{},weeks:{}});
const has = v => typeof v === "number" && Number.isFinite(v);
const format = (v, unit = "") => has(v) ? fmt.format(v) + unit : "Нет данных";
const short = s => s.slice(8,10) + "." + s.slice(5,7);
const monthName = m => {const s = monthFmt.format(new Date(m + "-15T00:00:00Z")).replace(/\s*г\.$/, ""); return s[0].toUpperCase() + s.slice(1)};
function offset(s, days) {
  const d = new Date(s + "T00:00:00Z");
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0,10);
}
const prevMonth = m => offset(m + "-01", -1).slice(0,7);
const span = (start,end) => start === end ? short(end) : short(start) + "–" + short(end);
function periodLabel(end,week) {
  const starts = Object.values(week).map(r => r.start).filter(Boolean).sort();
  return span(starts[0] || end,end);
}
function weeklyTime(end) {
  if (!end) return null;
  const exact = db[end.slice(0,7)]?.weeks[end]?.time;
  if (exact) return exact;
  // The assignment feed can close on Friday while the other reports cover Sunday.
  const weekday = new Date(end + "T00:00:00Z").getUTCDay();
  const monday = offset(end,-((weekday + 6) % 7));
  for (let day = offset(end,-1); day >= monday; day = offset(day,-1)) {
    const record = db[day.slice(0,7)]?.weeks[day]?.time;
    if (record?.start === monday && record.basis !== "mtd") return record;
  }
  return null;
}
function getRecord(k,p = period,m = sel) {
  const data = db[m] || empty();
  if (p !== "month") return k === "time" ? weeklyTime(p) : data.weeks[p]?.[k] || null;
  if (data.finals[k]) return data.finals[k];
  if (k === "cancel" || k === "check") return monthFinance(k,m);
  for (const end of Object.keys(data.weeks).sort().reverse()) {
    if (data.weeks[end][k]) return data.weeks[end][k];
  }
  return null;
}
function dateLabel(r) {
  if (!r) return "За период нет данных";
  if (!r.start) return "Итог месяца · по " + short(r.end);
  if (r.postedThrough) return (r.basis === "mtd" ? "С начала месяца" : span(r.start,r.end)) + " · данные бюджета по " + short(r.postedThrough);
  if (r.observed) return "С начала месяца · данные в таблице на " + short(r.end);
  if (r.basis === "mtd") return "С начала месяца по " + short(r.end);
  return span(r.start,r.end);
}
function selectedExams(r) {
  const month = db[sel]?.examMonth;
  if (period !== "month" || !month) return r;
  return r && !r.start ? {...month,...r} : month;
}
function examPeriod(r) {
  return r?.examStart && r?.examEnd ? "Экзамены " + span(r.examStart,r.examEnd) : dateLabel(r);
}
function previous(k,r) {
  if (!r) return null;
  if (!r.start) return db[prevMonth(r.end.slice(0,7))]?.finals[k];
  const end = offset(r.end,-7), prev = db[end.slice(0,7)]?.weeks[end]?.[k];
  return prev && prev.start === offset(r.start,-7) && prev.basis === r.basis ? prev : null;
}
function changeLabel(k,r) {
  const spec = reports[k], a = r?.[spec.metric], b = previous(k,r)?.[spec.metric];
  if (!has(a) || !has(b) || r.basis === "mtd") return "";
  if (k === "time" && r.median60 !== previous(k,r)?.median60) return "";
  const n = Math.round((a-b)*100)/100;
  const u = k === "cancel" ? " п. п." : spec.unit;
  return (n ? (n > 0 ? "+" : "−") + fmt.format(Math.abs(n)) + u : "Без изменений") + (r.start ? " к прошлой неделе" : " к прошлому месяцу");
}
function el(tag,cls,txt) {
  const n = document.createElement(tag);
  if (cls) n.className = cls;
  if (txt !== undefined) n.textContent = txt;
  return n;
}
function opt(value,label) {const n = el("option","",label); n.value = value; return n}
function showReport(k) {
  if (k === "arrears" && tab === k) return;
  choose({month:sel,period,tab:k,due:k==="arrears" && period!=="month" ? period : undefined});
}
function choose(next,write = true) {
  const months = Object.keys(db).sort().reverse();
  if (!months.length) throw Error("Архив пуст");
  const latest = months.find(m => Object.keys(db[m].finals).length || Object.keys(db[m].weeks).length || Object.keys(db[m].partial || {}).length);
  sel = next.month === current || Object.hasOwn(db,next.month) ? next.month : (next.tab === "exams" ? months.find(m => db[m].firstAttempts) : latest) || months[0];
  const m = db[sel] || empty();
  period = next.period && Object.hasOwn(m.weeks,next.period) ? next.period : "month";
  tab = Object.hasOwn(reports,next.tab) ? next.tab : "overview";
  if (tab === "exams" || tab === "check") period = "month";
  if (Object.hasOwn(examNames,next.exam)) exam = next.exam;
  {
    document.body.classList.toggle("ekb-dues",tab === "arrears");
    $("due-dates")?.remove();
    $("due-scope")?.remove();
  }
  if (write) {
    const params = new URLSearchParams({month:sel,period,tab});
    if (tab === "exams") params.set("exam",exam);
    if (tab === "arrears" && next.due) params.set("due",next.due);
    const hash = params.toString();
    if (location.hash !== "#" + hash) history.pushState(null,"","#" + hash);
  }
  $("month").replaceChildren(...Array.from(new Set([current,...months])).sort().reverse().map(v => opt(v,monthName(v))));
  $("month").value = sel;
  $("period").replaceChildren(opt("month",keys.every(k => m.finals[k]) ? "Итог месяца" : "Обзор месяца"),...Object.keys(m.weeks).sort().reverse().map(d => opt(d,periodLabel(d,m.weeks[d]))));
  $("period").value = period;
  $("period").disabled = tab === "exams" || tab === "check";
  $("subtitle").textContent = period === "month" ? monthName(sel) : monthName(sel) + " · " + periodLabel(period,m.weeks[period]);
  const sectionDates = item => tab === "overview" ? Object.values(item.updatedOn || {}) : [item.updatedOn?.[tab]];
  const monthDate = sectionDates(m).filter(Boolean).sort().pop();
  const archiveDate = Object.values(db).flatMap(sectionDates).filter(Boolean).sort().pop();
  const date = monthDate || archiveDate;
  $("data-updated").textContent = date
    ? (monthDate ? "Данные дашборда обновлены " : "Последнее обновление архива раздела ") + date.split("-").reverse().join(".")
    : "Дата обновления пока не указана";
  $("tabs").replaceChildren(...["overview",...Object.keys(reports)].map(k => {
    const b = el("button","",k === "overview" ? "Сводка" : reports[k].title);
    if (k === tab) b.setAttribute("aria-current","page");
    b.onclick = () => showReport(k);
    return b;
  }));
  paint(next.due);
}
function head(title,aside) {
  const h = el("div","sectionhead"); h.append(el("h2","",title));
  if (aside) h.append(el("p","",aside));
  return h;
}
function table(headers,rows) {
  const wrap = el("div","tablewrap"), t = el("table"), thead = el("thead"), tr = el("tr");
  for (const h of headers) {const th = el("th","",h); th.scope = "col"; tr.append(th)}
  thead.append(tr); t.append(thead);
  const body = el("tbody");
  for (const row of rows) {
    const line = el("tr");
    row.forEach((v,i) => {
      const cell = el(i ? "td" : "th",i ? "num" : "");
      if (!i) cell.scope = "row";
      if (v instanceof Node) cell.append(v); else cell.textContent = v;
      line.append(cell);
    });
    body.append(line);
  }
  t.append(body); wrap.append(t);
  return wrap;
}
function panel(title,content,caption) {
  const p = el("section","panel"); p.append(el("h3","",title));
  if (caption) p.append(el("p","caption",caption));
  p.append(content);
  return p;
}
function metricList(rows) {
  const list = el("dl","metrics");
  for (const [label,value,hint,tone] of rows) {
    const row = el("div","metricrow " + (tone || ""));
    const title = el("dt","",label);
    if (hint instanceof Node) title.append(hint);
    else if (hint) title.append(el("small","explain",hint));
    row.append(title,el("dd","",value)); list.append(row);
  }
  return list;
}
function cancelTone(r) {
  if (!has(r?.paid) || !(r?.revenue > 0)) return "";
  return r.paid <= 0.02 * r.revenue ? "good" : "above";
}
function sample(n) {return has(n) ? "В расчёте " + format(n," чел.") : ""}
function tile(title,value,sub,tone,k) {
  const b = el(k ? "button" : "div","tile " + (tone || ""));
  b.append(el("span","tiletitle",title),el("strong","tilevalue",value));
  if (sub) b.append(el("small","",sub));
  if (k) b.onclick = () => showReport(k);
  return b;
}
function examTiles(r,k) {
  const wrap = el("div","tilegrid");
  for (const [title,value,goal,n,examCount] of [
    ["До первой попытки внутренней практики",r?.drivenLessons,r?.targetFirst,r?.lessonsN,r?.attempts],
    ["К сдаче практики ГИБДД",r?.drivenGibddLessons,r?.target,r?.gibddLessonsN,r?.gibdd]
  ]) {
    const cohort = has(n) ? sample(n) : has(examCount) ? "На экзамене " + format(examCount," чел.") : "";
    const notes = [cohort,has(goal) ? "норма " + format(goal," зан.") : ""].filter(Boolean).join(" · ");
    let tone = "", verdict = "";
    if (has(value) && has(goal)) {
      tone = value < goal ? "below" : "good";
      verdict = value < goal ? "ниже нормы" : "норма выполнена";
    }
    wrap.append(tile(title,format(value," зан."),[notes,verdict].filter(Boolean).join(" · "),tone,k));
  }
  const count = r?.drivenReachedN, total = r?.gibddLessonsN;
  const exact = has(count) && total > 0;
  const share = exact ? Math.round(1000 * count / total) / 10 : r?.drivenReached;
  const cohort = exact ? count + " из " + total + " чел. " : "";
  const note = has(r?.target) ? cohort + "выкатали не меньше " + format(r.target," зан.") + " к сдаче практики ГИБДД" : "Доля сдавших практику ГИБДД, которые выкатали норму";
  wrap.append(tile("Дошли до итоговой нормы",format(share,"%"),note,"",k));
  return wrap;
}
function cityCard(k,r,month,selectedPeriod,periodText = dateLabel(r)) {
  const spec = reports[k];
  const c = el("button","card " + (k === "cancel" ? cancelTone(r) : ""));
  const top = el("span","cardhead",spec.title); top.append(el("span","go","↗"));
  const v = r?.[spec.metric], info = [spec.label];
  if (k === "cancel") info.push("норма до 2% включительно");
  if (k === "time" && has(r?.n)) {
    if (r.median60) info[0] = "Типичный срок назначения мастера · основные тарифы";
    info.push(sample(r.n));
  }
  if (k === "check" && has(r?.n)) info.push(sample(r.n));
  c.append(top,el("span","value" + (has(v) ? "" : " missing"),format(v,spec.unit)),el("span","what",info.join(" · ")));
  const change = changeLabel(k,r);
  if (change) c.append(el("span","delta",change));
  c.append(el("span","date",periodText)); c.onclick = () => choose({month,period:selectedPeriod,tab:k});
  return c;
}
function overviewCancellation(week) {
  const weekly = db[sel]?.weeks[week]?.cancel;
  if (weekly && weekly.basis !== "mtd") return {record:weekly,month:sel,period:week};
  // Keep the link with its record. A cumulative snapshot can also live in the weekly archive.
  for (const month of Object.keys(db).filter(m => m <= sel).sort().reverse()) {
    const records = [{record:monthFinance("cancel",month),month,period:"month"}];
    for (const [end,issue] of Object.entries(db[month].weeks)) {
      if (issue.cancel) records.push({record:issue.cancel,month,period:end});
    }
    const latest = records.filter(({record}) => record && (period === "month" || record.end <= period))
      .sort((a,b) => b.record.end.localeCompare(a.record.end))[0];
    if (latest) return latest;
  }
  return null;
}
function overview(root) {
  const weeks = db[sel]?.weeks || {};
  const week = period !== "month" ? period : Object.keys(weeks).sort().reverse().find(end =>
    ["norm","time","cancel"].some(k => weeks[end][k]?.start && weeks[end][k]?.basis !== "mtd"));
  const issue = weeks[week] || {};
  const cancellation = overviewCancellation(week);
  const record = cancellation?.record;
  const monthlyCancellation = record && (!record.start || record.basis === "mtd");
  const earlier = record && (cancellation.month < sel || (period !== "month" && record.end < period));
  const coverage = record && (record.start ? dateLabel(record) + "." + record.end.slice(0,4) : "Итог месяца · " + monthName(cancellation.month));
  const cancelCard = cityCard("cancel",record,cancellation?.month || sel,cancellation?.period || week,
    record ? (earlier ? "Последние данные · " : "") + coverage : dateLabel(record));
  const differentWeek = record && !monthlyCancellation && record.end !== week;
  root.append(head("Еженедельные отчёты",week ? (differentWeek ? "Норма и сроки · " : "") + periodLabel(week,issue) : "За выбранный месяц недельного выпуска нет"));
  const r = issue.norm;
  const normPanel = panel("Норма занятий",examTiles(r,"norm"),examPeriod(r) + " · среднее количество выкатанных занятий (основное вождение и допзанятия)");
  const open = el("button","periodbtn","Открыть отчёт ↗"); open.onclick = () => choose({month:sel,period:week,tab:"norm"});
  for (const tile of normPanel.querySelectorAll("button")) tile.onclick = open.onclick;
  normPanel.querySelector("h3").append(open); root.append(normPanel);
  const cards = el("div","cards");
  const time = weeklyTime(week);
  cards.append(cityCard("time",time?.basis === "mtd" ? null : time,sel,week));
  if (!monthlyCancellation) cards.append(cancelCard);
  const dueCard=el("button","card du-overview","Долг по графику · загрузка…");
  dueCard.setAttribute("aria-busy","true");
  dueCard.onclick=()=>showReport("arrears");
  cards.append(dueCard);
  const monthShown=sel, weekShown=period;
  import("./arrears.js?v=20261227-week").then(m=>m.overviewCard(dueCard,week,monthShown,
    due=>choose({month:monthShown,period:weekShown,tab:"arrears",due}))).catch(()=>{
      dueCard.textContent="Долг по графику · открыть отчёт ↗";
    }).finally(()=>dueCard.removeAttribute("aria-busy"));
  root.append(cards);
  const month = sel === current ? prevMonth(sel) : sel;
  root.append(head("Ежемесячные отчёты",(monthlyCancellation ? "Средний чек и сроки · " : "") + monthName(month) + " · до 5-го числа следующего месяца"));
  const monthly = el("div","cards");
  if (monthlyCancellation) monthly.append(cancelCard);
  monthly.append(cityCard("check",db[month]?.finals.check,month,"month"));
  const duration = db[month]?.drivingDurations || db[month]?.finals.time;
  const times = el("button","card");
  times.append(el("span","cardhead","Сроки обучения и вождения"),el("span","value",format(duration?.training," дн.")),
    el("span","what","Средний срок обучения · основные тарифы"),el("span","date",monthName(month)));
  times.onclick = () => choose({month,period:"month",tab:"time"});
  monthly.append(times); root.append(monthly,passOverview(month));
}
function sheetLink(k,label,range) {
  const spec = reports[k], link = el("a","",label);
  link.href = "https://docs.google.com/spreadsheets/d/" + spec.id + "/edit#gid=" + (city[k] ?? spec.gid);
  if (range) link.href += "&range=" + encodeURIComponent(range);
  link.target = "_blank"; link.rel = "noopener noreferrer";
  return link;
}
function sourceLink(k) {
  const link = sheetLink(k,k === "exams" ? "Открыть городской отчёт по экзаменам ↗" : "Открыть исходный отчёт ↗");
  link.className = "link";
  return link;
}
function detail(root,k) {
  let r = getRecord(k);
  if (k === "check") r = db[sel]?.finals.check;
  root.append(head(reports[k].title, reports[k].cadence));
  if (k === "exams") passDetail(root);
  if (k === "norm") normDetail(root,r);
  if (k === "time") timeDetail(root,r);
  if (k === "cancel") cancelDetail(root,r);
  if (k === "check") checkDetail(root,r);
  root.append(sourceLink(k));
}
function waitingRecord() {
  const data = db[sel];
  if (!data) return null;
  const rows = period === "month"
    ? [data.finals.time,...Object.keys(data.weeks).sort().reverse().map(d => data.weeks[d].time)]
    : [weeklyTime(period)];
  return rows.find(r => has(r?.waitingEligible)) || null;
}
function waitingRow() {
  const r = waitingRecord();
  const day = r?.waitingAsOf || r?.asOf || r?.end;
  const notes = ["Ученики с медсправкой и без долга ждут первого назначения мастера."];
  if (day) notes.push("Данные АШК на " + short(day) + ".");
  if (has(r?.waitingOverdue)) notes.push((r.actionOn ? "К " + short(r.actionOn) + " срок назначения прошёл у " : "Срок назначения прошёл у ") + format(r.waitingOverdue," чел."));
  if (r?.waitingUnverified > 0) notes.push("Ещё у " + format(r.waitingUnverified," чел.") + " нужно подтвердить ШК.");
  return ["Готовы к вождению и ждут назначения мастера",format(r?.waitingEligible," чел."),notes.join(" ")];
}
function normDetail(root,r) {
  const exams = selectedExams(r);
  root.append(panel("Занятия и экзамены",examTiles(exams),examPeriod(exams) + ". Считаем фактическое время основного и дополнительного вождения. В отчёт входят договоры на обучение с 1 января 2025 года."));
  if (!exams) return;
  const examRows = [
    ["Сдали внутреннюю практику с первой попытки",format(exams.passed,"%"),"Доля учеников, впервые вышедших на внутреннюю практику за указанный период."],
    ["После несдачи купили допзанятие за 7 дней",format(exams.bought ?? r?.bought,"%"),has(exams.bought) ? "Доля среди тех, кто не сдал внутреннюю практику с первой попытки." : (has(r?.bought) ? "Последний проверенный период · " + examPeriod(r) + ". " : "") + "Итог месяца появится после проверки покупок за семь дней после последних несдач."]
  ];
  root.append(metricList(examRows));
  if (exams !== r && r?.start) {
    const details = el("details","panel");
    details.append(el("summary","","Последний недельный выпуск · " + examPeriod(r)),examTiles(r));
    details.append(metricList([
      ["Сдали внутреннюю практику с первой попытки",format(r.passed,"%")],
      ["После несдачи купили допзанятие за 7 дней",format(r.bought,"%"),"Среди не сдавших внутреннюю практику с первой попытки."]
    ]));
    root.append(details);
  }
  if (!r) return;
  const target1 = has(r.targetFirst) ? format(r.targetFirst," зан.") : "нормы к внутренней практике";
  const target2 = has(r.target) ? format(r.target," зан.") : "итоговой нормы";
  const rows = [
    waitingRow(),
    ["Перерыв в вождении 14–30 дней",format(r.absent," чел."),"Мастер назначен. До первой попытки внутренней практики ученик перестал ездить и следующего занятия в расписании нет."],
    ["Допущены к внутреннему экзамену раньше нормы",format(r.early," чел."),"В АШК есть допуск или попытка внутренней теории. Ученик ещё не выходил на внутреннюю практику и набрал меньше " + target1 + "."],
    ["РУЛИ · отстают по занятиям или нет следующей записи",format(r.ruliIdle," чел."),"Ученик отстаёт от графика вождения по тарифу РУЛИ или у него нет записи на следующее занятие."],
    ["После несдачи не купили допзанятие",format(r.extra," чел."),"С последней несдачи внутренней практики прошло 7–14 дней. Допзанятие после неё не куплено."],
    ["Не хватает занятий перед ГИБДД",format(r.beforeG," чел."),"За последние 14 дней сдали внутреннюю практику. Выкатанных и оставшихся занятий вместе меньше " + target2 + ", после экзамена доп не куплен."],
    ["Выполнили норму своего этапа",format(r.done," чел."),"При проверке списка эти ученики уже достигли нормы. Отдельная задача директору по ним снята.",has(r.done) ? "good" : ""]
  ];
  const grid = el("div","detail-grid");
  const signalsDate = r.asOf || r.end;
  grid.append(panel("Что требует внимания директора",metricList(rows),(r.actionOn ? "К работе на " + short(r.actionOn) + ". Данные на " : "Срез на ") + short(signalsDate) + ". В списке нормы у ученика есть повод для действия и недобор до нормы его этапа. Указана основная причина. Ожидание мастера берём из отчёта по срокам."));
  if (cityKey !== "spb") grid.append(panel("Тариф РУЛИ",metricList([
    ["Учеников РУЛИ",format(r.ruliCount," чел.")],
    ["Мастера назначили на следующий день",format(r.onTime,"%"),"Доля учеников РУЛИ по исходному отчёту."],
    ...(r.ruliMedian60 ? [["Типичный срок назначения мастера",format(r.ruliDays," дн."),"Сроки от 0 до 60 дней включительно. " + sample(r.ruliDaysN)]] : []),
    ["Занимаются в темпе тарифа",format(r.ruliPace," чел."),"В среднем не меньше одного занятия в неделю с начала вождения, перерыв меньше 14 дней и есть следующая запись."]
  ])));
  root.append(grid);
}
function timeDetail(root,r) {
  const assignmentNote = excluded => r?.median60 ? "От 0 до 60 дней включительно." + (excluded ? " Свыше 60 дней исключено " + format(excluded," чел.") : "") : "";
  const data = db[sel], official = data?.finals.time;
  const month = has(official?.driveN) && has(official?.trainingN) && has(official?.rDriveN) ? official : data?.drivingDurations;
  const grid = el("div","detail-grid");
  grid.append(panel("Назначение мастера",metricList([
    [r?.median60 ? "В расчёте · основные тарифы" : "Получили первое назначение · основные тарифы",format(r?.n," чел.")],
    [r?.median60 ? "Типичный срок до первого назначения" : "Средний срок первого назначения",format(r?.days," дн."),assignmentNote(r?.excluded)],
    [r?.median60 ? "В расчёте · РУЛИ" : "Получили первое назначение · РУЛИ",format(r?.rn," чел.")],
    [r?.median60 ? "Типичный срок до первого назначения · РУЛИ" : "Средний срок первого назначения · РУЛИ",format(r?.rd," дн."),assignmentNote(r?.rExcluded)],
    waitingRow()
  ]),dateLabel(r)));
  const caption = month ? "Итог за календарный месяц · " + monthName(sel) + (month === data?.drivingDurations ? " · по данным АШК" : "") : monthName(sel) + " · месячный расчёт пока отсутствует.";
  grid.append(panel("Срок вождения и срок обучения",metricList([
    ["Средний срок вождения · основные тарифы",format(month?.drive," дн."),[sample(month?.driveN),"от первого до последнего занятия основного вождения"].filter(Boolean).join(" · ")],
    ["Средний срок обучения · основные тарифы",format(month?.training," дн."),[sample(month?.trainingN),"от запуска группы до последнего занятия основного вождения"].filter(Boolean).join(" · ")],
    ["Средний срок вождения · РУЛИ",format(month?.rDrive," дн."),[sample(month?.rDriveN),"от первого занятия до последнего перед первой попыткой внутренней теории",month?.rDrive === 0 && month.rDriveN ? "первое и последнее вождение в один день" : ""].filter(Boolean).join(" · ")]
  ]),caption + (month ? ". По основным тарифам в расчёт входят ученики, полностью выкатавшие часы тарифа, без долга и записи вперёд." : "")));
  root.append(grid);
}
function monthFinance(k,m) {
  const data = db[m];
  if (!data) return null;
  if (data.finals[k]) return data.finals[k];
  const cumulative = [data.partial?.[k],...Object.values(data.weeks).map(w => w[k])]
    .filter(r => r?.basis === "mtd").sort((a,b) => b.end.localeCompare(a.end));
  if (cumulative.length) return cumulative[0];
  if (k !== "check") return null;
  // Only consecutive, disjoint, verified weeks starting on the first can form a month-to-date check.
  const weeks = Object.values(data.weeks).map(w => w.check).filter(Boolean).sort((a,b) => a.start.localeCompare(b.start));
  let next = m + "-01", end, n = 0, entryTotal = 0, exitTotal = 0, approximate = false;
  for (const r of weeks) {
    if (r.start !== next || !has(r.n) || (r.n && (!has(r.entry) || !has(r.exit)))) break;
    n += r.n;
    if (r.n) {
      entryTotal += r.entryTotal ?? r.entry*r.n; exitTotal += r.exitTotal ?? r.exit*r.n;
      approximate ||= !has(r.entryTotal) || !has(r.exitTotal);
    }
    end = r.end; next = offset(end,1);
  }
  return end ? {start:m+"-01",end,basis:"mtd",n,entry:n ? Math.round(entryTotal/n) : null,exit:n ? Math.round(exitTotal/n) : null,entryTotal,exitTotal,approximate} : null;
}
function cutoffText(r) {
  if (!r) return "Нет данных";
  if (r.postedThrough) return "Данные бюджета по " + short(r.postedThrough);
  if (r.observed) return "Данные в таблице на " + short(r.end);
  return r.start ? "По " + short(r.end) : "Полный месяц";
}
function cancelDetail(root,r) {
  if (r?.postedThrough) root.append(el("p","caption","В бюджете учтены выручка и возвраты по "+short(r.postedThrough)+". Доля возвратов может измениться."));
  root.append(panel("Выплаты по расторгнутым договорам",metricList([
    ["Доля от выручки",format(r?.share,"%"),(cancelTone(r) === "above" ? "Выше нормы. " : "") + "Норма — до 2% включительно.",cancelTone(r)],
    ["Выплатили по расторжениям",format(r?.paid," р.")],["Выручка за тот же период",format(r?.revenue," р.")]
  ]),dateLabel(r)));
  const months = [prevMonth(prevMonth(sel)),prevMonth(sel),sel];
  const results = months.map(m => monthFinance("cancel",m));
  const maximum = Math.max(2.5,...results.map(r => (r?.share || 0)*1.12));
  const chart = el("div","cancel-chart");
  months.forEach((m,i) => {
    const r = results[i], row = el("div","cancel-month"), label = el("div","chartname",monthName(m));
    const status = cancelTone(r);
    const desc = [cutoffText(r),status === "above" ? "выше нормы" : status === "good" ? "в норме" : ""].filter(Boolean).join(" · ");
    label.append(el("small","explain",desc)); row.append(label);
    const track = el("div","bartrack"); track.setAttribute("aria-hidden","true");
    const goal = el("i","threshold"); goal.style.left = (200/maximum) + "%";
    if (has(r?.share)) {
      const bar = el("i","bar " + cancelTone(r)); bar.style.width = (100*r.share/maximum) + "%"; track.append(bar);
    }
    track.append(goal); row.append(track,el("strong","barvalue",format(r?.share,"%"))); chart.append(row);
  });
  root.append(panel("Доля расторжений за три месяца",chart,"Штрих на шкале — 2% выручки. Зелёный цвет означает, что доля в пределах нормы, красный — что она превышена."));
}
function yearMonths(year,lastMonth) {
  return Array.from({length:lastMonth},(_,i) => year + "-" + String(i+1).padStart(2,"0"));
}
function yearCheck(months) {
  let n = 0, incoming = 0, outgoing = 0, covered = 0, complete = 0, approximate = false;
  for (const m of months) {
    const r = monthFinance("check",m);
    if (!r || !has(r.n) || (r.n && (!has(r.entry) || !has(r.exit)))) continue;
    covered++; if (!r.start) complete++;
    n += r.n;
    if (r.n) {
      incoming += r.entryTotal ?? r.n*r.entry; outgoing += r.exitTotal ?? r.n*r.exit;
      approximate ||= !!r.approximate || !has(r.entryTotal) || !has(r.exitTotal);
    }
  }
  return {n,covered,complete,approximate,entry:n ? Math.round(incoming/n) : null,exit:n ? Math.round(outgoing/n) : null};
}
function checkDetail(root,r) {
  root.append(panel("Средний чек учеников категории B",metricList([
    ["На входе",format(r?.entry," р."),"Стоимость основной услуги по договору."],
    ["На выходе",format(r?.exit," р."),"Фактические оплаты за вычетом возвратов по день первой успешной сдачи практики ГИБДД включительно."],
    ["Учеников в расчёте",format(r?.n," чел."),"Учитываются и договоры, заключённые до 2025 года."]
  ]),dateLabel(r)));
  const year = Number(sel.slice(0,4)), count = Number(sel.slice(5,7));
  if (year < 2026) return;
  const months = yearMonths(year,count);
  const series = months.map(m => monthFinance("check",m));
  const max = Math.max(1,...series.flatMap(r => [r?.entry || 0,r?.exit || 0]));
  const chart = el("div","moneychart");
  const legend = el("div","legend");
  legend.append(el("span","incoming","На входе"),el("span","outgoing","На выходе"));
  chart.append(legend);
  months.forEach((m,i) => {
    const r = series[i], row = el("div","moneyrow");
    const label = el("div","chartname",monthName(m).split(" ")[0]);
    if (r?.start) label.append(el("small","explain",cutoffText(r)));
    row.append(label);
    for (const [field,cls] of [["entry","incoming"],["exit","outgoing"]]) {
      const cell = el("div","moneycell"), track = el("div","moneytrack");
      const bar = el("i",cls); bar.style.width = (100*(r?.[field] || 0)/max) + "%";
      track.setAttribute("aria-hidden","true"); track.append(bar);
      cell.append(track,el("strong","",format(r?.[field]," р."))); cell.setAttribute("aria-label",(field === "entry" ? "На входе " : "На выходе ") + format(r?.[field]," р."));
      row.append(cell);
    }
    chart.append(row);
  });
  root.append(panel("Чек по месяцам · " + year,chart));
  const summaries = [];
  function addYear(label,months) {
    const v = yearCheck(months);
    const coverage = v.covered ? "Месяцев с данными " + v.covered + " из " + months.length + (v.complete < v.covered ? ", включая неполный" : "") : "Нет данных";
    summaries.push([label,format(v.covered ? v.n : null," чел."),format(v.entry," р."),format(v.exit," р."),coverage + (v.approximate ? " · по округлённым средним" : "")]);
  }
  addYear(String(year) + (count === 12 ? "" : " · по " + monthName(sel).split(" ")[0].toLowerCase()),months);
  if (year >= 2027) addYear(String(year-1),yearMonths(year-1,12));
  root.append(panel("Средний чек за год",table(["Период","Учеников","На входе","На выходе","Охват"],summaries),"Каждый ученик имеет одинаковый вес. Учитываем данные с января по выбранный месяц."));
}
function passResult(month,category,kind) {
  const block = db[month]?.firstAttempts;
  if (category !== "all") return block?.[category]?.[kind];
  const parts = city.categories.map(cat => block?.[cat]?.[kind]);
  if (parts.length === 1) return parts[0];
  if (!parts.every(r => has(r?.passed) && has(r?.total) && r.asOf === parts[0].asOf)) return null;
  return {passed:parts.reduce((sum,r) => sum+r.passed,0),total:parts.reduce((sum,r) => sum+r.total,0),asOf:parts[0].asOf};
}
function passRate(r) {
  if (!r) return null;
  if (has(r.total)) return r.total ? 100*r.passed/r.total : null;
  return r.reportedPercent ?? null;
}
function percentLabel(r) {
  const rate = passRate(r);
  return has(rate) ? format(Math.round(rate*10)/10,"%") : "—";
}
function passCount(r) {
  if (has(r?.total)) return r.total ? "Сдали " + r.passed + " из " + r.total + " чел." : "0 из 0 чел. · никто не сдавал";
  return has(r?.reportedPercent) ? "В отчёте указан только процент" : "Нет данных";
}
function selectExam(kind,month=sel) {choose({month,period:"month",tab:"exams",exam:kind})}
function passPeriod(month, categories = city.categories) {
  const attempts = db[month]?.firstAttempts;
  const dates = categories.flatMap(cat => Object.values(attempts?.[cat] || {}).map(r => r.asOf)).filter(Boolean);
  const end = dates.sort()[0];
  return end && offset(end,1).slice(0,7) === month ? monthName(month) + " · данные по " + short(end) : monthName(month);
}
function passOverview(month) {
  const tiles = el("div","pass-tiles");
  for (const kind of Object.keys(examNames)) {
    const r = passResult(month,"B",kind);
    const b = tile(examNames[kind],percentLabel(r),passCount(r),"","exams");
    b.onclick = () => selectExam(kind,month); tiles.append(b);
  }
  const caption = passPeriod(month,["B"]) + " · категория B";
  const section = panel("Сдали с первой попытки",tiles,caption);
  const link = el("button","periodbtn","Динамика по категориям ↗");
  link.onclick = () => selectExam(exam,month); section.querySelector("h3").append(link);
  return section;
}
function passCell(r,category) {
  const cell = el("div","pass-cell");
  const name = category === "all" ? examCategories.all : "Кат. " + examCategories[category];
  cell.append(el("small","mobile-cat",name));
  cell.append(el("strong","",percentLabel(r)),el("small","explain",passCount(r)));
  if (has(r?.reportedPercent) && has(r.total) && (r.total === 0 || Math.round(passRate(r)) !== Math.round(r.reportedPercent))) {
    cell.append(el("small","explain","В архивной сводке " + format(r.reportedPercent,"%")));
  }
  return cell;
}
function passTrend(months) {
  const wrap = el("div","pass-trend"), legend = el("div","pass-legend");
  const cats = city.categories;
  const svg = (name,attrs) => {
    const node = document.createElementNS("http://www.w3.org/2000/svg",name);
    for (const [k,v] of Object.entries(attrs)) node.setAttribute(k,v);
    return node;
  };
  const graph = svg("svg",{viewBox:"0 0 640 190",role:"img","aria-label":examNames[exam] + ", процент сдачи по категориям. Точные значения в таблице ниже."});
  const x = i => months.length === 1 ? 330 : 50+565*i/(months.length-1);
  const y = pct => 152-1.35*pct;
  function label(txt,ax,ay,anchor) {
    const n = svg("text",{x:ax,y:ay,"text-anchor":anchor}); n.textContent = txt; graph.append(n);
  }
  for (const pct of [0,25,50,75,100]) {
    graph.append(svg("line",{x1:46,x2:619,y1:y(pct),y2:y(pct),class:"gridline"})); label(pct+"%",39,y(pct)+4,"end");
  }
  months.forEach((m,i) => label(monthName(m).slice(0,3).toLowerCase(),x(i),180,"middle"));
  for (const cat of cats) {
    const rates = months.map(m => passRate(passResult(m,cat,exam)));
    if (!rates.some(has)) continue;
    legend.append(el("span","cat-"+cat,"Категория " + examCategories[cat]));
    let path = "", connected = false;
    rates.forEach((v,i) => {
      if (!has(v)) {connected = false; return}
      path += (connected ? " L" : " M") + x(i) + " " + y(v); connected = true;
    });
    graph.append(svg("path",{d:path,fill:"none",class:"line cat-"+cat}));
    rates.forEach((v,i) => {
      if (!has(v)) return;
      const r = passResult(months[i],cat,exam);
      const dot = svg("circle",{cx:x(i),cy:y(v),r:3.6,class:"dot cat-"+cat});
      const tip = svg("title",{}); tip.textContent = [monthName(months[i]),examCategories[cat],percentLabel(r),passCount(r)].join(" · ");
      dot.append(tip); graph.append(dot);
    });
  }
  if (legend.children.length) wrap.append(legend,graph);
  return wrap;
}
function passDetail(root) {
  const controls = el("div","exam-controls"), label = el("label","","Вид экзамена");
  const select = el("select"); select.id = "exam-kind"; label.htmlFor = select.id;
  for (const [key,name] of Object.entries(examNames)) select.append(opt(key,name));
  select.value = exam; select.onchange = () => selectExam(select.value);
  controls.append(label,select);
  const months = yearMonths(Number(sel.slice(0,4)),Number(sel.slice(5,7)));
  const content = el("div"); content.append(controls,passTrend(months));
  const columns = city.categories.length === 1 ? city.categories : ["all",...city.categories];
  const rows = months.slice().reverse().map(month => [
    passPeriod(month),...columns.map(cat => passCell(passResult(month,cat,exam),cat))
  ]);
  content.append(table(["Месяц",...columns.map(cat => cat === "all" ? "Все категории" : "Категория " + examCategories[cat])],rows));
  const report = panel("Динамика сдачи с первой попытки",content,"По каждому договору проверяем первую попытку в журнале АШК. В расчёт входят результаты «Сдал» и «Не сдал». Если первая попытка открыта, ученик появится после внесения результата. Итог по категориям рассчитан по числу учеников.");
  report.classList.add("exam-report");
  report.append(el("p","note","Если в один день в журнале есть разные результаты без номера попытки, берём первую запись по её номеру в АШК. При расхождении с архивной Google-сводкой её процент указан под расчётом."));
  root.append(report);
}
function paint(due) {
  const root = $("content"); root.replaceChildren(); root.setAttribute("aria-busy","false");
  if (tab === "arrears") {
    $("subtitle").textContent = "Просроченная задолженность по графику";
    $("data-updated").textContent = "";
    const pending = el("p","","Загружаем графики платежей…");
    root.append(pending);
    root.setAttribute("aria-busy","true");
    import("./arrears.js?v=20261227-week").then(m => m.openReport(root, pending, due)).catch(() => {
      if (!pending.isConnected) return;
      pending.textContent = "Не удалось загрузить отчёт по графикам. Обнови страницу.";
      root.setAttribute("aria-busy","false");
    });
    return;
  }
  if (tab === "overview") overview(root); else detail(root,tab);
}
function fromURL() {choose(Object.fromEntries(new URLSearchParams(location.hash.slice(1))),false)}
$("city").replaceChildren(...Object.entries(cities).map(([key,item]) => opt(key,item.name)));
$("city").value = cityKey;
$("city-heading").textContent = city.name;
document.title = city.name + " · Отчёты города | Перекрёсток";
$("city").onchange = e => {
  const url = new URL(location.href);
  url.searchParams.set("city", e.target.value);
  if (sel && tab !== "arrears") url.hash = new URLSearchParams({month:sel, period, tab, exam}).toString();
  $("city").value = cityKey;
  location.assign(url.href);
};
$("month").onchange = e => choose({month:e.target.value,tab,period:"month"});
$("period").onchange = e => choose({month:sel,tab,period:e.target.value});
window.addEventListener("hashchange", () => {if (Object.keys(db).length) fromURL()});
window.addEventListener("pageshow", () => {
  $("city").value = cityKey;
  if (Object.keys(db).length) fromURL();
});
fetch(cityKey === "omsk" ? "data.json" : "cities/" + cityKey + ".json",{cache:"no-cache"}).then(r => {if (!r.ok) throw Error(r.status); return r.json()}).then(data => {db = data; fromURL()}).catch(() => {
  $("content").setAttribute("aria-busy","false"); $("content").textContent = "Не удалось загрузить данные. Обнови страницу.";
});
