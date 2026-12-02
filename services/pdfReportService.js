/**
 * PBAT-KOH TEMA — Print-Ready PDF Report Generator (PDFKit)
 *
 * Features:
 *  - Portrait & Landscape A4 pages (landscape for wide Institution & Captain tables)
 *  - Repeating table headers across automatic page breaks
 *  - Page numbers (Page X of Y) and generation timestamp on every page
 *  - Embedded high-DPI PNG charts matching Excel & Dashboard figures
 *  - Executive Summary, KPI Cards, Institution Analysis, Growth Trends,
 *    Captain Performance Summary, PVC & VIN Audit, and Data-Backed Conclusion
 */

const PDFDocument = require("pdfkit");
const {
  generateAllReportCharts,
  generateInstitutionPortalCharts,
} = require("../utils/chartRenderer");

const BRAND_GREEN = "#089546";
const BRAND_DEEP = "#056830";
const BRAND_LIGHT = "#F1F8F3";
const TEXT_DARK = "#16351F";
const TEXT_MUTED = "#5F6F64";
const BORDER_COLOR = "#DCE9DF";

function fmtNum(n) {
  if (n === null || n === undefined || Number.isNaN(n)) return "N/A";
  return Number(n).toLocaleString();
}

function fmtPct(p) {
  if (p === null || p === undefined || Number.isNaN(p)) return "N/A";
  return `${Number(p).toFixed(1)}%`;
}

function fmtGrowth(count, pct) {
  if (count === null || count === undefined) return "N/A";
  const sign = count >= 0 ? "+" : "";
  if (pct === null || pct === undefined) return `${sign}${fmtNum(count)} (0 base)`;
  return `${sign}${fmtNum(count)} (${pct >= 0 ? "+" : ""}${pct.toFixed(1)}%)`;
}

function drawSectionHeading(doc, title, subtitle = "") {
  const pageWidth = doc.page.width - 72;
  if (doc.y > doc.page.height - 120) {
    doc.addPage({ size: "A4", layout: doc.page.layout, margin: 36 });
  }
  const y = doc.y;
  doc.save();
  doc.rect(36, y, 4, subtitle ? 30 : 18).fill(BRAND_GREEN);
  doc
    .font("Helvetica-Bold")
    .fontSize(13)
    .fillColor(BRAND_DEEP)
    .text(title, 46, y + 1, { width: pageWidth - 10 });
  if (subtitle) {
    doc
      .font("Helvetica")
      .fontSize(8.5)
      .fillColor(TEXT_MUTED)
      .text(subtitle, 46, y + 17, { width: pageWidth - 10 });
  }
  doc.restore();
  doc.y = y + (subtitle ? 36 : 24);
}

function drawKpiGrid(doc, cards, cols = 4) {
  const pageWidth = doc.page.width - 72;
  const gap = 8;
  const cardW = (pageWidth - gap * (cols - 1)) / cols;
  const cardH = 52;

  for (let i = 0; i < cards.length; i += cols) {
    if (doc.y + cardH > doc.page.height - 55) {
      doc.addPage({ size: "A4", layout: doc.page.layout, margin: 36 });
    }
    const rowY = doc.y;
    for (let c = 0; c < cols; c++) {
      const card = cards[i + c];
      if (!card) break;
      const x = 36 + c * (cardW + gap);
      doc.save();
      doc
        .roundedRect(x, rowY, cardW, cardH, 6)
        .fillAndStroke(card.bg || "#ffffff", BORDER_COLOR);
      doc
        .font("Helvetica")
        .fontSize(7.5)
        .fillColor(TEXT_MUTED)
        .text(card.label.toUpperCase(), x + 8, rowY + 8, {
          width: cardW - 16,
          lineBreak: false,
        });
      doc
        .font("Helvetica-Bold")
        .fontSize(14)
        .fillColor(card.color || TEXT_DARK)
        .text(String(card.value), x + 8, rowY + 20, {
          width: cardW - 16,
          lineBreak: false,
        });
      if (card.sub) {
        doc
          .font("Helvetica")
          .fontSize(7)
          .fillColor(TEXT_MUTED)
          .text(card.sub, x + 8, rowY + 38, {
            width: cardW - 16,
            lineBreak: false,
          });
      }
      doc.restore();
    }
    doc.y = rowY + cardH + gap;
  }
}

/**
 * Draws a multi-page table with automatic page breaks and repeated headers
 */
