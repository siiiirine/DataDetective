"""Rebuilds public/gallery from the data inside the scikit-learn and statsmodels packages, plus generated practice data.

Run after "npm run setup:python":  python scripts/build_gallery.py
Only the standard library is needed. The output is the same every time.
Permissions are recorded for each dataset in src/content/gallery.ts.
"""

import csv
import datetime
import io
import math
import random
import zipfile
from pathlib import Path

root = Path(__file__).resolve().parent.parent
out = root / "public" / "gallery"
wheels = root / "public" / "pyodide"


def packaged(wheel, path, delimiter=",", quotechar='"'):
    with zipfile.ZipFile(next(wheels.glob(wheel))) as archive:
        name = next(n for n in archive.namelist() if n.endswith(path))
        return list(csv.reader(io.StringIO(archive.read(name).decode()), delimiter=delimiter, quotechar=quotechar))


def write(name, header, rows):
    with open(out / f"{name}.csv", "w", encoding="utf-8", newline="") as file:
        writer = csv.writer(file, lineterminator="\n")
        writer.writerow(header)
        writer.writerows(rows)
    print(name, len(rows))


def records(rows):
    return [dict(zip(rows[0], row)) for row in rows[1:]]


# --- Real data -------------------------------------------------------------

_, *rows = packaged("scikit_learn*.whl", "datasets/data/iris.csv")
write("iris", ["sepal length", "sepal width", "petal length", "petal width", "species"],
      [[*r[:4], ["setosa", "versicolor", "virginica"][int(r[4])]] for r in rows])

health = records(packaged("statsmodels*.whl", "randhie.csv"))
write("doctor-visits", ["doctor visits", "coinsurance percent", "deductible plan", "physical limitation", "chronic diseases", "self-rated health"],
      [[r["mdvis"], round(math.exp(float(r["lncoins"])) - 1), "yes" if r["idp"] == "1" else "no",
        round(float(r["physlm"]), 3), round(float(r["disea"]), 2),
        "good" if r["hlthg"] == "1" else "fair" if r["hlthf"] == "1" else "poor" if r["hlthp"] == "1" else "excellent"] for r in health])

write("co2", ["date", "co2 ppm"],
      [[f"{r['date'][:4]}-{r['date'][4:6]}-{r['date'][6:]}", r["co2"]] for r in records(packaged("statsmodels*.whl", "co2.csv"))])

write("nile", ["year", "flow"], [[f"{r['year']}-01-01", r["volume"]] for r in records(packaged("statsmodels*.whl", "nile.csv"))])

parties = ["strong Democrat", "weak Democrat", "leans Democrat", "independent", "leans Republican", "weak Republican", "strong Republican"]
schooling = ["1 grade school", "2 some high school", "3 high school", "4 some college", "5 college degree", "6 master's degree", "7 doctorate"]
write("voters-1996", ["town population", "tv news days", "party", "age", "education", "income bracket", "vote"],
      [[int(float(r["popul"])) * 1000, r["TVnews"], parties[int(float(r["PID"]))], r["age"], schooling[int(float(r["educ"])) - 1], r["income"],
        ["Clinton", "Dole"][int(float(r["vote"]))]] for r in records(packaged("statsmodels*.whl", "anes96.csv", "\t", "'"))])

write("us-states-2009", ["state", "violent crime", "murder", "high school", "poverty", "single parent", "white", "urban"],
      [[r["state"], r["violent"], r["murder"], r["hs_grad"], r["poverty"], r["single"], r["white"], r["urban"]]
       for r in records(packaged("statsmodels*.whl", "statecrime.csv"))])

modes = ["air", "train", "bus", "car"]
chosen = [r for r in records(packaged("statsmodels*.whl", "modechoice.csv", ";")) if r["choice"] == "1"]
write("travel-choice", ["mode", "waiting time", "cost", "travel time", "household income", "group size"],
      [[modes[int(float(r["mode"])) - 1], r["ttme"], r["invc"], r["invt"], r["hinc"], r["psize"]] for r in chosen])

write("us-economy", ["quarter", "gdp", "consumption", "investment", "consumer prices", "interest rate", "unemployment", "inflation"],
      [[f"{int(float(r['year']))}-{3 * int(float(r['quarter'])) - 2:02d}-01", r["realgdp"], r["realcons"], r["realinv"], r["cpi"], r["tbilrate"], r["unemp"], r["infl"]]
       for r in records(packaged("statsmodels*.whl", "macrodata.csv"))])

# --- Generated practice data: invented, with known answers -----------------

rng = random.Random(2026)
day = lambda start, n: (datetime.date.fromisoformat(start) + datetime.timedelta(days=n)).isoformat()

