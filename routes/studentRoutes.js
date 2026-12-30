const express = require("express");
const {
  createStudent,
  getStudents,
  getStudentByLga,
  getStudentBySchool,
  getStudentByState,
  getStudentByStateResidence,
  searchByVolunteerPost,
  getMembersUnderCoordinator,
  getSingleStudent,
  deleteStudent,
  searchByName,
  captainLogin,
  getCaptainMembers,
  updateCaptainMember,
  updateStudentByAdmin,
  coordinatorLogin,
  getCoordinatorSchoolData,
  changePassword,
} = require("../controllers/studentController");
const checkExistingStudent = require("../middlewares/checkExistingStudent");
const { verifyAdmin, verifyCaptain, verifyCoordinator } = require("../middlewares/authMiddleware");

// Registration rate limiter (600 successful regs / hour per IP to accommodate shared mobile CGNAT)
const rateLimit = require("express-rate-limit");
const registrationLimiter = rateLimit({
  windowMs: 60 * 60 * 1000,
  max: 600,
  standardHeaders: true,
  legacyHeaders: false,
  skipFailedRequests: true,
  skip: (req) => req.method === "OPTIONS",
  message: {
    success: false,
    message: "Too many registrations from this network. Please try again after a few minutes.",
  },
});

const router = express.Router();

// ========================
// ROUTE ORDER MATTERS!
// More specific routes should come BEFORE generic ones
// ========================

// 1. CAMPUS CAPTAIN AUTH & PORTAL ROUTES (public login, protected data)
router.post("/captain-login", captainLogin);
router.get("/captain/members", verifyCaptain, getCaptainMembers);
router.put("/captain/member/:id", verifyCaptain, updateCaptainMember);
router.put("/captain/change-password", verifyCaptain, changePassword);

// 1b. COORDINATOR AUTH & PORTAL ROUTES (public login, protected read-only data)
router.post("/coordinator-login", coordinatorLogin);
router.get("/coordinator/school", verifyCoordinator, getCoordinatorSchoolData);
router.put("/coordinator/change-password", verifyCoordinator, changePassword);

// 2. SEARCH ROUTES (admin-only — contains sensitive PII)
router.get("/search/name", verifyAdmin, searchByName);
router.get("/search", verifyAdmin, searchByVolunteerPost);

// 3. MEMBERS ROUTE (admin-only)
router.get("/members", verifyAdmin, getMembersUnderCoordinator);

// 4. FILTER ROUTES (admin-only)
router.get("/state/:stateOfRegistration", verifyAdmin, getStudentByState);
router.get("/lga/:lgaOfRegistration", verifyAdmin, getStudentByLga);
router.get("/school/:institution", verifyAdmin, getStudentBySchool);
router.get("/residence/:stateResidence", verifyAdmin, getStudentByStateResidence);

// 5. DYNAMIC PARAMETER ROUTES (admin-only)
router.get("/:id", verifyAdmin, getSingleStudent);
router.put("/:id", verifyAdmin, updateStudentByAdmin);
router.delete("/:id", verifyAdmin, deleteStudent);

// 6. PUBLIC ROUTES
router.post("/", registrationLimiter, checkExistingStudent, createStudent); // rate-limited
router.get("/", verifyAdmin, getStudents); // admin-only: list ALL members

module.exports = router;