function drawRepeatingTable(doc, { columns, rows, rowHeight = 20, headerHeight = 24 }) {
  const startX = 36;
  const bottomLimit = doc.page.height - 50;
  const totalWidth = columns.reduce((s, c) => s + c.width, 0);

  function renderHeader(y) {
    doc.save();
    doc.rect(startX, y, totalWidth, headerHeight).fill(BRAND_GREEN);
    let cx = startX;
    columns.forEach((col) => {
      doc
        .font("Helvetica-Bold")
        .fontSize(7.5)
        .fillColor("#ffffff")
        .text(col.label, cx + 4, y + 7, {
          width: col.width - 8,
          align: col.align || "left",
          lineBreak: false,
        });
      cx += col.width;
    });
    doc.restore();
    return y + headerHeight;
  }

  if (doc.y + headerHeight + rowHeight > bottomLimit) {
    doc.addPage({ size: "A4", layout: doc.page.layout, margin: 36 });
  }

  let y = renderHeader(doc.y);

  if (!rows.length) {
    doc.save();
    doc.rect(startX, y, totalWidth, rowHeight).fillAndStroke("#ffffff", BORDER_COLOR);
    doc
      .font("Helvetica-Oblique")
      .fontSize(8.5)
      .fillColor(TEXT_MUTED)
      .text("No matching records for selected filters.", startX + 8, y + 6);
    doc.restore();
    doc.y = y + rowHeight + 8;
    return;
  }

  rows.forEach((row, idx) => {
    if (y + rowHeight > bottomLimit) {
      doc.addPage({ size: "A4", layout: doc.page.layout, margin: 36 });
      y = renderHeader(doc.y);
    }

    const bg = row.__isTotal ? "#E6F4EA" : idx % 2 === 1 ? "#F8FBF9" : "#ffffff";
    doc.save();
    doc.rect(startX, y, totalWidth, rowHeight).fillAndStroke(bg, BORDER_COLOR);

    let cx = startX;
    columns.forEach((col) => {
      const val = row[col.key] !== undefined && row[col.key] !== null ? String(row[col.key]) : "—";
      doc
        .font(row.__isTotal || col.bold ? "Helvetica-Bold" : "Helvetica")
        .fontSize(7.5)
        .fillColor(TEXT_DARK)
        .text(val, cx + 4, y + 6, {
          width: col.width - 8,
          align: col.align || "left",
          lineBreak: false,
          ellipsis: true,
        });
      cx += col.width;
    });
    doc.restore();
    y += rowHeight;
  });

  doc.y = y + 10;
}

