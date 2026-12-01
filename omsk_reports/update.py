"""Import aggregate figures from the four PRK reports. No student rows are published."""
import argparse
import calendar
import json
import math
import os
import re
import urllib.parse
import urllib.request
from datetime import date, datetime, timedelta, timezone
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
OUT = ROOT / "site/cities/omsk/data.json"
IDS = {
    "norm": "1q0TFWDdNQ_zSavERAKLaURosL_E5XFqnRy4x2ofO_2A",
    "time": "1m3u59A-g32kjpu4pLhyJX8BIV9ojamijYofJJCsLgnY",
    "cancel": "12sgcTeLPYTivSa9RT81rNedlf8r1-Tx4WCGJxeAr08c",
    "check": "1_98yXYtRnNtcZ9fiOTR-_kx70Y2JB0S0R-nsddbWBS8",
}
FIELDS = {
    "norm": "listed studying noMaster removed absent expiring early ruliIdle extra beforeG long done lessons passed bought reached onTime attempts gibdd gibddLessons target ruliCount ruliDays ruliPace",
    "time": "n days rn rd waiting driveN drive trainingN training rDriveN rDrive",
    "cancel": "revenue paid share",
    "check": "n entry exit target",
}
MONTHS = "январь февраль март апрель май июнь июль август сентябрь октябрь ноябрь декабрь".split()
TODAY = datetime.now(timezone(timedelta(hours=6))).date()
DAY = timedelta(days=1)


def last(m):
    first = date.fromisoformat(m + "-01")
    return first.replace(day=calendar.monthrange(first.year, first.month)[1])


def number(x):
    if x is None or x in ("", "нет данных", "нет назначенных", "—"):
        return None
    s = str(x).replace("\xa0", "").replace("\u202f", "").replace(" ", "").replace(",", ".")
    s = re.sub(r"(?:р\.?|₽|%)$", "", s)
    n = float(s)
    if not math.isfinite(n):
        raise ValueError("Некорректное число")
    return int(n) if n.is_integer() else n


def month(s):
    s = str(s).strip().lower()
    if re.fullmatch(r"\d{2}\.\d{4}", s):
        return s[3:] + "-" + s[:2]
    parts = s.split()
    if len(parts) == 2 and parts[0] in MONTHS and re.fullmatch(r"\d{4}", parts[1]):
        return f"{parts[1]}-{MONTHS.index(parts[0]) + 1:02}"
    return None


def iso(s):
    return datetime.strptime(s, "%d.%m.%Y").date()


def put(db, report, end, values, start=None, **extra):
    if end > TODAY or (start and (start > end or (end - start).days > 6)):
        raise ValueError("Некорректный период выпуска")
    k = end.isoformat()[:7]
    d = db.setdefault(k, {"finals": {}, "weeks": {}})
    if not start and (end != last(k) or end >= TODAY):
        raise ValueError("Календарный месяц ещё не завершён")
    if start and set(d["finals"]) == set(IDS):
        return
    bucket = d["weeks"].setdefault(str(end), {}) if start else d["finals"]
    if set(values) - set(FIELDS[report].split()):
        raise ValueError("Неизвестный показатель")
    # Keep additional details from a verified issue when importing its smaller history row.
    row = bucket.setdefault(report, {})
    row.update({key: number(value) for key, value in values.items()})
    row["end"] = str(end)
    if start:
        row["start"] = str(start)
    row.update(extra)
    if set(d["finals"]) == set(IDS):
        d["weeks"] = {}


def getrows(key, sheet, area, spreadsheet_id=None):
    rng = urllib.parse.quote("'" + sheet + "'!" + area, safe="")
    url = f"https://sheets.googleapis.com/v4/spreadsheets/{spreadsheet_id or IDS[key]}/values/{rng}"
    req = urllib.request.Request(url, headers={"Authorization": "Bearer " + os.environ["SHEETS_ACCESS_TOKEN"]})
    with urllib.request.urlopen(req, timeout=30) as resp:
        return json.load(resp).get("values", [])


