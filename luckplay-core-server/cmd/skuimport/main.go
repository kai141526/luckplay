// Command skuimport 是 S2.7「五源抓价数据初始化导入」的一次性/可重跑数据维护工具。
//
// 用途：把 luka 团队导出的 CSV（桌面 luckplay 目录三件套）灌入本地库，为后续五源实网
// 抓价（S8.1 §7 Live Cutover）预备 SKU、外部源映射与历史价格观测基线。
//
// 子命令：
//
//	skuimport catalog -csv full-catalog-and-stock.csv
//	    解析主目录 CSV → 建抓价 SKU（bd_skus 只增不改，匹配到既有 SKU 的行只补映射）
//	    → upsert 五源映射（br_oracle_sku_mappings）→ 异步下载外链图转正 bd_public_media。
//
//	skuimport prices -csv pricecharting-pkm.csv -label PKM
//	    按 pricecharting_id 经映射表匹配 SKU → 写一个 REPLAY 批次（br_oracle_batches）
//	    → 多档位价格作为观测（br_oracle_observations）落库，S8.2 单卡价格曲线直接可见。
//	    同文件重跑幂等（batch_no 由文件 SHA256 决定，已存在则整批跳过）。
//
// 注意：
//   - 仅允许指向 local 本地库（luckplay_local），严禁对 dev/prod 使用；
//   - 与本地在跑的 core-server 错开雪花节点：SNOWFLAKE_NODE_ID=2 运行本工具；
//   - 工作目录需在 luckplay-core-server 下（媒体目录默认 ./data/media 与 server 共用）。
package main

import (
	"context"
	"crypto/sha1"
	"crypto/sha256"
	"database/sql"
	"encoding/csv"
	"encoding/hex"
	"encoding/json"
	"flag"
	"fmt"
	"io"
	"log"
	"math"
	"net/http"
	"os"
	"path"
	"regexp"
	"strconv"
	"strings"
	"time"

	_ "github.com/go-sql-driver/mysql"

	"luckplay-core-server/internal/modules/adminauth"
	"luckplay-core-server/internal/modules/catalog"
	"luckplay-core-server/internal/modules/siteconfig"
	platformdb "luckplay-core-server/internal/platform/db"
	"luckplay-core-server/internal/platform/idgen"
	"luckplay-core-server/internal/platform/mediastore"
)

const actor = "sys:skuimport"

var (
	// A 全格式：`Ceruledge Ex #203 Pokemon Japanese Terastal Festival`
	nameReFull = regexp.MustCompile(`(?i)^(.+?)\s+#(\S+)\s+(Pokemon|One Piece)\s+(Japanese|English)\s+(.+?)\s*$`)
	// B 英文卡：`Spearow #130 Pokemon Expedition`（品牌后无语言词 → 英文系列即英文卡）
	nameRePokemonNoLang = regexp.MustCompile(`(?i)^(.+?)\s+#(\S+)\s+Pokemon\s+(.+?)\s*$`)
	// C 无品牌：`Charizard VSTAR #118/100 Star Birth`（日版罗马字系列名 / OP 编号卡）
	nameReNoBrand = regexp.MustCompile(`(?i)^(.+?)\s+#(\S+)\s+(.+?)\s*$`)
	// D 无 #：`Gol.D.Roger (Alt Art) OP09-118 SEC Emperors in the New World`
	nameReOPNoHash = regexp.MustCompile(`(?i)^(.*?)\s+((?:OP|ST)\d{2}-\d{3})\s+(.+?)\s*$`)
)
var gradeNumRe = regexp.MustCompile(`(\d+(?:\.\d+)?)`)

var gradeEntities = map[string]bool{"PSA": true, "BGS": true, "CGC": true, "SGC": true, "TAG": true, "ARS": true}

// parsedName 是 name 列的规范解析结果（luka 导出存在四种命名格式，见上）。
type parsedName struct {
	display string
	cardNo  string
	lang    string // 名称推断语言（JP/ENG/""）
	set     string
}

func parseCardName(raw string) parsedName {
	if m := nameReFull.FindStringSubmatch(raw); m != nil {
		lang := "ENG"
		if strings.EqualFold(m[4], "Japanese") {
			lang = "JP"
		}
		return parsedName{display: strings.TrimSpace(m[1]), cardNo: m[2], lang: lang, set: strings.TrimSpace(m[5])}
	}
	if m := nameRePokemonNoLang.FindStringSubmatch(raw); m != nil {
		return parsedName{display: strings.TrimSpace(m[1]), cardNo: m[2], lang: "ENG", set: strings.TrimSpace(m[3])}
	}
	if m := nameReNoBrand.FindStringSubmatch(raw); m != nil {
		return parsedName{display: strings.TrimSpace(m[1]), cardNo: m[2], lang: "", set: strings.TrimSpace(m[3])}
	}
	if m := nameReOPNoHash.FindStringSubmatch(raw); m != nil {
		return parsedName{display: strings.TrimSpace(m[1]), cardNo: m[2], lang: "", set: strings.TrimSpace(m[3])}
	}
	return parsedName{display: strings.TrimSpace(raw)}
}

