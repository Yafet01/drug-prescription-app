package main

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"testing"
	"time"
)

// The Go model must give exactly what training/train.py computed.
func TestModelMatchesPython(t *testing.T) {
	m, err := LoadModel("model/model.json")
	if err != nil {
		t.Fatal(err)
	}
	b, err := os.ReadFile("model/parity.json")
	if err != nil {
		t.Fatal(err)
	}
	var cases []struct {
		History  []float64
		Month    int
		Medicine string
		Packets  float64
	}
	json.Unmarshal(b, &cases)
	if len(cases) == 0 {
		t.Fatal("no parity cases")
	}
	for i, c := range cases {
		mo := time.Month(c.Month)
		got := m.Next(c.History, mo, slices.Index(m.Medicines, c.Medicine), m.Wet(mo))
		if abs(got-c.Packets) > 1e-9 {
			t.Errorf("case %d: got %v, python %v", i, got, c.Packets)
		}
	}
}

func TestForecastFeedsPredictionsBack(t *testing.T) {
	m, _ := LoadModel("model/model.json")
	hist := []float64{20, 22, 19, 25, 18, 21, 24, 20, 23, 22, 19, 21, 25}
	last := time.Date(2024, 4, 1, 0, 0, 0, 0, time.UTC)
	pts, err := m.Forecast(m.Medicines[0], hist, last, 3)
	if err != nil {
		t.Fatal(err)
	}
	if len(pts) != 3 || pts[0].Month != "2024-05" || pts[2].Month != "2024-07" {
		t.Fatalf("months: %+v", pts)
	}
	// month 2 must see month 1's prediction as part of its history
	h := append(slices.Clone(hist), m.Next(hist, time.May, 0, m.Wet(time.May)))
	if want := round1(m.Next(h, time.June, 0, m.Wet(time.June))); pts[1].Packets != want {
		t.Errorf("second month %v, want %v", pts[1].Packets, want)
	}
	// a medicine added after training: a rule can still forecast it, trees cannot
	if got, err := m.Forecast("Added later", hist, last, 3); err != nil || got[0] != pts[0] {
		t.Errorf("new medicine: %v %v", got, err)
	}
	if _, err := (&Model{Kind: "trees", Inputs: []int{1}}).Forecast("Added later", hist, last, 3); err == nil {
		t.Error("expected an error for a medicine the trees never saw")
	}
}

func TestRuleWithSeasonFactors(t *testing.T) {
	m := &Model{Kind: "rule", Lags: []int{2, 4}, Inputs: []int{2, 4}, WetMonths: []int{4, 5, 10, 11, 12},
		SeasonFactors: map[string]float64{"true": 1.1, "false": 0.95}, Medicines: []string{"A"}}
	h := []float64{0, 0, 10, 0, 30, 0} // 4 back = 10, 2 back = 30
	// July (dry) from May (wet, 2 back) and March (dry, 4 back): 20 * 0.95 / mean(1.1, 0.95)
	if got, want := m.Next(h, time.July, 0, false), 20*0.95/1.025; abs(got-want) > 1e-9 {
		t.Errorf("got %v, want %v", got, want)
	}
}

func newTestApp(t *testing.T) (*App, http.Handler) {
	store, err := OpenStore(filepath.Join(t.TempDir(), "test.db"))
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { store.db.Close() }) // Windows cannot delete an open database
	if _, err := store.SeedRecords("../data/prescriptions.csv"); err != nil {
		t.Fatal(err)
	}
	store.EnsureAdmin("admin", "admin-password")
	m, _ := LoadModel("model/model.json")
	// "now" is the month after the sample ends, so these tests do not change with the calendar
	app := &App{store: store, model: m, metrics: json.RawMessage(`{}`), today: time.Date(2024, 5, 15, 0, 0, 0, 0, time.UTC)}
	return app, app.Routes(t.TempDir())
}

func do(h http.Handler, method, path, body string, cookie *http.Cookie) *httptest.ResponseRecorder {
	r := httptest.NewRequest(method, path, strings.NewReader(body))
	if body != "" {
		r.Header.Set("Content-Type", "application/json")
	}
	if cookie != nil {
		r.AddCookie(cookie)
	}
	w := httptest.NewRecorder()
	h.ServeHTTP(w, r)
	return w
}

