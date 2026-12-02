"""Import aggregate figures from the four PRK reports. No student rows are published."""
import argparse
import calendar
import copy
import json
import math
import os
import re
import urllib.parse
import urllib.request
from datetime import date, datetime, timedelta, timezone
from decimal import Decimal, ROUND_HALF_UP
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
OUT = ROOT / "site/cities/omsk/data.json"
CITIES = {"omsk": "Омск", "tyumen": "Тюмень", "spb": "Санкт-Петербург", "sochi": "Сочи", "ekb": "Екатеринбург"}
CITY_CATEGORIES = {"omsk": {"B", "A", "CDE"}, "ekb": {"B"}}

def archive_path(city):
    return OUT if city == "omsk" else OUT.parent / "cities" / (city + ".json")

IDS = {
    "norm": "1q0TFWDdNQ_zSavERAKLaURosL_E5XFqnRy4x2ofO_2A",
    "time": "1m3u59A-g32kjpu4pLhyJX8BIV9ojamijYofJJCsLgnY",
    "cancel": "12sgcTeLPYTivSa9RT81rNedlf8r1-Tx4WCGJxeAr08c",
    "check": "1_98yXYtRnNtcZ9fiOTR-_kx70Y2JB0S0R-nsddbWBS8",
}
FIELDS = {
    "norm": "listed studying noMaster removed absent expiring early ruliIdle extra beforeG long done lessons passed bought reached onTime attempts gibdd gibddLessons target targetFirst lessonsN gibddLessonsN drivenLessons drivenGibddLessons drivenReached drivenReachedN ruliCount ruliDays ruliPace",
    "time": "n days rn rd waiting waitingEligible waitingOverdue waitingUnverified driveN drive trainingN training rDriveN rDrive",
    "cancel": "revenue paid share",
    "check": "n entry exit entryTotal exitTotal target",
}
MONTHS = "январь февраль март апрель май июнь июль август сентябрь октябрь ноябрь декабрь".split()
TODAY = datetime.now(timezone(timedelta(hours=6))).date()
DAY = timedelta(days=1)


def last(m):
    first = date.fromisoformat(m + "-01")
    return first.replace(day=calendar.monthrange(first.year, first.month)[1])


def number(x):
    if x is None or x in ("", "нет данных", "нет назначенных", "нет РУЛИ", "—"):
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


def check_values(row, values):
    n = values["n"]
    if not isinstance(n, int) or n < 0:
        raise ValueError("Проверить количество учеников в расчёте чека")
    if any(row.get(k) != values.get(k) for k in ("n", "entry", "exit")):
        row.pop("entryTotal", None)
        row.pop("exitTotal", None)
    if n == 0:
        values.update(entry=None, exit=None, entryTotal=0, exitTotal=0)
    for metric in ("entry", "exit"):
        total = values.get(metric + "Total")
        if n and (values.get(metric) is None or values[metric] < 0):
            raise ValueError("Проверить средний чек")
        if n and total is not None and (total < 0 or abs(total / n - values[metric]) > 0.50001):
            raise ValueError("Средний чек расходится с суммой по ученикам")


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
    values = {key: number(value) for key, value in values.items()}
    if report == "check":
        check_values(row, values)
    if report == "norm" and set(values) & {"drivenReachedN", "gibddLessonsN", "drivenReached", "target"}:
        if "drivenReachedN" not in values and any(k in values and values[k] != row.get(k) for k in ("gibddLessonsN","drivenReached","target")):
            row.pop("drivenReachedN", None)
        validate_driven_count({**row, **values})
    row.update(values)
    row["end"] = str(end)
    if start:
        row["start"] = str(start)
    row.update(extra)
    if not start and report in d.get("partial", {}):
        del d["partial"][report]
        if not d["partial"]:
            del d["partial"]
    if set(d["finals"]) == set(IDS):
        for issue in d["weeks"].values():
            retain_waiting(d["finals"]["time"], issue.get("time", {}), last(k))
        d["weeks"] = {}


def getrows(key, sheet, area, spreadsheet_id=None):
    rng = urllib.parse.quote("'" + sheet + "'" + ("!" + area if area else ""), safe="")
    url = f"https://sheets.googleapis.com/v4/spreadsheets/{spreadsheet_id or IDS[key]}/values/{rng}"
    req = urllib.request.Request(url, headers={"Authorization": "Bearer " + os.environ["SHEETS_ACCESS_TOKEN"]})
    with urllib.request.urlopen(req, timeout=30) as resp:
        return json.load(resp).get("values", [])