func main() {
	log.SetFlags(log.LstdFlags | log.Lmicroseconds)
	if len(os.Args) < 2 {
		log.Fatalf("usage: skuimport <catalog|prices> [flags]")
	}
	switch os.Args[1] {
	case "catalog":
		runCatalog(os.Args[2:])
	case "prices":
		runPrices(os.Args[2:])
	default:
		log.Fatalf("unknown subcommand %q (want catalog|prices)", os.Args[1])
	}
}

// ---------------------------------------------------------------------------
// 公共装配
// ---------------------------------------------------------------------------

type deps struct {
	db      *sql.DB
	gen     *idgen.Generator
	catalog *catalog.Service
	op      adminauth.Operator
}

func openDeps(mediaDir string) *deps {
	rawDSN := os.Getenv("MYSQL_DSN")
	normDSN, err := platformdb.NormalizeMySQLUTCDSN(rawDSN)
	if err != nil {
		log.Fatalf("[skuimport] invalid MYSQL_DSN: %v", err)
	}
	dbConn, err := sql.Open("mysql", normDSN)
	if err != nil {
		log.Fatalf("[skuimport] open mysql: %v", err)
	}
	dbConn.SetMaxOpenConns(8)
	dbConn.SetConnMaxLifetime(5 * time.Minute)
	if err := dbConn.Ping(); err != nil {
		log.Fatalf("[skuimport] ping mysql: %v", err)
	}
	gen, err := idgen.NewGeneratorFromEnv()
	if err != nil {
		log.Fatalf("[skuimport] idgen: %v", err)
	}
	store, err := mediastore.NewLocalFSStore(mediaDir)
	if err != nil {
		log.Fatalf("[skuimport] media store: %v", err)
	}
	catalogRepo := catalog.NewMySQLRepository(dbConn)
	siteRepo := siteconfig.NewMySQLRepository(dbConn)
	svc := catalog.NewService(catalogRepo, store, siteRepo, gen, nil, "", func() time.Time { return time.Now().UTC() })
	opID, err := gen.NextID()
	if err != nil {
		log.Fatalf("[skuimport] operator id: %v", err)
	}
	return &deps{
		db:      dbConn,
		gen:     gen,
		catalog: svc,
		op:      adminauth.Operator{ID: opID, Username: "sku-import-cli", IsSuperAdmin: true},
	}
}

func readCSVRows(file string) (header []string, rows [][]string, err error) {
	f, err := os.Open(file)
	if err != nil {
		return nil, nil, err
	}
	defer func() { _ = f.Close() }()
	r := csv.NewReader(f)
	r.FieldsPerRecord = -1
	r.LazyQuotes = true // luka 导出存在裸引号字段（如 Eustass"Captain"Kid）
	r.TrimLeadingSpace = false
	all, err := r.ReadAll()
	if err != nil {
		return nil, nil, fmt.Errorf("parse csv: %w", err)
	}
	if len(all) < 1 {
		return nil, nil, fmt.Errorf("csv is empty")
	}
	header = make([]string, len(all[0]))
	for i, h := range all[0] {
		header[i] = strings.TrimPrefix(strings.ToLower(strings.TrimSpace(h)), "\uFEFF")
	}
	return header, all[1:], nil
}

func colIndex(header []string, names ...string) int {
	for _, n := range names {
		for i, h := range header {
			if h == n {
				return i
			}
		}
	}
	return -1
}

func cell(row []string, idx int) string {
	if idx < 0 || idx >= len(row) {
		return ""
	}
	v := strings.TrimSpace(row[idx])
	if strings.EqualFold(v, "null") {
		return ""
	}
	return v
}

func slug(s string) string {
	s = strings.ToUpper(strings.TrimSpace(s))
	var b strings.Builder
	dash := false
	for _, r := range s {
		switch {
		case (r >= 'A' && r <= 'Z') || (r >= '0' && r <= '9'):
			b.WriteRune(r)
			dash = false
		default:
			if !dash && b.Len() > 0 {
				b.WriteByte('-')
				dash = true
			}
		}
	}
	return strings.Trim(b.String(), "-")
}

func mustJSON(m map[string]string) json.RawMessage {
	if m == nil {
		m = map[string]string{}
	}
	raw, _ := json.Marshal(m)
	return raw
}

