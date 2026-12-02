/**
 * PBAT-KOH TEMA — Admin Analytics & Reporting Controller
 * All routes require verified Admin authentication (`verifyAdmin`).
 */

const crypto = require("crypto");
const {
  FilterValidationError,
  parseAndValidateFilters,
  getFilterOptions,
  computeAnalytics,
  getRegistrationRecordsForExport,
} = require("../services/analyticsService");
const { generateExcelWorkbook } = require("../services/excelReportService");
const { generatePdfReport } = require("../services/pdfReportService");

// In-memory async job store for non-blocking large report generation (TTL: 10 mins)
const reportJobs = new Map();
const JOB_TTL_MS = 10 * 60 * 1000;

function cleanupExpiredJobs() {
  const now = Date.now();
  for (const [id, job] of reportJobs.entries()) {
    if (now - job.createdAtMs > JOB_TTL_MS) {
      reportJobs.delete(id);
    }
  }
}

function handleControllerError(res, err, fallbackMsg) {
  if (err instanceof FilterValidationError) {
    return res.status(err.statusCode).json({
      success: false,
      message: err.message,
    });
  }
  console.error("ANALYTICS CONTROLLER ERROR:", err);
  return res.status(500).json({
    success: false,
    message: fallbackMsg || "Failed to process analytics request.",
    error: err.message,
  });
}

function buildSafeFilename(prefix, filters, ext) {
  const inst = filters.institution === "ALL" ? "ALL_INST" : filters.institution;
  const datePart = new Date().toISOString().slice(0, 10);
  return `${prefix}_${inst}_${filters.period}_${datePart}.${ext}`.replace(/[^a-zA-Z0-9_.-]/g, "_");
}

exports.getFilterOptions = async (req, res) => {
  try {
    const options = await getFilterOptions();
    return res.status(200).json({ success: true, data: options });
  } catch (err) {
    return handleControllerError(res, err, "Failed to load analytics filter options.");
  }
};

exports.getOverviewAnalytics = async (req, res) => {
  try {
    const filters = await parseAndValidateFilters(req.query, {
      authorizedInstitution: req.authorizedInstitution,
    });
    const analytics = await computeAnalytics(filters);
    return res.status(200).json({ success: true, data: analytics });
  } catch (err) {
    return handleControllerError(res, err, "Failed to compute analytics overview.");
  }
};

exports.getExecutiveAnalytics = async (req, res) => {
  try {
    const filters = await parseAndValidateFilters(req.query, {
      authorizedInstitution: req.authorizedInstitution,
    });
    const analytics = await computeAnalytics(filters);
    return res.status(200).json({
      success: true,
      data: { meta: analytics.meta, executive: analytics.executive },
    });
  } catch (err) {
    return handleControllerError(res, err, "Failed to compute executive analytics.");
  }
};

exports.getInstitutionAnalytics = async (req, res) => {
  try {
    const filters = await parseAndValidateFilters(req.query, {
      authorizedInstitution: req.authorizedInstitution,
    });
    const analytics = await computeAnalytics(filters);
    return res.status(200).json({
      success: true,
      data: {
        meta: analytics.meta,
        institutions: analytics.institutions,
        workRate: analytics.workRate,
      },
    });
  } catch (err) {
    return handleControllerError(res, err, "Failed to compute institution analytics.");
  }
};

exports.getTrendsAnalytics = async (req, res) => {
  try {
    const filters = await parseAndValidateFilters(req.query, {
      authorizedInstitution: req.authorizedInstitution,
    });
    const analytics = await computeAnalytics(filters);
    return res.status(200).json({
      success: true,
      data: { meta: analytics.meta, trends: analytics.trends },
    });
  } catch (err) {
    return handleControllerError(res, err, "Failed to compute registration trends.");
  }
};

exports.getCaptainAnalytics = async (req, res) => {
  try {
    const filters = await parseAndValidateFilters(req.query, {
      authorizedInstitution: req.authorizedInstitution,
    });
    const analytics = await computeAnalytics(filters);
    return res.status(200).json({
      success: true,
      data: {
        meta: analytics.meta,
        captains: analytics.captains,
        captainInsights: analytics.captainInsights,
      },
    });
  } catch (err) {
    return handleControllerError(res, err, "Failed to compute captain analytics.");
  }
};

exports.getValidationAnalytics = async (req, res) => {
  try {
    const filters = await parseAndValidateFilters(req.query, {
      authorizedInstitution: req.authorizedInstitution,
    });
    const analytics = await computeAnalytics(filters);
    return res.status(200).json({
      success: true,
      data: { meta: analytics.meta, validation: analytics.validation },
    });
  } catch (err) {
    return handleControllerError(res, err, "Failed to compute PVC & VIN validation analytics.");
  }
};

