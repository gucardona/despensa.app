package forecast

import (
	"math"
	"testing"
	"time"
)

// rice is the content of one rice pack in grams, used by most cases.
const rice = 5000

// d returns 2026-01-01 UTC plus n days.
func d(n int) time.Time {
	return time.Date(2026, 1, 1, 0, 0, 0, 0, time.UTC).AddDate(0, 0, n)
}

// used returns a purchased unit of rice acquired on day acq and used up on day fin.
func used(id int64, acq, fin int) Unit {
	return Unit{
		ID: id, Content: rice, Origin: "purchase",
		AcquiredOn: d(acq), FinishedOn: d(fin), FinishSeq: id, EndReason: "used",
	}
}

// home returns a purchased unit of rice acquired on day acq and still at home.
func home(id int64, acq int) Unit {
	return Unit{ID: id, Content: rice, Origin: "purchase", AcquiredOn: d(acq)}
}

// near reports whether a and b differ by less than a small epsilon.
func near(a, b float64) bool {
	return math.Abs(a-b) < 1e-6
}

// TestDietRateWithYieldAndWeekdays checks diet rate = Σ amount × days/7, divided by yield.
func TestDietRateWithYieldAndWeekdays(t *testing.T) {
	t.Parallel()
	r := Compute(Input{
		Diet:        []DietEntry{{Amount: 200, DaysPerWeek: 7}, {Amount: 200, DaysPerWeek: 5}},
		YieldBp:     25000,
		UnitContent: rice,
		Today:       d(0),
	})
	want := (200 + 200*5.0/7) / 2.5 // 137.142857…
	if !r.HasDiet || !near(r.DietRate, want) {
		t.Fatalf("diet = %v %v, want true %v", r.HasDiet, r.DietRate, want)
	}
}

// TestDietRateWithoutYield checks that a zero yield leaves the eaten amount unchanged.
func TestDietRateWithoutYield(t *testing.T) {
	t.Parallel()
	r := Compute(Input{Diet: []DietEntry{{Amount: 70, DaysPerWeek: 7}}, UnitContent: rice, Today: d(0)})
	if !r.HasDiet || !near(r.DietRate, 70) {
		t.Fatalf("diet = %v %v, want true 70", r.HasDiet, r.DietRate)
	}
	if r = Compute(Input{UnitContent: rice, Today: d(0)}); r.HasDiet || r.DietRate != 0 {
		t.Fatalf("no entries: diet = %v %v, want false 0", r.HasDiet, r.DietRate)
	}
}

// TestTwoPacksBoughtTogether: B starts when A ran out (d10), so Σdays = 10 + 10 = 20; 10000/20 = 500.
func TestTwoPacksBoughtTogether(t *testing.T) {
	t.Parallel()
	r := Compute(Input{Units: []Unit{used(1, 0, 10), used(2, 0, 20)}, UnitContent: rice, Today: d(20)})
	if !r.HasMeasured || r.Measures != 2 || !near(r.MeasuredRate, 500) {
		t.Fatalf("measured = %v %d %v, want true 2 500", r.HasMeasured, r.Measures, r.MeasuredRate)
	}
}

// TestGapWhileMissingIsIgnored: B starts at its purchase (d15), not at A's finish (d10); 10000/(10+10) = 500.
func TestGapWhileMissingIsIgnored(t *testing.T) {
	t.Parallel()
	r := Compute(Input{Units: []Unit{used(1, 0, 10), used(2, 15, 25)}, UnitContent: rice, Today: d(25)})
	if !r.HasMeasured || !near(r.MeasuredRate, 500) {
		t.Fatalf("measured = %v %v, want true 500", r.HasMeasured, r.MeasuredRate)
	}
}

// TestOneMeasureIsNotEnough: fewer than MinMeasures qualifying units give no measured rate.
func TestOneMeasureIsNotEnough(t *testing.T) {
	t.Parallel()
	r := Compute(Input{Units: []Unit{used(1, 0, 10)}, UnitContent: rice, Today: d(10)})
	if r.HasMeasured || r.MeasuredRate != 0 || r.Measures != 1 {
		t.Fatalf("measured = %v %d %v, want false 1 0", r.HasMeasured, r.Measures, r.MeasuredRate)
	}
}

