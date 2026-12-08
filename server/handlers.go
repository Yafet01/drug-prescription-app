package main

import (
	"context"
	"encoding/json"
	"errors"
	"log"
	"math"
	"net/http"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"time"
)

type App struct {
	store   *Store
	model   *Model
	metrics json.RawMessage
	secure  bool      // set the Secure flag on cookies (behind HTTPS)
	today   time.Time // pins "now" in tests; zero means the clock
}

type ctxKey struct{}

// reach is how many months ahead a date can be chosen on the Predict page. Must match REACH in web/src/yourData.ts.
const reach = 24

func (a *App) Routes(staticDir string) http.Handler {
	mux := http.NewServeMux()
	// public: aggregated figures only, no patient data
	mux.HandleFunc("GET /api/medicines", a.medicines)
	mux.HandleFunc("GET /api/forecast", a.forecast)
	mux.HandleFunc("POST /api/predict", a.predict)
	mux.HandleFunc("GET /api/model", func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		w.Write(a.metrics)
	})
	mux.HandleFunc("GET /api/health", func(w http.ResponseWriter, r *http.Request) { w.Write([]byte("ok")) })

	mux.HandleFunc("POST /api/login", a.login)
	mux.HandleFunc("POST /api/logout", a.logout)
	mux.HandleFunc("GET /api/me", a.auth("", func(w http.ResponseWriter, r *http.Request) { writeJSON(w, 200, currentUser(r)) }))

	mux.HandleFunc("GET /api/records", a.auth("", a.listRecords))
	mux.HandleFunc("POST /api/records", a.auth("", a.saveRecord))
	mux.HandleFunc("PUT /api/records/{id}", a.auth("", a.saveRecord))
	mux.HandleFunc("DELETE /api/records/{id}", a.auth("", a.deleteRecord))

	mux.HandleFunc("GET /api/users", a.auth("admin", a.listUsers))
	mux.HandleFunc("POST /api/users", a.auth("admin", a.createUser))
	mux.HandleFunc("DELETE /api/users/{id}", a.auth("admin", a.deleteUser))

	mux.HandleFunc("/api/", func(w http.ResponseWriter, r *http.Request) { writeErr(w, 404, "no such endpoint") })
	mux.Handle("/", spa(staticDir))
	return securityHeaders(mux)
}

// spa serves the built frontend, falling back to index.html for client-side routes.
func spa(dir string) http.Handler {
	files := http.FileServer(http.Dir(dir))
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if fi, err := os.Stat(filepath.Join(dir, filepath.Clean(r.URL.Path))); err != nil || fi.IsDir() {
			w.Header().Set("Cache-Control", "no-cache") // index.html names the hashed bundles, so always revalidate it
			http.ServeFile(w, r, filepath.Join(dir, "index.html"))
			return
		}
		if strings.HasPrefix(r.URL.Path, "/assets/") { // Vite content-hashes these names
			w.Header().Set("Cache-Control", "public, max-age=31536000, immutable")
		}
		files.ServeHTTP(w, r)
	})
}

func securityHeaders(h http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("X-Content-Type-Options", "nosniff")
		w.Header().Set("Referrer-Policy", "same-origin")
		h.ServeHTTP(w, r)
	})
}

// auth requires a signed-in user, and the given role when it is not empty.
func (a *App) auth(role string, next http.HandlerFunc) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		c, err := r.Cookie("sid")
		if err != nil {
			writeErr(w, 401, "sign in first")
			return
		}
		u, err := a.store.SessionUser(c.Value)
		if err != nil {
			writeErr(w, 401, "your session has ended, sign in again")
			return
		}
		if role != "" && u.Role != role {
			writeErr(w, 403, "only an admin can do that")
			return
		}
		next(w, r.WithContext(context.WithValue(r.Context(), ctxKey{}, u)))
	}
}

func currentUser(r *http.Request) User { return r.Context().Value(ctxKey{}).(User) }