exports.exportExcelReport = async (req, res) => {
  try {
    const filters = await parseAndValidateFilters(req.query, {
      authorizedInstitution: req.authorizedInstitution,
    });
    const [analytics, records] = await Promise.all([
      computeAnalytics(filters),
      getRegistrationRecordsForExport(filters),
    ]);
    const buffer = await generateExcelWorkbook(analytics, records);
    const filename = buildSafeFilename("PBAT_KOH_TEMA_Analytics_Report", filters, "xlsx");

    res.setHeader(
      "Content-Type",
      "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
    );
    res.setHeader("Content-Disposition", `attachment; filename="${filename}"`);
    return res.status(200).send(Buffer.from(buffer));
  } catch (err) {
    return handleControllerError(res, err, "Failed to generate Excel report.");
  }
};

exports.exportPdfReport = async (req, res) => {
  try {
    const filters = await parseAndValidateFilters(req.query, {
      authorizedInstitution: req.authorizedInstitution,
    });
    const analytics = await computeAnalytics(filters);
    const pdfBuffer = await generatePdfReport(analytics);
    const filename = buildSafeFilename("PBAT_KOH_TEMA_Mobilization_Report", filters, "pdf");

    res.setHeader("Content-Type", "application/pdf");
    res.setHeader("Content-Disposition", `attachment; filename="${filename}"`);
    return res.status(200).send(pdfBuffer);
  } catch (err) {
    return handleControllerError(res, err, "Failed to generate PDF report.");
  }
};

/**
 * Asynchronous Report Job Starter (prevents UI/request blocking on very large datasets)
 */
exports.startExportJob = async (req, res) => {
  try {
    cleanupExpiredJobs();
    const format = (req.body.format || req.query.format || "excel").toLowerCase();
    if (!["excel", "pdf"].includes(format)) {
      return res.status(400).json({
        success: false,
        message: "Invalid format. Must be 'excel' or 'pdf'.",
      });
    }

    const rawParams = { ...req.query, ...(req.body || {}) };
    const filters = await parseAndValidateFilters(rawParams, {
      authorizedInstitution: req.authorizedInstitution,
    });

    const jobId = crypto.randomUUID();
    const job = {
      id: jobId,
      adminId: req.admin._id.toString(),
      format,
      status: "processing",
      progress: 15,
      stage: "Aggregating database records...",
      createdAtMs: Date.now(),
      filename: buildSafeFilename(
        format === "excel" ? "PBAT_KOH_TEMA_Analytics_Report" : "PBAT_KOH_TEMA_Mobilization_Report",
        filters,
        format === "excel" ? "xlsx" : "pdf"
      ),
      mimeType:
        format === "excel"
          ? "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
          : "application/pdf",
      buffer: null,
      error: null,
    };
    reportJobs.set(jobId, job);

    // Run asynchronously on next tick so response returns immediately
    setImmediate(async () => {
      try {
        job.progress = 35;
        job.stage = "Computing analytics & institution metrics...";
        const analytics = await computeAnalytics(filters);

        if (format === "excel") {
          job.progress = 65;
          job.stage = "Streaming filtered registration rows & rendering charts...";
          const records = await getRegistrationRecordsForExport(filters);
          job.progress = 85;
          job.stage = "Formatting 6-sheet Excel workbook...";
          job.buffer = Buffer.from(await generateExcelWorkbook(analytics, records));
        } else {
          job.progress = 70;
          job.stage = "Rendering charts & building print-ready PDF...";
          job.buffer = await generatePdfReport(analytics);
        }

        job.progress = 100;
        job.stage = "Report ready for download.";
        job.status = "completed";
      } catch (err) {
        console.error("ASYNC REPORT JOB ERROR:", err);
        job.status = "failed";
        job.error = err.message || "Report generation failed.";
        job.stage = "Generation failed.";
      }
    });

    return res.status(202).json({
      success: true,
      jobId,
      status: job.status,
      progress: job.progress,
      stage: job.stage,
    });
  } catch (err) {
    return handleControllerError(res, err, "Failed to start report generation job.");
  }
};

exports.getExportJobStatus = async (req, res) => {
  cleanupExpiredJobs();
  const job = reportJobs.get(req.params.jobId);
  if (!job || job.adminId !== req.admin._id.toString()) {
    return res.status(404).json({ success: false, message: "Report job not found or expired." });
  }
  return res.status(200).json({
    success: true,
    jobId: job.id,
    format: job.format,
    status: job.status,
    progress: job.progress,
    stage: job.stage,
    filename: job.filename,
    error: job.error,
  });
};

exports.downloadExportJob = async (req, res) => {
  cleanupExpiredJobs();
  const job = reportJobs.get(req.params.jobId);
  if (!job || job.adminId !== req.admin._id.toString()) {
    return res.status(404).json({ success: false, message: "Report job not found or expired." });
  }
  if (job.status !== "completed" || !job.buffer) {
    return res.status(409).json({
      success: false,
      message: "Report is not ready yet.",
      status: job.status,
    });
  }
  res.setHeader("Content-Type", job.mimeType);
  res.setHeader("Content-Disposition", `attachment; filename="${job.filename}"`);
  return res.status(200).send(job.buffer);
};