// TestInitialAdjustedDiscardedDoNotMeasureButBound: I and D do not count but set boundaries,
// so A runs d10→d20 and B d22→d32; 10000/20 = 500.
func TestInitialAdjustedDiscardedDoNotMeasureButBound(t *testing.T) {
	t.Parallel()
	initial := Unit{ID: 1, Content: rice, Origin: "initial", AcquiredOn: d(0), FinishedOn: d(10), FinishSeq: 1, EndReason: "used"}
	a := used(2, 0, 20)
	discarded := Unit{ID: 3, Content: rice, Origin: "purchase", AcquiredOn: d(0), FinishedOn: d(22), FinishSeq: 3, EndReason: "discarded"}
	adjusted := Unit{ID: 5, Content: rice, Origin: "purchase", AcquiredOn: d(0), FinishedOn: d(40), FinishSeq: 5, EndReason: "adjusted"}
	b := used(4, 0, 32)
	r := Compute(Input{Units: []Unit{b, adjusted, discarded, a, initial}, UnitContent: rice, Today: d(40)})
	if r.Measures != 2 || !near(r.MeasuredRate, 500) {
		t.Fatalf("measured = %d %v, want 2 500", r.Measures, r.MeasuredRate)
	}
}

// TestOnlyLastFiveWithin180Days: of 7 back-to-back units (10 days each) and one 200 days old,
// only the last 5 count; 25000/50 = 500.
func TestOnlyLastFiveWithin180Days(t *testing.T) {
	t.Parallel()
	units := []Unit{used(100, -140, -130)} // finished d-130, 200 days before Today
	for i := range 7 {
		units = append(units, used(int64(i+1), i*10, i*10+10))
	}
	r := Compute(Input{Units: units, UnitContent: rice, Today: d(70)})
	if r.Measures != 5 || !near(r.MeasuredRate, 500) {
		t.Fatalf("measured = %d %v, want 5 500", r.Measures, r.MeasuredRate)
	}
}

// TestFinishesOlderThan180DaysAreIgnored: Today − FinishedOn ≤ 180 counts, 190 does not;
// d70 and d80 count (5000/10 each) → 2 measures, 500.
func TestFinishesOlderThan180DaysAreIgnored(t *testing.T) {
	t.Parallel()
	units := []Unit{used(1, 50, 60), used(2, 60, 70), used(3, 70, 80)}
	r := Compute(Input{Units: units, UnitContent: rice, Today: d(250)})
	if r.Measures != 2 || !near(r.MeasuredRate, 500) {
		t.Fatalf("measured = %d %v, want 2 500", r.Measures, r.MeasuredRate)
	}
	if r = Compute(Input{Units: units, UnitContent: rice, Today: d(251)}); r.HasMeasured || r.Measures != 1 {
		t.Fatalf("a day later: measured = %v %d, want false 1", r.HasMeasured, r.Measures)
	}
}

// TestSameDayFinishCountsZeroDays: B starts at max(d0, d10) = d10 and ends d10 (0 days); 10000/10 = 1000.
func TestSameDayFinishCountsZeroDays(t *testing.T) {
	t.Parallel()
	r := Compute(Input{Units: []Unit{used(2, 0, 10), used(1, 0, 10)}, UnitContent: rice, Today: d(10)})
	if r.Measures != 2 || !near(r.MeasuredRate, 1000) {
		t.Fatalf("measured = %d %v, want 2 1000", r.Measures, r.MeasuredRate)
	}
}

// TestAllZeroDaysCountsAtLeastOneDay: Σdays is at least 1, so 10000/max(1, 0) = 10000.
func TestAllZeroDaysCountsAtLeastOneDay(t *testing.T) {
	t.Parallel()
	r := Compute(Input{Units: []Unit{used(1, 10, 10), used(2, 10, 10)}, UnitContent: rice, Today: d(10)})
	if !near(r.MeasuredRate, 10000) {
		t.Fatalf("measured = %v, want 10000", r.MeasuredRate)
	}
}

// TestOpenUnitIsPartlyUsed: rest = 5000 − 500 × (d26 − d20) = 2000; days left = floor(2000/500) = 4.
func TestOpenUnitIsPartlyUsed(t *testing.T) {
	t.Parallel()
	units := []Unit{used(1, 0, 10), used(2, 0, 20), home(3, 20)}
	r := Compute(Input{Units: units, UnitContent: rice, PeriodDays: 7, Today: d(26)})
	if r.Used != "consumption" || r.UnitsAtHome != 1 || !near(r.Stock, 2000) || r.DaysLeft != 4 {
		t.Fatalf("got used %q home %d stock %v days %d, want consumption 1 2000 4", r.Used, r.UnitsAtHome, r.Stock, r.DaysLeft)
	}
}

// TestOpenUnitStartsAtLastFinish: the open unit bought d0 starts when the last one ran out (d20);
// rest = 5000 − 500 × 2 = 4000, plus a full pack = 9000; the oldest unfinished is the open one.
func TestOpenUnitStartsAtLastFinish(t *testing.T) {
	t.Parallel()
	units := []Unit{used(1, 0, 10), used(2, 0, 20), home(4, 21), home(3, 0)}
	r := Compute(Input{Units: units, UnitContent: rice, Today: d(22)})
	if r.UnitsAtHome != 2 || !near(r.Stock, 9000) || r.DaysLeft != 18 {
		t.Fatalf("got home %d stock %v days %d, want 2 9000 18", r.UnitsAtHome, r.Stock, r.DaysLeft)
	}
}

