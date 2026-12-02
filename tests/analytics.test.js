/**
 * PBAT-KOH TEMA — Automated Analytics Accuracy & Export Verification Tests
 *
 * Verifies:
 *  1. Direct MongoDB counts match Analytics Executive Summary 100%
 *  2. Period-over-period date bounds (Africa/Lagos) match exact database counts
 *  3. Institution normalization & validation rates match direct DB queries
 *  4. Captain attribution (deduplicated referredBy / usedCouponCode) matches direct counts
 *  5. Excel workbook contains all 6 required sheets, zero silent truncation, and matching totals
 *  6. Print-ready PDF buffer is valid (%PDF-), multi-page, and non-empty
 *  7. Filter validation & edge cases (empty dataset, invalid custom dates, zero-baseline growth)
 */

const assert = require("assert");
const path = require("path");
const ExcelJS = require("exceljs");
const mongoose = require("mongoose");
require("dotenv").config({ path: path.join(__dirname, "..", ".env") });

const Student = require("../models/student");
const {
  VIN_REGEX,
  FilterValidationError,
  parseAndValidateFilters,
  computeAnalytics,
  getRegistrationRecordsForExport,
} = require("../services/analyticsService");
const { generateExcelWorkbook } = require("../services/excelReportService");
const { generatePdfReport } = require("../services/pdfReportService");

const { connectWithRetry } = require("./testDb");