// ---------------------------------------------------------------------------
// catalog 子命令：主目录 CSV → SKU + 五源映射 + 图片转正
// ---------------------------------------------------------------------------

type catalogRow struct {
	name            string
	set             string
	brand           string
	lang            string
	variance        string
	gradeType       string
	gradeSubtype    string
	pricingMode     string
	marketValueRM   string
	imageURL        string
	cardID          string
	sourceIDs       map[string]string // source_code -> external_key
	displayName     string
	cardNo          string
	nameLang        string
	nameSet         string
	skuType         catalog.SKUType
	gradeEntity     *string
	gradeScore      *uint16
	ipCode          string
	printLang       string
	pricing         catalog.PricingMode
	attributes      map[string]string
}

func runCatalog(args []string) {
	fs := flag.NewFlagSet("catalog", flag.ExitOnError)
	csvPath := fs.String("csv", "", "full-catalog-and-stock.csv 路径（必填）")
	site := fs.String("site", "TH", "归属站点编码")
	mediaDir := fs.String("media-dir", "./data/media", "媒体存储目录")
	concurrency := fs.Int("concurrency", 8, "图片下载并发数")
	limit := fs.Int("limit", 0, "只处理前 N 行（0=全部，冒烟调试用）")
	dryRun := fs.Bool("dry-run", false, "只解析统计，不写库")
	_ = fs.Parse(args)
	if *csvPath == "" {
		log.Fatal("[skuimport] -csv is required")
	}

	header, rows, err := readCSVRows(*csvPath)
	if err != nil {
		log.Fatalf("[skuimport] read csv: %v", err)
	}
	if *limit > 0 && len(rows) > *limit {
		rows = rows[:*limit]
	}
	log.Printf("[skuimport] catalog: %d data rows from %s", len(rows), *csvPath)

	var d *deps
	if !*dryRun {
		d = openDeps(*mediaDir)
		defer func() { _ = d.db.Close() }()
	}

	httpClient := &http.Client{Timeout: 30 * time.Second}
	sem := make(chan struct{}, *concurrency)

	stats := struct {
		parsed, parseErr, matched, created, skuErr, imgOK, imgFail, mapUpsert, skippedItems int
	}{}

	for i, raw := range rows {
		rowNum := i + 2 // Excel 行号（含表头）
		// 标品/原封（item）不参与自动抓价（S8.1 既定边界），单独计数不报错
		if strings.EqualFold(cell(raw, colIndex(header, "type")), "item") {
			stats.skippedItems++
			continue
		}
		cr, perr := parseCatalogRow(header, raw)
		if perr != nil {
			stats.parseErr++
			log.Printf("[skuimport] row %d: parse error: %v", rowNum, perr)
			continue
		}
		stats.parsed++

		var skuID int64
		var skuCode string
		if !*dryRun {
			existingID, err := findSKUByNaturalKey(d, *site, cr)
			if err != nil {
				log.Fatalf("[skuimport] row %d: lookup sku: %v", rowNum, err)
			}
			if existingID > 0 {
				// 只补映射，绝不动既有 SKU 的任何字段
				skuID = existingID
				stats.matched++
			} else {
				// 图片异步下载转正（失败不阻断建档，SKU 先建，图后补）
				frontKey := ""
				if cr.imageURL != "" {
					sem <- struct{}{}
					key, derr := fetchAndStageImage(d, httpClient, *site, cr.imageURL)
					<-sem
					if derr != nil {
						stats.imgFail++
						log.Printf("[skuimport] row %d: image fail %q: %v", rowNum, cr.imageURL, derr)
					} else {
						frontKey = key
						stats.imgOK++
					}
				}
				skuCode = buildSKUCode(cr)
				// 自然键不同但生成的 sku_code 撞车（同号异画种等）：按自然键确定性追加哈希后缀，
				// 保证同画种重跑稳定、不同画种互不冲突
				exists, err := skuCodeExists(d, skuCode)
				if err != nil {
					log.Fatalf("[skuimport] row %d: check sku_code: %v", rowNum, err)
				}
				if exists {
					sum := sha1.Sum([]byte(skuCode + "|" + cr.displayName + "|" + cr.printLang))
					keep := len(skuCode)
					if keep > 50 {
						keep = 50
					}
					skuCode = skuCode[:keep] + "-" + hex.EncodeToString(sum[:3])
					if again, err := skuCodeExists(d, skuCode); err != nil {
						log.Fatalf("[skuimport] row %d: recheck sku_code: %v", rowNum, err)
					} else if again {
						log.Fatalf("[skuimport] row %d: sku_code fallback %q still collides", rowNum, skuCode)
					}
					log.Printf("[skuimport] row %d: sku_code collision, fallback %q", rowNum, skuCode)
				}
				req := catalog.UpsertSKURequest{
					SKUCode:          skuCode,
					OwnerSiteCode:    *site,
					IPCode:           cr.ipCode,
					SKUType:          cr.skuType,
					PrintLang:        cr.printLang,
					DisplayName:      cr.displayName,
					FrontImageURL:    frontKey,
					SetCode:          strPtrOrNil(cr.set),
					CardNo:           strPtrOrNil(cr.cardNo),
					GradeEntity:      cr.gradeEntity,
					GradeScore:       cr.gradeScore,
					PricingMode:      cr.pricing,
					DisabledForGacha: false, // 建档不额外禁入，仍需有效核价、正面图和仓库供给
					AttributesJSON:   mustJSON(cr.attributes),
				}
				created, err := d.catalog.CreateSKU(context.Background(), d.op, req)
				if err != nil {
					stats.skuErr++
					log.Printf("[skuimport] row %d: create sku %q: %v", rowNum, skuCode, err)
					continue
				}
				skuID = int64(created.ID)
				stats.created++
			}
			if err := upsertMappings(d, uint64(skuID), cr.sourceIDs, cr.cardID); err != nil {
				log.Fatalf("[skuimport] row %d: upsert mappings: %v", rowNum, err)
			}
			stats.mapUpsert += len(cr.sourceIDs)
		}

		if (i+1)%500 == 0 {
			log.Printf("[skuimport] progress %d/%d parsed=%d matched=%d created=%d imgOK=%d imgFail=%d err=%d",
				i+1, len(rows), stats.parsed, stats.matched, stats.created, stats.imgOK, stats.imgFail, stats.skuErr+stats.parseErr)
		}
	}
	log.Printf("[skuimport] catalog done: %+v", stats)
}