func login(t *testing.T, h http.Handler, user, pw string) *http.Cookie {
	w := do(h, "POST", "/api/login", `{"username":"`+user+`","password":"`+pw+`"}`, nil)
	if w.Code != 200 {
		t.Fatalf("login %s: %d %s", user, w.Code, w.Body)
	}
	return w.Result().Cookies()[0]
}

func TestAPI(t *testing.T) {
	_, h := newTestApp(t)

	if w := do(h, "GET", "/api/forecast?medicine=Paracetamol&months=4", "", nil); w.Code != 200 || strings.Count(w.Body.String(), `"forecast":true`) != 4 || !strings.Contains(do(h, "GET", "/api/forecast?medicine=Paracetamol&months=24", "", nil).Body.String(), `"2026-04"`) || strings.Contains(do(h, "GET", "/api/forecast?medicine=Paracetamol&months=25", "", nil).Body.String(), `"2024-11"`) {
		t.Fatalf("public forecast: %d %s", w.Code, w.Body)
	}
	if w := do(h, "POST", "/api/predict", `{"medicine":"Paracetamol","month":11,"wet":true,"recent":{"1":10,"2":12,"3":9,"4":8,"12":11}}`, nil); w.Code != 200 || !strings.Contains(w.Body.String(), `"packets":`) {
		t.Fatalf("predict: %d %s", w.Code, w.Body)
	}
	if w := do(h, "POST", "/api/predict", `{"medicine":"Paracetamol","month":13}`, nil); w.Code != 400 {
		t.Fatalf("month 13 should be 400, got %d", w.Code)
	}
	if w := do(h, "GET", "/api/records", "", nil); w.Code != 401 {
		t.Fatalf("records without sign-in should be 401, got %d", w.Code)
	}
	if w := do(h, "POST", "/api/login", `{"username":"admin","password":"wrong"}`, nil); w.Code != 401 {
		t.Fatalf("wrong password should be 401, got %d", w.Code)
	}

	admin := login(t, h, "admin", "admin-password")
	if w := do(h, "POST", "/api/users", `{"username":"nurse","password":"nurse-password","role":"staff"}`, admin); w.Code != 201 {
		t.Fatalf("create staff: %d %s", w.Code, w.Body)
	}
	staff := login(t, h, "nurse", "nurse-password")
	if w := do(h, "GET", "/api/users", "", staff); w.Code != 403 {
		t.Fatalf("staff listing users should be 403, got %d", w.Code)
	}

	rec := `{"patient":"Test Patient","medicine":"Paracetamol","disease":"Fever","variety":"Influenza","packets":4,"date":"2024-04-20","season":"Wet"}`
	w := do(h, "POST", "/api/records", rec, staff)
	if w.Code != 201 {
		t.Fatalf("add record: %d %s", w.Code, w.Body)
	}
	var saved Record
	json.Unmarshal(w.Body.Bytes(), &saved)
	if w := do(h, "POST", "/api/records", strings.Replace(rec, `"packets":4`, `"packets":0`, 1), staff); w.Code != 400 {
		t.Fatalf("zero packets should be 400, got %d", w.Code)
	}
	if w := do(h, "DELETE", "/api/records/"+itoa(saved.ID), "", staff); w.Code != 204 {
		t.Fatalf("delete: %d", w.Code)
	}
	if w := do(h, "DELETE", "/api/records/"+itoa(saved.ID), "", staff); w.Code != 404 {
		t.Fatalf("second delete should be 404, got %d", w.Code)
	}
	r := httptest.NewRequest("POST", "/api/records", strings.NewReader(rec))
	r.Header.Set("Content-Type", "application/x-www-form-urlencoded")
	r.AddCookie(staff)
	if w := httptest.NewRecorder(); func() int { h.ServeHTTP(w, r); return w.Code }() != 415 {
		t.Fatal("form posts must be refused")
	}
}

