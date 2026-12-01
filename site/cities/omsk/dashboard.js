"use strict";
const reports = {
  norm: {title:"Норма занятий", metric:"listed", label:"учеников в списке директора", unit:"", direction:-1, id:"1q0TFWDdNQ_zSavERAKLaURosL_E5XFqnRy4x2ofO_2A", gid:101},
  time: {title:"Сроки для директора", metric:"days", label:"до первого назначения мастера · основные тарифы", unit:" дн.", direction:-1, id:"1m3u59A-g32kjpu4pLhyJX8BIV9ojamijYofJJCsLgnY", gid:1},
  cancel: {title:"Расторжения для РОЗа", metric:"share", label:"выплачено от выручки", unit:"%", direction:-1, id:"12sgcTeLPYTivSa9RT81rNedlf8r1-Tx4WCGJxeAr08c", gid:167263901},
  check: {title:"Средний чек на выходе", metric:"exit", label:"на день сдачи практики ГИБДД", unit:" р.", direction:1, id:"1_98yXYtRnNtcZ9fiOTR-_kx70Y2JB0S0R-nsddbWBS8", gid:1}
};
const keys=Object.keys(reports);
const $=id=>document.getElementById(id);
const fmt=new Intl.NumberFormat("ru-RU",{maximumFractionDigits:2});
const monthFmt=new Intl.DateTimeFormat("ru-RU",{month:"long",year:"numeric",timeZone:"UTC"});
const today=new Date(new Intl.DateTimeFormat("sv-SE",{timeZone:"Asia/Omsk",year:"numeric",month:"2-digit",day:"2-digit"}).format(new Date())+"T00:00:00Z");
const current=today.toISOString().slice(0,7);
let db={},sel="",period="",tab="overview";
const empty=()=>({finals:{},weeks:{}});
const has=v=>typeof v==="number"&&Number.isFinite(v);
const format=(v,u="")=>has(v)?fmt.format(v)+u:"Нет данных";
const short=s=>s.slice(8,10)+"."+s.slice(5,7);
const monthName=m=>{const s=monthFmt.format(new Date(m+"-15T00:00:00Z")).replace(/\s*г\.$/,"");return s[0].toUpperCase()+s.slice(1)};
const dateObj=s=>new Date(s+"T00:00:00Z");
function offset(s,days){const d=dateObj(s);d.setUTCDate(d.getUTCDate()+days);return d.toISOString().slice(0,10)}
function prevMonth(m){return offset(m+"-01",-1).slice(0,7)}
function periodLabel(end,week){
  const starts=Object.values(week).map(r=>r.start).filter(Boolean).sort();
  const start=starts[0]||end;
  return start===end?short(end):short(start)+"–"+short(end);
}
function getRecord(k,p=period){
  const m=db[sel]||empty();
  if(p!=="month") return m.weeks[p]?.[k]||null;
  if(m.finals[k]) return m.finals[k];
  for(const d of Object.keys(m.weeks).sort().reverse()) if(m.weeks[d][k]) return m.weeks[d][k];
  return null;
}
function dateLabel(r){
  if(!r)return "За период нет данных";
  if(!r.start)return "Итог месяца · по "+short(r.end);
  if(r.basis==="mtd")return "С начала месяца по "+short(r.end);
  return (r.start===r.end?short(r.end):short(r.start)+"–"+short(r.end))+(r.asOf?" · срез "+short(r.asOf):"");
}
function previous(k,r){
  if(!r)return null;
  if(!r.start)return db[prevMonth(r.end.slice(0,7))]?.finals[k];
  const end=offset(r.end,-7), prev=db[end.slice(0,7)]?.weeks[end]?.[k];
  return prev&&prev.start===offset(r.start,-7)&&prev.basis===r.basis?prev:null;
}
function delta(k,r){
  const spec=reports[k],p=previous(k,r),a=r?.[spec.metric],b=p?.[spec.metric];
  if(!has(a)||!has(b))return null;
  const n=Math.round((a-b)*100)/100;
  const u=k==="cancel"?" п. п.":k==="norm"?" чел.":spec.unit;
  const label=(n?(n>0?"+":"−")+fmt.format(Math.abs(n))+u:"Без изменений")+(r.start?" к прошлой неделе":" к прошлому месяцу");
  return {label,style:n===0?"":(n*spec.direction>0?"up":"down")};
}
function el(tag,cls,txt){const n=document.createElement(tag);if(cls)n.className=cls;if(txt!==undefined)n.textContent=txt;return n}
function opt(value,label){const n=el("option","",label);n.value=value;return n}
function choose(next,write=true){
  const months=Object.keys(db).sort().reverse();
  if(!months.length)throw Error("Архив пуст");
  sel=next.month===current||Object.hasOwn(db,next.month)?next.month:months[0];
  const m=db[sel]||empty();
  period=next.period&&Object.hasOwn(m.weeks,next.period)?next.period:"month";
  tab=Object.hasOwn(reports,next.tab)?next.tab:"overview";
  if(write){
    const hash=new URLSearchParams({month:sel,period,tab}).toString();
    if(location.hash!=="#"+hash)history.pushState(null,"","#"+hash);
  }
  $("month").replaceChildren(...Array.from(new Set([current,...months])).sort().reverse().map(v=>opt(v,monthName(v))));
  $("month").value=sel;
  const closed=keys.every(k=>m.finals[k]);
  $("period").replaceChildren(opt("month",closed?"Итог месяца":"Обзор месяца"),...Object.keys(m.weeks).sort().reverse().map(d=>opt(d,periodLabel(d,m.weeks[d]))));
  $("period").value=period;
  $("subtitle").textContent=monthName(sel)+" · "+(closed?"месяц закрыт":Object.keys(m.finals).length?"месячных итогов "+Object.keys(m.finals).length+" из 4":Object.keys(m.weeks).length?"недельные выпуски":"ожидаем первый выпуск");
  const nav=$("tabs");
  nav.replaceChildren(...["overview",...keys].map(k=>{
    const b=el("button","",k==="overview"?"Сводка":reports[k].title);
    if(k===tab)b.setAttribute("aria-current","page");
    b.onclick=()=>choose({month:sel,period,tab:k});return b;
  }));
  paint();
}
function head(title,aside){
  const h=el("div","sectionhead");h.append(el("h2","",title));if(aside)h.append(el("p","",aside));return h;
}
function card(k){
  const spec=reports[k],r=getRecord(k);
  const c=el("button","card"),top=el("span","cardhead",spec.title);
  top.append(el("span","go","↗"));
  const value=r?.[spec.metric];
  c.append(top,el("span","value"+(has(value)?"":" missing"),format(value,spec.unit)),el("span","what",spec.label));
  const change=delta(k,r);
  if(change)c.append(el("span","delta "+change.style,change.label));
  c.append(el("span","date",dateLabel(r)));
  c.onclick=()=>choose({month:sel,period,tab:k});
  return c;
}
function table(headers,rows){
  const wrap=el("div","tablewrap"),t=el("table"),thead=el("thead"),tr=el("tr");
  for(const h of headers){const th=el("th","",h);th.scope="col";tr.append(th)}
  thead.append(tr);t.append(thead);const body=el("tbody");
  for(const row of rows){const line=el("tr");row.forEach((v,i)=>{
    const cell=el(i?"td":"th",i?"num":"");if(!i)cell.scope="row";
    if(v instanceof Node)cell.append(v);else cell.textContent=v;
    line.append(cell);
  });body.append(line)}
  t.append(body);wrap.append(t);return wrap;
}
function panel(title,content,caption){
  const p=el("section","panel");p.append(el("h3","",title));if(caption)p.append(el("p","caption",caption));p.append(content);return p;
}
function overview(root,m){
  root.append(head("Сводка",period==="month"?monthName(sel):periodLabel(period,m.weeks[period])));
  if(period==="month"&&Object.keys(m.weeks).length)root.append(el("p","caption","Если итог месяца ещё готовится, карточка показывает последнюю неделю с данными."));
  const cards=el("div","cards");cards.append(...keys.map(card));root.append(cards);
  const dates=Object.keys(m.weeks).sort().reverse();
  if(!dates.length)return;
  const rows=dates.map(d=>{
    const b=el("button","periodbtn",periodLabel(d,m.weeks[d]));b.onclick=()=>choose({month:sel,period:d,tab:"overview"});
    return [b,...keys.map(k=>{
      const rec=m.weeks[d][k], value=format(rec?.[reports[k].metric],reports[k].unit);
      if(rec?.basis==="mtd")return value+" с 01."+d.slice(5,7);
      if(rec?.start && short(rec.start)!==periodLabel(d,m.weeks[d]).slice(0,5))return value+" ("+dateLabel(rec)+")";
      return value;
    })];
  });
  root.append(panel("Недели месяца",table(["Период","В списке директора, чел.","Назначение мастера","Расторжения","Чек на выходе"],rows)));
}
function detail(root,k){
  const r=getRecord(k),spec=reports[k];
  root.append(head(spec.title,dateLabel(r)));
  if(!r){
    root.append(el("p","empty","За выбранный период подтверждённых данных пока нет."));
  }else{
    const grid=el("div","detail-grid");
    const box=(title,fields,caption)=>{
      const rows=fields.filter(([f])=>Object.hasOwn(r,f)).map(([f,title,unit])=>[title,format(r[f],unit||"")]);
      if(rows.length)grid.append(panel(title,table(["Показатель","Значение"],rows),caption));
    };
    if(k==="norm"){
      box("Список директора",[["listed","Учеников в работе"],["studying","Учатся"],["noMaster","Нет мастера"],["removed","Мастер снят"],["absent","Перерыв в занятиях 14–30 дней"],["expiring","Тариф заканчивается"],["early","Допущены раньше нормы"],["ruliIdle","РУЛИ — нет занятий"],["extra","Не сдал, нет допзанятия"],["beforeG","Не хватает занятий перед ГИБДД"],["done","Норму выкатали, вне списка"],["long","Без занятий 31 день и больше, вне списка"]]);
      box("Занятия и экзамены",[["attempts","Первых попыток внутренней практики"],["lessons","Среднее число занятий к первой попытке"],["passed","Сдали с первой попытки","%"],["bought","После несдачи купили допзанятие за 7 дней","%"],["gibdd","Сдали практику ГИБДД"],["gibddLessons","Среднее число занятий к ГИБДД"],["target","Итоговая норма занятий"],["reached","Дошли до итоговой нормы","%"]],r.start?"За четыре недели по правилам исходного отчёта.":"За календарный месяц.");
      box("Тариф РУЛИ",[["ruliCount","Учеников"],["onTime","Мастера назначили на следующий день","%"],["ruliDays","Средний срок назначения"," дн."],["ruliPace","Выполняют темп занятий"]]);
    } else if(k==="time"){
      box("Назначение мастера",[["n","Первые назначения, основные тарифы"],["days","Средний срок, основные тарифы"," дн."],["rn","Первые назначения, РУЛИ"],["rd","Средний срок, РУЛИ"," дн."],["waiting","Ждут назначения мастера"]]);
      box("Вождение и обучение",[["driveN","В расчёте срока вождения, основные тарифы"],["drive","Средний срок вождения"," дн."],["trainingN","В расчёте срока обучения, основные тарифы"],["training","Средний срок обучения"," дн."],["rDriveN","В расчёте срока вождения РУЛИ"],["rDrive","Средний срок вождения РУЛИ"," дн."]]);
      if(r.start)root.append(el("p","meta","Недельный отчёт показывает первые назначения. Сроки вождения и обучения появляются в итогах месяца."));
    } else if(k==="cancel"){
      box("Расторжения и выручка",[["paid","Фактически выплачено по расторжениям"," р."],["revenue","Выручка за тот же период"," р."],["share","Доля расторжений в выручке","%"]],"Норма — до 2% выручки включительно.");
    } else {
      box("Практика ГИБДД · категория B",[["n","Учеников в расчёте"],["entry","Средний чек на входе"," р."],["exit","Средний чек на выходе"," р."],["target","Ориентир"," р."]],"На выходе учитываем оплаты по договору за вычетом возвратов по день первой успешной сдачи включительно.");
    }
    root.append(grid);
    if(k==="check" && r.n===0)root.append(el("p","note","За этот период в расчёте нет учеников. Средний чек не рассчитывается."));
    const change=delta(k,r);if(change)root.append(el("p","note",spec.label[0].toUpperCase()+spec.label.slice(1)+" · "+change.label));
  }
  const link=el("a","link","Открыть исходный отчёт ↗");link.href="https://docs.google.com/spreadsheets/d/"+spec.id+"/edit#gid="+spec.gid;link.target="_blank";link.rel="noopener noreferrer";root.append(link);
}
function paint(){
  const root=$("content");root.replaceChildren();root.setAttribute("aria-busy","false");
  if(tab==="overview")overview(root,db[sel]||empty());else detail(root,tab);
}
function fromURL(){choose(Object.fromEntries(new URLSearchParams(location.hash.slice(1))),false)}
$("month").onchange=e=>choose({month:e.target.value,tab,period:"month"});
$("period").onchange=e=>choose({month:sel,tab,period:e.target.value});
window.addEventListener("hashchange",fromURL);
fetch("data.json",{cache:"no-cache"}).then(r=>{if(!r.ok)throw Error(r.status);return r.json()}).then(data=>{db=data;fromURL()}).catch(()=>{
  $("content").setAttribute("aria-busy","false");$("content").textContent="Не удалось загрузить данные. Обнови страницу.";
});
