const jwt = require("jsonwebtoken");
const Admin = require("../models/admin");
const Student = require("../models/student");
const InstitutionalHead = require("../models/institutionalHead");
const { normalizeInstCode } = require("../models/institution");

// Verify Admin JWT (Super Admin only)
exports.verifyAdmin = async (req, res, next) => {
  try {
    let token = req.headers.authorization;
    if (!token || !token.startsWith("Bearer ")) {
      return res.status(401).json({
        success: false,
        message: "Access denied. No authentication token provided.",
      });
    }

    token = token.split(" ")[1];
    const decoded = jwt.verify(token, process.env.JWT_SECRET);

    if (decoded.role && !["admin", "super_admin"].includes(decoded.role)) {
      return res.status(403).json({
        success: false,
        message: "Access denied. Super Admin privileges required.",
      });
    }

    const admin = await Admin.findById(decoded.id).select("-password");
    if (!admin) {
      return res.status(401).json({
        success: false,
        message: "Invalid admin authentication token.",
      });
    }

    req.admin = admin;
    next();
  } catch (error) {
    return res.status(401).json({
      success: false,
      message: "Authentication failed. Token is invalid or expired.",
      error: error.message,
    });
  }
};

// Verify Institutional Head / VC Representative JWT (`institution_head`)
exports.requireInstitutionHead = async (req, res, next) => {
  try {
    let token = req.headers.authorization;
    if (!token || !token.startsWith("Bearer ")) {
      return res.status(401).json({
        success: false,
        message: "Access denied. Institutional representative authentication required.",
      });
    }

    token = token.split(" ")[1];
    const decoded = jwt.verify(token, process.env.JWT_SECRET);

    if (decoded.role !== "institution_head") {
      return res.status(403).json({
        success: false,
        message: "Access denied. Invalid role for institutional portal.",
      });
    }

    const account = await InstitutionalHead.findById(decoded.id).populate("institutionId");
    if (!account) {
      return res.status(401).json({
        success: false,
        message: "Invalid institutional account token.",
      });
    }

    if (typeof decoded.tokenVersion !== "number" || decoded.tokenVersion !== account.tokenVersion) {
      return res.status(401).json({
        success: false,
        message: "Session has been invalidated. Please sign in again.",
      });
    }

    if (account.status !== "active") {
      const msgMap = {
        pending_activation: "Account pending activation. Please complete your password setup.",
        deactivated: "Your institutional account has been deactivated by the Super Admin.",
        revoked: "Your institutional access has been revoked.",
      };
      return res.status(403).json({
        success: false,
        message: msgMap[account.status] || "Institutional account is not active.",
      });
    }

    if (!account.institutionId || !account.institutionId.isActive) {
      return res.status(403).json({
        success: false,
        message: "Access denied. No active institution assignment found for this account.",
      });
    }

    req.institutionHead = account;
    req.assignedInstitution = {
      id: account.institutionId._id.toString(),
      code: account.institutionId.code.toUpperCase(),
      name: account.institutionId.name,
      aliases: (account.institutionId.aliases || []).map((a) => String(a).toUpperCase()),
    };

    next();
  } catch (error) {
    return res.status(401).json({
      success: false,
      message: "Institutional session expired or invalid. Please log in again.",
      error: error.message,
    });
  }
};

exports.verifyInstitutionHead = exports.requireInstitutionHead;

// Enforce strict institution-level data isolation from authenticated account
exports.restrictToAssignedInstitution = (req, res, next) => {
  const assigned = req.assignedInstitution;
  if (!assigned || !assigned.id || !assigned.code) {
    return res.status(403).json({
      success: false,
      message: "Access denied. Valid institution assignment required.",
    });
  }

  const candidateValues = [];
  const sources = [req.query || {}, req.params || {}, req.body || {}];
  for (const src of sources) {
    for (const key of ["institution", "institutionId", "institutionCode"]) {
      if (src[key] !== undefined && src[key] !== null && String(src[key]).trim() !== "") {
        candidateValues.push({ key, value: String(src[key]).trim() });
      }
    }
  }

  for (const { value } of candidateValues) {
    const upper = value.toUpperCase();
    const norm = normalizeInstCode(value);
    const matchesId = value === assigned.id;
    const matchesCode = upper === assigned.code || norm === assigned.code;
    const matchesAlias = assigned.aliases.includes(upper) || assigned.aliases.includes(norm);

    if (!matchesId && !matchesCode && !matchesAlias) {
      return res.status(403).json({
        success: false,
        message: "Access denied. You are not authorized to access data for another institution.",
      });
    }
  }

  // Always derive authoritative institution scope strictly from authenticated DB record
  req.scopedInstitution = assigned;
  req.authorizedInstitution = assigned.code;
  next();
};

// Verify Captain JWT (Campus Captains & Staff Captains)
exports.verifyCaptain = async (req, res, next) => {
  try {
    let token = req.headers.authorization;
    if (!token || !token.startsWith("Bearer ")) {
      return res.status(401).json({
        success: false,
        message: "Access denied. Captain token required.",
      });
    }

    token = token.split(" ")[1];
    const decoded = jwt.verify(token, process.env.JWT_SECRET);

    const captain = await Student.findById(decoded.id);
    if (!captain || !["Campus Captains", "Staff Captains"].includes(captain.volunteerPost)) {
      return res.status(403).json({
        success: false,
        message: "Access denied. You must be an authorized Captain.",
      });
    }

    req.captain = captain;
    req.user = captain;
    next();
  } catch (error) {
    return res.status(401).json({
      success: false,
      message: "Captain session expired or invalid. Please log in again.",
      error: error.message,
    });
  }
};

// Verify Coordinator JWT (Campus Coordinators & Staff Coordinators)
exports.verifyCoordinator = async (req, res, next) => {
  try {
    let token = req.headers.authorization;
    if (!token || !token.startsWith("Bearer ")) {
      return res.status(401).json({
        success: false,
        message: "Access denied. Coordinator token required.",
      });
    }

    token = token.split(" ")[1];
    const decoded = jwt.verify(token, process.env.JWT_SECRET);

    const coordinator = await Student.findById(decoded.id);
    const allowedCoordinatorPosts = [
      "Campus Coordinators",
      "Staff Coordinator",
      "State Coordinator",
      "Deputy Coordinator"
    ];
    if (!coordinator || !allowedCoordinatorPosts.includes(coordinator.volunteerPost)) {
      return res.status(403).json({
        success: false,
        message: "Access denied. You must be an authorized Coordinator.",
      });
    }

    req.coordinator = coordinator;
    req.user = coordinator;
    next();
  } catch (error) {
    return res.status(401).json({
      success: false,
      message: "Coordinator session expired or invalid. Please log in again.",
      error: error.message,
    });
  }
};
