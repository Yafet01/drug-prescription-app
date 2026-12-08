# Medicine demand forecast

A web app for a clinic pharmacy that forecasts how many packets of each medicine it will dispense over the coming months, so stock can be ordered ahead of demand. Staff keep dispensing records in the app, and those records feed the next forecast.

**Live demo:** [medicine-demand-forecast.onrender.com](https://medicine-demand-forecast.onrender.com). It runs on Render's free plan, so the first visit after a quiet spell takes about a minute to wake up.

![Forecast page: monthly packets for one medicine, recorded and forecast, with wet-season months shaded](docs/forecast.png)

## What it does

- **Forecast.** Pick a medicine and a horizon of 3 or 6 months. You get the packets for the coming month, the total to stock, how much to stock to be safe, a chart of recorded and forecast demand with the wet seasons marked, and a CSV export. Forecasts are public and show only monthly totals, never patient data.
- **Order.** Type what is on the shelf and how long delivery takes, and get how much of each medicine to order and when it would run out, with a CSV export.
- **Predict.** Pick up to five medicines, a year and a month (up to two years ahead) to get the packets for each, split by disease, as a table and a download, with charts of their records underneath. Or test a what-if for one medicine: choose a medicine, a month, a season and the recent demand, and see the packets to expect, how much the season changes that, and the same scenario across every month of the year.
- **Your data.** Anyone can forecast from their own CSV, from any country: dated records laid out one row per medicine or one column per medicine, whatever the columns are called. It reads day/month and month/day dates (and asks when a file could be either), learns the busy months from the records instead of assuming wet and dry seasons, tests nine forecasting rules on each medicine and uses the one that missed least for it (with two years or more of records, where even that one misses by more than 12%, it averages the best five), and says how far off it was. The file never leaves the browser, and Forecast, Order, Predict and Explore then show it too; only its totals (per month, and per disease if the file names one) are kept there, until removed. Model and Records keep using the Ugandan sample.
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

## "Your data" on real records from other places

Each time, six months were hidden, forecast from the months before and compared with what happened, over four such blocks. The figure is the error of the middle medicine as a share of its demand.

| Data | Your data page | Repeat last month | 3-month average |
|---|---|---|---|
| England, NHS items, 10 medicines | 3.5% | 7.4% | 9.0% |
| England, 10 other medicines | 2.6% | 5.0% | 4.8% |
| England, 57 further medicines | 2.5% | 3.8% | 3.7% |
| Connecticut, controlled prescriptions by schedule | 3.1% | 3.8% | 3.9% |
| Connecticut, Schedule II by drug class | 20.5% | 20.6% | 28.9% |
| A pharmacy in Serbia, 8 drug groups | 17.7% | 24.0% | 29.1% |
| Six English doctors' practices, 874 regularly used medicines | 22.0% | 25.1% | 22.1% |

The page's rules were improved using the first row and the Connecticut and Serbian ones, so the second and third rows are fairer checks. On Schedule II it is no better than repeating last month, and on single practices no better than a 3-month average by this middle-medicine measure. National totals are much steadier than one clinic's records, so expect a single clinic to be nearer the last row. No open monthly records from an African facility were found to test on.

### Single clinics

Monthly prescribing up to September 2026 for twelve English doctors' practices (the first and second by code in each region) showed what one clinic is like: 650 to 800 medicines each, only about 130 to 190 of them prescribed in most months, and demand that jumps around. Averaging the best five rules for noisy medicines was chosen on the first six practices. On the other six, which played no part, the miss on regularly used medicines fell from 26.7% to 25.5%. That is the mean over all medicines, forecasting six months from each of the last 18 months, so it differs from the table's figure. It is a small gain. With under two years of records the average is not used, because on short histories it did worse.

These files also led to a search box on Forecast and Order, Order leaving out medicines nobody is expected to ask for, and a warning when medicine names change partway through a file.

Sources: [NHSBSA Prescription Cost Analysis](https://opendata.nhsbsa.net/dataset/prescription-cost-analysis-pca-monthly-data) and [English Prescribing Data](https://opendata.nhsbsa.net/dataset/english-prescribing-dataset-epd-with-snomed-code) (Open Government Licence 3.0), [data.ct.gov](https://data.ct.gov/d/9bmy-iafh) (public domain), and a [copy of the Pharma sales data set](https://github.com/ashita03/Pharma-Sales-Forecasting). The files are not part of this repository.

## Other models tried

Holt-Winters, Theta, fitted exponential smoothing, and ridge, gradient boosting and random forest models learned across all medicines in a file were compared with the page's approach, alone, averaged with it and competing inside its per-medicine test. None was clearly better across the files. The most promising change (average a medicine's two best rules when that average also tested better) helped the Serbian pharmacy by about 2 points, but on 28 English medicines held back for one final check it was no better (2.66% against 2.57%), so it was not adopted. (The averaging used now is different: five rules, and only for noisy medicines.) On the sample records, "two months ago" also stays ahead of all of these.

## Forecasting from today

Forecasts start at the current month. When the records stop earlier, the method chosen for each medicine is run forward across the months between, which the charts show dashed. Run that way on the real files above, the 57 further English medicines missed by about 6.4% a year past the records and 11.1% two years past, against 4% to 5% close to them; the Serbian pharmacy missed by about a quarter. The sample records here end in April 2024 and are too short to test that far, so treat its current figures as a continuation of its old pattern. Spare stock grows by 1% of the forecast for each month the records are behind (up to 36), which kept it enough about 9 times in 10 on the English files.

## When demand changes suddenly

No method here sees a sudden change coming. If two months running land far from what had been forecast for them (by more than the safety margin and by more than 30%), Forecast, Order and the Predict page for your own file say so, and keep saying so for two more months. It caught an inhaler medicine in England that fell to a third of its level, during the four months its forecast was too high. Measured month by month, the note shows for 0.2% of medicine-months on the 57 further English medicines (which played no part in setting it), 0% to 4% on the other national files, 5.5% for the Serbian pharmacy and 10% on the sample records read as a file, where demand jumps around and many notes are noise.

## The safety margin

"Stock this much to be safe" is the forecast plus spare stock. For each medicine, the method forecasts the last 12 months from earlier months only; the margin covers the shortfall in 9 of 10 of those tests and is never less than twice the typical miss. On hidden months of the files above, the Your data page's margin was enough 91% to 96% of the time on the England and Connecticut files, 89% for the Serbian pharmacy and 80% on the sample records read as a file. Its size was chosen using those same files; on the 57 further English medicines, which played no part, it was enough 94% of the time. The margin the server computes for the sample's Forecast and Order pages uses the same formula but was not measured this way.

## Run it

You need Go 1.25+, Node 22.18+ and, to retrain, Python 3.12+.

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
| `web/src/yourData.ts` | Reads a visitor's CSV and forecasts it, all in the browser |
| `web/src/` | React pages (forecast, predict, model, records, users) and the SVG chart |
| `data/prescriptions.csv` | Sample dispensing records, Jan 2021 to Apr 2024 |

The first version of this project was a Streamlit app. It is still in the git history.