def read_norm(db, rows):
    if not rows or rows[0][:3] != ["Дата отчёта", "Город", "В списке на неделю"]:
        raise ValueError("Изменились столбцы «Динамики»")
    expected = ["Нет мастера", "Мастер снят", "Пропал", "Тариф", "Не сдал", "Перед ГИБДД", "Давно", "На 1-й", "Сдали", "Из не", "Дошли", "РУЛИ"]
    if any(not str(a).startswith(b) for a,b in zip(rows[0][3:], expected)) or len(rows[0]) < 15:
        raise ValueError("Проверить состав показателей нормы")
    for r in rows[1:]:
        if len(r) < 3 or r[1] != "Омск":
            continue
        rel = iso(r[0])
        if rel.weekday() != 0:
            raise ValueError("Дата выпуска нормы должна быть понедельником")
        end = rel - DAY
        keys = "listed noMaster removed absent expiring extra beforeG long lessons passed bought reached onTime".split()
        if len(r) < 15:
            raise ValueError("Неполная строка нормы")
        vals = dict(zip(keys, r[2:15]))
        if rel == date(2026, 10, 26):
            vals.pop("lessons")  # This issue reports a median.
        put(db, "norm", end, vals, end-6*DAY, issued=str(rel))


def norm_summary(db, rows):
    asof = re.search(r"на (\d\d\.\d\d\.\d{4})", rows[1][0])
    if not asof:
        raise ValueError("В сводке нет даты")
    rel = iso(asof[1])
    end = rel - DAY
    week = db.get(str(end)[:7], {}).get("weeks", {}).get(str(end), {})
    if "norm" not in week:
        return
    norm = week["norm"]
    header = None
    for r in rows:
        if r and r[0] == "Город":
            header = r
        elif header and r and r[0] == "Омск":
            if header[1:3] == ["Учатся", "В списке на неделю"]:
                if number(r[2]) != norm["listed"]:
                    raise ValueError("Сводка и динамика относятся к разным выпускам")
                for i,key in [(1,"studying"),(7,"early"),(8,"ruliIdle"),(11,"done")]:
                    norm[key] = number(r[i])
            elif header[1].startswith("Первых попыток") and len(r) >= 9:
                for i,key in [(1,"attempts"),(5,"gibdd"),(6,"gibddLessons"),(7,"target")]:
                    norm[key] = number(r[i])
            elif header[1].startswith("Учеников РУЛИ") and len(r) >= 5:
                for i,key in [(1,"ruliCount"),(3,"ruliDays"),(4,"ruliPace")]:
                    norm[key] = number(r[i])
    cutoff = re.search(r"(?:получены из АШК|выгрузка от) (\d\d\.\d\d\.\d{4})", rows[1][0])
    if cutoff:
        norm["asOf"] = str(iso(cutoff[1]))


def read_time(db, rows):
    updated = iso(re.search(r"Обновлено (\d\d\.\d\d\.\d{4})", rows[1][0])[1])
    for label, keys in [("Неделя", "n days rn rd"), ("Месяц", "n days rn rd driveN drive trainingN training rDriveN rDrive")]:
        i = next(i for i, r in enumerate(rows) if r and r[0] == label)
        keys = keys.split()
        if any("учеников" not in rows[i+j+1][0].lower() if j % 2 == 0 else "средний срок" not in rows[i+j+1][0].lower() for j in range(len(keys))):
            raise ValueError("Изменился формат показателей сроков")
        # Work backwards from the issue date to recover years across January.
        anchor = updated + DAY
        for col in range(len(rows[i])-1, 0, -1):
            title = rows[i][col]
            if not title:
                continue
            start = None
            if label == "Месяц":
                end = last(month(title))
            else:
                ds = re.fullmatch(r"(\d\d\.\d\d)[–-](\d\d\.\d\d)", title)
                if not ds:
                    raise ValueError("Проверить границы недели")
                end = iso(ds[2] + "." + str(anchor.year))
                if end > anchor:
                    end = end.replace(year=end.year-1)
                start = end - 6*DAY
                if start.strftime("%d.%m") != ds[1] or end.weekday() != 6:
                    raise ValueError("Проверить даты сроков")
                anchor = end
            vals = {key: rows[i+j+1][col] for j,key in enumerate(keys)}
            put(db, "time", end, vals, start)