func parseCatalogRow(header, raw []string) (*catalogRow, error) {
	idxName := colIndex(header, "name", "card_name", "product_name")
	idxSet := colIndex(header, "set", "set_name")
	idxBrand := colIndex(header, "brand", "brand_name")
	idxLang := colIndex(header, "lang", "language")
	idxType := colIndex(header, "type")
	idxVariance := colIndex(header, "variance", "variant", "finish")
	idxGradeType := colIndex(header, "grade_type", "grade_entity")
	idxGradeSub := colIndex(header, "grade_subtype", "grade")
	idxPricing := colIndex(header, "pricing_mode")
	idxMV := colIndex(header, "market_value_rm")
	idxImage := colIndex(header, "image_url", "image")
	idxCardID := colIndex(header, "card_id")

	cr := &catalogRow{
		name:          cell(raw, idxName),
		set:           cell(raw, idxSet),
		brand:         strings.ToUpper(cell(raw, idxBrand)),
		lang:          cell(raw, idxLang),
		variance:      cell(raw, idxVariance),
		gradeType:     strings.ToUpper(strings.TrimSpace(cell(raw, idxGradeType))),
		gradeSubtype:  cell(raw, idxGradeSub),
		pricingMode:   strings.ToLower(strings.TrimSpace(cell(raw, idxPricing))),
		marketValueRM: cell(raw, idxMV),
		imageURL:      cell(raw, idxImage),
		cardID:        cell(raw, idxCardID),
		sourceIDs:     map[string]string{},
		attributes:    map[string]string{},
	}
	if cr.name == "" {
		return nil, fmt.Errorf("name is required")
	}
	if cell(raw, idxType) != "" && !strings.EqualFold(cell(raw, idxType), "card") {
		return nil, fmt.Errorf("type %q not supported (only card)", cell(raw, idxType))
	}

	// 五源/六源外部键（yuyutei/renaiss/snkrdunk 键格式不做强校验，映射表 VARCHAR(128) 包容）
	for _, spec := range []struct {
		col    []string
		source string
	}{
		{[]string{"tcgplayer_id"}, "TCGPLAYER"},
		{[]string{"collectr_id"}, "COLLECTR"},
		{[]string{"pricecharting_id"}, "PRICECHARTING"},
		{[]string{"yuyutei_id", "yuyutei_key"}, "YUYUTEI"},
		{[]string{"renaiss_id", "renaiss_key"}, "RENAISS"},
		{[]string{"snkrdunk_id", "snkrdunk_key", "snkrdunk_code"}, "SNKRDUNK"},
	} {
		if v := cell(raw, colIndex(header, spec.col...)); v != "" {
			cr.sourceIDs[spec.source] = v
		}
	}

	// name 规范解析（四种 luka 命名格式，见 parseCardName）
	pn := parseCardName(cr.name)
	cr.displayName = pn.display
	cr.cardNo = pn.cardNo
	cr.nameLang = pn.lang
	cr.nameSet = pn.set
	if cr.set == "" {
		cr.set = cr.nameSet
	}

	// IP 与语言：CSV lang 列优先；名称推断次之；无品牌格式按货源惯例兜底（PKM/OP 均为日版货源）
	switch cr.brand {
	case "PKM", "OP":
		cr.ipCode = cr.brand
	default:
		return nil, fmt.Errorf("brand %q not one of PKM/OP", cr.brand)
	}
	cr.printLang = normLang(cr.lang)
	if cr.printLang == "" {
		cr.printLang = normLang(cr.nameLang)
	}
	if cr.printLang == "" && pn.cardNo != "" && pn.lang == "" {
		cr.printLang = "JP" // C/D 格式（无品牌/无#）按日版货源兜底
	}

	// 评级解析：grade_type 是六家机构之一才视为评级卡，否则按裸卡
	if gradeEntities[cr.gradeType] {
		score := parseGradeScore(cr.gradeSubtype)
		if score == nil {
			return nil, fmt.Errorf("grade_subtype %q has no numeric score", cr.gradeSubtype)
		}
		entity := cr.gradeType
		cr.gradeEntity = &entity
		cr.gradeScore = score
		cr.skuType = catalog.SKUTypeGradedCard
		cr.attributes["grade_subtype_raw"] = cr.gradeSubtype
	} else {
		cr.skuType = catalog.SKUTypeRawCard
	}
	if cr.skuType == catalog.SKUTypeGradedCard {
		if *cr.gradeScore < 10 || *cr.gradeScore > 100 || *cr.gradeScore%5 != 0 {
			return nil, fmt.Errorf("grade score %d out of range (10..100 step 5)", *cr.gradeScore)
		}
	}

	// 定价模式：auto → ORACLE_SYNC（等五源抓价）；manual/source → MANUAL_APPROVED 但不核价
	if cr.pricingMode == "auto" {
		cr.pricing = catalog.PricingModeOracleSync
	} else {
		cr.pricing = catalog.PricingModeManualApproved
	}

	// 低频属性（玩家侧白名单过滤 internal_*，参考价仅人工查看）
	if cr.variance != "" && !strings.EqualFold(cr.variance, "Normal") {
		cr.attributes["variant"] = cr.variance
	}
	if cr.marketValueRM != "" {
		cr.attributes["reference_market_value_rm"] = cr.marketValueRM
	}
	if cr.imageURL != "" {
		cr.attributes["source_image_url"] = cr.imageURL
	}
	return cr, nil
}

