const express = require("express");
const router = express.Router();
const analyticsController = require("../controllers/analyticsController");
const { verifyAdmin } = require("../middlewares/authMiddleware");

// All analytics & reporting routes require verified Admin JWT
router.use(verifyAdmin);

router.get("/filters", analyticsController.getFilterOptions);
router.get("/overview", analyticsController.getOverviewAnalytics);
router.get("/executive", analyticsController.getExecutiveAnalytics);
router.get("/institutions", analyticsController.getInstitutionAnalytics);
router.get("/trends", analyticsController.getTrendsAnalytics);
router.get("/captains", analyticsController.getCaptainAnalytics);
router.get("/validation", analyticsController.getValidationAnalytics);

router.get("/export/excel", analyticsController.exportExcelReport);
router.get("/export/pdf", analyticsController.exportPdfReport);

// Asynchronous background export jobs
router.post("/jobs/export", analyticsController.startExportJob);
router.get("/jobs/:jobId", analyticsController.getExportJobStatus);
router.get("/jobs/:jobId/download", analyticsController.downloadExportJob);

module.exports = router;
