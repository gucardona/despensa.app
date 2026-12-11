// Package forecast estimates how long an item lasts at home and how much of it to buy, from the
// household's diet and from the units it has used up. It is pure: no I/O, no clock.
package forecast

import (
	"cmp"
	"math"
	"slices"
	"time"
)

const (
	// MeasureWindow is how many of the latest qualifying finished units enter the measured rate.
	MeasureWindow = 5
	// MeasureMaxAgeDays is the oldest a finish may be, in days before today, to enter the measured rate.
	MeasureMaxAgeDays = 180
	// MinMeasures is the fewest qualifying units that give a measured rate.
	MinMeasures = 2
	// DisagreeMinMeasures is the fewest qualifying units before a disagreement with the diet is shown.
	DisagreeMinMeasures = 3
	// DisagreeRatio is how far apart, as a fraction of the larger, the two rates must be to disagree.
	DisagreeRatio = 0.25
	// WeighedStep is the step, in g or ml, that the amount to buy of a weighed item rounds up to.
	WeighedStep = 100
)

// Source names where the rate of an item comes from: "auto", "consumption" or "diet". On an item,
// "" means the casa's default.
type Source string

// Source values.
const (
	// SourceAuto uses the measured rate when there is one, else the diet rate.
	SourceAuto Source = "auto"
	// SourceConsumption prefers the measured rate.
	SourceConsumption Source = "consumption"
	// SourceDiet prefers the diet rate.
	SourceDiet Source = "diet"
)

// day is the length of one calendar day; dates are midnight UTC.
const day = 24 * time.Hour

// eps is the float tolerance applied before rounding days left down and amounts to buy up, so that a
// result that is exact on paper (6 days, 1 pack) is not pushed to the next integer by float noise.
const eps = 1e-9

// Unit is one physical unit of an item, at home or finished.
type Unit struct {
	ID         int64     // ordering tiebreak (oldest first)
	Content    int64     // base units (g, ml, un)
	Origin     string    // "purchase" | "initial"
	AcquiredOn time.Time // midnight UTC of the date
	FinishedOn time.Time // zero = at home
	FinishSeq  int64     // orders finishes on the same date
	EndReason  string    // "used" | "adjusted" | "discarded" | ""
}

// DietEntry is what the household eats of an item at one meal, in base units as eaten.
type DietEntry struct {
	Amount      int64 // household total for the meal, in base units as eaten
	DaysPerWeek int   // 1..7
}

// Input is everything Compute needs for one item.
type Input struct {
	Units       []Unit      // every unit of the item, at home or finished, in any order
	Diet        []DietEntry // the item's diet entries; none = no diet rate
	YieldBp     int64       // cooked/raw yield in basis points; 0 = none
	UnitContent int64       // the item's default content of one unit, in base units
	Weighed     bool        // bought loose: to buy is a weight, not a count of units
	ItemSource  Source      // the item's source; "" = the casa's
	CasaSource  Source      // the casa's default source
	PeriodDays  int         // days the shopping list must cover
	Today       time.Time   // must be a date at midnight UTC (callers truncate)
}

// Result is the forecast of one item.
type Result struct {
	DietRate     float64 // base units per day; 0 when HasDiet is false
	HasDiet      bool
	MeasuredRate float64 // base units per day; 0 when HasMeasured is false
	HasMeasured  bool
	Measures     int     // units that entered the measured rate
	Used         Source  // "consumption" | "diet" | "" (no forecast)
	Rate         float64 // the rate of Used
	UnitsAtHome  int
	Stock        float64 // estimated base units at home (open unit partially)
	DaysLeft     int     // -1 when no forecast
	Disagree     bool
	ToBuy        int64 // units (packaged) or base units rounded up to WeighedStep (weighed); 0 = nothing
}

// Compute returns the forecast for one item: its diet and measured rates, the one in use, the
// estimated stock, the days it lasts and how much to buy for the period.
func Compute(in Input) Result {
	var r Result
	r.DietRate, r.HasDiet = dietRate(in.Diet, in.YieldBp)

	var finished, atHome []Unit
	for _, u := range in.Units {
		if u.FinishedOn.IsZero() {
			atHome = append(atHome, u)
		} else {
			finished = append(finished, u)
		}
	}
	slices.SortFunc(finished, func(a, b Unit) int {
		return cmp.Or(a.FinishedOn.Compare(b.FinishedOn), cmp.Compare(a.FinishSeq, b.FinishSeq), cmp.Compare(a.ID, b.ID))
	})
	r.MeasuredRate, r.Measures = measuredRate(finished, in.Today)
	r.HasMeasured = r.Measures >= MinMeasures
	if !r.HasMeasured {
		r.MeasuredRate = 0
	}

	r.Used, r.Rate = chooseSource(in.ItemSource, in.CasaSource, r)
	if r.Rate <= 0 {
		r.Used, r.Rate = "", 0
	}
	r.Disagree = r.HasDiet && r.HasMeasured && r.Measures >= DisagreeMinMeasures &&
		math.Abs(r.DietRate-r.MeasuredRate) > DisagreeRatio*math.Max(r.DietRate, r.MeasuredRate)

	var lastFinish time.Time
	if len(finished) > 0 {
		lastFinish = finished[len(finished)-1].FinishedOn
	}
	r.UnitsAtHome = len(atHome)
	r.Stock = stock(atHome, lastFinish, r.Rate, in.Today)

	r.DaysLeft = -1
	if r.Used == "" {
		return r
	}
	r.DaysLeft = int(math.Floor(r.Stock/r.Rate + eps))
	r.ToBuy = toBuy(math.Max(0, r.Rate*float64(in.PeriodDays)-r.Stock), in.UnitContent, in.Weighed)
	return r
}