def read_norm(db, rows, city="Омск"):
    if not rows or rows[0][:3] != ["Дата отчёта", "Город", "В списке на неделю"]:
        raise ValueError("Изменились столбцы «Динамики»")
    expected = ["Нет мастера", "Мастер снят", "Пропал", "Тариф", "Не сдал", "Перед ГИБДД", "Давно", "На 1-й", "Сдали", "Из не", "Дошли", "РУЛИ"]
    if any(not str(a).startswith(b) for a,b in zip(rows[0][3:], expected)) or len(rows[0]) < 15:
        raise ValueError("Проверить состав показателей нормы")
    for r in rows[1:]:
        if len(r) < 3 or r[1] != city:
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
        # Weekly director signals are a snapshot. The exam figures use four
        # weeks, ending a week earlier to allow seven days for follow-up sales.
        exam_end = end if rel == date(2026, 10, 26) else end - 7*DAY
        put(db, "norm", end, vals, end-6*DAY, issued=str(rel),
            examStart=str(exam_end-27*DAY), examEnd=str(exam_end))


def norm_summary(db, rows, standards=None, city_name="Омск"):
    asof = re.search(r"на (\d\d\.\d\d\.\d{4})", rows[1][0])
    if not asof:
        raise ValueError("В сводке нет даты")
    rel = iso(asof[1])
    end = rel - DAY
    week = db.get(str(end)[:7], {}).get("weeks", {}).get(str(end), {})
    if "norm" not in week:
        return
    norm = week["norm"]
    if standards is not None:
        title, city = standards[0], next((r for r in standards[1:] if r and r[0] == city_name), [])
        if (title[:3] != ["Нормы, занятий", "К первой попытке внутреннего экзамена", "Итоговая (к ГИБДД)"]
                or len(city) < 3):
            raise ValueError("Проверить городские нормы на листе «Как читать»")
        norm["targetFirst"] = number(city[1])
    header = None
    for r in rows:
        if r and r[0].startswith("Как идёт норма"):
            dates = re.search(r"(\d\d\.\d\d)\s*[–—-]\s*(\d\d\.\d\d)", r[0])
            if not dates or (dates[1], dates[2]) != tuple(
                    date.fromisoformat(norm[k]).strftime("%d.%m") for k in ("examStart", "examEnd")):
                raise ValueError("Период экзаменов расходится с «Динамикой»")
        if r and r[0] == "Город":
            header = r
        elif header and r and r[0] == city_name:
            if header[1:3] == ["Учатся", "В списке на неделю"]:
                if number(r[2]) != norm["listed"]:
                    raise ValueError("Сводка и динамика относятся к разным выпускам")
                for i,key in [(1,"studying"),(7,"early"),(8,"ruliIdle"),(11,"done")]:
                    norm[key] = number(r[i])
            elif header[1].startswith("Первых попыток") and len(r) >= 9:
                for i,key in [(1,"attempts"),(5,"gibdd"),(6,"gibddLessons"),(7,"target")]:
                    norm[key] = number(r[i])
                if standards is not None and norm["target"] != number(city[2]):
                    raise ValueError("Итоговая норма в «Сводке» и «Как читать» различается")
            elif header[1].startswith("Учеников РУЛИ") and len(r) >= 5:
                for i,key in [(1,"ruliCount"),(3,"ruliDays"),(4,"ruliPace")]:
                    norm[key] = number(r[i])
    cutoff = re.search(r"(?:получены из АШК|выгрузка от) (\d\d\.\d\d\.\d{4})", rows[1][0])
    if cutoff:
        norm["asOf"] = str(iso(cutoff[1]))


WAITING_COUNTS = ("waitingEligible", "waitingOverdue", "waitingUnverified")


def retain_waiting(row, snapshot, end):
    as_of = snapshot.get("waitingAsOf")
    if as_of and row.get("waitingAsOf", "") <= as_of <= str(end):
        row.update({name: snapshot[name] for name in (*WAITING_COUNTS, "waitingAsOf")})


