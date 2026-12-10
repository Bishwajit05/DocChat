# Generates sales-report.html (then printed to sales-report.pdf with headless Chrome).
# A table whose numeric columns look alike: four quarters of dollar sales, most recent quarter first,
# as many financial reports lay them out. Without the header row, nothing in a row says which number
# belongs to which quarter.
REGIONS = ["North", "South", "East", "West", "Central"]

def sales(store: int, q: int) -> int:
    return 10_000 + ((store * 7919 + q * 104_729) % 40_000) // 100 * 100

rows = []
for store in range(1001, 1091):
    q = {n: sales(store, n) for n in (1, 2, 3, 4)}
    rows.append((store, REGIONS[store % 5], q[4], q[3], q[2], q[1], sum(q.values())))

money = lambda v: f"${v:,}"
html = ["<html><body style='font-family:Helvetica'>",
        "<h1>Northwind Retail: Store Sales Report FY2025</h1>",
        "<h2>1. Summary</h2>",
        "<p>This report lists net sales for each of our 90 stores for fiscal year 2025, by quarter, in US dollars. "
        "Store openings and closures during the year are not included. Questions about these figures go to the "
        "Finance Analytics team.</p>",
        "<h2>2. Sales by store</h2>",
        "<table border='1' cellpadding='3'><tr><th>Store</th><th>Region</th><th>Q4 2025</th><th>Q3 2025</th>"
        "<th>Q2 2025</th><th>Q1 2025</th><th>Full year</th></tr>"]
for r in rows:
    html.append("<tr>" + "".join(f"<td>{c}</td>" for c in (f"Store {r[0]}", r[1], *map(money, r[2:]))) + "</tr>")
html += ["</table>", "<h2>3. Notes</h2>",
         "<p>Figures are unaudited. Full-year totals are the sum of the four quarters.</p>", "</body></html>"]
open("sales-report.html", "w").write("\n".join(html))

if __name__ == "__main__":
    for s in (1012, 1031, 1047, 1058, 1066, 1074, 1083, 1089):
        r = rows[s - 1001]
        print(f"Store {s}: Q4 {money(r[2])} Q3 {money(r[3])} Q2 {money(r[4])} Q1 {money(r[5])} FY {money(r[6])} {r[1]}")
