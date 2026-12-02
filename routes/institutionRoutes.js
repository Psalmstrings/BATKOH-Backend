const express = require("express");
const router = express.Router();
const institutionController = require("../controllers/institutionController");
const {
  requireInstitutionHead,
  restrictToAssignedInstitution,
} = require("../middlewares/authMiddleware");

// Public auth & one-time password activation/setup routes
router.post("/login", institutionController.login);
router.get("/verify-setup-token", institutionController.verifySetupToken);
router.post("/setup-password", institutionController.setupPassword);

// All routes below require an active `institution_head` AND strict institution isolation
router.use(requireInstitutionHead, restrictToAssignedInstitution);

router.get("/me", institutionController.getMe);
router.put("/account/profile", institutionController.updateOwnProfile);
router.put("/account/change-password", institutionController.changeOwnPassword);

router.get("/overview", institutionController.getOverview);
router.get("/captains", institutionController.getCaptains);
router.get("/captains/:id", institutionController.getCaptainDetail);
router.get("/analysis", institutionController.getOverview);
router.get("/validation", institutionController.getOverview);
router.get("/members", institutionController.getMembers);

router.get("/export/excel", institutionController.exportExcel);
router.get("/export/pdf", institutionController.exportPdf);

module.exports = router;