def waiting_release(db, r):
    vals = r["values"]
    start, end = date.fromisoformat(r["start"]), date.fromisoformat(r["end"])
    as_of = date.fromisoformat(vals["waitingAsOf"])
    if end > TODAY or as_of > TODAY or start > end or (end - start).days > 6 or as_of < start:
        raise ValueError("Проверить даты выборки ожидающих мастера")
    counts = {name: number(vals[name]) for name in WAITING_COUNTS}
    if any(not isinstance(n, int) or n < 0 for n in counts.values()) or counts["waitingOverdue"] > counts["waitingEligible"]:
        raise ValueError("Проверить число ожидающих мастера")
    m = str(end)[:7]
    archive = db.setdefault(m, {"finals": {}, "weeks": {}})
    previous = archive["weeks"].get(str(end), {}).get("time", {}).get("waitingAsOf", "")
    if len(archive["finals"]) != len(IDS) and previous <= str(as_of):
        put(db, "time", end, counts, start, waitingAsOf=str(as_of))
    if "time" in archive["finals"]:
        retain_waiting(archive["finals"]["time"], {**counts, "waitingAsOf": str(as_of)}, last(m))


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


def finance_period(db, report, end, values, fields):
    month_key = str(end)[:7]
    data = db.get(month_key, {})
    cutoff = iso(fields["данные по"]) if fields.get("данные по") else None
    status = str(fields.get("статус периода", "")).strip().lower()
    if cutoff and (cutoff > TODAY or cutoff.replace(day=1) != end.replace(day=1)):
        raise ValueError("Проверить дату среза отчёта")
    previous = data.get("partial", {}).get(report)
    closed = status in ("итог месяца", "закрыт")
    if closed and cutoff and cutoff != end:
        raise ValueError("Дата итога не соответствует концу месяца")
    if closed and end < TODAY:
        put(db, report, end, values)
        return
    if not cutoff and end < TODAY:
        if status and not closed:
            return
        known = report in data.get("finals", {})
        # A check row is normally filled after close. A previously observed
        # partial with unchanged figures needs explicit confirmation of closing.
        completed_check = report == "check" and (
            not previous or any(previous.get(k) != v for k, v in values.items()))
        if known or completed_check:
            put(db, report, end, values)
        return
    if month_key > str(TODAY)[:7] or report in data.get("finals", {}):
        return
    # A dated cumulative issue and a weekly check for the same Sunday can
    # coexist. Never replace a real week with cumulative figures.
    if not cutoff and previous and all(previous.get(k) == v for k, v in values.items()):
        return
    through = cutoff or TODAY
    if previous and through.isoformat() < previous["end"]:
        return
    if report == "check":
        check_values({}, values)
    data = db.setdefault(month_key, {"weeks": {}, "finals": {}})
    data.setdefault("partial", {})[report] = dict(
        values, start=str(end.replace(day=1)), end=str(through), basis="mtd", observed=not bool(cutoff))
    if report == "cancel" and cutoff and (through.weekday() == 6 or through == end):
        start = max(end.replace(day=1), through - through.weekday()*DAY)
        put(db, report, through, values, start, basis="mtd")


def read_finance(db, cancel, check, city="Омск"):
    if city not in check[0][0]:
        raise ValueError("Город на листе среднего чека не совпал")
    if cancel[1][0:2] != ["Месяц","Город"] or not cancel[1][2].startswith("Выручка") or not cancel[1][3].startswith("Расторжения"):
        raise ValueError("Изменились заголовки расторжений")
    headers = [str(x).strip().lower() for x in cancel[1]]
    for r in cancel[2:]:
        if len(r) < 5 or r[1] != city or not month(r[0]):
            continue
        end = last(month(r[0]))
        rev, paid, share = map(number,r[2:5])
        if None in [rev,paid,share] or rev <= 0:
            continue
        if paid < 0 or abs(100*paid/rev-share) > .016:
            raise ValueError("Доля расторжений расходится с суммами")
        values = dict(revenue=rev,paid=paid,share=share)
        finance_period(db, "cancel", end, values, dict(zip(headers, r)))
    hi = next(i for i,r in enumerate(check) if r[:2] == ["Период","Учеников в расчёте"])
    if not check[hi][2].startswith("Чек на входе") or not check[hi][3].startswith("Чек на выходе"):
        raise ValueError("Изменились заголовки среднего чека")
    headers = [str(x).strip().lower() for x in check[hi]]
    for r in check[hi+1:]:
        if not r or not month(r[0]) or len(r) < 2:
            continue
        end = last(month(r[0]))
        vals = dict(zip(("n", "entry", "exit"), map(number, r[1:4])))
        if vals.get("n") == 0 or all(vals.get(k) is not None for k in ("n", "entry", "exit")):
            finance_period(db, "check", end, vals, dict(zip(headers, r)))


