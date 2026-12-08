package main

import (
	"crypto/rand"
	"database/sql"
	"encoding/csv"
	"encoding/hex"
	"errors"
	"fmt"
	"os"
	"strconv"
	"time"

	"golang.org/x/crypto/bcrypt"
	_ "modernc.org/sqlite"
)

const schema = `
CREATE TABLE IF NOT EXISTS users (
	id INTEGER PRIMARY KEY,
	username TEXT NOT NULL UNIQUE,
	password_hash TEXT NOT NULL,
	role TEXT NOT NULL CHECK (role IN ('admin', 'staff'))
);
CREATE TABLE IF NOT EXISTS sessions (
	token TEXT PRIMARY KEY,
	user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
	expires_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS records (
	id INTEGER PRIMARY KEY,
	patient TEXT NOT NULL,
	medicine TEXT NOT NULL,
	disease TEXT NOT NULL,
	variety TEXT NOT NULL,
	packets INTEGER NOT NULL CHECK (packets > 0),
	date TEXT NOT NULL, -- YYYY-MM-DD
	season TEXT NOT NULL CHECK (season IN ('Wet', 'Dry'))
);
CREATE INDEX IF NOT EXISTS records_medicine_date ON records (medicine, date);
`

type Store struct{ db *sql.DB }

type User struct {
	ID       int64  `json:"id"`
	Username string `json:"username"`
	Role     string `json:"role"`
}

type Record struct {
	ID       int64  `json:"id"`
	Patient  string `json:"patient"`
	Medicine string `json:"medicine"`
	Disease  string `json:"disease"`
	Variety  string `json:"variety"`
	Packets  int    `json:"packets"`
	Date     string `json:"date"`
	Season   string `json:"season"`
}

func (r Record) Validate() error {
	switch {
	case r.Patient == "" || r.Medicine == "" || r.Disease == "" || r.Variety == "":
		return errors.New("patient, medicine, disease and variety are required")
	case r.Packets < 1 || r.Packets > 1000:
		return errors.New("packets must be between 1 and 1000")
	case r.Season != "Wet" && r.Season != "Dry":
		return errors.New("season must be Wet or Dry")
	}
	d, err := time.Parse(time.DateOnly, r.Date)
	if err != nil {
		return errors.New("date must be YYYY-MM-DD")
	}
	// a day of slack: the server runs on UTC, and the person typing may already be on tomorrow
	if d.Year() < 1990 || d.After(time.Now().Add(24*time.Hour)) {
		return errors.New("date must be between 1990 and today")
	}
	return nil
}

var ErrNotFound = errors.New("not found")

func OpenStore(path string) (*Store, error) {
	db, err := sql.Open("sqlite", path+"?_pragma=foreign_keys(1)&_pragma=journal_mode(WAL)&_pragma=busy_timeout(5000)")
	if err != nil {
		return nil, err
	}
	db.SetMaxOpenConns(1) // SQLite has one writer; this avoids SQLITE_BUSY under load
	if _, err := db.Exec(schema); err != nil {
		return nil, fmt.Errorf("schema: %w", err)
	}
	return &Store{db}, nil
}

// SeedRecords loads the historical CSV the first time the database is created.
func (s *Store) SeedRecords(csvPath string) (int, error) {
	var n int
	if err := s.db.QueryRow(`SELECT count(*) FROM records`).Scan(&n); err != nil || n > 0 {
		return 0, err
	}
	f, err := os.Open(csvPath)
	if err != nil {
		return 0, err
	}
	defer f.Close()
	rows, err := csv.NewReader(f).ReadAll()
	if err != nil {
		return 0, err
	}
	tx, err := s.db.Begin()
	if err != nil {
		return 0, err
	}
	defer tx.Rollback()
	for i, row := range rows[1:] { // Patient Name, Medicine, Disease, Variety, Quantity(Packets), Date, Season
		qty, err := strconv.Atoi(row[4])
		if err != nil {
			return 0, fmt.Errorf("row %d: %w", i+2, err)
		}
		d, err := time.Parse("1/2/2006", row[5])
		if err != nil {
			return 0, fmt.Errorf("row %d: %w", i+2, err)
		}
		if _, err := tx.Exec(`INSERT INTO records (patient, medicine, disease, variety, packets, date, season) VALUES (?,?,?,?,?,?,?)`,
			row[0], row[1], row[2], row[3], qty, d.Format(time.DateOnly), row[6]); err != nil {
			return 0, err
		}
	}
	return len(rows) - 1, tx.Commit()
}

