// Only anonymous city totals are loaded here. Names stay in the restricted workbook.
const $ = id => document.getElementById(id);
const number = new Intl.NumberFormat("ru-RU", {maximumFractionDigits:2});
const money = x => number.format(x) + " р.";
const date = d => d.split("-").reverse().join(".");
const dm = d => date(d).slice(0,5);
const periodName = p => (p.start.slice(0,4) === p.end.slice(0,4) ? dm(p.start) : date(p.start)) + " – " + date(p.end);
const debt = r => r.plan - r.paid;
function node(tag, name, text) {
  const x = document.createElement(tag);
  if (name) x.className = name;
  if (text !== undefined) x.textContent = text;
  return x;
}
function contracts(n) {
  const ending = n%100 >= 11 && n%100 <= 14 ? "ов" : n%10 === 1 ? "" : [2,3,4].includes(n%10) ? "а" : "ов";
  return n+" договор"+ending;
}
function checked(p) {
  const valid = r => [r.plan,r.atEnd,r.paid,r.contracts].every(v => Number.isFinite(v) && v >= 0)
    && r.paid <= r.plan && r.atEnd <= r.plan && (debt(r)>0) === (r.contracts>0);
  const agrees = (row,parts) => valid(row) && parts.every(valid) && ["plan","atEnd","paid"].every(
    k => Math.abs(row[k]-parts.reduce((s,x)=>s+x[k],0)) < 0.005);
  return p.start <= p.end && p.end < p.asOf && agrees(p,p.groups) && agrees(p,p.days)
    && p.groups.every(g => agrees(g,g.items)) && /^https:\/\/docs\.google\.com\/spreadsheets\/d\//.test(p.list);
}
const style = node("link");
style.rel="stylesheet";
style.href=new URL("ekb-arrears.css", import.meta.url);
document.head.append(style);
let archive;
async function getArchive() {
  const response = await fetch(new URL("ekb-arrears.json",import.meta.url), {cache:"no-cache"});
  if (!response.ok) throw Error("Archive unavailable");
  const periods = (await response.json()).sort((a,b)=>b.end.localeCompare(a.end));
  if (!periods.length || !periods.every((p,i)=>checked(p) && checked(p.instalments) && p.instalments.end === p.end && p.instalments.start === p.start && p.instalments.asOf === p.asOf && (!i || periods[i-1].start>p.end))) throw Error("Check totals and dates");
  return periods;
}
function reportLink(p) {
  const link = node("a","du-open","Список учеников для РОЗ");
  link.href = p.list;
  link.target = "_blank";
  link.rel = "noopener noreferrer";
  link.title = "Открыть закрытую Google Таблицу в новой вкладке";
  link.append(node("span","","↗"));
  return link;
}
function summary(p) {
  const deck=node("div","du-deck");
  const percent = p.plan ? Math.round(1000*p.paid/p.plan)/10 : null;
  const card=(cls,label,value,note)=>{
    const x=node("div","du-metric "+cls);
    x.append(node("div","du-label",label),node("strong","",money(value)),node("div","du-note",note));
    deck.append(x);
    return x;
  };
  card("du-plan","По графику",p.plan,contracts(p.count)+" · "+dm(p.start)+"–"+dm(p.end));
  const paid=card("du-paid","Оплачено к "+dm(p.asOf),p.paid,percent===null?"Нет начислений":number.format(percent)+"% от плана");
  if (percent!==null) {
    const track=node("div","du-track"), fill=node("i");
    fill.style.width=percent+"%";
    track.append(fill); paid.append(track);
  }
  card(debt(p)?"du-red":"du-done","Просрочено",debt(p),p.contracts?contracts(p.contracts)+" с долгом":"Все взносы закрыты");
  const trail=node("section","du-trail");
  const change=p.paid-p.atEnd;
  for (const [label,value] of [["Долг на конец "+dm(p.end),p.plan-p.atEnd],
      [change<0?"Вернули после "+dm(p.end):"Погасили после "+dm(p.end),Math.abs(change)],
      ["Остаток на "+dm(p.asOf),debt(p)]]) {
    const step=node("div");
    step.append(node("span","",label),node("b","",money(value)));
    trail.append(step);
  }
  return [deck,trail];
}
function details(p) {
  const wrap=node("section","du-table"), bar=node("div","du-tools");
  const title=node("h3","","Из чего складывается долг");
  const options=node("div","du-options"),switcher=node("div","du-switch");
  const services=node("button","","По услугам"),days=node("button","","По датам");
  const filter=node("label","du-filter"),box=node("input");
  box.type="checkbox";
  filter.append(box,document.createTextNode("Только с долгом"));
  switcher.append(services,days);options.append(filter,switcher);bar.append(title,options);
  const body=node("div","du-list");
  let byDay=false;
  const open=new Set();
  const values=(r,row)=>{
    for (const [key,label,amount] of [["plan","План",r.plan],["paid","Оплачено",r.paid],["due","Долг",debt(r)]]) {
      const col=node("span","du-num"+(key==="due" && amount>0?" du-due":""));
      col.append(node("small","",label),document.createTextNode(money(amount)));
      row.append(col);
    }
    const n=node("span","du-count",r.contracts||"—");
    n.title="С долгом · "+contracts(r.contracts);
    n.setAttribute("aria-label","С долгом · "+contracts(r.contracts));
    row.append(n);
  };
  function render() {
    services.setAttribute("aria-pressed",String(!byDay));days.setAttribute("aria-pressed",String(byDay));
    const header=node("div","du-row du-columns");
    for (const name of [byDay?"Срок оплаты":"Вид поступления","По графику","Оплачено","Просрочено","Договоров с долгом"]) header.append(node("span","",name));
    body.replaceChildren(header);
    const visible=x=>!box.checked || debt(x)>0;
    const rows=(byDay?p.days:p.groups).filter(visible);
    if (!rows.length) body.append(node("p","du-empty","За этот период просроченных взносов нет."));
    rows.forEach(g=>{
      if (byDay) {
        const row=node("div","du-row du-day");
        row.append(node("span","",date(g.label))); values(g,row);body.append(row);
      } else {
        const section=node("details","du-group"),heading=node("summary","du-row");
        const label=node("span","du-name",g.label);
        heading.append(label);values(g,heading);section.append(heading);
        section.open=open.has(g.label);
        section.ontoggle=()=>{if(section.isConnected) section.open?open.add(g.label):open.delete(g.label)};
        for (const r of g.items.filter(visible)) {
          const sub=node("div","du-row du-sub");
          sub.append(node("span","",r.label));values(r,sub);section.append(sub);
        }
        body.append(section);
      }
    });
  }
  services.onclick=()=>{byDay=false;render()};
  days.onclick=()=>{byDay=true;render()};
  box.onchange=render;
  render();
  wrap.append(bar,body,node("p","du-foot","Число справа показывает, сколько договоров с долгом. В итогах каждый договор учтён один раз. Флажок меняет только разбивку."));
  return wrap;
}
function rules(p) {
  const info=node("details","du-rules");
  info.append(node("summary","","Как считаем долг"));
  for (const s of [
    p.partsOnly ? "Только рассрочка. Здесь показаны все взносы по услугам с несколькими сроками оплаты, включая первый взнос. Разовые платежи исключены." : "Берём взносы АШК с крайним сроком с "+date(p.start)+" по "+date(p.end)+" включительно. Учитываем первые взносы, рассрочку и разовые платежи за услуги. Списанные начисления исключаем.",
    "Оплата уменьшает долг по той же услуге и договору, начиная с ранних взносов. Учитываем предоплаты, частичные оплаты и возвраты. Поступления за другие сроки в факт не входят.",
    "Долг на конец периода рассчитан по действующему графику и платежам до конца "+dm(p.end)+". В столбце «Оплачено» уже учтены доплаты к утру "+date(p.asOf)+".",
    "В набор месяца входят договоры на обучение, заключённые в месяце взноса. Коммерческое вождение и дополнительные услуги показаны отдельно.",
    p.unconfirmed ? "В оплатах АШК по этим продажам есть неподтверждённые операции на "+money(p.unconfirmed)+" Они учтены в остатках АШК." : "",
    "Имена и номера договоров доступны только в закрытой таблице РОЗ."
  ]) if (s) info.append(node("p","",s));
  return info;
}
export async function openReport(root,pending,due) {
  const periods=await (archive ||= getArchive().catch(e=>{archive=null;throw e}));
  if (!pending.isConnected) return;
  const full=periods.find(item=>item.end===due) || periods[0];
  const partsOnly=new URLSearchParams(location.hash.slice(1)).get("scope")==="parts";
  const p=partsOnly ? {...full.instalments,partsOnly:true} : full;
  const scopeLabel=node("label","","Показать"),scope=node("select");
  scopeLabel.id="due-scope";
  scope.add(new Option("Все услуги","all"));
  scope.add(new Option("Только рассрочка","parts"));
  scope.value=partsOnly?"parts":"all";
  scopeLabel.append(scope);
  const label=node("label","","Сроки оплаты"),picker=node("select");
  label.id="due-dates";
  periods.forEach(item=>picker.add(new Option(periodName(item),item.end)));
  picker.value=p.end;
  scope.onchange=picker.onchange=()=>{
    const hash=new URLSearchParams(location.hash.slice(1));
    hash.set("tab","arrears");hash.set("due",picker.value);
    if (scope.value==="parts") hash.set("scope","parts");else hash.delete("scope");
    location.hash=hash.toString();
  };
  label.append(picker);$("city").parentElement.after(label,scopeLabel);
  $("subtitle").textContent="Категория "+p.category+"   ·   "+(partsOnly?"Только рассрочка":"Все услуги")+"   ·   "+periodName(p);
  $("data-updated").textContent="АШК  ·  на утро "+date(p.asOf);
  const intro=node("div","du-intro");
  intro.append(node("h2","","Просроченная задолженность по графику"),reportLink(p));
  root.replaceChildren(intro,...summary(p),details(p),rules(p));
  root.setAttribute("aria-busy","false");
}