func TestSeedingIsIdempotentAndUsersSurviveRestart(t *testing.T) {
	path := filepath.Join(t.TempDir(), "x.db")
	s, _ := OpenStore(path)
	first, _ := s.SeedRecords("../data/prescriptions.csv")
	s.EnsureAdmin("admin", "admin-password")
	s.db.Close()
	s, _ = OpenStore(path) // a restart must not wipe users or duplicate records
	if n, _ := s.SeedRecords("../data/prescriptions.csv"); n != 0 || first == 0 {
		t.Fatalf("seeded %d then %d", first, n)
	}
	defer s.db.Close()
	if _, _, err := s.Login("admin", "admin-password"); err != nil {
		t.Fatal("admin lost after restart")
	}
}

func abs(x float64) float64 {
	if x < 0 {
		return -x
	}
	return x
}
func round1(x float64) float64 { return float64(int64(max(0, x)*10+0.5)) / 10 }
func itoa(n int64) string      { b, _ := json.Marshal(n); return string(b) }

func TestDiseaseSplitAddsUp(t *testing.T) {
	s, _ := OpenStore(filepath.Join(t.TempDir(), "x.db"))
	t.Cleanup(func() { s.db.Close() })
	s.SeedRecords("../data/prescriptions.csv")
	meds, err := s.Medicines()
	if err != nil || len(meds) == 0 {
		t.Fatal(err)
	}
	for _, m := range meds {
		sum := 0
		for _, n := range m.DiseasePackets {
			sum += n
		}
		if sum != m.Packets || len(m.DiseasePackets) != len(m.Diseases) {
			t.Fatalf("%s: diseases add to %d of %d", m.Name, sum, m.Packets)
		}
	}
}

// Repeating two months ago on demand that climbs by 1 a month misses by 2, 2, then 4. The typical miss is
// 86/33, and twice that, growing with the period, is more than any shortfall seen (2, 4, 8).
func TestChangedAfterSuddenDrop(t *testing.T) {
	m, _ := LoadModel("model/model.json")
	last := time.Date(2024, 4, 1, 0, 0, 0, 0, time.UTC)
	steady := []float64{100, 102, 98, 101, 99, 100, 102, 98, 101, 99, 100, 102, 98, 101}
	if got := m.Changed("x", steady, last); got != "" {
		t.Errorf("steady demand: %q", got)
	}
	if got := m.Changed("x", append(slices.Clone(steady), 30), last); got != "" {
		t.Errorf("one odd month is not a change: %q", got)
	}
	if got := m.Changed("x", append(slices.Clone(steady), 30, 32), last); got != "down" {
		t.Errorf("two low months: %q", got)
	}
	if got := m.Changed("x", append(slices.Clone(steady), 250, 260), last); got != "up" {
		t.Errorf("two high months: %q", got)
	}
}

func TestBufferEmptyForNewMedicine(t *testing.T) {
	m, _ := LoadModel("model/model.json")
	last := time.Date(2024, 4, 1, 0, 0, 0, 0, time.UTC)
	if got := m.Buffer("Added later", []float64{5, 9, 4, 8, 6}, last); got == nil || len(got) != 0 {
		t.Errorf("5 months should give an empty margin, got %v", got)
	}
	if got := m.Buffer("Added later", []float64{5, 9, 4, 8, 6, 7}, last); len(got) != m.Horizon {
		t.Errorf("6 months should give a margin, got %v", got)
	}
}

func TestBufferCoversPastShortfalls(t *testing.T) {
	m := &Model{Kind: "rule", Lags: []int{2}, Inputs: []int{2}, Medicines: []string{"A"}, Horizon: 3}
	history := []float64{}
	for i := range 24 {
		history = append(history, float64(10+i))
	}
	got := m.Buffer("A", history, time.Date(2024, 1, 1, 0, 0, 0, 0, time.UTC))
	if !slices.Equal(got, []float64{5.2, 8.8, 11.9}) {
		t.Fatalf("buffer = %v", got)
	}
}