func (a *App) login(w http.ResponseWriter, r *http.Request) {
	var body struct{ Username, Password string }
	if !readJSON(w, r, &body) {
		return
	}
	// shortcut: no per-IP rate limit, bcrypt cost is the only brake; add one before exposing real accounts
	token, u, err := a.store.Login(strings.TrimSpace(body.Username), body.Password)
	if err != nil {
		writeErr(w, 401, err.Error())
		return
	}
	http.SetCookie(w, &http.Cookie{Name: "sid", Value: token, Path: "/", HttpOnly: true, Secure: a.secure,
		SameSite: http.SameSiteStrictMode, Expires: time.Now().Add(12 * time.Hour)})
	writeJSON(w, 200, u)
}

func (a *App) logout(w http.ResponseWriter, r *http.Request) {
	if c, err := r.Cookie("sid"); err == nil {
		a.store.Logout(c.Value)
	}
	http.SetCookie(w, &http.Cookie{Name: "sid", Path: "/", MaxAge: -1, HttpOnly: true, Secure: a.secure, SameSite: http.SameSiteStrictMode})
	w.WriteHeader(204)
}

func (a *App) medicines(w http.ResponseWriter, r *http.Request) {
	meds, err := a.store.Medicines()
	if err != nil {
		serverErr(w, err)
		return
	}
	writeJSON(w, 200, meds)
}

func (a *App) forecast(w http.ResponseWriter, r *http.Request) {
	medicine := r.URL.Query().Get("medicine")
	months, _ := strconv.Atoi(r.URL.Query().Get("months"))
	if months < 1 || months > reach {
		months = a.model.Horizon
	}
	history, err := a.store.Monthly(medicine)
	if err != nil {
		serverErr(w, err)
		return
	}
	if len(history) == 0 {
		writeErr(w, 404, "no records for that medicine")
		return
	}
	values := make([]float64, len(history))
	for i, p := range history {
		values[i] = p.Packets
	}
	last, _ := time.Parse("2006-01", history[len(history)-1].Month)
	// forecasts start at the current month (UTC): months between the last record and now are estimated on the way
	now := a.today
	if now.IsZero() {
		now = time.Now().UTC()
	}
	gap := max(0, (now.Year()-last.Year())*12+int(now.Month()-last.Month())-1)
	all, err := a.model.Forecast(medicine, values, last, gap+reach)
	if err != nil {
		writeErr(w, 422, err.Error())
		return
	}
	between, future := all[:gap], all[gap:]
	for i := range between {
		between[i].Between = true
	}
	changed := ""
	if gap <= 3 { // older than that and it is no longer "lately"
		changed = a.model.Changed(medicine, values, last)
	}
	writeJSON(w, 200, map[string]any{"medicine": medicine, "history": history, "between": between, "forecast": future[:months],
		"buffer": widen(a.model.Buffer(medicine, values, last), future, gap), "changed": changed})
}

// predict answers a what-if: packets for one medicine given the month, season and recent demand.
func (a *App) predict(w http.ResponseWriter, r *http.Request) {
	var in struct {
		Medicine string
		Month    int
		Wet      bool
		Recent   map[int]float64 // months back -> packets
	}
	if !readJSON(w, r, &in) {
		return
	}
	if in.Month < 1 || in.Month > 12 {
		writeErr(w, 400, "month must be 1 to 12")
		return
	}
	for _, v := range in.Recent {
		if v < 0 || v > 100000 {
			writeErr(w, 400, "recent demand must be between 0 and 100000 packets")
			return
		}
	}
	p, err := a.model.WhatIf(in.Medicine, time.Month(in.Month), in.Wet, in.Recent)
	if err != nil {
		writeErr(w, 400, err.Error())
		return
	}
	writeJSON(w, 200, map[string]any{"packets": math.Round(p*10) / 10})
}

func (a *App) listRecords(w http.ResponseWriter, r *http.Request) {
	q := r.URL.Query()
	limit, _ := strconv.Atoi(q.Get("limit"))
	offset, _ := strconv.Atoi(q.Get("offset"))
	if limit < 1 || limit > 200 {
		limit = 50
	}
	recs, total, err := a.store.Records(q.Get("medicine"), limit, max(offset, 0))
	if err != nil {
		serverErr(w, err)
		return
	}
	writeJSON(w, 200, map[string]any{"records": recs, "total": total})
}