func normLang(v string) string {
	switch strings.ToLower(strings.TrimSpace(v)) {
	case "jp", "ja", "jpn", "japanese":
		return "JP"
	case "eng", "en", "english":
		return "ENG"
	}
	return ""
}

func parseGradeScore(sub string) *uint16 {
	m := gradeNumRe.FindStringSubmatch(sub)
	if m == nil {
		return nil
	}
	f, err := strconv.ParseFloat(m[1], 64)
	if err != nil {
		return nil
	}
	score := uint16(math.Round(f * 10))
	return &score
}

func strPtrOrNil(v string) *string {
	v = strings.TrimSpace(v)
	if v == "" {
		return nil
	}
	return &v
}

func buildSKUCode(cr *catalogRow) string {
	parts := []string{"SKU", cr.ipCode}
	if s := slug(cr.set); s != "" {
		parts = append(parts, s)
	}
	if s := slug(cr.cardNo); s != "" {
		parts = append(parts, s)
	}
	if cr.gradeEntity != nil {
		parts = append(parts, *cr.gradeEntity+strconv.Itoa(int(*cr.gradeScore)))
	}
	code := strings.Join(parts, "-")
	if len(code) > 64 {
		sum := sha1.Sum([]byte(code))
		code = code[:50] + "-" + hex.EncodeToString(sum[:4])
	}
	return code
}

func findSKUByNaturalKey(d *deps, site string, cr *catalogRow) (int64, error) {
	var id int64
	// display_name 入键：OP 同号多画种（(Parallel)/(Manga)/(Alt Art) 共享卡号）必须拆分为不同 SKU
	err := d.db.QueryRowContext(context.Background(), `
		SELECT id FROM bd_skus
		WHERE owner_site_code = ? AND is_delete = 0 AND ip_code = ? AND sku_type = ? AND print_lang = ?
		  AND display_name = ?
		  AND set_code <=> ? AND card_no <=> ? AND grade_entity <=> ? AND grade_score <=> ?
		LIMIT 1`,
		site, cr.ipCode, string(cr.skuType), cr.printLang, cr.displayName,
		strPtrOrNil(cr.set), strPtrOrNil(cr.cardNo), cr.gradeEntity, cr.gradeScore,
	).Scan(&id)
	if err == sql.ErrNoRows {
		return 0, nil
	}
	return id, err
}