// dietRate returns Σ amount × days per week / 7, divided by the yield when set, and whether there
// are any entries.
func dietRate(diet []DietEntry, yieldBp int64) (float64, bool) {
	if len(diet) == 0 {
		return 0, false
	}
	var sum float64
	for _, e := range diet {
		sum += float64(e.Amount) * float64(e.DaysPerWeek) / 7
	}
	if yieldBp > 0 {
		sum /= float64(yieldBp) / 10000
	}
	return sum, true
}

// measuredRate returns Σ content / max(1, Σ days) over the last MeasureWindow purchased, used units
// finished within MeasureMaxAgeDays of today, and how many units entered it. finished must be
// sorted by (FinishedOn, FinishSeq, ID); every finished unit bounds the start of the next one.
func measuredRate(finished []Unit, today time.Time) (float64, int) {
	type span struct{ content, days int64 }
	var spans []span
	var prev time.Time
	for _, u := range finished {
		start := u.AcquiredOn
		if prev.After(start) {
			start = prev
		}
		prev = u.FinishedOn
		if u.Origin != "purchase" || u.EndReason != "used" || daysBetween(u.FinishedOn, today) > MeasureMaxAgeDays {
			continue
		}
		spans = append(spans, span{u.Content, max(0, daysBetween(start, u.FinishedOn))})
	}
	if len(spans) > MeasureWindow {
		spans = spans[len(spans)-MeasureWindow:]
	}
	var content, days int64
	for _, s := range spans {
		content += s.content
		days += s.days
	}
	return float64(content) / float64(max(1, days)), len(spans)
}

// chooseSource picks the rate in use: the item's source, else the casa's; auto and consumption
// prefer the measured rate, diet prefers the diet rate, and either falls back to the other.
func chooseSource(item, casa Source, r Result) (Source, float64) {
	s := item
	if s == "" {
		s = casa
	}
	if s == SourceDiet {
		if r.HasDiet {
			return SourceDiet, r.DietRate
		}
		if r.HasMeasured {
			return SourceConsumption, r.MeasuredRate
		}
		return "", 0
	}
	if r.HasMeasured {
		return SourceConsumption, r.MeasuredRate
	}
	if r.HasDiet {
		return SourceDiet, r.DietRate
	}
	return "", 0
}

// stock estimates the base units at home: the oldest unit at home is the open one and has used
// rate × days since it started (when it was acquired or the last unit ran out, whichever is later);
// the others count whole. Without a rate, the open unit counts whole too.
func stock(atHome []Unit, lastFinish time.Time, rate float64, today time.Time) float64 {
	if len(atHome) == 0 {
		return 0
	}
	open := slices.MinFunc(atHome, func(a, b Unit) int {
		return cmp.Or(a.AcquiredOn.Compare(b.AcquiredOn), cmp.Compare(a.ID, b.ID))
	})
	var total float64
	for _, u := range atHome {
		total += float64(u.Content)
	}
	if rate <= 0 {
		return total
	}
	start := open.AcquiredOn
	if lastFinish.After(start) {
		start = lastFinish
	}
	elapsed := float64(max(0, daysBetween(start, today)))
	rest := math.Max(0, float64(open.Content)-rate*elapsed)
	return total - float64(open.Content) + rest
}

// toBuy turns the base units needed into units to buy (packaged, rounded up) or base units rounded
// up to WeighedStep (weighed). eps keeps float noise from adding a whole extra unit.
func toBuy(need float64, unitContent int64, weighed bool) int64 {
	if need <= eps {
		return 0
	}
	if weighed {
		return int64(math.Ceil(need/WeighedStep-eps)) * WeighedStep
	}
	if unitContent <= 0 {
		return 0
	}
	return int64(math.Ceil(need/float64(unitContent) - eps))
}

// daysBetween returns the whole days from a to b (negative when b is before a).
func daysBetween(a, b time.Time) int64 {
	return int64(math.Round(float64(b.Sub(a)) / float64(day)))
}