# Untidy orders: mixed spellings, repeated rows, impossible quantities, text in a number column, gaps.
products = {"Desk lamp": 34.0, "Notebook": 6.5, "Backpack": 58.0, "Water bottle": 18.0}
spellings = {"Paris": ["Paris", "Paris", "Paris", "paris", "PARIS "], "Lyon": ["Lyon", "Lyon", "Lyon", "lyon"], "Lille": ["Lille", "Lille", "lille "], "Nantes": ["Nantes"]}
orders = []
for i in range(600):
    product = rng.choice(list(products))
    city = rng.choices(list(spellings), [5, 3, 2, 2])[0]
    quantity = rng.choices([1, 2, 3, 4], [6, 3, 1, 1])[0]
    price = round(products[product] * rng.uniform(0.95, 1.05), 2)
    delivery = max(1, round(rng.gauss(3 if city == "Paris" else 5, 1)))
    orders.append([f"O{10000 + i}", day("2025-01-01", rng.randrange(365)), product, rng.choice(spellings[city]), quantity, price,
                   delivery if rng.random() > 0.08 else "", rng.choices([5, 4, 3, 2, 1], [5, 4, 2, 1, 1] if delivery < 5 else [2, 3, 3, 2, 2])[0]])
for i in rng.sample(range(600), 6):
    orders[i][4] = -orders[i][4]
for i in rng.sample(range(600), 9):
    orders[i][5] = "to confirm"
for i in rng.sample(range(600), 4):
    orders[i][5] = 9999
orders += [list(orders[i]) for i in rng.sample(range(600), 15)]
write("shop-orders", ["order", "date", "product", "city", "quantity", "price", "delivery days", "rating"], orders)

# Tutoring helps at every level, but weaker students take it more, so the overall average misleads.
students = []
for i in range(900):
    prior = rng.choices(["low", "middle", "high"], [1, 1, 1])[0]
    tutoring = rng.random() < {"low": 0.75, "middle": 0.4, "high": 0.1}[prior]
    base = {"low": 48, "middle": 62, "high": 76}[prior]
    students.append([prior, "yes" if tutoring else "no", round(max(0, rng.gauss(5, 2)), 1), round(min(100, max(0, base + 5 * tutoring + rng.gauss(0, 7))), 1)])
write("tutoring", ["prior level", "tutoring", "sleepless nights", "exam score"], students)

# Two years of daily use: weekly and yearly seasons, a lasting drop on 2025-03-01, five faulty readings, a missing week.
usage = []
faults = {120: 71.0, 260: 66.5, 401: 0.3, 555: 69.2, 640: 0.2}
for i in range(730):
    date = datetime.date(2024, 1, 1) + datetime.timedelta(days=i)
    if 300 <= i < 307:
        continue
    cold = math.cos(2 * math.pi * (i - 15) / 365.25)
    value = 24 + 9 * cold + (4 if date.weekday() >= 5 else 0) - (6 if date >= datetime.date(2025, 3, 1) else 0) + rng.gauss(0, 1.6)
    usage.append([date.isoformat(), faults.get(i, round(value, 1)), round(12 - 9 * cold + rng.gauss(0, 2.5), 1)])
write("electricity", ["date", "kwh", "outdoor temperature"], usage)

# Finish time depends on training, age (as a curve) and heat; shirt number is unrelated.
runners = []
for i in range(1200):
    age = min(75, max(18, round(rng.gauss(39, 11))))
    training = round(max(5, rng.gammavariate(6, 6)), 1)
    heat = rng.choice([12, 16, 20, 24, 28])
    minutes = 255 - 1.05 * min(training, 80) + 0.045 * (age - 30) ** 2 + 1.1 * (heat - 12) + rng.gauss(0, 11)
    runners.append([1000 + rng.randrange(8000), age, rng.choice(["women", "men"]), training, heat, round(minutes, 1)])
write("marathon", ["shirt number", "age", "race", "weekly km", "temperature", "finish minutes"], runners)

# Three kinds of traffic that are not labelled, and twelve odd requests that combine ordinary values unusually.
traffic = []
for i in range(988):
    kind = rng.choices(range(3), [5, 3, 2])[0]
    size, latency, cpu = [(12, 45, 8), (180, 160, 30), (30, 420, 75)][kind]
    traffic.append([round(max(1, rng.gauss(size, size * 0.18)), 1), round(max(5, rng.gauss(latency, latency * 0.12)), 1), round(min(100, max(0.5, rng.gauss(cpu, 4))), 1)])
for i in range(12):
    traffic.append([round(rng.uniform(150, 210), 1), round(rng.uniform(380, 470), 1), round(rng.uniform(3, 12), 1)])
rng.shuffle(traffic)
write("server-traffic", ["response kb", "latency ms", "cpu percent"], traffic)