func skuCodeExists(d *deps, code string) (bool, error) {
	var id int64
	err := d.db.QueryRowContext(context.Background(),
		`SELECT id FROM bd_skus WHERE sku_code = ? AND is_delete = 0 LIMIT 1`, code).Scan(&id)
	if err == sql.ErrNoRows {
		return false, nil
	}
	return err == nil, err
}

// fetchAndStageImage 下载外链图并走 bd_public_media tmp/ 暂存（创建 SKU 时随引用自动转正 perm/）。
func fetchAndStageImage(d *deps, client *http.Client, site, rawURL string) (string, error) {
	resp, err := client.Get(rawURL)
	if err != nil {
		return "", err
	}
	defer func() { _ = resp.Body.Close() }()
	if resp.StatusCode != http.StatusOK {
		return "", fmt.Errorf("http %d", resp.StatusCode)
	}
	const maxBytes = 15 << 20
	data, err := io.ReadAll(io.LimitReader(resp.Body, maxBytes+1))
	if err != nil {
		return "", err
	}
	if len(data) > maxBytes {
		return "", fmt.Errorf("image too large (>15MB)")
	}
	filename := path.Base(strings.SplitN(rawURL, "?", 2)[0])
	if !strings.Contains(filename, ".") {
		filename += ".jpg"
	}
	media, err := d.catalog.UploadMedia(context.Background(), d.op, site, "SKU_FRONT", filename, data, true)
	if err != nil {
		return "", err
	}
	return media.StorageKey, nil
}

// upsertMappings 幂等写入外部源映射；active_map_key 生成列保证同 SKU 同源唯一，冲突即更新。
func upsertMappings(d *deps, skuID uint64, sourceIDs map[string]string, cardID string) error {
	if len(sourceIDs) == 0 {
		return nil
	}
	ctx := context.Background()
	for source, key := range sourceIDs {
		id, err := d.gen.NextID()
		if err != nil {
			return err
		}
		meta := "{}"
		if cardID != "" {
			meta = fmt.Sprintf(`{"luka_card_id":%q}`, cardID)
		}
		_, err = d.db.ExecContext(ctx, `
			INSERT INTO br_oracle_sku_mappings
				(id, sku_id, source_code, external_key, source_meta_json, is_enabled, is_delete,
				 create_by, update_by, created_at, updated_at)
			VALUES (?, ?, ?, ?, CAST(? AS JSON), 1, 0, ?, ?, UTC_TIMESTAMP(6), UTC_TIMESTAMP(6))
			ON DUPLICATE KEY UPDATE
				external_key = VALUES(external_key),
				source_meta_json = VALUES(source_meta_json),
				is_enabled = 1, is_delete = 0,
				update_by = VALUES(update_by),
				updated_at = VALUES(updated_at)`,
			uint64(id), skuID, source, key, meta, actor, actor)
		if err != nil {
			return fmt.Errorf("mapping %s:%s: %w", source, key, err)
		}
	}
	return nil
}

// ---------------------------------------------------------------------------
// prices 子命令：pricecharting CSV → REPLAY 批次 + 历史价格观测
// ---------------------------------------------------------------------------

var usdPriceRe = regexp.MustCompile(`[^0-9.]`)