def read_finance(db, cancel, check):
    if cancel[1][0:2] != ["Месяц","Город"] or not cancel[1][2].startswith("Выручка") or not cancel[1][3].startswith("Расторжения"):
        raise ValueError("Изменились заголовки расторжений")
    headers = [str(x).strip().lower() for x in cancel[1]]
    def field(row, name):
        i = headers.index(name) if name in headers else len(row)
        return str(row[i]).strip() if i < len(row) else ""
    for r in cancel[2:]:
        if len(r) < 5 or r[1] != "Омск" or not month(r[0]):
            continue
        end = last(month(r[0]))
        rev, paid, share = map(number,r[2:5])
        if None in [rev,paid,share] or rev <= 0:
            continue
        if abs(100*paid/rev-share) > .016:
            raise ValueError("Доля расторжений расходится с суммами")
        values = dict(revenue=rev,paid=paid,share=share)
        cutoff = field(r,"данные по")
        status = field(r,"статус периода").casefold()
        known = "cancel" in db.get(str(end)[:7],{}).get("finals",{})
        if cutoff:
            through = iso(cutoff)
            if through > TODAY or str(through)[:7] != str(end)[:7]:
                raise ValueError("Проверить дату выплат")
            if status in ("итог месяца","закрыт") and through == end:
                put(db,"cancel",end,values)
            elif through.weekday() == 6 or through == end:
                put(db,"cancel",through,values,through - through.weekday()*DAY,basis="mtd")
        elif known and end < TODAY:
            put(db,"cancel",end,values)
    hi = next(i for i,r in enumerate(check) if r[:2] == ["Период","Учеников в расчёте"])
    if not check[hi][2].startswith("Чек на входе") or not check[hi][3].startswith("Чек на выходе"):
        raise ValueError("Изменились заголовки среднего чека")
    for r in check[hi+1:]:
        if not r or not month(r[0]) or len(r)<4:
            continue
        end = last(month(r[0]))
        vals = dict(zip(("n","entry","exit","target"), [*r[1:4], r[5] if len(r)>5 else None]))
        if end < TODAY and all(number(vals[k]) is not None for k in ("n","entry","exit")):
            put(db,"check",end,vals)


def release(db, rows):
    # Explicit, aggregate-only releases cover sources without dated weekly rows
    # and calendar-month figures that cannot be derived from rolling averages.
    for r in rows:
        key = r["report"]
        vals = r["values"]
        required = {"norm":{"listed"}, "time":{"n","rn"}, "cancel":{"revenue","paid","share"}, "check":{"n","entry","exit"}}[key]
        if key == "check" and number(vals.get("n")) == 0:
            required = {"n"}
        if any(number(vals.get(k)) is None for k in required):
            raise ValueError("В выпуске отсутствуют обязательные показатели")
        if key == "cancel":
            rev,paid,share = (number(vals[k]) for k in ("revenue","paid","share"))
            if rev <= 0 or paid < 0 or abs(100*paid/rev-share) > .016:
                raise ValueError("Проверить суммы и долю расторжений")
        start = date.fromisoformat(r["start"]) if r.get("start") else None
        put(db,key,date.fromisoformat(r["end"]),vals,start)


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--release", type=Path)
    parser.add_argument("--live", action="store_true")
    args = parser.parse_args()
    db = json.loads(OUT.read_text("utf-8")) if OUT.exists() else {}
    if args.release:
        release(db,json.loads(args.release.read_text("utf-8-sig")))
    if args.live:
        read_norm(db, getrows("norm","Динамика","A4:O6000"))
        norm_summary(db,getrows("norm","Сводка","A1:M29"))
        read_time(db,getrows("time","Омск","A1:ZZ22"))
        read_finance(db,getrows("cancel","По месяцам","A1:H2000"),getrows("check","Омск","A1:H600"))
        # Optional release sheet contains only approved aggregate rows with explicit
        # dates. The four source reports are authoritative for their standard views.
        if os.environ.get("OMSK_RELEASE_SHEET"):
            rows = getrows("norm","Выпуски","A1:E10000",os.environ["OMSK_RELEASE_SHEET"])
            if not rows or rows[0] != ["Отчёт","С","По","Показатель","Значение"]:
                raise ValueError("Неизвестный формат листа выпусков")
            batch = {}
            for key, start, end, field, value in rows[1:]:
                rec = batch.setdefault((key,start,end),dict(report=key,start=start,end=end,values={}))
                rec["values"][field] = value
            release(db,batch.values())
    if not (args.live or args.release):
        parser.error("Нужен --live или --release")
    payload = json.dumps(db,ensure_ascii=False,indent=2,sort_keys=True,allow_nan=False)+"\n"
    if not OUT.exists() or OUT.read_text("utf-8") != payload:
        tmp = OUT.with_suffix(".tmp")
        tmp.write_text(payload,encoding="utf-8")
        tmp.replace(OUT)


if __name__ == "__main__":
    main()
