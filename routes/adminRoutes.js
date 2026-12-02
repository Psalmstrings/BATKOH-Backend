const express = require("express");
const router = express.Router();
const adminController = require("../controllers/adminController");
const maintenanceController = require("../controllers/maintenanceController");
const institutionalHeadAdminController = require("../controllers/institutionalHeadAdminController");
const { verifyAdmin } = require("../middlewares/authMiddleware");

// Signup route
router.post("/signup", adminController.signup);

// Login route
router.post("/login", adminController.login);

// ==========================================
// DATA MAINTENANCE & CLEANUP ROUTES (Admin)
// ==========================================
router.get("/maintenance/stats", verifyAdmin, maintenanceController.getStats);
router.get("/maintenance/preview-institutions", verifyAdmin, maintenanceController.previewInstitutions);
router.post("/maintenance/preview-captains", verifyAdmin, maintenanceController.previewCaptains);
router.post("/maintenance/execute-institutions", verifyAdmin, maintenanceController.executeInstitutions);
router.post("/maintenance/execute-captains", verifyAdmin, maintenanceController.executeCaptains);
router.get("/maintenance/backups", verifyAdmin, maintenanceController.getBackups);
router.get("/maintenance/download-backup/:filename", verifyAdmin, maintenanceController.downloadBackup);
router.post("/maintenance/restore-backup", verifyAdmin, maintenanceController.restoreBackup);

// ==========================================
// INSTITUTIONAL HEADS & MONITORING ROUTES (Super Admin)
// ==========================================
router.get("/institutions", verifyAdmin, institutionalHeadAdminController.listInstitutions);
router.get("/institutional-heads", verifyAdmin, institutionalHeadAdminController.listInstitutionalHeads);
router.post("/institutional-heads", verifyAdmin, institutionalHeadAdminController.createInstitutionalHead);
router.put("/institutional-heads/:id", verifyAdmin, institutionalHeadAdminController.updateInstitutionalHead);
router.patch("/institutional-heads/:id/status", verifyAdmin, institutionalHeadAdminController.updateInstitutionalHeadStatus);
router.post("/institutional-heads/:id/reset-access", verifyAdmin, institutionalHeadAdminController.resetInstitutionalHeadAccess);

router.get("/institutional-heads/monitor/:institutionId/overview", verifyAdmin, institutionalHeadAdminController.monitorInstitutionOverview);
router.get("/institutional-heads/monitor/:institutionId/captains/:captainId", verifyAdmin, institutionalHeadAdminController.monitorInstitutionCaptainDetail);
router.get("/institutional-heads/monitor/:institutionId/members", verifyAdmin, institutionalHeadAdminController.monitorInstitutionMembers);
router.get("/institutional-heads/monitor/:institutionId/export/excel", verifyAdmin, institutionalHeadAdminController.monitorInstitutionExportExcel);
router.get("/institutional-heads/monitor/:institutionId/export/pdf", verifyAdmin, institutionalHeadAdminController.monitorInstitutionExportPdf);

module.exports = router;