// TestOpenUnitRestIsNeverNegative: rest = max(0, 5000 − 500 × 30) = 0.
func TestOpenUnitRestIsNeverNegative(t *testing.T) {
	t.Parallel()
	units := []Unit{used(1, 0, 10), used(2, 0, 20), home(3, 20)}
	r := Compute(Input{Units: units, UnitContent: rice, PeriodDays: 7, Today: d(50)})
	if r.Stock != 0 || r.DaysLeft != 0 || r.ToBuy != 1 {
		t.Fatalf("got stock %v days %d buy %d, want 0 0 1", r.Stock, r.DaysLeft, r.ToBuy)
	}
}

// TestNoRateCountsOpenUnitWhole: without a rate the open unit counts whole and there is no forecast.
func TestNoRateCountsOpenUnitWhole(t *testing.T) {
	t.Parallel()
	r := Compute(Input{Units: []Unit{home(1, 0), home(2, 0)}, UnitContent: rice, PeriodDays: 7, Today: d(30)})
	if r.UnitsAtHome != 2 || !near(r.Stock, 10000) || r.DaysLeft != -1 || r.Used != "" || r.Rate != 0 || r.ToBuy != 0 {
		t.Fatalf("got %+v, want home 2 stock 10000 days -1 used \"\" buy 0", r)
	}
}

// TestSourceChoiceAndFallback: item source wins over casa; auto/consumption prefer measured, diet prefers
// diet; a chosen source without a rate falls back to the other.
func TestSourceChoiceAndFallback(t *testing.T) {
	t.Parallel()
	measured := []Unit{used(1, 0, 10), used(2, 10, 20)} // 500/day
	diet := []DietEntry{{Amount: 300, DaysPerWeek: 7}}  // 300/day
	tests := []struct {
		name       string
		units      []Unit
		diet       []DietEntry
		item, casa Source
		want       Source
		wantRate   float64
	}{
		{"casa auto", measured, diet, "", "auto", "consumption", 500},
		{"casa empty means auto", measured, diet, "", "", "consumption", 500},
		{"casa diet", measured, diet, "", "diet", "diet", 300},
		{"item diet over casa auto", measured, diet, "diet", "auto", "diet", 300},
		{"item consumption over casa diet", measured, diet, "consumption", "diet", "consumption", 500},
		{"consumption without measures", nil, diet, "consumption", "auto", "diet", 300},
		{"auto without measures", nil, diet, "auto", "auto", "diet", 300},
		{"diet without entries", measured, nil, "diet", "auto", "consumption", 500},
		{"neither", nil, nil, "", "auto", "", 0},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			t.Parallel()
			r := Compute(Input{
				Units: tt.units, Diet: tt.diet, UnitContent: rice,
				ItemSource: tt.item, CasaSource: tt.casa, PeriodDays: 7, Today: d(20),
			})
			if r.Used != tt.want || !near(r.Rate, tt.wantRate) {
				t.Fatalf("used %q rate %v, want %q %v", r.Used, r.Rate, tt.want, tt.wantRate)
			}
		})
	}
}

// TestToBuyRoundsUp: need = 500 × 7 − 1000 = 2500; ceil(2500/5000) = 1.
func TestToBuyRoundsUp(t *testing.T) {
	t.Parallel()
	// Rate 500 from the diet; one open 1000 g unit bought today counts 1000 − 500 × 0 = 1000.
	units := []Unit{{ID: 1, Content: 1000, Origin: "purchase", AcquiredOn: d(0)}}
	r := Compute(Input{
		Units: units, Diet: []DietEntry{{Amount: 500, DaysPerWeek: 7}},
		UnitContent: rice, PeriodDays: 7, Today: d(0),
	})
	if !near(r.Stock, 1000) || r.ToBuy != 1 {
		t.Fatalf("stock %v buy %d, want 1000 1", r.Stock, r.ToBuy)
	}
}

// TestToBuyCoversExactNeed: rate 1000 × 5/7 per day over 21 days needs exactly 15000 g = 3 packs, though the
// float product is 15000.000000000002.
func TestToBuyCoversExactNeed(t *testing.T) {
	t.Parallel()
	r := Compute(Input{
		Diet: []DietEntry{{Amount: 1000, DaysPerWeek: 5}}, UnitContent: rice, PeriodDays: 21, Today: d(0),
	})
	if r.ToBuy != 3 {
		t.Fatalf("buy %d, want 3", r.ToBuy)
	}
}