def validate_driven_count(row):
    if "drivenReachedN" not in row:
        return
    n, total = row["drivenReachedN"], row.get("gibddLessonsN")
    if type(n) is not int or type(total) is not int or not 0 <= n <= total:
        raise ValueError("Проверить числитель и знаменатель выкатанной нормы")
    if total and row.get("drivenReached") is not None and abs(100*n/total-row["drivenReached"]) > 0.500001:
        raise ValueError("Доля выкатавших норму расходится с числом учеников")


def release_durations(db, end, values):
    m = str(end)[:7]
    if end != last(m) or end >= TODAY:
        raise ValueError("Сроки вождения и обучения требуют завершённого календарного месяца")
    metrics = ("drive", "training", "rDrive")
    if set(values) != {key+suffix for key in metrics for suffix in ("N","Days")}:
        raise ValueError("Для каждого срока нужны число учеников и сумма дней")
    result = {"end": str(end)}
    for key in metrics:
        n, days = number(values[key+"N"]), number(values[key+"Days"])
        if type(n) is not int or type(days) is not int or n < 0 or days < 0 or (n == 0 and days):
            raise ValueError("Некорректное число учеников или сумма дней")
        result[key+"N"], result[key+"Days"] = n, days
        result[key] = float((Decimal(days)/n).quantize(Decimal("0.1"), rounding=ROUND_HALF_UP)) if n else None
    if result["trainingN"] > result["driveN"]:
        raise ValueError("Для срока обучения нужна дата запуска группы в выборке срока вождения")
    db.setdefault(m, {"weeks": {}, "finals": {}})["drivingDurations"] = result


def release_norm_exams(db, end, values):
    month_key = str(end)[:7]
    if end != last(month_key) or end >= TODAY:
        raise ValueError("Нужен завершённый календарный месяц экзаменов")
    counts = {"attempts", "lessonsN", "gibdd", "gibddLessonsN"}
    thresholds = {"targetFirst", "target"}
    means = {"lessons", "drivenLessons", "gibddLessons", "drivenGibddLessons"}
    shares = {"passed", "reached", "drivenReached", "bought"}
    if not values or set(values) - (counts | thresholds | means | shares | {"drivenReachedN"}):
        raise ValueError("Неизвестный показатель экзаменов")
    fields = {k: number(v) for k,v in values.items()}
    if any(v is not None and (v < 0 or (k in shares and v > 100)) for k,v in fields.items()):
        raise ValueError("Проверить значения экзаменационных показателей")
    if fields.get("bought") is not None and TODAY <= end + 7*DAY:
        raise ValueError("Окно покупки допа после последней даты месяца ещё открыто")
    previous = db.get(month_key, {}).get("examMonth", {})
    if set(fields) == {"bought"} and previous:
        if fields["bought"] is not None:
            previous["bought"] = fields["bought"]
        return
    if (any(not isinstance(fields.get(k), int) for k in counts)
            or any(not fields.get(k) for k in thresholds)
            or fields["lessonsN"] > fields["attempts"] or fields["gibddLessonsN"] > fields["gibdd"]):
        raise ValueError("Проверить числа учеников и городские нормы")
    if "drivenReachedN" not in fields and "drivenReachedN" in previous and all(
            previous.get(k) == fields.get(k) for k in ("gibddLessonsN", "target", "drivenReached")):
        fields["drivenReachedN"] = previous["drivenReachedN"]
    validate_driven_count(fields)
    for denominator, metrics in (("attempts", ("passed",)), ("lessonsN", ("drivenLessons",)),
                                 ("gibddLessonsN", ("drivenGibddLessons", "drivenReached"))):
        if any((fields.get(k) is None) != (fields[denominator] == 0) for k in metrics):
            raise ValueError("Показатель и число учеников в расчёте расходятся")
    if fields.get("bought") is None and all(previous.get(k)==fields.get(k) for k in counts | means | shares-{"bought"}):
        if previous.get("bought") is not None:
            fields["bought"] = previous["bought"]
    fields.update(examStart=month_key+"-01", examEnd=str(end))
    db.setdefault(month_key, {"weeks": {}, "finals": {}})["examMonth"] = fields


EXAM_TYPES = {"internalTheory", "internalPractice", "stateTheory", "statePractice"}
EXAM_CATEGORIES = {"B", "A", "CDE"}