func runPrices(args []string) {
	fs := flag.NewFlagSet("prices", flag.ExitOnError)
	csvPath := fs.String("csv", "", "pricecharting CSV 路径（必填）")
	label := fs.String("label", "", "文件标签（PKM/OP，进 batch_no，必填）")
	limit := fs.Int("limit", 0, "只处理前 N 行（0=全部）")
	dryRun := fs.Bool("dry-run", false, "只解析统计，不写库")
	_ = fs.Parse(args)
	if *csvPath == "" || *label == "" {
		log.Fatal("[skuimport] -csv and -label are required")
	}
	label = ptr(strings.ToUpper(slug(*label)))

	raw, err := os.ReadFile(*csvPath)
	if err != nil {
		log.Fatalf("[skuimport] read file: %v", err)
	}
	fileSum := sha256.Sum256(raw)
	batchNo := "ORC-REPLAY-" + *label + "-" + strings.ToUpper(hex.EncodeToString(fileSum[:8]))

	header, rows, err := readCSVRows(*csvPath)
	if err != nil {
		log.Fatalf("[skuimport] read csv: %v", err)
	}
	if *limit > 0 && len(rows) > *limit {
		rows = rows[:*limit]
	}
	log.Printf("[skuimport] prices: %d data rows, batch_no=%s", len(rows), batchNo)

	if *dryRun {
		matched, noPrice := 0, 0
		for _, r := range rows {
			if cell(r, colIndex(header, "id")) == "" {
				continue
			}
			matched++
			tier := pickTier(header, r, false)
			if parseUSDMinor(cell(r, colIndex(header, tier))) == 0 {
				noPrice++
			}
		}
		log.Printf("[skuimport] dry-run: rows=%d with_id=%d no_primary_price=%d", len(rows), matched, noPrice)
		return
	}

	d := openDeps("./data/media")
	defer func() { _ = d.db.Close() }()
	ctx := context.Background()

	var batchID int64
	err = d.db.QueryRowContext(ctx, `SELECT id FROM br_oracle_batches WHERE batch_no = ? LIMIT 1`, batchNo).Scan(&batchID)
	if err == nil {
		log.Printf("[skuimport] batch %s 已存在（id=%d），整批跳过（幂等）", batchNo, batchID)
		return
	}
	if err != sql.ErrNoRows {
		log.Fatalf("[skuimport] check batch: %v", err)
	}

	// 1) pricecharting_id → sku_id 映射（内存 join）
	pcCol := colIndex(header, "id")
	externalToSKU := map[string]int64{}
	mrows, err := d.db.QueryContext(ctx,
		`SELECT external_key, sku_id FROM br_oracle_sku_mappings WHERE source_code = 'PRICECHARTING' AND is_enabled = 1 AND is_delete = 0`)
	if err != nil {
		log.Fatalf("[skuimport] load mappings: %v", err)
	}
	for mrows.Next() {
		var k string
		var sid int64
		if err := mrows.Scan(&k, &sid); err != nil {
			log.Fatalf("[skuimport] scan mapping: %v", err)
		}
		externalToSKU[k] = sid
	}
	_ = mrows.Close()

	// 2) SKU 评级信息（观测要回填档位）
	skuInfo := map[int64]skuMeta{}
	sids := make([]int64, 0, len(externalToSKU))
	for _, sid := range externalToSKU {
		sids = append(sids, sid)
	}
	for chunk := 0; chunk < len(sids); chunk += 500 {
		end := chunk + 500
		if end > len(sids) {
			end = len(sids)
		}
		placeholders := strings.TrimSuffix(strings.Repeat("?,", end-chunk), ",")
		args := make([]any, 0, end-chunk)
		for _, sid := range sids[chunk:end] {
			args = append(args, sid)
		}
		q := fmt.Sprintf(`SELECT id, sku_type, grade_entity, grade_score, grade_label FROM bd_skus WHERE is_delete = 0 AND id IN (%s)`, placeholders)
		srows, err := d.db.QueryContext(ctx, q, args...)
		if err != nil {
			log.Fatalf("[skuimport] load skus: %v", err)
		}
		for srows.Next() {
			var m skuMeta
			var gradeScore sql.NullInt64
			if err := srows.Scan(&m.id, &m.skuType, &m.gradeEntity, &gradeScore, &m.gradeLabel); err != nil {
				log.Fatalf("[skuimport] scan sku: %v", err)
			}
			if gradeScore.Valid {
				v := uint16(gradeScore.Int64)
				m.gradeScore = &v
			}
			skuInfo[m.id] = m
		}
		_ = srows.Close()
	}

	// 3) 逐行组装观测
	type obs struct {
		skuID   int64
		meta    skuMeta
		rawCents int64
		evidence json.RawMessage
		listing int64
	}
	obsList := make([]obs, 0, len(rows))
	skipNoMapping, skipNoPrice := 0, 0
	for _, r := range rows {
		extKey := cell(r, pcCol)
		if extKey == "" {
			continue
		}
		skuID, ok := externalToSKU[extKey]
		if !ok {
			skipNoMapping++
			continue
		}
		meta := skuInfo[skuID]
		graded := meta.skuType == string(catalog.SKUTypeGradedCard)
		tier := pickTier(header, r, graded)
		cents := parseUSDMinor(cell(r, colIndex(header, tier)))
		if cents == 0 {
			skipNoPrice++
			continue
		}
		ev := buildEvidence(header, r)
		var listing int64
		if v, err := strconv.ParseInt(strings.ReplaceAll(cell(r, colIndex(header, "sales-volume")), ",", ""), 10, 64); err == nil {
			listing = v
		}
		obsList = append(obsList, obs{skuID: skuID, meta: meta, rawCents: cents, evidence: ev, listing: listing})
	}
	log.Printf("[skuimport] matched=%d skip_no_mapping=%d skip_no_price=%d", len(obsList), skipNoMapping, skipNoPrice)

	// 4) 写批次 + 观测（单事务）
	now := time.Now().UTC()
	tx, err := d.db.BeginTx(ctx, nil)
	if err != nil {
		log.Fatalf("[skuimport] begin tx: %v", err)
	}
	defer func() { _ = tx.Rollback() }()

	newID, err := d.gen.NextID()
	if err != nil {
		log.Fatalf("[skuimport] id: %v", err)
	}
	if _, err := tx.ExecContext(ctx, `
		INSERT INTO br_oracle_batches
			(id, batch_no, trigger_source, source_scope, status, requested_sku_count, observed_count,
			 resolved_count, failed_sources_json, started_at, finished_at, is_delete, create_by, update_by, created_at, updated_at)
		VALUES (?, ?, 'REPLAY', 'PRICECHARTING', 'SUCCEEDED', ?, ?, 0, '[]', ?, ?, 0, ?, ?, ?, ?)`,
		uint64(newID), batchNo, len(obsList), len(obsList), now, now, actor, actor, now, now); err != nil {
		log.Fatalf("[skuimport] insert batch: %v", err)
	}
	batchID = int64(newID)

	const stmt = `
		INSERT INTO br_oracle_observations
			(id, batch_id, sku_id, source_code, quote_currency, raw_price_minor, fx_rate_micro,
			 normalized_micro_usd, grade_entity, grade_score, grade_label, condition_grade,
			 listing_count, in_stock, confidence_tier, observed_at, adjudication_status, reject_reason,
			 raw_evidence_json, is_delete, create_by, update_by, created_at, updated_at)
		VALUES (?, ?, ?, 'PRICECHARTING', 'USD', ?, 1000000, ?, ?, ?, ?, NULL, ?, ?, 'LOW_MANUAL_ONLY', ?, 'CANDIDATE', '', ?, 0, ?, ?, ?, ?)`
	for _, o := range obsList {
		id, err := d.gen.NextID()
		if err != nil {
			log.Fatalf("[skuimport] id: %v", err)
		}
		var inStock int
		if o.rawCents > 0 {
			inStock = 1
		}
		if _, err := tx.ExecContext(ctx, stmt,
			uint64(id), batchID, o.skuID, o.rawCents, o.rawCents*10000,
			o.meta.gradeEntity, nullableScore(o.meta.gradeScore), o.meta.gradeLabel,
			o.listing, inStock, now, string(o.evidence), actor, actor, now, now); err != nil {
			log.Fatalf("[skuimport] insert observation sku=%d: %v", o.skuID, err)
		}
	}
	if err := tx.Commit(); err != nil {
		log.Fatalf("[skuimport] commit: %v", err)
	}
	log.Printf("[skuimport] prices done: batch=%s observations=%d", batchNo, len(obsList))
}