// TestDaysLeftToleratesFloatNoise: rate = 2000/18 per day; the open pack started d18, so at d21
// stock = 1000 − 3 × 2000/18 = 666.67 and days left = floor(6.0) = 6, not 5.
func TestDaysLeftToleratesFloatNoise(t *testing.T) {
	t.Parallel()
	a, b := used(1, 0, 0), used(2, 0, 18)
	a.Content, b.Content = 1000, 1000
	open := Unit{ID: 3, Content: 1000, Origin: "purchase", AcquiredOn: d(18)}
	r := Compute(Input{Units: []Unit{a, b, open}, UnitContent: 1000, PeriodDays: 7, Today: d(21)})
	if r.DaysLeft != 6 {
		t.Fatalf("days left %d, want 6 (stock %v rate %v)", r.DaysLeft, r.Stock, r.Rate)
	}
}

// TestZeroRateIsNoForecast: a rate of 0 (diet entries with no amount) is no forecast, not a division by zero.
func TestZeroRateIsNoForecast(t *testing.T) {
	t.Parallel()
	r := Compute(Input{
		Units: []Unit{home(1, 0)}, Diet: []DietEntry{{Amount: 0, DaysPerWeek: 7}},
		UnitContent: rice, PeriodDays: 7, Today: d(0),
	})
	if r.Used != "" || r.Rate != 0 || r.DaysLeft != -1 || r.ToBuy != 0 || !near(r.Stock, rice) {
		t.Fatalf("got %+v, want used \"\" rate 0 days -1 buy 0 stock 5000", r)
	}
}

// TestToBuyWeighed: need = 150 × 7 − 0 = 1050; rounded up to 100 → 1100.
func TestToBuyWeighed(t *testing.T) {
	t.Parallel()
	r := Compute(Input{
		Diet: []DietEntry{{Amount: 150, DaysPerWeek: 7}}, UnitContent: 1000, Weighed: true, PeriodDays: 7, Today: d(0),
	})
	if r.ToBuy != 1100 {
		t.Fatalf("buy %d, want 1100", r.ToBuy)
	}
}

// TestToBuyNothingWhenStockCovers: need = max(0, 500 × 7 − 10000) = 0.
func TestToBuyNothingWhenStockCovers(t *testing.T) {
	t.Parallel()
	r := Compute(Input{
		Units: []Unit{home(1, 0), home(2, 0)}, Diet: []DietEntry{{Amount: 500, DaysPerWeek: 7}},
		UnitContent: rice, PeriodDays: 7, Today: d(0),
	})
	if r.ToBuy != 0 || r.DaysLeft != 20 {
		t.Fatalf("buy %d days %d, want 0 20", r.ToBuy, r.DaysLeft)
	}
}

// TestDisagreement: true when both rates exist, measures ≥ 3 and |diet − measured| > 25% of the larger.
func TestDisagreement(t *testing.T) {
	t.Parallel()
	// measures returns n back-to-back units of the given content, 10 days each.
	measures := func(n int, content int64) []Unit {
		var us []Unit
		for i := range n {
			u := used(int64(i+1), i*10, i*10+10)
			u.Content = content
			us = append(us, u)
		}
		return us
	}
	tests := []struct {
		name  string
		units []Unit
		diet  int64
		want  bool
	}{
		{"400 vs 550, 3 measures: 150 > 137.5", measures(3, 5500), 400, true},
		{"400 vs 550, 2 measures", measures(2, 5500), 400, false},
		{"400 vs 480: 80 ≤ 120", measures(3, 4800), 400, false},
		{"300 vs 400 exactly 25%: 100 is not > 100", measures(3, 4000), 300, false},
		{"diet larger, 600 vs 400: 200 > 150", measures(3, 4000), 600, true},
		{"no diet", measures(3, 5500), 0, false},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			t.Parallel()
			in := Input{Units: tt.units, UnitContent: rice, PeriodDays: 7, Today: d(30)}
			if tt.diet > 0 {
				in.Diet = []DietEntry{{Amount: tt.diet, DaysPerWeek: 7}}
			}
			if r := Compute(in); r.Disagree != tt.want {
				t.Fatalf("disagree = %v, want %v (diet %v, measured %v)", r.Disagree, tt.want, r.DietRate, r.MeasuredRate)
			}
		})
	}
}

// TestNothingAtHome: stock 0 → days left 0; need = 500 × 7 = 3500 → 1 pack.
func TestNothingAtHome(t *testing.T) {
	t.Parallel()
	r := Compute(Input{Units: []Unit{used(1, 0, 10), used(2, 10, 20)}, UnitContent: rice, PeriodDays: 7, Today: d(20)})
	if r.UnitsAtHome != 0 || r.Stock != 0 || r.DaysLeft != 0 || r.ToBuy != 1 {
		t.Fatalf("got home %d stock %v days %d buy %d, want 0 0 0 1", r.UnitsAtHome, r.Stock, r.DaysLeft, r.ToBuy)
	}
}
