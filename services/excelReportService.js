/**
 * PBAT-KOH TEMA — Comprehensive Excel Workbook Generator (ExcelJS)
 *
 * Generates a 6-sheet formatted .xlsx workbook with:
 *  1. Executive Summary
 *  2. Institution Analysis
 *  3. Registration Trends
 *  4. Captain Performance
 *  5. PVC & VIN Analysis
 *  6. Registration Data
 *
 * Includes frozen headers, AutoFilters, Excel formulas, conditional formatting,
 * explicit number/percentage formats, and embedded high-DPI PNG charts.
 */

const ExcelJS = require("exceljs");
const { generateAllReportCharts } = require("../utils/chartRenderer");

const BRAND_GREEN = "FF089546";
const BRAND_DEEP = "FF056830";
const BRAND_LIGHT = "FFF1F8F3";
const BRAND_ZEBRA = "FFF8FBF9";
const BORDER_COLOR = "FFDCE9DF";
const TEXT_DARK = "FF16351F";
const TEXT_MUTED = "FF5F6F64";

const THIN_BORDER = {
  top: { style: "thin", color: { argb: BORDER_COLOR } },
  left: { style: "thin", color: { argb: BORDER_COLOR } },
  bottom: { style: "thin", color: { argb: BORDER_COLOR } },
  right: { style: "thin", color: { argb: BORDER_COLOR } },
};

function styleTitleBanner(ws, lastColLetter, title, subtitle) {
  ws.mergeCells(`A1:${lastColLetter}1`);
  const titleCell = ws.getCell("A1");
  titleCell.value = title;
  titleCell.font = { name: "Calibri", size: 15, bold: true, color: { argb: "FFFFFFFF" } };
  titleCell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: BRAND_DEEP } };
  titleCell.alignment = { vertical: "middle", horizontal: "left", indent: 1 };
  ws.getRow(1).height = 30;

  ws.mergeCells(`A2:${lastColLetter}2`);
  const subCell = ws.getCell("A2");
  subCell.value = subtitle;
  subCell.font = { name: "Calibri", size: 10, italic: true, color: { argb: TEXT_DARK } };
  subCell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: BRAND_LIGHT } };
  subCell.alignment = { vertical: "middle", horizontal: "left", indent: 1 };
  ws.getRow(2).height = 22;
}

function styleSectionHeader(ws, rowIdx, lastColLetter, text) {
  ws.mergeCells(`A${rowIdx}:${lastColLetter}${rowIdx}`);
  const cell = ws.getCell(`A${rowIdx}`);
  cell.value = text;
  cell.font = { name: "Calibri", size: 11, bold: true, color: { argb: BRAND_DEEP } };
  cell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FFE6F4EA" } };
  cell.alignment = { vertical: "middle", horizontal: "left", indent: 1 };
  ws.getRow(rowIdx).height = 22;
}

function styleTableHeader(row) {
  row.height = 26;
  row.eachCell((cell) => {
    cell.font = { name: "Calibri", size: 10, bold: true, color: { argb: "FFFFFFFF" } };
    cell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: BRAND_GREEN } };
    cell.alignment = { vertical: "middle", horizontal: "center", wrapText: true };
    cell.border = THIN_BORDER;
  });
}

function styleDataRow(row, isEven) {
  row.height = 20;
  row.eachCell({ includeEmpty: true }, (cell) => {
    cell.font = { name: "Calibri", size: 10, color: { argb: TEXT_DARK } };
    if (isEven) {
      cell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: BRAND_ZEBRA } };
    }
    cell.border = THIN_BORDER;
    if (!cell.alignment) {
      cell.alignment = { vertical: "middle" };
    }
  });
}

function styleTotalsRow(row) {
  row.height = 22;
  row.eachCell({ includeEmpty: true }, (cell) => {
    cell.font = { name: "Calibri", size: 10, bold: true, color: { argb: TEXT_DARK } };
    cell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FFE6F4EA" } };
    cell.border = {
      top: { style: "medium", color: { argb: BRAND_GREEN } },
      bottom: { style: "double", color: { argb: BRAND_GREEN } },
      left: { style: "thin", color: { argb: BORDER_COLOR } },
      right: { style: "thin", color: { argb: BORDER_COLOR } },
    };
  });
}

function colLetter(n) {
  let s = "";
  while (n > 0) {
    const m = (n - 1) % 26;
    s = String.fromCharCode(65 + m) + s;
    n = Math.floor((n - 1) / 26);
  }
  return s;
}