// EnsureAdmin creates the first admin if there are no users. It returns the
// generated password when none was given, so the operator can sign in once.
func (s *Store) EnsureAdmin(username, password string) (generated string, err error) {
	var n int
	if err := s.db.QueryRow(`SELECT count(*) FROM users`).Scan(&n); err != nil || n > 0 {
		return "", err
	}
	if password == "" {
		password = randomToken(9)
		generated = password
	}
	_, err = s.CreateUser(username, password, "admin")
	return generated, err
}

func (s *Store) CreateUser(username, password, role string) (User, error) {
	if len(username) < 3 || len(password) < 8 {
		return User{}, errors.New("username needs 3+ characters and password 8+")
	}
	if role != "admin" && role != "staff" {
		return User{}, errors.New("role must be admin or staff")
	}
	hash, err := bcrypt.GenerateFromPassword([]byte(password), bcrypt.DefaultCost)
	if err != nil {
		return User{}, err
	}
	res, err := s.db.Exec(`INSERT INTO users (username, password_hash, role) VALUES (?,?,?)`, username, hash, role)
	if err != nil {
		return User{}, fmt.Errorf("username %q is taken", username)
	}
	id, _ := res.LastInsertId()
	return User{id, username, role}, nil
}

func (s *Store) Users() ([]User, error) {
	rows, err := s.db.Query(`SELECT id, username, role FROM users ORDER BY id`)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []User{}
	for rows.Next() {
		var u User
		if err := rows.Scan(&u.ID, &u.Username, &u.Role); err != nil {
			return nil, err
		}
		out = append(out, u)
	}
	return out, rows.Err()
}

func (s *Store) DeleteUser(id int64) error {
	var admins int
	s.db.QueryRow(`SELECT count(*) FROM users WHERE role='admin' AND id<>?`, id).Scan(&admins)
	if admins == 0 {
		return errors.New("cannot delete the last admin")
	}
	return affected(s.db.Exec(`DELETE FROM users WHERE id=?`, id))
}

// Login checks the password and opens a session that lasts 12 hours.
func (s *Store) Login(username, password string) (string, User, error) {
	var u User
	var hash string
	err := s.db.QueryRow(`SELECT id, username, role, password_hash FROM users WHERE username=?`, username).Scan(&u.ID, &u.Username, &u.Role, &hash)
	if err != nil || bcrypt.CompareHashAndPassword([]byte(hash), []byte(password)) != nil {
		return "", User{}, errors.New("wrong username or password")
	}
	token := randomToken(32)
	_, err = s.db.Exec(`INSERT INTO sessions (token, user_id, expires_at) VALUES (?,?,?)`, token, u.ID, time.Now().Add(12*time.Hour).Unix())
	return token, u, err
}

func (s *Store) SessionUser(token string) (User, error) {
	var u User
	err := s.db.QueryRow(`SELECT u.id, u.username, u.role FROM sessions s JOIN users u ON u.id = s.user_id
		WHERE s.token=? AND s.expires_at > ?`, token, time.Now().Unix()).Scan(&u.ID, &u.Username, &u.Role)
	return u, err
}

func (s *Store) Logout(token string) {
	s.db.Exec(`DELETE FROM sessions WHERE token=? OR expires_at <= ?`, token, time.Now().Unix())
}

func (s *Store) Records(medicine string, limit, offset int) ([]Record, int, error) {
	where, args := "", []any{}
	if medicine != "" {
		where, args = " WHERE medicine=?", append(args, medicine)
	}
	var total int
	if err := s.db.QueryRow(`SELECT count(*) FROM records`+where, args...).Scan(&total); err != nil {
		return nil, 0, err
	}
	rows, err := s.db.Query(`SELECT id, patient, medicine, disease, variety, packets, date, season FROM records`+where+
		` ORDER BY date DESC, id DESC LIMIT ? OFFSET ?`, append(args, limit, offset)...)
	if err != nil {
		return nil, 0, err
	}
	defer rows.Close()
	out := []Record{}
	for rows.Next() {
		var r Record
		if err := rows.Scan(&r.ID, &r.Patient, &r.Medicine, &r.Disease, &r.Variety, &r.Packets, &r.Date, &r.Season); err != nil {
			return nil, 0, err
		}
		out = append(out, r)
	}
	return out, total, rows.Err()
}