function generatePdfReport(analytics) {
  return new Promise((resolve, reject) => {
    try {
      const doc = new PDFDocument({
        size: "A4",
        layout: "portrait",
        margin: 36,
        bufferPages: true,
        info: {
          Title: "PBAT-KOH TEMA Mobilization & Analytics Report",
          Author: "PBAT-KOH TEMA Administration",
          Subject: `Mobilization Report (${analytics.meta.filters.periodTitle})`,
        },
      });

      const chunks = [];
      doc.on("data", (chunk) => chunks.push(chunk));
      doc.on("end", () => resolve(Buffer.concat(chunks)));
      doc.on("error", reject);

      const charts = generateAllReportCharts(analytics);
      const { meta, executive, institutions, workRate, captains, captainInsights, trends, validation } =
        analytics;

      const portraitW = 595.28 - 72; // 523.28pt

      // =====================================================================
      // PAGE 1 (PORTRAIT): COVER HEADER, FILTERS, EXECUTIVE KPIs & SUMMARY
      // =====================================================================
      doc.save();
      doc.roundedRect(36, 36, portraitW, 76, 8).fill(BRAND_DEEP);
      doc
        .font("Helvetica-Bold")
        .fontSize(17)
        .fillColor("#ffffff")
        .text("PBAT-KOH TEMA — MOBILIZATION ANALYTICS REPORT", 50, 48, {
          width: portraitW - 28,
        });
      doc
        .font("Helvetica")
        .fontSize(9.5)
        .fillColor("#d1fae5")
        .text(
          "Tertiary Education Mobilisation Alliance | Official Administrative Performance & Validation Report",
          50,
          71,
          { width: portraitW - 28 }
        );
      doc
        .font("Helvetica")
        .fontSize(8.5)
        .fillColor("#ffffff")
        .text(`Generated: ${meta.generatedAtDisplay}   |   Report Scope: ${meta.filters.reportType.toUpperCase()}`, 50, 90, {
          width: portraitW - 28,
        });
      doc.restore();

      // Applied Filters Box
      doc.y = 122;
      doc.save();
      doc.roundedRect(36, doc.y, portraitW, 44, 6).fillAndStroke(BRAND_LIGHT, BORDER_COLOR);
      doc
        .font("Helvetica-Bold")
        .fontSize(8.5)
        .fillColor(BRAND_DEEP)
        .text(`Reporting Period: ${meta.filters.periodTitle}`, 46, doc.y + 8, {
          width: portraitW - 20,
        });
      doc
        .font("Helvetica")
        .fontSize(8)
        .fillColor(TEXT_DARK)
        .text(
          `Comparison Baseline: ${meta.filters.comparisonLabel}  |  Institution: ${meta.filters.institution}  |  Membership: ${meta.filters.membershipType}  |  Leader: ${meta.filters.leaderName}`,
          46,
          doc.y + 23,
          { width: portraitW - 20 }
        );
      doc.restore();
      doc.y = 178;

      // Executive KPI Cards
      drawSectionHeading(doc, "1. Executive Summary & Key Performance Indicators");
      drawKpiGrid(
        doc,
        [
          { label: "Total Registered", value: fmtNum(executive.totalRegistered), sub: "All matching records", color: BRAND_DEEP },
          { label: "Students / Members", value: fmtNum(executive.totalStudents), sub: `${fmtPct(executive.totalRegistered ? (executive.totalStudents / executive.totalRegistered) * 100 : 0)} of total` },
          { label: "Staff Registrations", value: fmtNum(executive.totalStaff), sub: `${fmtPct(executive.totalRegistered ? (executive.totalStaff / executive.totalRegistered) * 100 : 0)} of total` },
          {
            label: "Selected Period New",
            value: fmtNum(executive.newInPeriod),
            sub: fmtGrowth(executive.registrationGrowthCount, executive.registrationGrowthPct),
            color: "#0284c7",
          },
          { label: "Campus Coordinators", value: fmtNum(executive.totalCampusCoordinators), sub: `All Coords: ${fmtNum(executive.totalAllCoordinators)}` },
          { label: "Campus Captains", value: fmtNum(executive.totalCampusCaptains), sub: "Student mobilization" },
          { label: "Staff Captains", value: fmtNum(executive.totalStaffCaptains), sub: "Staff mobilization" },
          {
            label: "VIN Validated",
            value: `${fmtNum(executive.validatedVin)} (${fmtPct(executive.vinValidationPct)})`,
            sub: `Unvalidated: ${fmtNum(executive.unvalidatedVin)}`,
            color: "#059669",
          },
          {
            label: "PVC Validated",
            value: `${fmtNum(executive.validatedPvc)} (${fmtPct(executive.pvcValidationPct)})`,
            sub: `Unvalidated: ${fmtNum(executive.unvalidatedPvc)}`,
            color: "#059669",
          },
          {
            label: "Timestamp Coverage",
            value: `${fmtNum(meta.dataQuality.recordsWithTimestamp)} / ${fmtNum(meta.dataQuality.totalRecordsInScope)}`,
            sub: meta.dataQuality.recordsMissingTimestamp > 0 ? `${meta.dataQuality.recordsMissingTimestamp} missing` : "100% timestamped",
          },
          {
            label: "Registration Targets",
            value: workRate.targetsConfigured ? "Configured" : "Not Configured",
            sub: workRate.targetsConfigured ? "Target tracking active" : "Output-based ranking",
            color: "#d97706",
          },
          {
            label: "Previous Period",
            value: executive.previousPeriodRegistrations !== null ? fmtNum(executive.previousPeriodRegistrations) : "N/A",
            sub: "Equivalent baseline",
          },
        ],
        4
      );

      // Statistical Summary Bullets
      drawSectionHeading(doc, "2. Automated Statistical Summary");
      executive.statisticalSummary.forEach((bullet) => {
        if (doc.y > doc.page.height - 65) {
          doc.addPage({ size: "A4", layout: "portrait", margin: 36 });
        }
        doc
          .font("Helvetica")
          .fontSize(8.8)
          .fillColor(TEXT_DARK)
          .text(`•  ${bullet}`, 42, doc.y, { width: portraitW - 10, lineGap: 2 });
        doc.moveDown(0.35);
      });

      // Embed Student vs Staff Chart
      if (doc.y + 210 > doc.page.height - 50) {
        doc.addPage({ size: "A4", layout: "portrait", margin: 36 });
      }
      doc.image(charts.studentVsStaff, 72, doc.y + 4, { width: 440 });

      // =====================================================================
      // LANDSCAPE SECTION: INSTITUTION PERFORMANCE & WORK-RATE
      // =====================================================================
      doc.addPage({ size: "A4", layout: "landscape", margin: 36 });
      const landscapeW = doc.page.width - 72; // ~769.89pt

      drawSectionHeading(
        doc,
        "3. Institution Performance & Mobilization Work-Rate Analysis",
        workRate.note
      );

      const instCols = [
        { key: "rankTotal", label: "#Tot", width: 28, align: "center" },
        { key: "rankPeriod", label: "#Per", width: 28, align: "center" },
        { key: "institution", label: "Institution", width: 82, bold: true },
        { key: "totalMembers", label: "Total", width: 46, align: "right" },
        { key: "share", label: "Share", width: 42, align: "right" },
        { key: "students", label: "Stud.", width: 42, align: "right" },
        { key: "staff", label: "Staff", width: 38, align: "right" },
        { key: "newPeriod", label: "Period", width: 44, align: "right" },
        { key: "prevPeriod", label: "Prev", width: 42, align: "right" },
        { key: "growth", label: "Growth", width: 72, align: "right" },
        { key: "assignedCap", label: "Asgn Cap", width: 46, align: "right" },
        { key: "activeCap", label: "Act Cap", width: 44, align: "right" },
        { key: "staffCap", label: "Stf Cap", width: 42, align: "right" },
        { key: "workRate", label: "Out/Cap", width: 46, align: "right" },
        { key: "vinRate", label: "VIN %", width: 44, align: "right" },
        { key: "pvcRate", label: "PVC %", width: 44, align: "right" },
        { key: "targetStatus", label: "Target %", width: 40, align: "right" },
      ];

      const instPdfRows = institutions.map((i) => ({
        rankTotal: i.rankByTotal,
        rankPeriod: i.rankByPeriodNew,
        institution: i.institution,
        totalMembers: fmtNum(i.totalMembers),
        share: fmtPct(i.contributionPct),
        students: fmtNum(i.studentCount),
        staff: fmtNum(i.staffCount),
        newPeriod: fmtNum(i.newInPeriod),
        prevPeriod: i.previousPeriodCount !== null ? fmtNum(i.previousPeriodCount) : "N/A",
        growth: fmtGrowth(i.growthCount, i.growthPct),
        assignedCap: fmtNum(i.assignedCampusCaptains),
        activeCap: fmtNum(i.activeCampusCaptains),
        staffCap: fmtNum(i.staffCaptains),
        workRate: i.registrationsPerActiveCaptain !== null ? i.registrationsPerActiveCaptain.toFixed(1) : "N/A",
        vinRate: fmtPct(i.vinValidationPct),
        pvcRate: fmtPct(i.pvcValidationPct),
        targetStatus: i.targetAchievementPct !== null ? fmtPct(i.targetAchievementPct) : "N/A",
      }));

      drawRepeatingTable(doc, { columns: instCols, rows: instPdfRows, rowHeight: 20 });

      // Institution Charts side-by-side on Landscape
      if (doc.y + 195 > doc.page.height - 50) {
        doc.addPage({ size: "A4", layout: "landscape", margin: 36 });
      }
      const chartY = doc.y + 4;
      doc.image(charts.instComparison, 36, chartY, { width: 375 });
      doc.image(charts.instContribution, 424, chartY, { width: 375 });

      // =====================================================================
      // PORTRAIT SECTION: REGISTRATION GROWTH & TRENDS
      // =====================================================================
      doc.addPage({ size: "A4", layout: "portrait", margin: 36 });
      drawSectionHeading(
        doc,
        "4. Registration Growth & Timestamp Trend Analysis",
        `Period: ${meta.filters.periodTitle} | Baseline before period: ${fmtNum(trends.baselineBeforeStart)} | Avg Daily: ${trends.avgDailyRegistrations}`
      );

      doc.image(charts.dailyTrend, 36, doc.y, { width: portraitW });
      doc.y += 250;
      if (doc.y + 250 > doc.page.height - 50) {
        doc.addPage({ size: "A4", layout: "portrait", margin: 36 });
      }
      doc.image(charts.weeklyTrend, 36, doc.y, { width: portraitW });
      doc.y += 260;

      // Monthly summary table if available
      if (trends.monthly.length > 0) {
        if (doc.y + 110 > doc.page.height - 50) {
          doc.addPage({ size: "A4", layout: "portrait", margin: 36 });
        }
        drawSectionHeading(doc, "Monthly Registration Totals");
        drawRepeatingTable(doc, {
          columns: [
            { key: "month", label: "Month", width: 130, bold: true },
            { key: "count", label: "New Registrations", width: 110, align: "right" },
            { key: "studentCount", label: "Students", width: 90, align: "right" },
            { key: "staffCount", label: "Staff", width: 90, align: "right" },
            { key: "cumulativeTotal", label: "Cumulative Total", width: 103, align: "right" },
          ],
          rows: trends.monthly.map((m) => ({
            month: m.month,
            count: fmtNum(m.count),
            studentCount: fmtNum(m.studentCount),
            staffCount: fmtNum(m.staffCount),
            cumulativeTotal: fmtNum(m.cumulativeTotal),
          })),
        });
      }

      // =====================================================================
      // LANDSCAPE SECTION: CAPTAIN & COORDINATOR PERFORMANCE
      // =====================================================================
      doc.addPage({ size: "A4", layout: "landscape", margin: 36 });
      drawSectionHeading(
        doc,
        "5. Captain & Coordinator Performance Summary",
        captainInsights.zeroPeriodNote
      );

      if (doc.y + 215 < doc.page.height - 50) {
        doc.image(charts.captainPerformance, 110, doc.y, { width: 580 });
        doc.y += 305;
      }

      const capCols = [
        { key: "rank", label: "#Tot", width: 28, align: "center" },
        { key: "periodRank", label: "#Per", width: 28, align: "center" },
        { key: "name", label: "Captain / Coordinator", width: 145, bold: true },
        { key: "role", label: "Role", width: 92 },
        { key: "institution", label: "Institution", width: 65 },
        { key: "couponCode", label: "Coupon", width: 72 },
        { key: "total", label: "Total Attr.", width: 52, align: "right" },
        { key: "period", label: "Period", width: 46, align: "right" },
        { key: "prev", label: "Prev", width: 42, align: "right" },
        { key: "growth", label: "Growth", width: 72, align: "right" },
        { key: "vinRate", label: "VIN %", width: 44, align: "right" },
        { key: "pvcRate", label: "PVC %", width: 44, align: "right" },
        { key: "targetPct", label: "Target %", width: 40, align: "right" },
      ];

      const capPdfRows = captains.map((c) => ({
        rank: c.rank,
        periodRank: c.periodRank,
        name: c.name,
        role: c.role,
        institution: c.institution,
        couponCode: c.couponCode || "—",
        total: fmtNum(c.totalAttributed),
        period: fmtNum(c.periodAttributed),
        prev: c.previousPeriodAttributed !== null ? fmtNum(c.previousPeriodAttributed) : "N/A",
        growth: fmtGrowth(c.growthCount, c.growthPct),
        vinRate: fmtPct(c.vinValidationPct),
        pvcRate: fmtPct(c.pvcValidationPct),
        targetPct: c.targetAchievementPct !== null ? fmtPct(c.targetAchievementPct) : "N/A",
      }));

      drawRepeatingTable(doc, { columns: capCols, rows: capPdfRows, rowHeight: 19 });

      // =====================================================================
      // PORTRAIT SECTION: PVC & VIN ANALYSIS + CONCLUSION
      // =====================================================================
      doc.addPage({ size: "A4", layout: "portrait", margin: 36 });
      drawSectionHeading(
        doc,
        "6. PVC & VIN Validation Analysis",
        "VIN validated via /^[A-Z0-9]{17,20}$/; PVC validated strictly via hasPvc === true"
      );

      const valChartY = doc.y + 4;
      doc.image(charts.pvcDistribution, 36, valChartY, { width: 255 });
      doc.image(charts.vinDistribution, 304, valChartY, { width: 255 });
      doc.y = valChartY + 175;

      drawRepeatingTable(doc, {
        columns: [
          { key: "institution", label: "Institution", width: 115, bold: true },
          { key: "total", label: "Total", width: 65, align: "right" },
          { key: "vinValid", label: "VIN Valid", width: 70, align: "right" },
          { key: "vinInvalid", label: "VIN Unval.", width: 70, align: "right" },
          { key: "vinPct", label: "VIN %", width: 55, align: "right" },
          { key: "pvcValid", label: "PVC Valid", width: 70, align: "right" },
          { key: "pvcPct", label: "PVC %", width: 78, align: "right" },
        ],
        rows: validation.byInstitution.map((v) => ({
          institution: v.institution,
          total: fmtNum(v.totalMembers),
          vinValid: fmtNum(v.vinValidated),
          vinInvalid: fmtNum(v.vinNotValidated),
          vinPct: fmtPct(v.vinValidationPct),
          pvcValid: fmtNum(v.pvcValidated),
          pvcPct: fmtPct(v.pvcValidationPct),
        })),
      });

      // Conclusion Based Strictly on Actual Statistics
      drawSectionHeading(doc, "7. Leadership Conclusion & Data-Backed Findings");
      const conclusionPoints = [
        `Scope & Mobilization Volume: This report covers ${fmtNum(executive.totalRegistered)} database records (${fmtNum(executive.totalStudents)} student/member registrations, ${fmtNum(executive.totalStaff)} staff registrations, ${fmtNum(executive.totalCampusCaptains)} campus captains, ${fmtNum(executive.totalStaffCaptains)} staff captains, and ${fmtNum(executive.totalCampusCoordinators)} campus coordinators).`,
        `Period Intake & Momentum: ${fmtNum(executive.newInPeriod)} registrations occurred within ${meta.filters.periodTitle}` +
          (executive.previousPeriodRegistrations !== null
            ? ` compared with ${fmtNum(executive.previousPeriodRegistrations)} in the prior equivalent period (${fmtGrowth(executive.registrationGrowthCount, executive.registrationGrowthPct)}).`
            : " (all-time cumulative scope)."),
        `Validation Compliance: ${fmtNum(executive.validatedVin)} records (${fmtPct(executive.vinValidationPct)}) hold format-valid 17–20 character VINs and ${fmtNum(executive.validatedPvc)} records (${fmtPct(executive.pvcValidationPct)}) are confirmed PVC holders, leaving ${fmtNum(executive.unvalidatedVin)} VIN and ${fmtNum(executive.unvalidatedPvc)} PVC records unvalidated.`,
        `Leader Attribution Coverage: ${fmtNum(captainInsights.leadersWithPeriodOutput)} of ${fmtNum(captainInsights.totalLeaders)} captains/coordinators recorded attributed registrations during the selected period, while ${fmtNum(captainInsights.leadersWithZeroPeriodOutput)} recorded zero attributed registrations in the period.`,
      ];
      conclusionPoints.forEach((p) => {
        if (doc.y > doc.page.height - 65) {
          doc.addPage({ size: "A4", layout: "portrait", margin: 36 });
        }
        doc
          .font("Helvetica")
          .fontSize(8.8)
          .fillColor(TEXT_DARK)
          .text(`•  ${p}`, 42, doc.y, { width: portraitW - 10, lineGap: 2 });
        doc.moveDown(0.35);
      });

      // =====================================================================
      // STAMP PAGE NUMBERS & GENERATION TIMESTAMP ON ALL PAGES
      // =====================================================================
      const pageRange = doc.bufferedPageRange();
      for (let i = 0; i < pageRange.count; i++) {
        doc.switchToPage(i);
        const pw = doc.page.width;
        const ph = doc.page.height;
        doc.save();
        doc
          .moveTo(36, ph - 34)
          .lineTo(pw - 36, ph - 34)
          .strokeColor(BORDER_COLOR)
          .lineWidth(0.8)
          .stroke();
        doc
          .font("Helvetica")
          .fontSize(7.5)
          .fillColor(TEXT_MUTED)
          .text(
            `PBAT-KOH TEMA Admin Analytics  |  Period: ${meta.filters.periodTitle}  |  Generated: ${meta.generatedAtDisplay}`,
            36,
            ph - 26,
            { width: pw - 160, lineBreak: false }
          );
        doc
          .font("Helvetica-Bold")
          .fontSize(7.5)
          .fillColor(TEXT_DARK)
          .text(`Page ${i + 1} of ${pageRange.count}`, pw - 116, ph - 26, {
            width: 80,
            align: "right",
            lineBreak: false,
          });
        doc.restore();
      }

      doc.end();
    } catch (err) {
      reject(err);
    }
  });
}

