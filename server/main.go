// Command server is the API and web server for the medicine demand forecaster.
package main

import (
	"log"
	"net/http"
	"os"
	"path/filepath"
	"time"
)

func env(key, fallback string) string {
	if v := os.Getenv(key); v != "" {
		return v
	}
	return fallback
}

func main() {
	modelDir := env("MODEL_DIR", "model")
	store, err := OpenStore(env("DB_PATH", "app.db"))
	if err != nil {
		log.Fatal(err)
	}
	if n, err := store.SeedRecords(env("SEED_CSV", "../data/prescriptions.csv")); err != nil {
		log.Fatal("seeding records: ", err)
	} else if n > 0 {
		log.Printf("seeded %d records", n)
	}
	admin := env("ADMIN_USERNAME", "admin")
	if pw, err := store.EnsureAdmin(admin, os.Getenv("ADMIN_PASSWORD")); err != nil {
		log.Fatal("creating admin: ", err)
	} else if pw != "" {
		log.Printf("created admin %q with password %s (set ADMIN_PASSWORD to choose one)", admin, pw)
	}
	model, err := LoadModel(filepath.Join(modelDir, "model.json"))
	if err != nil {
		log.Fatal(err)
	}
	metrics, err := os.ReadFile(filepath.Join(modelDir, "metrics.json"))
	if err != nil {
		log.Fatal(err)
	}

	app := &App{store: store, model: model, metrics: metrics, secure: os.Getenv("SECURE_COOKIES") == "1"}
	addr := ":" + env("PORT", "8080")
	srv := &http.Server{Addr: addr, Handler: app.Routes(env("STATIC_DIR", "../web/dist")),
		ReadHeaderTimeout: 5 * time.Second, ReadTimeout: 15 * time.Second, WriteTimeout: 30 * time.Second}
	log.Printf("forecasting with %q; listening on %s", model.Name, addr)
	log.Fatal(srv.ListenAndServe())
}
