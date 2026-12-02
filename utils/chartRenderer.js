/**
 * PBAT-KOH TEMA — Server-Side Chart Renderer (SVG -> PNG via @resvg/resvg-js)
 * Generates crisp, print-ready PNG charts for both Excel workbooks and PDF reports
 * strictly from computed database figures.
 */

const { Resvg } = require("@resvg/resvg-js");

const PALETTE = [
  "#089546",
  "#0284c7",
  "#9CC833",
  "#d97706",
  "#7c3aed",
  "#0f766e",
  "#db2777",
  "#4f46e5",
  "#ea580c",
  "#059669",
  "#64748b",
  "#0369a1",
];

function escXml(str) {
  if (str === null || str === undefined) return "";
  return String(str)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

function truncateLabel(str, maxLen = 16) {
  const s = String(str || "");
  return s.length > maxLen ? s.slice(0, maxLen - 1) + "…" : s;
}

function svgToPngBuffer(svgString) {
  const resvg = new Resvg(svgString, {
    fitTo: { mode: "original" },
    font: { loadSystemFonts: true },
  });
  const pngData = resvg.render();
  return pngData.asPng();
}

function renderEmptyChart(title, subtitle, width = 760, height = 380) {
  const svg = `
  <svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">
    <rect width="${width}" height="${height}" rx="12" fill="#ffffff" stroke="#DCE9DF" stroke-width="1.5"/>
    <text x="28" y="38" font-family="Segoe UI, Arial, sans-serif" font-size="18" font-weight="700" fill="#16351F">${escXml(title)}</text>
    ${subtitle ? `<text x="28" y="58" font-family="Segoe UI, Arial, sans-serif" font-size="12" fill="#5F6F64">${escXml(subtitle)}</text>` : ""}
    <text x="${width / 2}" y="${height / 2 + 12}" text-anchor="middle" font-family="Segoe UI, Arial, sans-serif" font-size="14" fill="#64748b">No data available for the selected filters</text>
  </svg>`;
  return svgToPngBuffer(svg);
}

/**
 * Vertical Bar Chart (supports single or grouped dual series)
 */
function renderVerticalBarChart({
  title,
  subtitle = "",
  labels = [],
  series = [], // [{ name, color, values }]
  width = 820,
  height = 400,
  valueSuffix = "",
}) {
  if (!labels.length || !series.length || series.every((s) => s.values.every((v) => v === 0))) {
    return renderEmptyChart(title, subtitle, width, height);
  }

  const margin = { top: 82, right: 28, bottom: 72, left: 64 };
  const plotW = width - margin.left - margin.right;
  const plotH = height - margin.top - margin.bottom;

  const maxVal = Math.max(
    1,
    ...series.flatMap((s) => s.values.map((v) => Number(v) || 0))
  );
  const niceMax = Math.ceil(maxVal * 1.15);

  const gridLines = [];
  const ticks = 5;
  for (let i = 0; i <= ticks; i++) {
    const val = Math.round((niceMax / ticks) * i);
    const y = margin.top + plotH - (i / ticks) * plotH;
    gridLines.push(`
      <line x1="${margin.left}" y1="${y.toFixed(1)}" x2="${width - margin.right}" y2="${y.toFixed(1)}" stroke="#e2e8f0" stroke-width="1"/>
      <text x="${margin.left - 8}" y="${(y + 4).toFixed(1)}" text-anchor="end" font-family="Segoe UI, Arial, sans-serif" font-size="11" fill="#64748b">${val.toLocaleString()}${escXml(valueSuffix)}</text>
    `);
  }

  const groupW = plotW / labels.length;
  const barGap = 4;
  const groupPad = Math.max(8, groupW * 0.18);
  const barW = Math.max(
    6,
    Math.min(36, (groupW - groupPad * 2 - barGap * (series.length - 1)) / series.length)
  );
  const totalBarsW = barW * series.length + barGap * (series.length - 1);

  const barsSvg = [];
  const labelStep = labels.length > 16 ? Math.ceil(labels.length / 12) : 1;

  labels.forEach((lbl, idx) => {
    const groupCenterX = margin.left + idx * groupW + groupW / 2;
    const startX = groupCenterX - totalBarsW / 2;

    series.forEach((s, sIdx) => {
      const val = Number(s.values[idx]) || 0;
      const barH = (val / niceMax) * plotH;
      const x = startX + sIdx * (barW + barGap);
      const y = margin.top + plotH - barH;
      barsSvg.push(
        `<rect x="${x.toFixed(1)}" y="${y.toFixed(1)}" width="${barW.toFixed(1)}" height="${Math.max(0, barH).toFixed(1)}" rx="3" fill="${s.color}"/>`
      );
      if (val > 0 && labels.length <= 16) {
        barsSvg.push(
          `<text x="${(x + barW / 2).toFixed(1)}" y="${(y - 5).toFixed(1)}" text-anchor="middle" font-family="Segoe UI, Arial, sans-serif" font-size="10" font-weight="700" fill="#16351F">${val.toLocaleString()}${escXml(valueSuffix)}</text>`
        );
      }
    });

    if (idx % labelStep === 0) {
      const rot = labels.length > 8 ? ` transform="rotate(-25 ${groupCenterX.toFixed(1)} ${margin.top + plotH + 16})"` : "";
      const anchor = labels.length > 8 ? "end" : "middle";
      barsSvg.push(
        `<text x="${groupCenterX.toFixed(1)}" y="${margin.top + plotH + 18}" text-anchor="${anchor}"${rot} font-family="Segoe UI, Arial, sans-serif" font-size="10.5" font-weight="600" fill="#334155">${escXml(truncateLabel(lbl, 14))}</text>`
      );
    }
  });

  // Legend
  const legendSvg = series
    .map((s, i) => {
      const lx = margin.left + i * 170;
      return `
        <rect x="${lx}" y="58" width="12" height="12" rx="3" fill="${s.color}"/>
        <text x="${lx + 18}" y="68" font-family="Segoe UI, Arial, sans-serif" font-size="11.5" font-weight="600" fill="#334155">${escXml(s.name)}</text>
      `;
    })
    .join("");

  const svg = `
  <svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">
    <rect width="${width}" height="${height}" rx="12" fill="#ffffff" stroke="#DCE9DF" stroke-width="1.5"/>
    <text x="24" y="30" font-family="Segoe UI, Arial, sans-serif" font-size="17" font-weight="700" fill="#16351F">${escXml(title)}</text>
    ${subtitle ? `<text x="24" y="48" font-family="Segoe UI, Arial, sans-serif" font-size="11.5" fill="#5F6F64">${escXml(subtitle)}</text>` : ""}
    ${legendSvg}
    ${gridLines.join("")}
    <line x1="${margin.left}" y1="${margin.top}" x2="${margin.left}" y2="${margin.top + plotH}" stroke="#94a3b8" stroke-width="1.2"/>
    <line x1="${margin.left}" y1="${margin.top + plotH}" x2="${width - margin.right}" y2="${margin.top + plotH}" stroke="#94a3b8" stroke-width="1.2"/>
    ${barsSvg.join("")}
  </svg>`;
  return svgToPngBuffer(svg);
}

/**
 * Horizontal Bar Chart (great for Captain comparison & Institution contribution %)
 */
function renderHorizontalBarChart({
  title,
  subtitle = "",
  items = [], // [{ label, value, displayValue, color }]
  width = 820,
  height = 420,
  barColor = "#089546",
}) {
  if (!items.length || items.every((i) => (Number(i.value) || 0) === 0)) {
    return renderEmptyChart(title, subtitle, width, height);
  }

  const rowH = Math.min(32, Math.max(20, Math.floor(290 / items.length)));
  const dynamicHeight = Math.max(height, 100 + items.length * (rowH + 6));
  const margin = { top: 68, right: 90, bottom: 28, left: 190 };
  const plotW = width - margin.left - margin.right;

  const maxVal = Math.max(1, ...items.map((i) => Number(i.value) || 0));

  const rowsSvg = items
    .map((item, idx) => {
      const val = Number(item.value) || 0;
      const y = margin.top + idx * (rowH + 6);
      const w = (val / maxVal) * plotW;
      const fill = item.color || barColor;
      const lbl = truncateLabel(item.label, 24);
      const valText = item.displayValue || val.toLocaleString();
      return `
        <text x="${margin.left - 10}" y="${(y + rowH * 0.68).toFixed(1)}" text-anchor="end" font-family="Segoe UI, Arial, sans-serif" font-size="11.5" font-weight="600" fill="#16351F">${escXml(lbl)}</text>
        <rect x="${margin.left}" y="${y}" width="${plotW}" height="${rowH}" rx="4" fill="#f1f5f9"/>
        <rect x="${margin.left}" y="${y}" width="${Math.max(2, w).toFixed(1)}" height="${rowH}" rx="4" fill="${fill}"/>
        <text x="${(margin.left + w + 8).toFixed(1)}" y="${(y + rowH * 0.68).toFixed(1)}" font-family="Segoe UI, Arial, sans-serif" font-size="11" font-weight="700" fill="#16351F">${escXml(valText)}</text>
      `;
    })
    .join("");

  const svg = `
  <svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${dynamicHeight}" viewBox="0 0 ${width} ${dynamicHeight}">
    <rect width="${width}" height="${dynamicHeight}" rx="12" fill="#ffffff" stroke="#DCE9DF" stroke-width="1.5"/>
    <text x="24" y="30" font-family="Segoe UI, Arial, sans-serif" font-size="17" font-weight="700" fill="#16351F">${escXml(title)}</text>
    ${subtitle ? `<text x="24" y="48" font-family="Segoe UI, Arial, sans-serif" font-size="11.5" fill="#5F6F64">${escXml(subtitle)}</text>` : ""}
    ${rowsSvg}
  </svg>`;
  return svgToPngBuffer(svg);
}

/**
 * Line Chart (Daily Registration Trend)
 */
function renderLineChart({
  title,
  subtitle = "",
  labels = [],
  values = [],
  width = 820,
  height = 380,
  strokeColor = "#089546",
}) {
  if (!labels.length || values.every((v) => (Number(v) || 0) === 0)) {
    return renderEmptyChart(title, subtitle, width, height);
  }

  const margin = { top: 68, right: 32, bottom: 64, left: 60 };
  const plotW = width - margin.left - margin.right;
  const plotH = height - margin.top - margin.bottom;

  const maxVal = Math.max(1, ...values.map((v) => Number(v) || 0));
  const niceMax = Math.ceil(maxVal * 1.15);

  const gridLines = [];
  for (let i = 0; i <= 5; i++) {
    const val = Math.round((niceMax / 5) * i);
    const y = margin.top + plotH - (i / 5) * plotH;
    gridLines.push(`
      <line x1="${margin.left}" y1="${y.toFixed(1)}" x2="${width - margin.right}" y2="${y.toFixed(1)}" stroke="#e2e8f0" stroke-width="1"/>
      <text x="${margin.left - 8}" y="${(y + 4).toFixed(1)}" text-anchor="end" font-family="Segoe UI, Arial, sans-serif" font-size="11" fill="#64748b">${val.toLocaleString()}</text>
    `);
  }

  const pts = labels.map((lbl, idx) => {
    const x =
      labels.length === 1
        ? margin.left + plotW / 2
        : margin.left + (idx / (labels.length - 1)) * plotW;
    const val = Number(values[idx]) || 0;
    const y = margin.top + plotH - (val / niceMax) * plotH;
    return { x, y, val, lbl };
  });

  const linePath = pts
    .map((p, i) => `${i === 0 ? "M" : "L"} ${p.x.toFixed(1)} ${p.y.toFixed(1)}`)
    .join(" ");
  const areaPath = `${linePath} L ${pts[pts.length - 1].x.toFixed(1)} ${(
    margin.top + plotH
  ).toFixed(1)} L ${pts[0].x.toFixed(1)} ${(margin.top + plotH).toFixed(1)} Z`;

  const step = labels.length > 12 ? Math.ceil(labels.length / 10) : 1;
  const xLabels = pts
    .filter((_, idx) => idx % step === 0 || idx === pts.length - 1)
    .map(
      (p) =>
        `<text x="${p.x.toFixed(1)}" y="${margin.top + plotH + 20}" text-anchor="end" transform="rotate(-25 ${p.x.toFixed(1)} ${margin.top + plotH + 16})" font-family="Segoe UI, Arial, sans-serif" font-size="10" font-weight="600" fill="#475569">${escXml(p.lbl)}</text>`
    )
    .join("");

  const dots =
    pts.length <= 35
      ? pts
          .map(
            (p) =>
              `<circle cx="${p.x.toFixed(1)}" cy="${p.y.toFixed(1)}" r="3.5" fill="#ffffff" stroke="${strokeColor}" stroke-width="2"/>`
          )
          .join("")
      : "";

  const svg = `
  <svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">
    <rect width="${width}" height="${height}" rx="12" fill="#ffffff" stroke="#DCE9DF" stroke-width="1.5"/>
    <text x="24" y="30" font-family="Segoe UI, Arial, sans-serif" font-size="17" font-weight="700" fill="#16351F">${escXml(title)}</text>
    ${subtitle ? `<text x="24" y="48" font-family="Segoe UI, Arial, sans-serif" font-size="11.5" fill="#5F6F64">${escXml(subtitle)}</text>` : ""}
    ${gridLines.join("")}
    <line x1="${margin.left}" y1="${margin.top}" x2="${margin.left}" y2="${margin.top + plotH}" stroke="#94a3b8" stroke-width="1.2"/>
    <line x1="${margin.left}" y1="${margin.top + plotH}" x2="${width - margin.right}" y2="${margin.top + plotH}" stroke="#94a3b8" stroke-width="1.2"/>
    <path d="${areaPath}" fill="${strokeColor}" fill-opacity="0.12"/>
    <path d="${linePath}" fill="none" stroke="${strokeColor}" stroke-width="2.5" stroke-linejoin="round" stroke-linecap="round"/>
    ${dots}
    ${xLabels}
  </svg>`;
  return svgToPngBuffer(svg);
}

/**
 * Doughnut Chart (Distribution & Validation Breakdown)
 */
function renderDoughnutChart({
  title,
  subtitle = "",
  segments = [], // [{ label, value, color }]
  centerLabel = "",
  centerValue = "",
  width = 580,
  height = 360,
}) {
  const total = segments.reduce((s, seg) => s + (Number(seg.value) || 0), 0);
  if (total <= 0) {
    return renderEmptyChart(title, subtitle, width, height);
  }

  const cx = 165;
  const cy = 205;
  const outerR = 105;
  const innerR = 58;

  let currentAngle = -Math.PI / 2;
  const paths = [];
  const activeSegments = segments.filter((s) => (Number(s.value) || 0) > 0);

  activeSegments.forEach((seg, idx) => {
    const val = Number(seg.value) || 0;
    const sliceAngle = (val / total) * Math.PI * 2;
    const color = seg.color || PALETTE[idx % PALETTE.length];

    if (activeSegments.length === 1) {
      paths.push(`
        <circle cx="${cx}" cy="${cy}" r="${outerR}" fill="${color}"/>
        <circle cx="${cx}" cy="${cy}" r="${innerR}" fill="#ffffff"/>
      `);
    } else {
      const x1 = cx + outerR * Math.cos(currentAngle);
      const y1 = cy + outerR * Math.sin(currentAngle);
      const x2 = cx + outerR * Math.cos(currentAngle + sliceAngle);
      const y2 = cy + outerR * Math.sin(currentAngle + sliceAngle);
      const x3 = cx + innerR * Math.cos(currentAngle + sliceAngle);
      const y3 = cy + innerR * Math.sin(currentAngle + sliceAngle);
      const x4 = cx + innerR * Math.cos(currentAngle);
      const y4 = cy + innerR * Math.sin(currentAngle);
      const largeArc = sliceAngle > Math.PI ? 1 : 0;

      paths.push(`
        <path d="M ${x1.toFixed(2)} ${y1.toFixed(2)} A ${outerR} ${outerR} 0 ${largeArc} 1 ${x2.toFixed(2)} ${y2.toFixed(2)} L ${x3.toFixed(2)} ${y3.toFixed(2)} A ${innerR} ${innerR} 0 ${largeArc} 0 ${x4.toFixed(2)} ${y4.toFixed(2)} Z" fill="${color}" stroke="#ffffff" stroke-width="2"/>
      `);
    }
    currentAngle += sliceAngle;
  });

  const legendStartX = 310;
  const legendStartY = 120;
  const legendSvg = segments
    .map((seg, idx) => {
      const val = Number(seg.value) || 0;
      const pct = ((val / total) * 100).toFixed(1);
      const color = seg.color || PALETTE[idx % PALETTE.length];
      const ly = legendStartY + idx * 34;
      return `
        <rect x="${legendStartX}" y="${ly}" width="14" height="14" rx="4" fill="${color}"/>
        <text x="${legendStartX + 22}" y="${ly + 11}" font-family="Segoe UI, Arial, sans-serif" font-size="12.5" font-weight="700" fill="#16351F">${escXml(truncateLabel(seg.label, 22))}</text>
        <text x="${legendStartX + 22}" y="${ly + 25}" font-family="Segoe UI, Arial, sans-serif" font-size="11" fill="#5F6F64">${val.toLocaleString()} (${pct}%)</text>
      `;
    })
    .join("");

  const svg = `
  <svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">
    <rect width="${width}" height="${height}" rx="12" fill="#ffffff" stroke="#DCE9DF" stroke-width="1.5"/>
    <text x="24" y="32" font-family="Segoe UI, Arial, sans-serif" font-size="17" font-weight="700" fill="#16351F">${escXml(title)}</text>
    ${subtitle ? `<text x="24" y="50" font-family="Segoe UI, Arial, sans-serif" font-size="11.5" fill="#5F6F64">${escXml(subtitle)}</text>` : ""}
    ${paths.join("")}
    ${centerValue ? `<text x="${cx}" y="${cy + 2}" text-anchor="middle" font-family="Segoe UI, Arial, sans-serif" font-size="20" font-weight="800" fill="#16351F">${escXml(centerValue)}</text>` : ""}
    ${centerLabel ? `<text x="${cx}" y="${cy + 19}" text-anchor="middle" font-family="Segoe UI, Arial, sans-serif" font-size="10.5" font-weight="600" fill="#5F6F64">${escXml(centerLabel)}</text>` : ""}
    ${legendSvg}
  </svg>`;
  return svgToPngBuffer(svg);
}

/**
 * Generate all 8 required chart PNG buffers from an analytics payload
 */
function generateAllReportCharts(analytics) {
  const { executive, institutions, trends, captains, validation, meta } = analytics;
  const periodSubtitle = meta.filters.periodTitle;

  // 1. Institution Registration Comparison
  const topInsts = institutions.slice(0, 14);
  const instComparison = renderVerticalBarChart({
    title: "Institution Registration Comparison",
    subtitle: `Cumulative vs Selected Period (${periodSubtitle})`,
    labels: topInsts.map((i) => i.institution),
    series: [
      { name: "Total Registered", color: "#089546", values: topInsts.map((i) => i.totalMembers) },
      { name: "Selected Period New", color: "#0284c7", values: topInsts.map((i) => i.newInPeriod) },
    ],
  });

  // 2. Institution Contribution Percentage
  const instContribution = renderHorizontalBarChart({
    title: "Institution Contribution to Total Registrations (%)",
    subtitle: `Share of ${executive.totalRegistered.toLocaleString()} total records in scope`,
    items: topInsts.map((i, idx) => ({
      label: i.institution,
      value: i.contributionPct,
      displayValue: `${i.contributionPct}% (${i.totalMembers.toLocaleString()})`,
      color: PALETTE[idx % PALETTE.length],
    })),
  });

  // 3. Student vs Staff Distribution
  const studentVsStaff = renderDoughnutChart({
    title: "Student vs Staff Registration Distribution",
    subtitle: `Scope: ${meta.filters.institution} | ${meta.filters.membershipType}`,
    segments: [
      { label: "Students & Members", value: executive.totalStudents, color: "#089546" },
      { label: "Staff", value: executive.totalStaff, color: "#0284c7" },
      { label: "Captains / Coordinators / Exec", value: executive.totalLeadershipAndOther, color: "#d97706" },
    ],
    centerValue: executive.totalRegistered.toLocaleString(),
    centerLabel: "Total Scope",
  });

  // 4. Daily Registration Trend
  const dailyTrend = renderLineChart({
    title: "Daily Registration Trend",
    subtitle: `${periodSubtitle} (Africa/Lagos)`,
    labels: trends.daily.map((d) => d.date),
    values: trends.daily.map((d) => d.count),
    strokeColor: "#089546",
  });

  // 5. Weekly Registration Trend
  const weeklySlice = trends.weekly.slice(-20);
  const weeklyTrend = renderVerticalBarChart({
    title: "Weekly Registration Trend",
    subtitle: `${periodSubtitle} (ISO Weeks)`,
    labels: weeklySlice.map((w) => w.week),
    series: [
      { name: "Weekly Registrations", color: "#0f766e", values: weeklySlice.map((w) => w.count) },
    ],
  });

  // 6. Captain Performance Comparison (Top 12)
  const topCaps = captains.slice(0, 12);
  const captainPerformance = renderHorizontalBarChart({
    title: "Top Captain & Coordinator Performance",
    subtitle: "Total attributed registrations (top 12)",
    items: topCaps.map((c, idx) => ({
      label: `${c.name} (${c.institution})`,
      value: c.totalAttributed,
      displayValue: `${c.totalAttributed.toLocaleString()} total | ${c.periodAttributed.toLocaleString()} period`,
      color: c.role === "Staff Captains" ? "#0f766e" : c.role.includes("Coordinator") ? "#7c3aed" : "#089546",
    })),
  });

  // 7. PVC Validation Distribution
  const pvcDistribution = renderDoughnutChart({
    title: "PVC Validation Distribution",
    subtitle: "Based on verified hasPvc = true status",
    segments: [
      { label: "PVC Validated", value: validation.overall.pvcValidated, color: "#059669" },
      { label: "PVC Not Validated", value: validation.overall.pvcNotValidated, color: "#dc2626" },
    ],
    centerValue: `${validation.overall.pvcValidationPct}%`,
    centerLabel: "PVC Validated",
  });

  // 8. VIN Validation Distribution
  const vinDistribution = renderDoughnutChart({
    title: "VIN Validation Distribution",
    subtitle: "Based on INEC 17-20 char alphanumeric validation",
    segments: [
      { label: "VIN Validated", value: validation.overall.vinValidated, color: "#0284c7" },
      { label: "VIN Not Validated", value: validation.overall.vinNotValidated, color: "#ea580c" },
    ],
    centerValue: `${validation.overall.vinValidationPct}%`,
    centerLabel: "VIN Validated",
  });

  return {
    instComparison,
    instContribution,
    studentVsStaff,
    dailyTrend,
    weeklyTrend,
    captainPerformance,
    pvcDistribution,
    vinDistribution,
  };
}

/**
 * Generates institution-scoped PNG charts for the Institutional Head Excel & PDF reports.
 */
function generateInstitutionPortalCharts(data) {
  const { meta, executive, campusCaptains, staffCaptains, trends, validation } = data;
  const inst = meta.filters.institution;
  const periodSubtitle = meta.filters.periodTitle;

  const studentVsStaff = renderDoughnutChart({
    title: `${inst} — Student vs Staff Distribution`,
    subtitle: `${periodSubtitle}`,
    segments: [
      { label: "Students & Members", value: executive.totalStudents, color: "#089546" },
      { label: "Staff", value: executive.totalStaff, color: "#0284c7" },
      { label: "Captains & Coordinators", value: executive.totalLeadershipAndOther, color: "#d97706" },
    ],
    centerValue: executive.totalRegistered.toLocaleString(),
    centerLabel: inst,
  });

  const dailyTrend = renderLineChart({
    title: `${inst} — Daily Registration Trend`,
    subtitle: `${periodSubtitle} (Africa/Lagos)`,
    labels: trends.daily.map((d) => d.date),
    values: trends.daily.map((d) => d.count),
    strokeColor: "#089546",
  });

  const weeklySlice = trends.weekly.slice(-20);
  const weeklyTrend = renderVerticalBarChart({
    title: `${inst} — Weekly Registration Trend`,
    subtitle: `${periodSubtitle} (ISO Weeks)`,
    labels: weeklySlice.map((w) => w.week),
    series: [{ name: "Weekly Registrations", color: "#0f766e", values: weeklySlice.map((w) => w.count) }],
  });

  const monthlySlice = trends.monthly.slice(-12);
  const monthlyTrend = renderVerticalBarChart({
    title: `${inst} — Monthly Registration Trend`,
    subtitle: "Monthly registration volume",
    labels: monthlySlice.map((m) => m.month),
    series: [{ name: "Monthly Registrations", color: "#7c3aed", values: monthlySlice.map((m) => m.count) }],
  });

  const campusCaptainComparison = renderHorizontalBarChart({
    title: `${inst} — Campus Captain Performance`,
    subtitle: "Total attributed vs selected period (Top 12)",
    items: (campusCaptains || []).slice(0, 12).map((c) => ({
      label: c.name,
      value: c.totalAttributed,
      displayValue: `${c.totalAttributed.toLocaleString()} total | ${c.periodAttributed.toLocaleString()} period`,
      color: "#089546",
    })),
  });

  const staffCaptainComparison = renderHorizontalBarChart({
    title: `${inst} — Staff Captain Performance`,
    subtitle: "Total attributed vs selected period (Top 12)",
    items: (staffCaptains || []).slice(0, 12).map((c) => ({
      label: c.name,
      value: c.totalAttributed,
      displayValue: `${c.totalAttributed.toLocaleString()} total | ${c.periodAttributed.toLocaleString()} period`,
      color: "#0f766e",
    })),
  });

  const pvcDistribution = renderDoughnutChart({
    title: `${inst} — PVC Validation Distribution`,
    subtitle: "Strict check: hasPvc === true",
    segments: [
      { label: "PVC Validated", value: validation.overall.pvcValidated, color: "#059669" },
      { label: "PVC Not Validated", value: validation.overall.pvcNotValidated, color: "#dc2626" },
    ],
    centerValue: `${validation.overall.pvcValidationPct}%`,
    centerLabel: "PVC Validated",
  });

  const vinDistribution = renderDoughnutChart({
    title: `${inst} — VIN Validation Distribution`,
    subtitle: "INEC 17-20 character alphanumeric format",
    segments: [
      { label: "VIN Validated", value: validation.overall.vinValidated, color: "#0284c7" },
      { label: "VIN Not Validated", value: validation.overall.vinNotValidated, color: "#ea580c" },
    ],
    centerValue: `${validation.overall.vinValidationPct}%`,
    centerLabel: "VIN Validated",
  });

  return {
    studentVsStaff,
    dailyTrend,
    weeklyTrend,
    monthlyTrend,
    campusCaptainComparison,
    staffCaptainComparison,
    pvcDistribution,
    vinDistribution,
  };
}

module.exports = {
  generateAllReportCharts,
  generateInstitutionPortalCharts,
};