function stampPageFooters(doc, leftText) {
  const pageRange = doc.bufferedPageRange();
  for (let i = 0; i < pageRange.count; i++) {
    doc.switchToPage(i);
    const pw = doc.page.width;
    const ph = doc.page.height;
    doc.save();
    doc
      .moveTo(36, ph - 34)
      .lineTo(pw - 36, ph - 34)
      .strokeColor(BORDER_COLOR)
      .lineWidth(0.8)
      .stroke();
    doc
      .font("Helvetica")
      .fontSize(7.5)
      .fillColor(TEXT_MUTED)
      .text(leftText, 36, ph - 26, { width: pw - 160, lineBreak: false });
    doc
      .font("Helvetica-Bold")
      .fontSize(7.5)
      .fillColor(TEXT_DARK)
      .text(`Page ${i + 1} of ${pageRange.count}`, pw - 116, ph - 26, {
        width: 80,
        align: "right",
        lineBreak: false,
      });
    doc.restore();
  }
}

function generateInstitutionPdfReport(data, institutionInfo = {}) {
  return new Promise((resolve, reject) => {
    try {
      const doc = new PDFDocument({
        size: "A4",
        layout: "portrait",
        margin: 36,
        bufferPages: true,
        info: {
          Title: `${data.meta.filters.institution} Mobilization Analytics Report`,
          Author: "PBAT-KOH TEMA Institutional Portal",
          Subject: `Institutional Mobilization Report (${data.meta.filters.periodTitle})`,
        },
      });

      const chunks = [];
      doc.on("data", (chunk) => chunks.push(chunk));
      doc.on("end", () => resolve(Buffer.concat(chunks)));
      doc.on("error", reject);

      const charts = generateInstitutionPortalCharts(data);
      const { meta, executive, campusCaptains, staffCaptains, insights, trends, validation } = data;
      const portraitW = 595.28 - 72;
      const instCode = meta.filters.institution;
      const instFullName = institutionInfo.name ? `${instCode} — ${institutionInfo.name}` : instCode;

      // PAGE 1 (PORTRAIT): INSTITUTIONAL EXECUTIVE SUMMARY
      doc.save();
      doc.roundedRect(36, 36, portraitW, 76, 8).fill(BRAND_DEEP);
      doc
        .font("Helvetica-Bold")
        .fontSize(16)
        .fillColor("#ffffff")
        .text(`${instCode} MOBILIZATION & VALIDATION REPORT`, 50, 47, { width: portraitW - 28 });
      doc
        .font("Helvetica")
        .fontSize(9.5)
        .fillColor("#d1fae5")
        .text(`PBAT-KOH TEMA Institutional Leadership Report | ${instFullName}`, 50, 69, {
          width: portraitW - 28,
        });
      doc
        .font("Helvetica")
        .fontSize(8.5)
        .fillColor("#ffffff")
        .text(`Generated: ${meta.generatedAtDisplay}   |   Period: ${meta.filters.periodTitle}`, 50, 89, {
          width: portraitW - 28,
        });
      doc.restore();

      doc.y = 126;
      drawSectionHeading(doc, "1. Institutional Executive KPIs");
      drawKpiGrid(
        doc,
        [
          { label: "Total Registered", value: fmtNum(executive.totalRegistered), sub: `${instCode} total`, color: BRAND_DEEP },
          { label: "Students", value: fmtNum(executive.totalStudents), sub: fmtPct(executive.totalRegistered ? (executive.totalStudents / executive.totalRegistered) * 100 : 0) },
          { label: "Staff", value: fmtNum(executive.totalStaff), sub: fmtPct(executive.totalRegistered ? (executive.totalStaff / executive.totalRegistered) * 100 : 0) },
          {
            label: "Selected Period New",
            value: fmtNum(executive.newInPeriod),
            sub: fmtGrowth(executive.registrationGrowthCount, executive.registrationGrowthPct),
            color: "#0284c7",
          },
          { label: "Campus Captains", value: fmtNum(executive.totalCampusCaptains), sub: "Assigned campus captains" },
          { label: "Staff Captains", value: fmtNum(executive.totalStaffCaptains), sub: "Assigned staff captains" },
          { label: "Active Captains", value: fmtNum(executive.activeCaptainsInPeriod), sub: "With >=1 reg. in period", color: BRAND_GREEN },
          { label: "Campus Coordinators", value: fmtNum(executive.totalCampusCoordinators), sub: "Assigned coordinators" },
          {
            label: "VIN Validated",
            value: `${fmtNum(executive.validatedVin)} (${fmtPct(executive.vinValidationPct)})`,
            sub: `Unvalidated: ${fmtNum(executive.unvalidatedVin)}`,
            color: "#0284c7",
          },
          {
            label: "PVC Validated",
            value: `${fmtNum(executive.validatedPvc)} (${fmtPct(executive.pvcValidationPct)})`,
            sub: `Unvalidated: ${fmtNum(executive.unvalidatedPvc)}`,
            color: "#059669",
          },
          {
            label: "Previous Period",
            value: executive.previousPeriodRegistrations !== null ? fmtNum(executive.previousPeriodRegistrations) : "N/A",
            sub: meta.filters.comparisonLabel,
          },
          {
            label: "Timestamped Records",
            value: `${fmtNum(meta.dataQuality.recordsWithTimestamp)}/${fmtNum(meta.dataQuality.totalRecordsInScope)}`,
            sub: "Africa/Lagos (WAT)",
          },
        ],
        4
      );

      if (doc.y + 215 > doc.page.height - 50) {
        doc.addPage({ size: "A4", layout: "portrait", margin: 36 });
      }
      doc.image(charts.studentVsStaff, 72, doc.y + 4, { width: 440 });

      // LANDSCAPE PAGE: CAMPUS CAPTAIN PERFORMANCE
      doc.addPage({ size: "A4", layout: "landscape", margin: 36 });
      drawSectionHeading(
        doc,
        `2. ${instCode} Campus Captain Performance`,
        `Total Campus Captains: ${(campusCaptains || []).length} | Ranked by total & period attributed registrations`
      );

      const capTableCols = [
        { key: "rankTotal", label: "#Tot", width: 32, align: "center" },
        { key: "rankPer", label: "#Per", width: 32, align: "center" },
        { key: "name", label: "Captain Name", width: 150, bold: true },
        { key: "coupon", label: "Coupon Code", width: 82 },
        { key: "phone", label: "Phone", width: 82 },
        { key: "total", label: "Total", width: 48, align: "right" },
        { key: "period", label: "Period", width: 48, align: "right" },
        { key: "growth", label: "Growth", width: 78, align: "right" },
        { key: "pvcValid", label: "PVC Val", width: 52, align: "right" },
        { key: "pvcPct", label: "PVC %", width: 48, align: "right" },
        { key: "vinValid", label: "VIN Val", width: 52, align: "right" },
        { key: "vinPct", label: "VIN %", width: 48, align: "right" },
      ];

      const mapCapRows = (arr) =>
        (arr || []).map((c) => ({
          rankTotal: c.rankByTotal || c.rank,
          rankPer: c.rankByPeriod || c.periodRank,
          name: c.name,
          coupon: c.couponCode || "—",
          phone: c.phone || "—",
          total: fmtNum(c.totalAttributed),
          period: fmtNum(c.periodAttributed),
          growth: fmtGrowth(c.growthCount, c.growthPct),
          pvcValid: fmtNum(c.pvcValidatedCount),
          pvcPct: fmtPct(c.pvcValidationPct),
          vinValid: fmtNum(c.vinValidatedCount),
          vinPct: fmtPct(c.vinValidationPct),
        }));

      drawRepeatingTable(doc, { columns: capTableCols, rows: mapCapRows(campusCaptains), rowHeight: 20 });

      if (doc.y + 210 > doc.page.height - 50) {
        doc.addPage({ size: "A4", layout: "landscape", margin: 36 });
      }
      doc.image(charts.campusCaptainComparison, 110, doc.y + 4, { width: 560 });

      // LANDSCAPE PAGE: STAFF CAPTAIN PERFORMANCE
      doc.addPage({ size: "A4", layout: "landscape", margin: 36 });
      drawSectionHeading(
        doc,
        `3. ${instCode} Staff Captain Performance`,
        `Total Staff Captains: ${(staffCaptains || []).length}`
      );
      drawRepeatingTable(doc, { columns: capTableCols, rows: mapCapRows(staffCaptains), rowHeight: 20 });

      if (doc.y + 210 > doc.page.height - 50) {
        doc.addPage({ size: "A4", layout: "landscape", margin: 36 });
      }
      doc.image(charts.staffCaptainComparison, 110, doc.y + 4, { width: 560 });

      // PORTRAIT PAGE: REGISTRATION TRENDS & PVC/VIN VALIDATION
      doc.addPage({ size: "A4", layout: "portrait", margin: 36 });
      drawSectionHeading(
        doc,
        `4. ${instCode} Registration Growth & Trends`,
        `Avg Daily: ${trends.avgDailyRegistrations} | Active Days: ${trends.activeDaysCount} | Peak Day: ${trends.peakDay ? `${trends.peakDay.date} (${trends.peakDay.count})` : "N/A"}`
      );
      doc.image(charts.dailyTrend, 36, doc.y, { width: portraitW });
      doc.y += 245;
      if (doc.y + 245 > doc.page.height - 50) {
        doc.addPage({ size: "A4", layout: "portrait", margin: 36 });
      }
      doc.image(charts.weeklyTrend, 36, doc.y, { width: portraitW });

      doc.addPage({ size: "A4", layout: "portrait", margin: 36 });
      drawSectionHeading(
        doc,
        `5. ${instCode} PVC & VIN Validation Summary & Leadership Insights`
      );
      const valY = doc.y + 4;
      doc.image(charts.pvcDistribution, 36, valY, { width: 255 });
      doc.image(charts.vinDistribution, 304, valY, { width: 255 });
      doc.y = valY + 175;

      const summaryNotes = [
        `Highest Campus Captain: ${insights.highestCampusCaptain ? `${insights.highestCampusCaptain.name} (${fmtNum(insights.highestCampusCaptain.totalAttributed)} attributed)` : "Insufficient data"}.`,
        `Highest Staff Captain: ${insights.highestStaffCaptain ? `${insights.highestStaffCaptain.name} (${fmtNum(insights.highestStaffCaptain.totalAttributed)} attributed)` : "Insufficient data"}.`,
        `Captains with 0 Registrations in Period: ${fmtNum((insights.zeroInPeriod || []).length)} (${insights.zeroPeriodNote})`,
        `Low Validation Rate (<70%): ${fmtNum((insights.lowPvcCaptains || []).length)} captain(s) below 70% PVC rate; ${fmtNum((insights.lowVinCaptains || []).length)} captain(s) below 70% VIN rate.`,
      ];
      summaryNotes.forEach((line) => {
        if (doc.y > doc.page.height - 65) {
          doc.addPage({ size: "A4", layout: "portrait", margin: 36 });
        }
        doc
          .font("Helvetica")
          .fontSize(8.8)
          .fillColor(TEXT_DARK)
          .text(`•  ${line}`, 42, doc.y, { width: portraitW - 10, lineGap: 2 });
        doc.moveDown(0.35);
      });

      stampPageFooters(
        doc,
        `PBAT-KOH TEMA | ${instCode} Institutional Report | Period: ${meta.filters.periodTitle} | Generated: ${meta.generatedAtDisplay}`
      );
      doc.end();
    } catch (err) {
      reject(err);
    }
  });
}

module.exports = {
  generatePdfReport,
  generateInstitutionPdfReport,
};