type skuMeta struct {
	id         int64
	skuType    string
	gradeEntity sql.NullString
	gradeScore *uint16
	gradeLabel sql.NullString
}

func nullableScore(v *uint16) any {
	if v == nil {
		return nil
	}
	return *v
}

func ptr(v string) *string { return &v }

// pickTier 选主报价档：评级卡取 graded-price，裸卡取 loose-price，缺档顺延 new-price。
func pickTier(header, row []string, graded bool) string {
	candidates := []string{"loose-price", "new-price"}
	if graded {
		candidates = []string{"graded-price", "new-price", "loose-price"}
	}
	for _, c := range candidates {
		if parseUSDMinor(cell(row, colIndex(header, c))) > 0 {
			return c
		}
	}
	return candidates[0]
}

// parseUSDMinor 解析 `"$1,425.00 "` → 美分整数；无有效价返回 0。
func parseUSDMinor(s string) int64 {
	s = strings.TrimSpace(s)
	if s == "" {
		return 0
	}
	s = usdPriceRe.ReplaceAllString(s, "")
	if s == "" || s == "." {
		return 0
	}
	f, err := strconv.ParseFloat(s, 64)
	if err != nil || f < 0 {
		return 0
	}
	return int64(math.Round(f * 100))
}

// buildEvidence 把全部非空档位与原目录字段装进脱敏证据快照。
func buildEvidence(header, row []string) json.RawMessage {
	m := map[string]string{}
	for _, col := range []string{
		"console-name", "product-name", "loose-price", "cib-price", "new-price", "graded-price",
		"box-only-price", "manual-only-price", "bgs-10-price", "condition-17-price", "condition-18-price",
		"gamestop-price", "gamestop-trade-price", "retail-loose-buy", "retail-loose-sell",
		"retail-cib-buy", "retail-cib-sell", "retail-new-buy", "retail-new-sell",
		"upc", "sales-volume", "genre", "tcg-id", "asin", "epid", "release-date",
	} {
		if v := cell(row, colIndex(header, col)); v != "" {
			m[col] = v
		}
	}
	raw, _ := json.Marshal(m)
	return raw
}