def read_first_attempts(db, rows, city_key="omsk"):
    """Import one city-level result per exam and category, keeping the archived percentage."""
    if isinstance(rows, dict):
        categories = CITY_CATEGORIES.get(city_key, {"B","A"})
        if (rows.get("status") != "verified" or rows.get("city") != CITIES[city_key]
                or rows.get("readBack") is not True or len(rows.get("counts", [])) != 4*len(categories)):
            raise ValueError("Нужен проверенный месячный результат города по всем его экзаменам и категориям")
        month_key = rows["month"]
        end = last(month_key)
        if end >= TODAY:
            raise ValueError("Для незакрытого месяца нужна явная дата среза")
        exam_keys = {"внутренняя теория":"internalTheory", "внутренняя практика":"internalPractice",
                     "теория гибдд":"stateTheory", "практика гибдд":"statePractice"}
        def standard_row(item):
            category = item["category"].upper().replace("КАТЕГОРИИ", "").replace("КАТЕГОРИЯ", "")
            category = category.translate(str.maketrans("АВСДЕ", "ABCDE")).replace(" ", "").replace("/", "")
            kind = item["exam"].strip()
            return dict(month=month_key, asOf=str(end), category=category, exam=exam_keys.get(kind.lower(),kind),
                        passed=item["passed"], total=item["total"])
        rows = [standard_row(item) for item in rows["counts"]]
    seen = set()
    for row in rows:
        category, exam, month_key = row["category"], row["exam"], row["month"]
        if category not in CITY_CATEGORIES.get(city_key, {"B","A"}) or exam not in EXAM_TYPES:
            raise ValueError("Неизвестный вид экзамена или категория")
        cutoff = date.fromisoformat(row["asOf"])
        if cutoff > TODAY or cutoff.isoformat()[:7] != month_key:
            raise ValueError("Дата среза должна относиться к месяцу экзамена")
        key = (month_key, category, exam)
        if key in seen:
            raise ValueError("Две строки одного экзамена в одном выпуске")
        seen.add(key)
        archive = db.setdefault(month_key, {"weeks": {}, "finals": {}})
        entry = archive.setdefault("firstAttempts", {}).setdefault(category, {}).setdefault(exam, {})
        if "reportedPercent" in row:
            rate = number(row["reportedPercent"])
            if rate is None or not 0 <= rate <= 100:
                raise ValueError("Архивный процент должен быть от 0 до 100")
            entry["reportedPercent"] = rate
        if "passed" in row or "total" in row:
            passed, total = number(row["passed"]), number(row["total"])
            if type(passed) is not int or type(total) is not int or not 0 <= passed <= total:
                raise ValueError("Проверить числитель и знаменатель сдачи")
            if entry.get("asOf", "") <= str(cutoff):
                entry.update(asOf=str(cutoff), passed=passed, total=total)
        elif "reportedPercent" not in row:
            raise ValueError("У экзамена отсутствуют и числа, и архивный процент")


def release(db, rows, city_key="omsk"):
    # Explicit, aggregate-only releases cover sources without dated weekly rows
    # and calendar-month figures that cannot be derived from rolling averages.
    for r in rows:
        key = r["report"]
        vals = r["values"]
        if key == "firstAttempts":
            end = r["end"]
            if r.get("start"):
                raise ValueError("Первая попытка относится к календарному месяцу")
            by_exam = {}
            for field, value in vals.items():
                cat, exam, metric = field.split(".")
                if metric not in ("passed", "total"):
                    raise ValueError("Для первой попытки нужны только passed и total")
                item = by_exam.setdefault((cat, exam), dict(category=cat, exam=exam, month=end[:7], asOf=end))
                item[metric] = value
            read_first_attempts(db, by_exam.values(), city_key)
            continue
        if key == "drivingDurations":
            if r.get("start"):
                raise ValueError("Сроки вождения и обучения передаются за календарный месяц")
            release_durations(db, date.fromisoformat(r["end"]), vals)
            continue
        if key == "normExams":
            if r.get("start"):
                raise ValueError("Для календарного месяца поле «С» оставляют пустым")
            release_norm_exams(db, date.fromisoformat(r["end"]), vals)
            continue
        if key == "time" and (set(WAITING_COUNTS) | {"waitingAsOf"}) & vals.keys():
            if set(vals) != set(WAITING_COUNTS) | {"waitingAsOf"}:
                raise ValueError("Срез ожидания мастера должен содержать дату и три числа")
            waiting_release(db, r)
            continue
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