func (s *Store) AddRecord(r Record) (Record, error) {
	r.Medicine = s.spelling(r.Medicine, 0)
	res, err := s.db.Exec(`INSERT INTO records (patient, medicine, disease, variety, packets, date, season) VALUES (?,?,?,?,?,?,?)`,
		r.Patient, r.Medicine, r.Disease, r.Variety, r.Packets, r.Date, r.Season)
	if err != nil {
		return r, err
	}
	r.ID, _ = res.LastInsertId()
	return r, nil
}

// spelling returns the name as other records already write it, so capital letters do not split a medicine.
// The record being edited is left out, so the only record of a medicine can still be recapitalised.
func (s *Store) spelling(medicine string, editing int64) string {
	known := medicine
	s.db.QueryRow(`SELECT medicine FROM records WHERE medicine=? COLLATE NOCASE AND id!=? LIMIT 1`, medicine, editing).Scan(&known)
	return known
}

func (s *Store) UpdateRecord(r *Record) error {
	r.Medicine = s.spelling(r.Medicine, r.ID)
	return affected(s.db.Exec(`UPDATE records SET patient=?, medicine=?, disease=?, variety=?, packets=?, date=?, season=? WHERE id=?`,
		r.Patient, r.Medicine, r.Disease, r.Variety, r.Packets, r.Date, r.Season, r.ID))
}

func (s *Store) DeleteRecord(id int64) error {
	return affected(s.db.Exec(`DELETE FROM records WHERE id=?`, id))
}

type Medicine struct {
	Name     string   `json:"name"`
	Diseases []string `json:"diseases"`
	Packets  int      `json:"packets"`
	Records  int      `json:"records"`
	// packets per disease, to split a medicine's forecast between the diseases it treats
	DiseasePackets map[string]int `json:"disease_packets"`
}

func (s *Store) Medicines() ([]Medicine, error) {
	// most used disease first: the record form fills that one in
	rows, err := s.db.Query(`SELECT medicine, disease, sum(packets), count(*) FROM records GROUP BY 1, 2 ORDER BY 1, 3 DESC, 2`)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []Medicine{}
	for rows.Next() {
		var name, disease string
		var packets, records int
		if err := rows.Scan(&name, &disease, &packets, &records); err != nil {
			return nil, err
		}
		if len(out) == 0 || out[len(out)-1].Name != name {
			out = append(out, Medicine{Name: name, DiseasePackets: map[string]int{}})
		}
		m := &out[len(out)-1]
		m.Diseases = append(m.Diseases, disease)
		m.DiseasePackets[disease] = packets
		m.Packets += packets
		m.Records += records
	}
	return out, rows.Err()
}

// Monthly returns packets per calendar month for one medicine, with months that have no records as 0.
// More than a year with nothing at all splits the history: the newest part is used once it spans
// 6 months, and until then the part with the most records, so one stray entry cannot zero a forecast.
func (s *Store) Monthly(medicine string) ([]Point, error) {
	rows, err := s.db.Query(`SELECT substr(date, 1, 7), sum(packets), count(*) FROM records WHERE medicine=? GROUP BY 1 ORDER BY 1`, medicine)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	type stretch struct {
		first, last time.Time
		records     int
	}
	byMonth := map[string]float64{}
	var parts []stretch
	for rows.Next() {
		var m string
		var p float64
		var n int
		if err := rows.Scan(&m, &p, &n); err != nil {
			return nil, err
		}
		t, err := time.Parse("2006-01", m)
		if err != nil {
			return nil, err
		}
		byMonth[m] = p
		if len(parts) == 0 || t.After(parts[len(parts)-1].last.AddDate(0, 13, 0)) {
			parts = append(parts, stretch{first: t, last: t})
		}
		parts[len(parts)-1].last = t
		parts[len(parts)-1].records += n
	}
	if err := rows.Err(); err != nil || len(parts) == 0 {
		return nil, err
	}
	use := parts[len(parts)-1]
	if use.last.Before(use.first.AddDate(0, 5, 0)) {
		for _, p := range parts {
			if p.records > use.records {
				use = p
			}
		}
	}
	out := []Point{}
	for t := use.first; !t.After(use.last); t = t.AddDate(0, 1, 0) {
		k := t.Format("2006-01")
		out = append(out, Point{Month: k, Packets: byMonth[k]})
	}
	return out, nil
}

func affected(res sql.Result, err error) error {
	if err != nil {
		return err
	}
	if n, _ := res.RowsAffected(); n == 0 {
		return ErrNotFound
	}
	return nil
}

func randomToken(n int) string {
	b := make([]byte, n)
	rand.Read(b)
	return hex.EncodeToString(b)
}
