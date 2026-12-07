package main

import (
	"encoding/json"
	"fmt"
	"math"
	"os"
	"slices"
	"strconv"
	"time"
)

// Model is the forecaster chosen and exported by training/train.py: either a
// rule (average of chosen past months, optionally season-adjusted) or a tree ensemble.
type Model struct {
	Kind      string   `json:"kind"` // "rule" or "trees"
	Name      string   `json:"name"`
	Medicines []string `json:"medicines"`
	WetMonths []int    `json:"wet_months"`
	Horizon   int      `json:"horizon"`
	Inputs    []int    `json:"inputs"` // months back the method reads

	// rule
	Lags          []int              `json:"lags"`
	SeasonFactors map[string]float64 `json:"season_factors"` // "true" (wet) / "false" (dry)

	// trees
	Combine string  `json:"combine"` // "mean" (random forest) or "sum" (gradient boosting)
	Base    float64 `json:"base"`
	Scale   float64 `json:"scale"`
	Trees   []struct {
		Left      []int     `json:"left"`
		Right     []int     `json:"right"`
		Feature   []int     `json:"feature"`
		Threshold []float64 `json:"threshold"`
		Value     []float64 `json:"value"`
	} `json:"trees"`
}

func LoadModel(path string) (*Model, error) {
	b, err := os.ReadFile(path)
	if err != nil {
		return nil, err
	}
	var m Model
	if err := json.Unmarshal(b, &m); err != nil {
		return nil, fmt.Errorf("%s: %w", path, err)
	}
	switch {
	case m.Kind == "rule" && len(m.Lags) == 0, m.Kind == "trees" && len(m.Trees) == 0:
		return nil, fmt.Errorf("%s: empty %s model", path, m.Kind)
	case m.Kind != "rule" && m.Kind != "trees":
		return nil, fmt.Errorf("%s: unknown kind %q", path, m.Kind)
	}
	return &m, nil
}

func (m *Model) Wet(month time.Month) bool { return slices.Contains(m.WetMonths, int(month)) }

// MinHistory is how many past months the method needs.
func (m *Model) MinHistory() int { return max(3, slices.Max(m.Inputs)) }

// Next predicts one month from the history before it. wet is passed separately
// so a what-if can override the season.
func (m *Model) Next(history []float64, month time.Month, med int, wet bool) float64 {
	n := len(history)
	if m.Kind == "rule" {
		sum, past := 0.0, 0.0
		for _, lag := range m.Lags {
			sum += history[n-lag]
			past += m.SeasonFactors[strconv.FormatBool(m.Wet(monthBack(month, lag)))]
		}
		p := sum / float64(len(m.Lags))
		if len(m.SeasonFactors) > 0 { // must match rule_predict in training/train.py
			p *= m.SeasonFactors[strconv.FormatBool(wet)] / (past / float64(len(m.Lags)))
		}
		return math.Max(0, p)
	}
	lag12 := mean(history)
	if n >= 12 {
		lag12 = history[n-12]
	}
	return math.Max(0, m.predictTrees(m.row(month, wet, history[n-1], history[n-2], history[n-3], lag12, med)))
}

// row must stay in step with tree_features() in training/train.py.
func (m *Model) row(month time.Month, wet bool, lag1, lag2, lag3, lag12 float64, med int) []float64 {
	w := 0.0
	if wet {
		w = 1
	}
	x := []float64{float64(month), w, lag1, lag2, lag3, lag12, (lag1 + lag2 + lag3) / 3}
	onehot := make([]float64, len(m.Medicines))
	onehot[med] = 1
	return append(x, onehot...)
}

func (m *Model) predictTrees(x []float64) float64 {
	total := 0.0
	for _, t := range m.Trees {
		n := 0
		for t.Left[n] != -1 {
			// scikit-learn compares float32 inputs against its thresholds
			if float64(float32(x[t.Feature[n]])) <= t.Threshold[n] {
				n = t.Left[n]
			} else {
				n = t.Right[n]
			}
		}
		total += t.Value[n]
	}
	if m.Combine == "mean" {
		return total / float64(len(m.Trees))
	}
	return m.Base + m.Scale*total
}

// WhatIf predicts one month from the recent demand given per months-back, e.g. {2: 18}.
func (m *Model) WhatIf(medicine string, month time.Month, wet bool, recent map[int]float64) (float64, error) {
	med := slices.Index(m.Medicines, medicine)
	if med < 0 {
		return 0, fmt.Errorf("the model was not trained on %q", medicine)
	}
	h := make([]float64, 12)
	for _, lag := range m.Inputs {
		v, ok := recent[lag]
		if !ok {
			return 0, fmt.Errorf("demand %d months back is required", lag)
		}
		h[12-lag] = v
	}
	return m.Next(h, month, med, wet), nil
}

type Point struct {
	Month    string  `json:"month"` // YYYY-MM
	Packets  float64 `json:"packets"`
	Forecast bool    `json:"forecast"`
	Wet      bool    `json:"wet,omitempty"` // wet season, set on forecast months
}

// Forecast predicts the next n months after last, feeding each prediction back in as history.
func (m *Model) Forecast(medicine string, history []float64, last time.Time, n int) ([]Point, error) {
	med := slices.Index(m.Medicines, medicine)
	if med < 0 {
		return nil, fmt.Errorf("the model was not trained on %q", medicine)
	}
	if len(history) < m.MinHistory() {
		return nil, fmt.Errorf("%q needs at least %d months of history", medicine, m.MinHistory())
	}
	h := slices.Clone(history)
	out := make([]Point, 0, n)
	for i := 1; i <= n; i++ {
		month := last.AddDate(0, i, 0)
		p := m.Next(h, month.Month(), med, m.Wet(month.Month()))
		h = append(h, p)
		out = append(out, Point{Month: month.Format("2006-01"), Packets: math.Round(p*10) / 10, Forecast: true, Wet: m.Wet(month.Month())})
	}
	return out, nil
}

func monthBack(m time.Month, back int) time.Month { return time.Month((int(m)-1-back+120)%12 + 1) }

func mean(v []float64) float64 {
	s := 0.0
	for _, x := range v {
		s += x
	}
	return s / float64(len(v))
}