def exam_grid_rows(grid, year, city):
    """Read the city summary cells only. Exact counts live in the cell notes."""
    data = [row.get("values", []) for row in grid]
    def label(i, j):
        return data[i][j].get("formattedValue", "") if j < len(data[i]) else ""
    if not re.fullmatch(re.escape(city) + r"\s*/\s*" + str(year),label(0,0).strip()) or [label(2,j).lower() for j in range(1,13)] != MONTHS:
        raise ValueError("Изменились город, год или заголовки месяцев в таблице экзаменов")
    cutoff = re.search(r"по (\d{2}\.\d{2})(?:\.(\d{4}))? включительно", label(1,1))
    through = iso(cutoff[1] + "." + (cutoff[2] or str(year))) if cutoff else None
    names = {"Внутренняя теория":"internalTheory", "Внутренняя практика":"internalPractice",
             "Теория ГИБДД":"stateTheory", "Практика ГИБДД":"statePractice"}
    categories = {"Категория B":"B", "Категория A":"A", "Категории C / D / E":"CDE"}
    category = None
    for i in range(3, len(data)):
        title = label(i, 0)
        if title in categories:
            category = categories[title]
            continue
        if not title:
            continue
        if not category or title not in names:
            raise ValueError("Неизвестный блок в таблице экзаменов: " + title)
        for j in range(1, 13):
            display = label(i, j)
            if display in ("", "—"):
                continue
            month_key = f"{year}-{j:02}"
            end = last(month_key)
            if through and through < end:
                if through.month != j:
                    raise ValueError("Показатель экзамена позже даты среза")
                end = through
            if end > TODAY:
                raise ValueError("У текущего месяца в таблице экзаменов отсутствует дата среза")
            note = data[i][j].get("note", "")
            entry = dict(month=month_key, asOf=str(end), category=category, exam=names[title])
            counts = re.search(r"Сдали\s+(\d+)\s+из\s+(\d+)", note)
            if counts:
                passed, total = map(int, counts.groups())
                if not total or abs(100*passed/total - number(display)) > 0.50001:
                    raise ValueError("Процент в таблице экзаменов расходится с числом учеников")
                entry.update(passed=passed, total=total)
                previous = re.search(r"прежней сводке\s*[—–-]\s*([\d.,]+)%", note)
                if previous:
                    entry["reportedPercent"] = number(previous[1])
            else:
                entry["reportedPercent"] = number(display)
            yield entry


def read_live_exams(db, city_key):
    city = CITIES[city_key]
    base = "https://sheets.googleapis.com/v4/spreadsheets/1BK59tgNecFtjFObu3sJDV_1MBj_pHjM3SvEwUuMqZ9s"
    def fetch(params):
        req = urllib.request.Request(base + "?" + urllib.parse.urlencode(params),
                                     headers={"Authorization":"Bearer " + os.environ["SHEETS_ACCESS_TOKEN"]})
        with urllib.request.urlopen(req, timeout=30) as resp:
            return json.load(resp)
    sheets = fetch({"fields":"sheets(properties(title))"})["sheets"]
    for sheet in sheets:
        title = sheet["properties"]["title"]
        match = re.fullmatch(re.escape(city) + r" — экзамены (\d{4})", title)
        if match:
            result = fetch({"ranges":f"'{title}'!A:M", "includeGridData":"true",
                            "fields":"sheets(data(rowData(values(formattedValue,note))))"})
            grid = result["sheets"][0]["data"][0]["rowData"]
            read_first_attempts(db, exam_grid_rows(grid,int(match[1]),city), city_key)