func TestRecordsCannotSpoilForecasts(t *testing.T) {
	s, err := OpenStore(filepath.Join(t.TempDir(), "r.db"))
	if err != nil {
		t.Fatal(err)
	}
	defer s.db.Close()
	if _, err := s.SeedRecords("../data/prescriptions.csv"); err != nil {
		t.Fatal(err)
	}
	rec := Record{Patient: "p", Medicine: "paracetamol", Disease: "Fever, high", Variety: "v", Packets: 5, Season: "Dry"}
	for _, date := range []string{"9999-01-05", "2204-01-05", "1989-12-31", time.Now().AddDate(0, 0, 3).Format(time.DateOnly)} {
		rec.Date = date
		if rec.Validate() == nil {
			t.Errorf("%s was accepted", date)
		}
	}
	before, _ := s.Monthly("Paracetamol")
	rec.Date = time.Now().Format(time.DateOnly)
	if err := rec.Validate(); err != nil {
		t.Fatal(err)
	}
	saved, err := s.AddRecord(rec)
	if err != nil || saved.Medicine != "Paracetamol" {
		t.Fatalf("saved as %q, %v", saved.Medicine, err)
	}
	after, _ := s.Monthly("Paracetamol")
	if len(after) != len(before) || after[len(after)-1] != before[len(before)-1] {
		t.Errorf("one record after a long break changed the history: %d months, then %d", len(before), len(after))
	}
	// six months of new records take over from the old ones
	for i := 5; i >= 1; i-- {
		rec.Date = time.Now().AddDate(0, 0, -31*i).Format(time.DateOnly)
		s.AddRecord(rec)
	}
	if got, _ := s.Monthly("Paracetamol"); len(got) < 6 || len(got) > 7 {
		t.Errorf("new records not taken up: %d months", len(got))
	}
	meds, _ := s.Medicines()
	for _, m := range meds {
		if m.Name == "Paracetamol" && !slices.Equal(m.Diseases, []string{"Fever", "Fever, high"}) {
			t.Errorf("diseases %q", m.Diseases)
		}
	}
	// the only record of a medicine can be recapitalised
	only := Record{Patient: "p", Medicine: "zinc", Disease: "d", Variety: "v", Packets: 1, Date: "2024-01-01", Season: "Dry"}
	only, _ = s.AddRecord(only)
	only.Medicine = "Zinc"
	if err := s.UpdateRecord(&only); err != nil || only.Medicine != "Zinc" {
		t.Errorf("recapitalise: %q, %v", only.Medicine, err)
	}
}

func TestForecastStartsThisMonth(t *testing.T) {
	s, err := OpenStore(filepath.Join(t.TempDir(), "f.db"))
	if err != nil {
		t.Fatal(err)
	}
	defer s.db.Close()
	s.SeedRecords("../data/prescriptions.csv") // ends April 2024
	m, _ := LoadModel("model/model.json")
	get := func(today string) (out struct {
		Between, Forecast []Point
		Buffer            []float64
	}) {
		now, _ := time.Parse(time.DateOnly, today)
		app := &App{store: s, model: m, today: now}
		w := httptest.NewRecorder()
		app.Routes(t.TempDir()).ServeHTTP(w, httptest.NewRequest("GET", "/api/forecast?medicine=Paracetamol&months=3", nil))
		if err := json.Unmarshal(w.Body.Bytes(), &out); err != nil {
			t.Fatal(err)
		}
		return
	}
	fresh, old := get("2024-05-20"), get("2026-12-08")
	if len(fresh.Between) != 0 || fresh.Forecast[0].Month != "2024-05" {
		t.Fatalf("up-to-date records: %v", fresh)
	}
	if len(old.Between) != 31 || len(old.Forecast) != 3 || old.Forecast[0].Month != "2026-12" || !old.Between[0].Between {
		t.Fatalf("old records: %d between, %v", len(old.Between), old.Forecast)
	}
	if old.Buffer[0] <= fresh.Buffer[0] {
		t.Errorf("spare stock did not grow: %v then %v", fresh.Buffer, old.Buffer)
	}
	if got := widen([]float64{10, 20}, []Point{{Packets: 100}, {Packets: 50}}, 12); !slices.Equal(got, []float64{22, 38}) {
		t.Errorf("widen = %v", got)
	}
}