func (a *App) saveRecord(w http.ResponseWriter, r *http.Request) {
	var rec Record
	if !readJSON(w, r, &rec) {
		return
	}
	for _, s := range []*string{&rec.Patient, &rec.Medicine, &rec.Disease, &rec.Variety} {
		*s = strings.TrimSpace(*s)
	}
	if err := rec.Validate(); err != nil {
		writeErr(w, 400, err.Error())
		return
	}
	if r.Method == http.MethodPost {
		saved, err := a.store.AddRecord(rec)
		if err != nil {
			serverErr(w, err)
			return
		}
		writeJSON(w, 201, saved)
		return
	}
	id, ok := pathID(w, r)
	if !ok {
		return
	}
	rec.ID = id
	if err := a.store.UpdateRecord(&rec); err != nil {
		notFoundOr500(w, err)
		return
	}
	writeJSON(w, 200, rec)
}

func (a *App) deleteRecord(w http.ResponseWriter, r *http.Request) {
	if id, ok := pathID(w, r); ok {
		if err := a.store.DeleteRecord(id); err != nil {
			notFoundOr500(w, err)
			return
		}
		w.WriteHeader(204)
	}
}

func (a *App) listUsers(w http.ResponseWriter, r *http.Request) {
	users, err := a.store.Users()
	if err != nil {
		serverErr(w, err)
		return
	}
	writeJSON(w, 200, users)
}

func (a *App) createUser(w http.ResponseWriter, r *http.Request) {
	var body struct{ Username, Password, Role string }
	if !readJSON(w, r, &body) {
		return
	}
	u, err := a.store.CreateUser(strings.TrimSpace(body.Username), body.Password, body.Role)
	if err != nil {
		writeErr(w, 400, err.Error())
		return
	}
	writeJSON(w, 201, u)
}

func (a *App) deleteUser(w http.ResponseWriter, r *http.Request) {
	id, ok := pathID(w, r)
	if !ok {
		return
	}
	if id == currentUser(r).ID {
		writeErr(w, 400, "you cannot delete your own account")
		return
	}
	if err := a.store.DeleteUser(id); err != nil {
		if errors.Is(err, ErrNotFound) {
			writeErr(w, 404, "no such user")
		} else {
			writeErr(w, 400, err.Error())
		}
		return
	}
	w.WriteHeader(204)
}

func pathID(w http.ResponseWriter, r *http.Request) (int64, bool) {
	id, err := strconv.ParseInt(r.PathValue("id"), 10, 64)
	if err != nil {
		writeErr(w, 400, "bad id")
	}
	return id, err == nil
}

// readJSON only accepts application/json, which a cross-site form cannot send.
func readJSON(w http.ResponseWriter, r *http.Request, v any) bool {
	if !strings.HasPrefix(r.Header.Get("Content-Type"), "application/json") {
		writeErr(w, 415, "send JSON")
		return false
	}
	dec := json.NewDecoder(http.MaxBytesReader(w, r.Body, 1<<16))
	dec.DisallowUnknownFields()
	if err := dec.Decode(v); err != nil {
		writeErr(w, 400, "invalid JSON: "+err.Error())
		return false
	}
	return true
}

func writeJSON(w http.ResponseWriter, status int, v any) {
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(status)
	json.NewEncoder(w).Encode(v)
}

func writeErr(w http.ResponseWriter, status int, msg string) {
	writeJSON(w, status, map[string]string{"error": msg})
}

func serverErr(w http.ResponseWriter, err error) {
	log.Print(err)
	writeErr(w, 500, "something went wrong")
}

func notFoundOr500(w http.ResponseWriter, err error) {
	if errors.Is(err, ErrNotFound) {
		writeErr(w, 404, "no such record")
		return
	}
	serverErr(w, err)
}