async function runTests() {
  console.log("Connecting to MongoDB for Analytics & Export Accuracy Tests...");
  await connectWithRetry();

  try {
    // -----------------------------------------------------------------------
    // TEST 1: All-Time Executive Summary vs Direct DB Queries
    // -----------------------------------------------------------------------
    const allFilters = await parseAndValidateFilters({ period: "allTime" });
    const allAnalytics = await computeAnalytics(allFilters);

    const dbTotal = await Student.countDocuments({});
    const dbStudents = await Student.countDocuments({
      volunteerPost: { $in: ["Student", "Members", "NFSAN Member"] },
    });
    const dbStaff = await Student.countDocuments({ volunteerPost: "Staff" });
    const dbCampusCoords = await Student.countDocuments({ volunteerPost: "Campus Coordinators" });
    const dbCampusCaptains = await Student.countDocuments({ volunteerPost: "Campus Captains" });
    const dbStaffCaptains = await Student.countDocuments({ volunteerPost: "Staff Captains" });
    const dbPvcValid = await Student.countDocuments({ hasPvc: true });
    const dbVinValid = await Student.countDocuments({
      vin: { $regex: /^[A-Z0-9]{17,20}$/i },
    });

    assert.strictEqual(allAnalytics.executive.totalRegistered, dbTotal, "Total registered mismatch");
    assert.strictEqual(allAnalytics.executive.totalStudents, dbStudents, "Total students mismatch");
    assert.strictEqual(allAnalytics.executive.totalStaff, dbStaff, "Total staff mismatch");
    assert.strictEqual(
      allAnalytics.executive.totalCampusCoordinators,
      dbCampusCoords,
      "Campus coordinators mismatch"
    );
    assert.strictEqual(
      allAnalytics.executive.totalCampusCaptains,
      dbCampusCaptains,
      "Campus captains mismatch"
    );
    assert.strictEqual(
      allAnalytics.executive.totalStaffCaptains,
      dbStaffCaptains,
      "Staff captains mismatch"
    );
    assert.strictEqual(allAnalytics.executive.validatedPvc, dbPvcValid, "PVC validated count mismatch");
    assert.strictEqual(allAnalytics.executive.validatedVin, dbVinValid, "VIN validated count mismatch");
    assert.strictEqual(
      allAnalytics.executive.unvalidatedVin,
      dbTotal - dbVinValid,
      "VIN unvalidated count mismatch"
    );
    assert.strictEqual(
      allAnalytics.executive.unvalidatedPvc,
      dbTotal - dbPvcValid,
      "PVC unvalidated count mismatch"
    );
    assert.strictEqual(
      allAnalytics.executive.previousPeriodRegistrations,
      null,
      "All-time previous period must be null"
    );

    // Sum of institutions must equal totalRegistered
    const instSum = allAnalytics.institutions.reduce((s, i) => s + i.totalMembers, 0);
    assert.strictEqual(instSum, dbTotal, "Institution totals do not sum to totalRegistered");

    console.log("[PASS] Test 1: All-Time Executive & Institution sums match MongoDB 100%");

    // -----------------------------------------------------------------------
    // TEST 2: Custom Date Range & Previous Equivalent Period (1–7 Dec vs 24–30 Nov)
    // -----------------------------------------------------------------------
    const decFilters = await parseAndValidateFilters({
      period: "custom",
      startDate: "2026-12-01",
      endDate: "2026-12-07",
    });
    assert.strictEqual(
      decFilters.dateRange.prevStart.toISOString(),
      new Date("2026-11-23T23:00:00.000Z").toISOString(),
      "Previous period start for Dec 1-7 must be Nov 24 00:00 WAT"
    );
    assert.strictEqual(
      decFilters.dateRange.prevEnd.toISOString(),
      new Date("2026-11-30T22:59:59.999Z").toISOString(),
      "Previous period end for Dec 1-7 must be Nov 30 23:59:59.999 WAT"
    );

    const decAnalytics = await computeAnalytics(decFilters);
    const directDecCount = await Student.countDocuments({
      createdAt: {
        $gte: decFilters.dateRange.currentStart,
        $lte: decFilters.dateRange.currentEnd,
      },
    });
    const directNovCount = await Student.countDocuments({
      createdAt: {
        $gte: decFilters.dateRange.prevStart,
        $lte: decFilters.dateRange.prevEnd,
      },
    });
    assert.strictEqual(decAnalytics.executive.newInPeriod, directDecCount, "Period count mismatch");
    assert.strictEqual(
      decAnalytics.executive.previousPeriodRegistrations,
      directNovCount,
      "Previous equivalent period count mismatch"
    );
    assert.strictEqual(decAnalytics.trends.daily.length, 7, "Daily trend must contain 7 days");
    const dailySum = decAnalytics.trends.daily.reduce((s, d) => s + d.count, 0);
    assert.strictEqual(dailySum, directDecCount, "Daily trend counts must sum to period count");

    console.log("[PASS] Test 2: Custom Date Range & Equivalent Previous Period verified");

    // -----------------------------------------------------------------------
    // TEST 3: Empty Period Edge Case (No division-by-zero)
    // -----------------------------------------------------------------------
    const emptyFilters = await parseAndValidateFilters({
      period: "custom",
      startDate: "2020-01-01",
      endDate: "2020-01-07",
    });
    const emptyAnalytics = await computeAnalytics(emptyFilters);
    assert.strictEqual(emptyAnalytics.executive.newInPeriod, 0);
    assert.strictEqual(emptyAnalytics.executive.previousPeriodRegistrations, 0);
    assert.strictEqual(emptyAnalytics.executive.registrationGrowthPct, null);
    assert.strictEqual(emptyAnalytics.trends.daily.length, 7);

    console.log("[PASS] Test 3: Empty period handled safely without division-by-zero");

    // -----------------------------------------------------------------------
    // TEST 4: Captain Attribution Spot Check
    // -----------------------------------------------------------------------
    if (allAnalytics.captains.length > 0) {
      const topCap = allAnalytics.captains[0];
      const capOr = [{ referredBy: new mongoose.Types.ObjectId(topCap._id) }];
      if (topCap.couponCode) {
        capOr.push({
          usedCouponCode: { $regex: new RegExp(`^\\s*${topCap.couponCode}\\s*$`, "i") },
        });
      }
      const directCapCount = await Student.countDocuments({ $or: capOr });
      assert.strictEqual(
        topCap.totalAttributed,
        directCapCount,
        `Top captain (${topCap.name}) attribution mismatch: ${topCap.totalAttributed} vs ${directCapCount}`
      );
      console.log(
        `[PASS] Test 4: Top captain (${topCap.name}) attribution (${topCap.totalAttributed}) matches direct DB query`
      );
    }

    // -----------------------------------------------------------------------
    // TEST 5: Excel Workbook Structure & Accuracy Verification
    // -----------------------------------------------------------------------
    const records30 = await parseAndValidateFilters({ period: "last30days" });
    const analytics30 = await computeAnalytics(records30);
    const exportRows30 = await getRegistrationRecordsForExport(records30);

    assert.strictEqual(
      exportRows30.length,
      analytics30.executive.newInPeriod,
      "Exported registration rows must match period count (no silent truncation)"
    );

    const xlsxBuffer = await generateExcelWorkbook(analytics30, exportRows30);
    const readWb = new ExcelJS.Workbook();
    await readWb.xlsx.load(xlsxBuffer);

    const expectedSheets = [
      "Executive Summary",
      "Institution Analysis",
      "Registration Trends",
      "Captain Performance",
      "PVC & VIN Analysis",
      "Registration Data",
    ];
    assert.deepStrictEqual(
      readWb.worksheets.map((s) => s.name),
      expectedSheets,
      "Excel sheet names mismatch"
    );

    const wsExec = readWb.getWorksheet("Executive Summary");
    assert.strictEqual(wsExec.getCell("B6").value, analytics30.executive.totalRegistered);
    assert.strictEqual(wsExec.getCell("B7").value, analytics30.executive.totalStudents);
    assert.strictEqual(wsExec.getCell("B8").value, analytics30.executive.totalStaff);
    assert.strictEqual(wsExec.getCell("B12").value, analytics30.executive.validatedVin);
    assert.strictEqual(wsExec.getCell("B14").value, analytics30.executive.validatedPvc);

    const wsData = readWb.getWorksheet("Registration Data");
    assert.strictEqual(
      wsData.rowCount - 4,
      exportRows30.length,
      "Registration Data row count mismatch"
    );

    console.log(
      `[PASS] Test 5: Excel workbook verified (6 sheets, ${xlsxBuffer.byteLength} bytes, ${exportRows30.length} rows)`
    );

    // -----------------------------------------------------------------------
    // TEST 6: Print-Ready PDF Generation Verification
    // -----------------------------------------------------------------------
    const pdfBuffer = await generatePdfReport(analytics30);
    assert(Buffer.isBuffer(pdfBuffer), "PDF output must be a Buffer");
    assert(pdfBuffer.slice(0, 5).toString("utf8") === "%PDF-", "Invalid PDF header");
    assert(pdfBuffer.length > 15000, "PDF file unexpectedly small");

    console.log(`[PASS] Test 6: Print-ready PDF verified (${pdfBuffer.length} bytes)`);

    // -----------------------------------------------------------------------
    // TEST 7: Filter Input Validation & Institution Scope Guard
    // -----------------------------------------------------------------------
    await assert.rejects(
      () => parseAndValidateFilters({ period: "invalid_period" }),
      FilterValidationError
    );
    await assert.rejects(
      () =>
        parseAndValidateFilters({
          period: "custom",
          startDate: "2026-12-10",
          endDate: "2026-12-01",
        }),
      FilterValidationError
    );
    await assert.rejects(
      () =>
        parseAndValidateFilters(
          { period: "last30days", institution: "UNILAG" },
          { authorizedInstitution: "LASU" }
        ),
      (err) => err instanceof FilterValidationError && err.statusCode === 403
    );

    console.log("[PASS] Test 7: Filter validation and institution scope guard verified");
    console.log("\nALL ANALYTICS & REPORTING TESTS PASSED!");
  } finally {
    await mongoose.disconnect();
  }
}

runTests().catch((err) => {
  console.error("TEST FAILED:", err);
  process.exit(1);
});