def queue_ranges(db, rows):
    """Use only dated, complete rosters. Publish coordinates and counts, never names."""
    by_month = {}
    for i, row in enumerate(rows):
        title = row[0] if row else ""
        if not title.startswith("Готовы к вождению и ждут назначения мастера · "):
            continue
        match = re.fullmatch(r".+ · (\d{2}\.\d{2}\.\d{4}) · (\d+) чел\.", title)
        if not match or rows[i+1:i+2] != [["ФИО ученика","Срок назначения прошёл"]]:
            raise ValueError("Проверить заголовок поимённой очереди")
        day, n = str(iso(match[1])), int(match[2])
        people = rows[i+2:i+2+n]
        if len(people) != n or any(len(r) != 2 or not r[0].strip() or r[1] not in ("Да","Нет") for r in people):
            raise ValueError("Поимённая очередь неполна")
        month_lists = by_month.setdefault(day[:7], {})
        if day in month_lists:
            raise ValueError("Две очереди на одну дату")
        month_lists[day] = dict(range=f"K{i+24}:L{i+25+n}", total=n, overdue=sum(r[1]=="Да" for r in people))
    for month_key, bucket in db.items():
        if month_key in by_month:
            for record in [bucket.get("finals",{}), *bucket.get("weeks",{}).values()]:
                queue = record.get("time",{})
                roster = by_month[month_key].get(queue.get("waitingAsOf"))
                if roster and (roster["total"],roster["overdue"]) != (queue["waitingEligible"],queue["waitingOverdue"]):
                    raise ValueError("Поимённая очередь в таблице расходится с цифрой в дашборде")
            bucket["queueLists"] = by_month[month_key]
        else:
            bucket.pop("queueLists", None)


def report_content(data, key):
    if key == "exams":
        return data.get("firstAttempts") or {}
    items = {date_key:w[key] for date_key,w in data.get("weeks",{}).items() if key in w}
    for group in ("finals","partial"):
        if key in data.get(group,{}):
            items[group] = data[group][key]
    for field in {"time":("drivingDurations","queueLists"),"norm":("examMonth",)}.get(key,()):
        if field in data:
            items[field] = data[field]
    return items


def stamp_changes(db, previous, day):
    for month_key, bucket in db.items():
        for key in (*IDS, "exams"):
            current = report_content(bucket,key)
            if current and current != report_content(previous.get(month_key,{}),key):
                bucket.setdefault("updatedOn",{})[key] = str(day)


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--release", type=Path)
    parser.add_argument("--first-attempts", type=Path, help="Сводные результаты первых попыток Омска в JSON")
    parser.add_argument("--live", action="store_true")
    parser.add_argument("--city", choices=CITIES, default="omsk")
    args = parser.parse_args()
    city = CITIES[args.city]
    out = archive_path(args.city)
    db = json.loads(out.read_text("utf-8")) if out.exists() else {}
    previous = copy.deepcopy(db)
    if args.first_attempts:
        read_first_attempts(db, json.loads(args.first_attempts.read_text("utf-8-sig")), args.city)
    if args.release:
        release(db,json.loads(args.release.read_text("utf-8-sig")), args.city)
    if args.live:
        read_live_exams(db,args.city)
        read_norm(db, getrows("norm","Динамика","A4:O6000"), city)
        norm_summary(db,getrows("norm","Сводка","A1:M29"),
                     getrows("norm","Как читать","A15:C20"), city)
        time_rows = getrows("time",city,"A1:ZZ22")
        if not time_rows or not time_rows[0][0].startswith(city + " —"):
            raise ValueError("Город в таблице сроков не совпал")
        read_time(db,time_rows)
        read_finance(db,getrows("cancel","По месяцам",None),getrows("check",city,None), city)
        # Optional release sheet contains only approved aggregate rows with explicit
        # dates. The four source reports are authoritative for their standard views.
        if args.city == "omsk" and os.environ.get("OMSK_RELEASE_SHEET"):
            rows = getrows("norm","Выпуски","A1:E10000",os.environ["OMSK_RELEASE_SHEET"])
            if not rows or rows[0] != ["Отчёт","С","По","Показатель","Значение"]:
                raise ValueError("Неизвестный формат листа выпусков")
            batch = {}
            for key, start, end, field, value in rows[1:]:
                rec = batch.setdefault((key,start,end),dict(report=key,start=start,end=end,values={}))
                rec["values"][field] = value
            release(db,batch.values())
        if args.city == "tyumen":
            queue_ranges(db,getrows("time",city,"K24:L"))
    if not (args.live or args.release or args.first_attempts):
        parser.error("Нужен --live, --release или --first-attempts")
    stamp_changes(db,previous,TODAY)
    payload = json.dumps(db,ensure_ascii=False,indent=2,sort_keys=True,allow_nan=False)+"\n"
    if not out.exists() or out.read_text("utf-8") != payload:
        out.parent.mkdir(parents=True, exist_ok=True)
        tmp = out.with_suffix(".tmp")
        tmp.write_text(payload,encoding="utf-8")
        tmp.replace(out)


if __name__ == "__main__":
    main()
