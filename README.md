# Medicine demand forecast

[![ci](https://github.com/Yafet01/drug-prescription-app/actions/workflows/ci.yml/badge.svg)](https://github.com/Yafet01/drug-prescription-app/actions/workflows/ci.yml)

A web app for a clinic pharmacy that forecasts how many packets of each medicine it will dispense over the coming months, so stock can be ordered ahead of demand. Staff keep dispensing records in the app, and those records feed the next forecast.

**Live demo:** [medicine-demand-forecast.onrender.com](https://medicine-demand-forecast.onrender.com). It runs on Render's free plan, so the first visit after a quiet spell takes about a minute to wake up.

![Forecast page: monthly packets for one medicine, recorded and forecast, with wet-season months shaded](docs/forecast.png)

## What it does

- **Forecast.** Pick a medicine and a horizon of 3 or 6 months. You get the packets for the coming month, the total to stock, how much to stock to be safe, a chart of recorded and forecast demand with the wet seasons marked, and a CSV export. Forecasts are public and show only monthly totals, never patient data.
- **Order.** Type what is on the shelf and how long delivery takes, and get how much of each medicine to order and when it would run out, with a CSV export.
- **Predict.** Pick up to five medicines, a year and a month (up to two years ahead) to get the packets for each, split by disease, as a table and a download, with charts of their records underneath. Or test a what-if for one medicine: choose a medicine, a month, a season and the recent demand, and see the packets to expect, how much the season changes that, and the same scenario across every month of the year.
- **Your data.** Anyone can forecast from their own file, from any country, without it leaving the browser. See [What files it reads](#what-files-it-reads). It tests eleven forecasting rules on each medicine and uses the one that missed least (with two years or more of records, where even that one misses by more than 12%, it averages the best five), and says how far off it was. Where a file's totals follow the number of working days in a month, it finds that out and allows for it. Forecast, Order, Predict and Explore then show the file too; only its totals (per month, and per disease if the file names one) are kept, until removed. Model and Records keep using the Ugandan sample.
- **Model.** Every forecasting method that was tried, how accurate each was on months it had not seen, and why the one in use won.
- **Records.** Signed-in staff can search, add, edit and delete dispensing records.
- **Users.** Admins add and remove staff accounts.

## How it's built

```
training/ (Python)  ──►  server/model/model.json  ──►  server/ (Go)  ──►  web/ (React + TypeScript)
pandas, scikit-learn     the chosen method as JSON     REST API, SQLite      forecast chart, what-if,
backtests every method                                 runs the method       records, sign-in
```

- **Choosing the method (Python).** `training/train.py` rolls 2,248 prescription records into packets per medicine per month, then puts seven methods through the same test:
  - simple rules: last month, a 3-month average, two months ago, a two-month cycle;
  - the two-month cycle adjusted for season;
  - a random forest and gradient boosting, given month, season, recent demand and the medicine.

  At each of 10 cutoff months, a method sees only earlier months and forecasts the next six, feeding its own forecasts back in, just as the app does. The method with the lowest error ships, exported as JSON. If methods tie within 1%, the one that uses season wins.
- **Serving (Go).** The server runs the exported method itself, so no Python runs in production and the image is a single static binary. It can run either a rule or a tree ensemble (it walks the trees). A test checks that Go and Python give the same numbers on 40 cases. Forecasts stop at six months, the furthest the testing covered.
- **Data.** SQLite through a pure-Go driver, seeded from `data/prescriptions.csv` on first start. Forecasts read from the same table that staff edit, so new records change the next forecast. A medicine added after training is forecast too once its records span three months, because the shipped method is a rule that only reads past demand; if a tree model ever ships, new medicines need `train.py` run again.
- **Auth.** Passwords are hashed with bcrypt. Sessions are random tokens kept server-side, sent as `HttpOnly`, `SameSite=Strict` cookies. Staff and admin roles are checked on every API route. Write endpoints only accept JSON bodies, which a cross-site form cannot send.
- **Frontend.** React and TypeScript built with Vite. The chart is hand-drawn SVG with a hover tooltip, so there is no chart library. It works on phones.

## Accuracy, and what the testing found

Mean absolute error in packets per medicine-month, over 450 forecasts made from cutoffs Jul 2023 to Apr 2024. A typical month is about 22 packets.

| Method | Error |
|---|---|
| **Two months ago (used)** | **6.45** |
| Two-month cycle | 6.56 |
| Two-month cycle, season-adjusted | 6.63 |
| 3-month average | 8.13 |
| Random forest | 8.17 |
| Gradient boosting | 8.55 |
| Last month | 9.46 |

An earlier draft of this rewrite used a random forest. On a single six-month test window it looked 16% better than a 3-month average, but across ten cutoffs it was no better. The rolling test above replaced it. What the data showed:

- **Three batches that don't match.** 2021 has 150 records a month for only half the medicines. 2022 has exactly 2.5 packets on every record. Only 2023 onward is consistent, which leaves 16 months, too few for a model to learn from.
- **A two-month cycle.** In the consistent months, each medicine gets one record one month and two the next, so demand alternates. That is most likely how the sample data was generated. It makes "two months ago" the best guide.
- **No real season effect.** Wet months run about 4% above dry ones. Adjusting for that made forecasts slightly worse, so season is not used.

Run `train.py` on real records and the comparison repeats; a method that uses season ships if it wins. The records are sample data, so treat the forecast as a stocking guide, not clinical advice.

![Model page: error of every method tried, lower is better](docs/model.png)

## What files it reads

CSV (comma, semicolon, tab or `|` separated), a zipped CSV, or Excel `.xlsx` (the first sheet with data), up to 100 MB.

- **Layout:** one row per record, one column per medicine, or months across the top.
- **Dates:** daily, weekly (`2024W5`, "Week commencing", "Week ending") or monthly; `202401`, `20240105` and Excel day numbers; month names in English, French, Spanish, Portuguese, German, Italian and Swahili. It asks when a date could be day/month or month/day.
- **Quantities:** in a stock report it reads what was issued, not what was received or left. A log with no quantity column counts each row as one.
- **Missing months:** in a file of monthly totals that writes 0 when nothing was given out, a month with no figure was not reported, and is filled with the usual amount instead of counted as 0 (you can turn this off). Filled months are shown on charts but never used to judge a method or size the spare stock.
- **Facilities:** where a file names several, you can forecast them together or one at a time.

It does not read old `.xls` files or quarterly or yearly figures, and it needs at least six months. When more than 1 row in 20 cannot be read, it asks before forecasting.

## "Your data" on real records from other places

Each time, six months were hidden, forecast from the months before and compared with what happened, over four such blocks. The figure is the error of the middle medicine as a share of its demand.

| Data | Your data page | Repeat last month | 3-month average |
|---|---|---|---|
| England, NHS items, 10 medicines | 3.0% | 7.4% | 9.0% |
| England, 10 other medicines | 1.8% | 5.0% | 4.8% |
| England, 57 further medicines | 1.2% | 3.8% | 3.7% |
| Connecticut, controlled prescriptions by schedule | 1.7% | 3.8% | 3.9% |
| Connecticut, Schedule II by drug class | 20.6% | 20.6% | 28.9% |
| A pharmacy in Serbia, 8 drug groups | 18.2% | 24.0% | 29.1% |
| Six English doctors' practices, 874 regularly used medicines | 21.6% | 25.1% | 22.1% |

The page's rules were chosen by comparing results on all of these files, so treat the table as optimistic. The one untouched check is the six practices described below. On Schedule II it is no better than repeating last month, and on single practices only slightly better than a 3-month average by this middle-medicine measure. National totals are much steadier than one clinic's records, so expect a single clinic to be nearer the last row. The open African records found are the Sierra Leone ones below.

### Single clinics

Monthly prescribing up to September 2026 for eighteen English doctors' practices (the first three by code in each region) showed what one clinic is like: 650 to 800 medicines each, only about 130 to 190 of them prescribed in most months, and demand that jumps around. Changes were chosen on the first twelve practices and the other files, then checked once on the last six, which had not been opened: the miss on regularly used medicines fell from 27.1% to 25.2%, with 712 medicines better and 211 worse. That is the mean over all medicines, forecasting six months from each of the last 18 months, so it differs from the table's figure.

Even a forecast that knew each medicine's true level for the next six months in advance would miss by about 18% on such records. Most of what is left is month-to-month chance, so the largest gains now would come from knowing more than past totals: stock-outs, outbreaks or patient numbers.

### Health facilities in Sierra Leone

457,225 monthly records of 36 medicines and supplies at 1,091 facilities, taken from DHIS2 ([data](https://datadryad.org/dataset/doi:10.5061/dryad.h9w0vt4tw), CC0). The page reads the zipped file directly. Many months were never reported: at 122 facilities taken one at a time, counting those as zero made the typical forecast 32% too low, and filling them made it 5% too low.

With all facilities added together, a month in which a facility sent nothing is filled with its recent average before adding. Tested by hiding reports in good months: with 40% of facilities silent, item totals were off by 19% instead of 40%. Forecasts of the country totals then ran 5% low instead of 19% low, though their typical miss was a little higher (60% against 55%).

These records are far harder to forecast than the others. Even with the gaps filled, the typical item at one facility was off by about 65% of its demand (the page itself says about 57%), and forecast plus spare stock covered the next month about 87 times in 100. Using the file's stock-out flags did not help. Treat forecasts for a single small facility as a rough guide.

### Working days

Months do not have the same number of working days, and in several of these files the totals follow them. The page checks whether dividing by the days in each month (Monday to Friday, with or without Saturday, or all week) makes the file's total clearly steadier, and if so forecasts per day. Public holidays are not allowed for: taking New Year, Easter and Christmas out of the count was tried on the GP practices and made forecasts very slightly worse wherever the page picked it (26.55% to 26.63% mean miss in one group, 25.17% to 25.20% in another). On the 57 further English medicines, one of the files used to choose this, the mean miss fell from 3.2% to 2.1% (with the two "middle value" rules added at the same time).

These files also led to a search box on Forecast and Order, Order leaving out medicines nobody is expected to ask for, and a warning when medicine names change partway through a file.

Sources: [NHSBSA Prescription Cost Analysis](https://opendata.nhsbsa.net/dataset/prescription-cost-analysis-pca-monthly-data) and [English Prescribing Data](https://opendata.nhsbsa.net/dataset/english-prescribing-dataset-epd-with-snomed-code) (Open Government Licence 3.0), [data.ct.gov](https://data.ct.gov/d/9bmy-iafh) (public domain), and a [copy of the Pharma sales data set](https://github.com/ashita03/Pharma-Sales-Forecasting). The files are not part of this repository.

## Other models tried

Holt-Winters, Theta, fitted exponential smoothing, and ridge, gradient boosting and random forest models learned across all medicines in a file were compared with the page's approach, alone, averaged with it and competing inside its per-medicine test. None was clearly better across the files. The most promising change (average a medicine's two best rules when that average also tested better) helped the Serbian pharmacy by about 2 points, but on 28 English medicines held back for one final check it was no better (2.66% against 2.57%), so it was not adopted. (The averaging used now is different: five rules, and only for noisy medicines. Median rules, working days and averaging were added after later tests on single clinics; the sporadic-demand method TSB and a damped trend made little difference and were left out.) On the sample records, "two months ago" also stays ahead of all of these. The same goes for the methods used on your own files: run on the sample, they miss by 7.37 packets on the server's test against 6.45, and by 8.29 against 7.98 six months further ahead (twelve months ahead they do better, 13.28 against 14.18), so the sample keeps its own rule.

## Forecasting from today

Forecasts start at the current month. When the records stop earlier, the method chosen for each medicine is run forward across the months between, which the charts show dashed. Run that way on the real files above, the 57 further English medicines missed by about 5% a year past the records and 11% two years past, against 2% close to them; the Serbian pharmacy missed by about a quarter. The sample records here end in April 2024 and are too short to test that far, so treat its current figures as a continuation of its old pattern. Spare stock grows by 1% of the forecast for each month the records are behind (up to 36), which kept it enough about 9 times in 10 on the English files.

## When demand changes suddenly

No method here sees a sudden change coming. If two months running land far from what had been forecast for them (by more than the safety margin and by more than 30%), Forecast, Order and the Predict page for your own file say so, and keep saying so for two more months. It caught an inhaler medicine in England that fell to a third of its level, during the four months its forecast was too high. Measured month by month, the note shows for 0.2% of medicine-months on the 57 further English medicines (which played no part in setting it), 0% to 4% on the other national files, 5% for the Serbian pharmacy and 10% on the sample records read as a file, where demand jumps around and many notes are noise.

## The safety margin

"Stock this much to be safe" is the forecast plus spare stock. For each medicine, the method forecasts the last 12 months from earlier months only; the margin covers the shortfall in 9 of 10 of those tests and is never less than twice the typical miss. On hidden months of the files above, the Your data page's margin was enough 91% to 98% of the time on the England and Connecticut files, 86% for the Serbian pharmacy and 79% on the sample records read as a file. Its size was chosen using those same files; on the 57 further English medicines, which played no part, it was enough 96% of the time. The margin the server computes for the sample's Forecast and Order pages uses the same formula but was not measured this way.

## Run it

You need Go 1.26+, Node 22.18+ and, to retrain, Python 3.12+.

```bash
# frontend
cd web && npm ci && npm run build && cd ..

# server: http://localhost:8080
cd server && ADMIN_PASSWORD=choose-a-password go run .
```

The first start creates an `admin` user. If `ADMIN_PASSWORD` is not set, a random password is printed to the log. Other settings are in [.env.example](.env.example). For frontend work, run `npm run dev` in `web/`; it proxies `/api` to the Go server.

With Docker:

```bash
docker build -t medicine-demand .
docker run -p 7860:7860 -e ADMIN_PASSWORD=choose-a-password medicine-demand
```

To host it free on [Render](https://render.com): New > Blueprint, pick this repo, and set `ADMIN_PASSWORD` when asked. [render.yaml](render.yaml) does the rest. The free plan sleeps after 15 idle minutes and resets its disk on restart, so the database is reseeded from the CSV; records added online don't survive a restart.

Retrain the model, then run the tests:

```bash
pip install -r training/requirements.txt
python training/train.py      # backtests every method, rewrites server/model/*.json
cd server && go test ./...    # includes the Go vs Python parity check
cd .. && node --test web/test/*.test.mjs          # the "Your data" CSV reader and the order sums
```

## Project layout

| Path | What's there |
|---|---|
| `training/train.py` | Monthly totals, rolling backtest of every method, export to JSON |
| `server/forecast.go` | Runs the exported rule or trees, multi-month forecast, what-if |
| `server/store.go` | SQLite schema, records, users, sessions |
| `server/handlers.go` | REST API and static file serving |
| `server/app_test.go` | Parity, API, auth and restart tests |
| `web/src/source.ts` | Points Forecast and Explore at the sample records or the visitor's file |
| `web/src/order.ts` | How much to order, from a forecast and its safety margin |
| `web/src/yourData.ts` | Reads a visitor's file and forecasts it, all in the browser |
| `web/src/xlsx.ts` | Reads Excel workbooks in the browser |
| `web/src/` | React pages (forecast, predict, model, records, users) and the SVG chart |
| `data/prescriptions.csv` | Sample dispensing records, Jan 2021 to Apr 2024 |
| `web/public/example-sierra-leone.csv` | The Your data page's real example: monthly issues of six medicines at 10 clinics in Bo district, Oct 2019 to Nov 2023, cut from the Sierra Leone DHIS2 records (CC0) |

The first version of this project was a Streamlit app. It is still in the git history.
