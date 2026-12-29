package main

import (
	"context"
	"database/sql"
	"os"
	"testing"

	"github.com/go-sql-driver/mysql"
	"luckplay-core-server/internal/modules/adminauth"
	"luckplay-core-server/internal/modules/catalog"
	"luckplay-core-server/internal/modules/warehouse"
)

func TestLocalPickerEligibility(t *testing.T) {
	dsn := os.Getenv("PICKER_LOCAL_TEST_DSN")
	if dsn == "" {
		t.Skip("local read-only picker check")
	}
	cfg, err := mysql.ParseDSN(dsn)
	if err != nil || cfg.Addr != "127.0.0.1:3306" || cfg.DBName != "luckplay_local" {
		t.Fatal("requires loopback luckplay_local")
	}
	db, err := sql.Open("mysql", dsn)
	if err != nil {
		t.Fatal(err)
	}
	defer db.Close()
	svc := catalog.NewService(catalog.NewMySQLRepository(db), nil, nil, nil, nil, "", nil)
	svc.SetSupplyLookup(warehouseSupplyLookupAdapter{whRepo: warehouse.NewMySQLRepository(db)})
	for _, ip := range []string{"", "PKM", "OP"} {
		totals := map[string]int64{}
		for _, mode := range []string{"all", "eligible", "ineligible"} {
			res, err := svc.ListSKUsPaged(context.Background(), adminauth.Operator{IsSuperAdmin: true}, "TH", 0, catalog.SKUPagedFilter{IPCode: ip, Eligibility: mode, PageSize: 10})
			if err != nil {
				t.Fatal(err)
			}
			totals[mode] = res.Total
			if int64(len(res.Items)) != min(res.Total, 10) {
				t.Fatal("short first page")
			}
			for _, item := range res.Items {
				if mode != "all" && *item.GachaEligible != (mode == "eligible") {
					t.Fatal(item.SKUCode, item.IneligibleReason)
				}
			}
		}
		t.Log(ip, totals)
		if totals["all"] != totals["eligible"]+totals["ineligible"] {
			t.Fatal("inconsistent totals")
		}
	}
}