function addPngToSheet(wb, ws, pngBuffer, tlCol, tlRow, widthPx, heightPx) {
  const imageId = wb.addImage({
    buffer: pngBuffer,
    extension: "png",
  });
  ws.addImage(imageId, {
    tl: { col: tlCol, row: tlRow },
    ext: { width: widthPx, height: heightPx },
  });
}

async function generateExcelWorkbook(analytics, registrationRecords) {
  const wb = new ExcelJS.Workbook();
  wb.creator = "PBAT-KOH TEMA Admin Analytics";
  wb.created = new Date();
  wb.calcProperties.fullCalcOnLoad = true;

  const charts = generateAllReportCharts(analytics);
  const { meta, executive, institutions, workRate, captains, captainInsights, trends, validation } =
    analytics;

  const filterSubtitle = `Period: ${meta.filters.periodTitle} | Comparison: ${meta.filters.comparisonLabel} | Institution: ${meta.filters.institution} | Membership: ${meta.filters.membershipType} | Leader: ${meta.filters.leaderName} | Generated: ${meta.generatedAtDisplay}`;

  // =========================================================================
  // SHEET 1: EXECUTIVE SUMMARY
  // =========================================================================
  const wsExec = wb.addWorksheet("Executive Summary", {
    views: [{ state: "frozen", ySplit: 5 }],
  });
  styleTitleBanner(
    wsExec,
    "F",
    "PBAT-KOH TEMA — EXECUTIVE MOBILIZATION ANALYTICS SUMMARY",
    filterSubtitle
  );

  styleSectionHeader(wsExec, 4, "F", "1. Key Mobilization & Validation Performance Indicators");
  const execHdr = wsExec.getRow(5);
  execHdr.values = [
    "Metric",
    "Value",
    "Share / Rate",
    "Scope / Definition",
    "Previous Period / Baseline",
    "Notes",
  ];
  styleTableHeader(execHdr);

  const execRows = [
    [
      "Total Registered Members",
      executive.totalRegistered,
      1,
      "All records matching selected scope",
      null,
      "Includes members, captains, coordinators & leadership",
    ],
    [
      "Total Student Registrations",
      executive.totalStudents,
      { formula: "IFERROR(B7/$B$6,0)" },
      "Student, Members & NFSAN Member roles",
      null,
      "Normalized student/member cohort",
    ],
    [
      "Total Staff Registrations",
      executive.totalStaff,
      { formula: "IFERROR(B8/$B$6,0)" },
      "Staff role",
      null,
      "Staff mobilization cohort",
    ],
    [
      "Total Campus Coordinators",
      executive.totalCampusCoordinators,
      { formula: "IFERROR(B9/$B$6,0)" },
      "Campus Coordinators role",
      null,
      `All coordinators (incl. Staff/NFSAN): ${executive.totalAllCoordinators}`,
    ],
    [
      "Total Campus Captains",
      executive.totalCampusCaptains,
      { formula: "IFERROR(B10/$B$6,0)" },
      "Campus Captains role",
      null,
      "Assigned campus mobilization captains",
    ],
    [
      "Total Staff Captains",
      executive.totalStaffCaptains,
      { formula: "IFERROR(B11/$B$6,0)" },
      "Staff Captains role",
      null,
      "Assigned staff mobilization captains",
    ],
    [
      "Validated VIN Records",
      executive.validatedVin,
      { formula: "IFERROR(B12/$B$6,0)" },
      "17-20 alphanumeric INEC VIN format validated",
      null,
      "Matched against /^[A-Z0-9]{17,20}$/",
    ],
    [
      "Unvalidated VIN Records",
      { formula: "MAX(0,B6-B12)" },
      { formula: "IFERROR(B13/$B$6,0)" },
      "Missing or invalid VIN format",
      null,
      "Requires captain/admin follow-up",
    ],
    [
      "Validated PVC Records",
      executive.validatedPvc,
      { formula: "IFERROR(B14/$B$6,0)" },
      "Confirmed hasPvc === true",
      null,
      "Explicit boolean verification",
    ],
    [
      "Unvalidated PVC Records",
      { formula: "MAX(0,B6-B14)" },
      { formula: "IFERROR(B15/$B$6,0)" },
      "hasPvc !== true",
      null,
      "Requires PVC confirmation",
    ],
    [
      "New Registrations (Selected Period)",
      executive.newInPeriod,
      executive.registrationGrowthPct !== null ? executive.registrationGrowthPct / 100 : null,
      meta.filters.periodTitle,
      executive.previousPeriodRegistrations,
      executive.previousPeriodRegistrations === null
        ? "All-time report (no prior comparison period)"
        : executive.registrationGrowthPct === null
        ? `Previous equivalent period: ${executive.previousPeriodRegistrations} (0 baseline)`
        : `Net change: ${executive.registrationGrowthCount >= 0 ? "+" : ""}${executive.registrationGrowthCount}`,
    ],
  ];

  execRows.forEach((vals, i) => {
    const r = wsExec.getRow(6 + i);
    r.values = vals;
    styleDataRow(r, i % 2 === 1);
    r.getCell(1).font = { name: "Calibri", size: 10, bold: true, color: { argb: TEXT_DARK } };
    r.getCell(2).numFmt = "#,##0";
    r.getCell(2).alignment = { horizontal: "right", vertical: "middle" };
    if (vals[2] !== null) {
      r.getCell(3).numFmt = "0.0%";
      r.getCell(3).alignment = { horizontal: "right", vertical: "middle" };
    }
    if (vals[4] !== null) {
      r.getCell(5).numFmt = "#,##0";
      r.getCell(5).alignment = { horizontal: "right", vertical: "middle" };
    }
  });

  // Statistical Summary Section
  let execCursorRow = 18;
  styleSectionHeader(
    wsExec,
    execCursorRow,
    "F",
    "2. Automated Statistical Summary (Strictly Derived from Database Records)"
  );
  execCursorRow++;
  executive.statisticalSummary.forEach((line, idx) => {
    wsExec.mergeCells(`A${execCursorRow}:F${execCursorRow}`);
    const c = wsExec.getCell(`A${execCursorRow}`);
    c.value = `${idx + 1}. ${line}`;
    c.font = { name: "Calibri", size: 10, color: { argb: TEXT_DARK } };
    c.alignment = { vertical: "middle", wrapText: true };
    wsExec.getRow(execCursorRow).height = 28;
    execCursorRow++;
  });

  // Role Breakdown Table
  execCursorRow += 1;
  styleSectionHeader(wsExec, execCursorRow, "F", "3. Detailed Role Breakdown");
  execCursorRow++;
  const roleHdr = wsExec.getRow(execCursorRow);
  roleHdr.values = ["Volunteer Position / Role", "Total Count", "% of Scope", "In Selected Period", "", ""];
  styleTableHeader(roleHdr);
  execCursorRow++;
  const roleStartRow = execCursorRow;
  executive.roleBreakdown.forEach((rb, i) => {
    const r = wsExec.getRow(execCursorRow);
    r.values = [
      rb.role,
      rb.total,
      { formula: `IFERROR(B${execCursorRow}/$B$6,0)` },
      rb.inPeriod,
      "",
      "",
    ];
    styleDataRow(r, i % 2 === 1);
    r.getCell(2).numFmt = "#,##0";
    r.getCell(3).numFmt = "0.0%";
    r.getCell(4).numFmt = "#,##0";
    execCursorRow++;
  });

  wsExec.columns = [
    { width: 34 },
    { width: 16 },
    { width: 15 },
    { width: 38 },
    { width: 22 },
    { width: 42 },
  ];

  // Embed Student vs Staff Distribution Chart on Executive Summary
  addPngToSheet(wb, wsExec, charts.studentVsStaff, 0, execCursorRow + 1, 560, 345);

  // =========================================================================
  // SHEET 2: INSTITUTION ANALYSIS
  // =========================================================================
  const wsInst = wb.addWorksheet("Institution Analysis", {
    views: [{ state: "frozen", ySplit: 5 }],
  });
  const instHeaders22 = [
    "Rank (Total)",
    "Rank (Period)",
    "Rank (Growth)",
    "Rank (Target)",
    "Institution",
    "Total Members",
    "Contribution %",
    "Students",
    "Staff",
    "New (Period)",
    "Prev Period",
    "Growth (Count)",
    "Growth (%)",
    "Assigned Campus Captains",
    "Active Captains (Period)",
    "Staff Captains",
    "Coordinators",
    "Output / Active Captain",
    "VIN Validated",
    "VIN Rate %",
    "PVC Validated",
    "PVC Rate %",
    "Reg. Target",
    "Target Achievement %",
  ];
  const instEndCol = colLetter(instHeaders22.length); // X
  styleTitleBanner(
    wsInst,
    instEndCol,
    "PBAT-KOH TEMA — INSTITUTION PERFORMANCE & WORK-RATE ANALYSIS",
    filterSubtitle
  );
  styleSectionHeader(
    wsInst,
    4,
    instEndCol,
    workRate.targetsConfigured
      ? "Institution Output, Work-Rate & Target Achievement"
      : "Institution Output & Work-Rate (Note: Registration Targets Are Not Configured in Database — Target Achievement Unavailable)"
  );

  const instHdrRow = wsInst.getRow(5);
  instHdrRow.values = instHeaders22;
  styleTableHeader(instHdrRow);

  const instStartRow = 6;
  institutions.forEach((inst, idx) => {
    const rowIdx = instStartRow + idx;
    const r = wsInst.getRow(rowIdx);
    r.values = [
      inst.rankByTotal,
      inst.rankByPeriodNew,
      inst.rankByGrowth ?? "N/A",
      inst.rankByTargetAchievement ?? "N/A",
      inst.institution,
      inst.totalMembers,
      { formula: `IFERROR(F${rowIdx}/$F$${instStartRow + institutions.length},0)` },
      inst.studentCount,
      inst.staffCount,
      inst.newInPeriod,
      inst.previousPeriodCount ?? "N/A",
      inst.growthCount ?? "N/A",
      inst.growthPct !== null ? inst.growthPct / 100 : "N/A",
      inst.assignedCampusCaptains,
      inst.activeCampusCaptains,
      inst.staffCaptains,
      inst.coordinators,
      inst.registrationsPerActiveCaptain !== null ? inst.registrationsPerActiveCaptain : "N/A",
      inst.vinValidated,
      { formula: `IFERROR(S${rowIdx}/F${rowIdx},0)` },
      inst.pvcValidated,
      { formula: `IFERROR(U${rowIdx}/F${rowIdx},0)` },
      inst.registrationTarget ?? "Not Configured",
      inst.targetAchievementPct !== null ? inst.targetAchievementPct / 100 : "Unavailable",
    ];
    styleDataRow(r, idx % 2 === 1);
    r.getCell(5).font = { name: "Calibri", size: 10, bold: true, color: { argb: TEXT_DARK } };
    [1, 2, 3, 4].forEach((c) => {
      r.getCell(c).alignment = { horizontal: "center", vertical: "middle" };
    });
    [6, 8, 9, 10, 14, 15, 16, 17, 19, 21].forEach((c) => {
      r.getCell(c).numFmt = "#,##0";
    });
    if (typeof inst.previousPeriodCount === "number") r.getCell(11).numFmt = "#,##0";
    if (typeof inst.growthCount === "number") r.getCell(12).numFmt = "+#,##0;-#,##0;0";
    if (inst.growthPct !== null) r.getCell(13).numFmt = "+0.0%;-0.0%;0.0%";
    if (inst.registrationsPerActiveCaptain !== null) r.getCell(18).numFmt = "#,##0.00";
    [7, 20, 22].forEach((c) => {
      r.getCell(c).numFmt = "0.0%";
    });
    if (inst.targetAchievementPct !== null) r.getCell(24).numFmt = "0.0%";
  });

  const instTotalRowIdx = instStartRow + institutions.length;
  const instLastDataRow = Math.max(instStartRow, instTotalRowIdx - 1);
  const instTotalRow = wsInst.getRow(instTotalRowIdx);
  if (institutions.length > 0) {
    instTotalRow.values = [
      "",
      "",
      "",
      "",
      "TOTAL / OVERALL",
      { formula: `SUM(F${instStartRow}:F${instLastDataRow})` },
      { formula: `SUM(G${instStartRow}:G${instLastDataRow})` },
      { formula: `SUM(H${instStartRow}:H${instLastDataRow})` },
      { formula: `SUM(I${instStartRow}:I${instLastDataRow})` },
      { formula: `SUM(J${instStartRow}:J${instLastDataRow})` },
      meta.filters.period === "allTime" ? "N/A" : { formula: `SUM(K${instStartRow}:K${instLastDataRow})` },
      meta.filters.period === "allTime" ? "N/A" : { formula: `J${instTotalRowIdx}-K${instTotalRowIdx}` },
      meta.filters.period === "allTime"
        ? "N/A"
        : { formula: `IFERROR((J${instTotalRowIdx}-K${instTotalRowIdx})/K${instTotalRowIdx},0)` },
      { formula: `SUM(N${instStartRow}:N${instLastDataRow})` },
      { formula: `SUM(O${instStartRow}:O${instLastDataRow})` },
      { formula: `SUM(P${instStartRow}:P${instLastDataRow})` },
      { formula: `SUM(Q${instStartRow}:Q${instLastDataRow})` },
      { formula: `IFERROR(J${instTotalRowIdx}/O${instTotalRowIdx},0)` },
      { formula: `SUM(S${instStartRow}:S${instLastDataRow})` },
      { formula: `IFERROR(S${instTotalRowIdx}/F${instTotalRowIdx},0)` },
      { formula: `SUM(U${instStartRow}:U${instLastDataRow})` },
      { formula: `IFERROR(U${instTotalRowIdx}/F${instTotalRowIdx},0)` },
      workRate.targetsConfigured ? { formula: `SUM(W${instStartRow}:W${instLastDataRow})` } : "Not Configured",
      workRate.targetsConfigured ? { formula: `IFERROR(F${instTotalRowIdx}/W${instTotalRowIdx},0)` } : "Unavailable",
    ];
    styleTotalsRow(instTotalRow);
    [6, 8, 9, 10, 14, 15, 16, 17, 19, 21].forEach((c) => (instTotalRow.getCell(c).numFmt = "#,##0"));
    [7, 20, 22].forEach((c) => (instTotalRow.getCell(c).numFmt = "0.0%"));
    instTotalRow.getCell(18).numFmt = "#,##0.00";
    if (meta.filters.period !== "allTime") {
      instTotalRow.getCell(11).numFmt = "#,##0";
      instTotalRow.getCell(12).numFmt = "+#,##0;-#,##0;0";
      instTotalRow.getCell(13).numFmt = "+0.0%;-0.0%;0.0%";
    }
  }

  wsInst.autoFilter = { from: "A5", to: `${instEndCol}5` };

  if (institutions.length > 0) {
    wsInst.addConditionalFormatting({
      ref: `T${instStartRow}:T${instLastDataRow}`,
      rules: [
        {
          type: "cellIs",
          operator: "lessThan",
          formulae: [0.5],
          style: { fill: { type: "pattern", pattern: "solid", bgColor: { argb: "FFFEE2E2" } } },
        },
        {
          type: "cellIs",
          operator: "greaterThanOrEqual",
          formulae: [0.7],
          style: { fill: { type: "pattern", pattern: "solid", bgColor: { argb: "FFDCFCE7" } } },
        },
      ],
    });
  }

  wsInst.columns = [
    { width: 12 },
    { width: 12 },
    { width: 12 },
    { width: 12 },
    { width: 18 },
    { width: 14 },
    { width: 14 },
    { width: 11 },
    { width: 11 },
    { width: 13 },
    { width: 13 },
    { width: 14 },
    { width: 12 },
    { width: 18 },
    { width: 18 },
    { width: 14 },
    { width: 14 },
    { width: 18 },
    { width: 14 },
    { width: 12 },
    { width: 14 },
    { width: 12 },
    { width: 15 },
    { width: 19 },
  ];

  // Embed Institution Comparison & Institution Contribution Charts
  const instChartRow = instTotalRowIdx + 2;
  addPngToSheet(wb, wsInst, charts.instComparison, 0, instChartRow, 680, 335);
  addPngToSheet(wb, wsInst, charts.instContribution, 10, instChartRow, 680, 355);

  // =========================================================================
  // SHEET 3: REGISTRATION TRENDS
  // =========================================================================
  const wsTrends = wb.addWorksheet("Registration Trends", {
    views: [{ state: "frozen", ySplit: 5 }],
  });
  styleTitleBanner(
    wsTrends,
    "J",
    "PBAT-KOH TEMA — REGISTRATION GROWTH & TIMESTAMP TREND ANALYSIS",
    filterSubtitle
  );
  styleSectionHeader(
    wsTrends,
    4,
    "J",
    `Daily, Weekly & Monthly Trends | Timestamp Integrity: ${meta.dataQuality.recordsWithTimestamp}/${meta.dataQuality.totalRecordsInScope} records have createdAt timestamps`
  );

  const trendHdr = wsTrends.getRow(5);
  trendHdr.values = [
    "Date (Africa/Lagos)",
    "New Registrations",
    "Students",
    "Staff",
    "Cumulative Total",
    "",
    "ISO Week",
    "Weekly Count",
    "Monthly Period",
    "Monthly Count",
  ];
  styleTableHeader(trendHdr);

  const maxTrendRows = Math.max(trends.daily.length, trends.weekly.length, trends.monthly.length, 1);
  for (let i = 0; i < maxTrendRows; i++) {
    const r = wsTrends.getRow(6 + i);
    const d = trends.daily[i];
    const w = trends.weekly[i];
    const m = trends.monthly[i];
    r.values = [
      d ? d.date : "",
      d ? d.count : "",
      d ? d.studentCount : "",
      d ? d.staffCount : "",
      d ? d.cumulativeTotal : "",
      "",
      w ? w.week : "",
      w ? w.count : "",
      m ? m.month : "",
      m ? m.count : "",
    ];
    styleDataRow(r, i % 2 === 1);
    if (d) {
      [2, 3, 4, 5].forEach((c) => (r.getCell(c).numFmt = "#,##0"));
    }
    if (w) r.getCell(8).numFmt = "#,##0";
    if (m) r.getCell(10).numFmt = "#,##0";
  }

  wsTrends.autoFilter = { from: "A5", to: "E5" };
  wsTrends.columns = [
    { width: 20 },
    { width: 18 },
    { width: 12 },
    { width: 12 },
    { width: 18 },
    { width: 4 },
    { width: 16 },
    { width: 15 },
    { width: 16 },
    { width: 15 },
  ];

  // Embed Daily Trend Line Chart & Weekly Trend Bar Chart on right side / below
  addPngToSheet(wb, wsTrends, charts.dailyTrend, 11, 4, 680, 325);
  addPngToSheet(wb, wsTrends, charts.weeklyTrend, 11, 22, 680, 335);

  // =========================================================================
  // SHEET 4: CAPTAIN PERFORMANCE
  // =========================================================================
  const wsCap = wb.addWorksheet("Captain Performance", {
    views: [{ state: "frozen", ySplit: 5 }],
  });
  const capHeaders = [
    "Rank (Total)",
    "Rank (Period)",
    "Leader Name",
    "Role",
    "Institution",
    "Coupon Code",
    "Assigned Target",
    "Total Attributed",
    "Selected Period",
    "Previous Period",
    "Growth (Count)",
    "Growth (%)",
    "VIN Validated",
    "PVC Validated",
    "VIN Rate %",
    "PVC Rate %",
    "Target Achievement %",
    "Period Attribution Status",
  ];
  const capEndCol = colLetter(capHeaders.length); // R
  styleTitleBanner(
    wsCap,
    capEndCol,
    "PBAT-KOH TEMA — CAPTAIN & COORDINATOR MOBILIZATION PERFORMANCE",
    filterSubtitle
  );
  styleSectionHeader(wsCap, 4, capEndCol, captainInsights.zeroPeriodNote);

  const capHdrRow = wsCap.getRow(5);
  capHdrRow.values = capHeaders;
  styleTableHeader(capHdrRow);

  const capStartRow = 6;
  captains.forEach((c, idx) => {
    const rowIdx = capStartRow + idx;
    const r = wsCap.getRow(rowIdx);
    r.values = [
      c.rank,
      c.periodRank,
      c.name,
      c.role,
      c.institution,
      c.couponCode || "N/A",
      c.assignedTarget ?? "Not Configured",
      c.totalAttributed,
      c.periodAttributed,
      c.previousPeriodAttributed ?? "N/A",
      c.growthCount ?? "N/A",
      c.growthPct !== null ? c.growthPct / 100 : "N/A",
      c.vinValidatedCount,
      c.pvcValidatedCount,
      { formula: `IFERROR(M${rowIdx}/H${rowIdx},0)` },
      { formula: `IFERROR(N${rowIdx}/H${rowIdx},0)` },
      c.targetAchievementPct !== null ? c.targetAchievementPct / 100 : "Unavailable",
      c.periodStatus,
    ];
    styleDataRow(r, idx % 2 === 1);
    r.getCell(3).font = { name: "Calibri", size: 10, bold: true, color: { argb: TEXT_DARK } };
    [1, 2].forEach((col) => (r.getCell(col).alignment = { horizontal: "center", vertical: "middle" }));
    [8, 9, 13, 14].forEach((col) => (r.getCell(col).numFmt = "#,##0"));
    if (typeof c.previousPeriodAttributed === "number") r.getCell(10).numFmt = "#,##0";
    if (typeof c.growthCount === "number") r.getCell(11).numFmt = "+#,##0;-#,##0;0";
    if (c.growthPct !== null) r.getCell(12).numFmt = "+0.0%;-0.0%;0.0%";
    [15, 16].forEach((col) => (r.getCell(col).numFmt = "0.0%"));
    if (c.targetAchievementPct !== null) r.getCell(17).numFmt = "0.0%";
  });

  const capTotalRowIdx = capStartRow + captains.length;
  const capLastDataRow = Math.max(capStartRow, capTotalRowIdx - 1);
  if (captains.length > 0) {
    const capTot = wsCap.getRow(capTotalRowIdx);
    capTot.values = [
      "",
      "",
      `TOTAL (${captains.length} Leaders)`,
      "",
      "",
      "",
      workRate.captainsTargetsConfigured
        ? { formula: `SUM(G${capStartRow}:G${capLastDataRow})` }
        : "Not Configured",
      { formula: `SUM(H${capStartRow}:H${capLastDataRow})` },
      { formula: `SUM(I${capStartRow}:I${capLastDataRow})` },
      meta.filters.period === "allTime" ? "N/A" : { formula: `SUM(J${capStartRow}:J${capLastDataRow})` },
      meta.filters.period === "allTime" ? "N/A" : { formula: `I${capTotalRowIdx}-J${capTotalRowIdx}` },
      meta.filters.period === "allTime"
        ? "N/A"
        : { formula: `IFERROR((I${capTotalRowIdx}-J${capTotalRowIdx})/J${capTotalRowIdx},0)` },
      { formula: `SUM(M${capStartRow}:M${capLastDataRow})` },
      { formula: `SUM(N${capStartRow}:N${capLastDataRow})` },
      { formula: `IFERROR(M${capTotalRowIdx}/H${capTotalRowIdx},0)` },
      { formula: `IFERROR(N${capTotalRowIdx}/H${capTotalRowIdx},0)` },
      "Unavailable",
      "",
    ];
    styleTotalsRow(capTot);
    [8, 9, 13, 14].forEach((col) => (capTot.getCell(col).numFmt = "#,##0"));
    [15, 16].forEach((col) => (capTot.getCell(col).numFmt = "0.0%"));
  }

  wsCap.autoFilter = { from: "A5", to: `${capEndCol}5` };
  if (captains.length > 0) {
    wsCap.addConditionalFormatting({
      ref: `H${capStartRow}:H${capLastDataRow}`,
      rules: [
        {
          type: "dataBar",
          cfvo: [{ type: "min" }, { type: "max" }],
          color: { argb: "FF089546" },
        },
      ],
    });
  }

  wsCap.columns = [
    { width: 12 },
    { width: 12 },
    { width: 26 },
    { width: 20 },
    { width: 14 },
    { width: 16 },
    { width: 16 },
    { width: 15 },
    { width: 15 },
    { width: 15 },
    { width: 14 },
    { width: 12 },
    { width: 14 },
    { width: 14 },
    { width: 12 },
    { width: 12 },
    { width: 19 },
    { width: 38 },
  ];

  addPngToSheet(wb, wsCap, charts.captainPerformance, 0, capTotalRowIdx + 2, 760, 390);

  // =========================================================================
  // SHEET 5: PVC & VIN ANALYSIS
  // =========================================================================
  const wsVal = wb.addWorksheet("PVC & VIN Analysis", {
    views: [{ state: "frozen", ySplit: 5 }],
  });
  styleTitleBanner(
    wsVal,
    "H",
    "PBAT-KOH TEMA — PVC & VIN VALIDATION AUDIT",
    filterSubtitle
  );
  styleSectionHeader(
    wsVal,
    4,
    "H",
    "Validation Methodology: VIN requires /^[A-Z0-9]{17,20}$/; PVC requires explicit hasPvc === true"
  );

  const valSumHdr = wsVal.getRow(5);
  valSumHdr.values = [
    "Validation Metric",
    "Validated Count",
    "Not Validated Count",
    "Total Scope",
    "Validation Rate %",
    "Criteria",
    "",
    "",
  ];
  styleTableHeader(valSumHdr);

  const valRow1 = wsVal.getRow(6);
  valRow1.values = [
    "INEC VIN Validation",
    validation.overall.vinValidated,
    validation.overall.vinNotValidated,
    validation.overall.totalMembers,
    { formula: "IFERROR(B6/D6,0)" },
    "17-20 alphanumeric characters",
    "",
    "",
  ];
  styleDataRow(valRow1, false);
  [2, 3, 4].forEach((c) => (valRow1.getCell(c).numFmt = "#,##0"));
  valRow1.getCell(5).numFmt = "0.0%";

  const valRow2 = wsVal.getRow(7);
  valRow2.values = [
    "Permanent Voter Card (PVC)",
    validation.overall.pvcValidated,
    validation.overall.pvcNotValidated,
    validation.overall.totalMembers,
    { formula: "IFERROR(B7/D7,0)" },
    "Explicit hasPvc === true flag",
    "",
    "",
  ];
  styleDataRow(valRow2, true);
  [2, 3, 4].forEach((c) => (valRow2.getCell(c).numFmt = "#,##0"));
  valRow2.getCell(5).numFmt = "0.0%";

  // Institution Validation Breakdown
  let valCursor = 9;
  styleSectionHeader(wsVal, valCursor, "H", "Validation Performance by Institution");
  valCursor++;
  const valInstHdr = wsVal.getRow(valCursor);
  valInstHdr.values = [
    "Institution",
    "Total Members",
    "VIN Validated",
    "VIN Not Validated",
    "VIN Rate %",
    "PVC Validated",
    "PVC Not Validated",
    "PVC Rate %",
  ];
  styleTableHeader(valInstHdr);
  valCursor++;
  const valInstStart = valCursor;
  validation.byInstitution.forEach((vi, i) => {
    const r = wsVal.getRow(valCursor);
    r.values = [
      vi.institution,
      vi.totalMembers,
      vi.vinValidated,
      vi.vinNotValidated,
      { formula: `IFERROR(C${valCursor}/B${valCursor},0)` },
      vi.pvcValidated,
      vi.pvcNotValidated,
      { formula: `IFERROR(F${valCursor}/B${valCursor},0)` },
    ];
    styleDataRow(r, i % 2 === 1);
    [2, 3, 4, 6, 7].forEach((c) => (r.getCell(c).numFmt = "#,##0"));
    [5, 8].forEach((c) => (r.getCell(c).numFmt = "0.0%"));
    valCursor++;
  });

  wsVal.columns = [
    { width: 24 },
    { width: 16 },
    { width: 18 },
    { width: 18 },
    { width: 14 },
    { width: 22 },
    { width: 18 },
    { width: 14 },
  ];

  // Embed PVC & VIN Doughnut Charts
  addPngToSheet(wb, wsVal, charts.pvcDistribution, 0, valCursor + 1, 540, 335);
  addPngToSheet(wb, wsVal, charts.vinDistribution, 4, valCursor + 1, 540, 335);

  // =========================================================================
  // SHEET 6: REGISTRATION DATA (All Matching Records — No Silent Truncation)
  // =========================================================================
  const wsData = wb.addWorksheet("Registration Data", {
    views: [{ state: "frozen", ySplit: 4 }],
  });
  const dataHeaders = [
    "S/N",
    "Full Name",
    "Role / Position",
    "Category",
    "Institution",
    "Course",
    "Phone",
    "Email",
    "Gender",
    "LGA of Registration",
    "State",
    "Assigned Code",
    "Used Referral Code",
    "Attributed Leader",
    "PVC Validated?",
    "VIN Status",
    "VIN",
    "Registration Date (WAT)",
  ];
  const dataEndCol = colLetter(dataHeaders.length); // R
  styleTitleBanner(
    wsData,
    dataEndCol,
    "PBAT-KOH TEMA — COMPLETE FILTERED REGISTRATION RECORDS",
    `${filterSubtitle} | Total Exported Rows: ${registrationRecords.length.toLocaleString()} (No Truncation)`
  );

  const dataHdrRow = wsData.getRow(4);
  dataHdrRow.values = dataHeaders;
  styleTableHeader(dataHdrRow);

  registrationRecords.forEach((rec, idx) => {
    const r = wsData.getRow(5 + idx);
    r.values = [
      idx + 1,
      rec.fullName,
      rec.volunteerPost,
      rec.category,
      rec.institution,
      rec.course,
      rec.phone,
      rec.email,
      rec.gender,
      rec.lgaOfRegistration,
      rec.stateOfRegistration,
      rec.couponCode,
      rec.usedCouponCode,
      rec.attributedLeader,
      rec.hasPvc,
      rec.vinValidated,
      rec.vin,
      rec.createdAtDisplay,
    ];
    styleDataRow(r, idx % 2 === 1);
    r.getCell(1).numFmt = "#,##0";
  });

  wsData.autoFilter = { from: "A4", to: `${dataEndCol}4` };
  wsData.columns = [
    { width: 7 },
    { width: 26 },
    { width: 20 },
    { width: 14 },
    { width: 14 },
    { width: 22 },
    { width: 16 },
    { width: 28 },
    { width: 10 },
    { width: 18 },
    { width: 12 },
    { width: 16 },
    { width: 16 },
    { width: 24 },
    { width: 14 },
    { width: 15 },
    { width: 23 },
    { width: 18 },
  ];

  return await wb.xlsx.writeBuffer();
}

module.exports = {
  generateExcelWorkbook,
};
