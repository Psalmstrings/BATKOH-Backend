/**
 * PBAT-KOH TEMA — Institutional Head / Vice-Chancellor Portal Controller
 *
 * Security guarantees:
 *  - Public routes handle login & one-time cryptographic token password setup.
 *  - Protected routes MUST pass `requireInstitutionHead` + `restrictToAssignedInstitution`.
 *  - Institution scope is ALWAYS derived from `req.assignedInstitution` (DB record),
 *    never from client-supplied institution IDs or names.
 *  - VINs returned in member/captain/export endpoints are masked server-side.
 */

const crypto = require("crypto");
const bcrypt = require("bcryptjs");
const jwt = require("jsonwebtoken");
const InstitutionalHead = require("../models/institutionalHead");
const {
  FilterValidationError,
  computeInstitutionalPortalAnalytics,
  computeCaptainDetailAnalytics,
  getInstitutionalMembersPaginated,
  getInstitutionalRecordsForExport,
} = require("../services/analyticsService");
const { generateInstitutionExcelWorkbook } = require("../services/excelReportService");
const { generateInstitutionPdfReport } = require("../services/pdfReportService");

function handleErr(res, err, fallback) {
  if (err instanceof FilterValidationError) {
    return res.status(err.statusCode).json({ success: false, message: err.message });
  }
  console.error("INSTITUTION CONTROLLER ERROR:", err);
  return res.status(500).json({
    success: false,
    message: fallback || "Internal server error.",
    error: err.message,
  });
}

function hashToken(rawToken) {
  return crypto.createHash("sha256").update(String(rawToken)).digest("hex");
}

// =========================================================================
// PUBLIC AUTHENTICATION & ONE-TIME PASSWORD SETUP
// =========================================================================
exports.login = async (req, res) => {
  try {
    const { email, password } = req.body || {};
    if (!email || !password) {
      return res.status(400).json({
        success: false,
        message: "Email address and password are required.",
      });
    }

    const account = await InstitutionalHead.findOne({
      email: String(email).trim().toLowerCase(),
    })
      .select("+passwordHash")
      .populate("institutionId");

    if (!account) {
      return res.status(401).json({
        success: false,
        message: "Invalid institutional credentials.",
      });
    }

    if (account.status === "pending_activation") {
      return res.status(403).json({
        success: false,
        message:
          "Your account is pending activation. Please use your activation link to set your password first.",
      });
    }

    if (account.status !== "active") {
      return res.status(403).json({
        success: false,
        message:
          account.status === "revoked"
            ? "Your institutional access has been revoked."
            : "Your institutional account is currently deactivated. Contact the Super Admin.",
      });
    }

    if (!account.passwordHash) {
      return res.status(403).json({
        success: false,
        message: "Password not configured. Please use your password setup link.",
      });
    }

    const isMatch = await bcrypt.compare(String(password), account.passwordHash);
    if (!isMatch) {
      return res.status(401).json({
        success: false,
        message: "Invalid institutional credentials.",
      });
    }

    if (!account.institutionId || !account.institutionId.isActive) {
      return res.status(403).json({
        success: false,
        message: "Your account does not have an active institution assignment.",
      });
    }

    account.lastLoginAt = new Date();
    await account.save();

    const token = jwt.sign(
      {
        id: account._id,
        role: "institution_head",
        institutionId: account.institutionId._id.toString(),
        institutionCode: account.institutionId.code,
        tokenVersion: account.tokenVersion,
      },
      process.env.JWT_SECRET,
      { expiresIn: "7d" }
    );

    return res.status(200).json({
      success: true,
      message: "Login successful.",
      token,
      representative: {
        id: account._id,
        fullName: account.fullName,
        email: account.email,
        phone: account.phone,
        title: account.title,
        role: account.role,
        institution: {
          id: account.institutionId._id,
          code: account.institutionId.code,
          name: account.institutionId.name,
        },
        lastLoginAt: account.lastLoginAt,
      },
    });
  } catch (err) {
    return handleErr(res, err, "Login failed.");
  }
};

exports.verifySetupToken = async (req, res) => {
  try {
    const rawToken = req.query.token;
    if (!rawToken || typeof rawToken !== "string" || rawToken.trim().length < 20) {
      return res.status(400).json({ success: false, message: "Invalid activation token." });
    }

    const tokenHash = hashToken(rawToken.trim());
    const account = await InstitutionalHead.findOne({
      setupTokenHash: tokenHash,
      setupTokenExpiresAt: { $gt: new Date() },
    })
      .select("fullName email title status institutionCode institutionId")
      .populate("institutionId", "code name");

    if (!account || account.status === "revoked" || account.status === "deactivated") {
      return res.status(400).json({
        success: false,
        message: "This activation/reset link is invalid or has expired.",
      });
    }

    return res.status(200).json({
      success: true,
      account: {
        fullName: account.fullName,
        email: account.email,
        title: account.title,
        institutionCode: account.institutionId?.code || account.institutionCode,
        institutionName: account.institutionId?.name || account.institutionCode,
      },
    });
  } catch (err) {
    return handleErr(res, err, "Failed to verify setup token.");
  }
};

exports.setupPassword = async (req, res) => {
  try {
    const { token, password } = req.body || {};
    if (!token || typeof token !== "string" || token.trim().length < 20) {
      return res.status(400).json({ success: false, message: "Invalid activation token." });
    }
    if (!password || typeof password !== "string" || password.length < 8) {
      return res.status(400).json({
        success: false,
        message: "Password must be at least 8 characters long.",
      });
    }

    const tokenHash = hashToken(token.trim());
    const account = await InstitutionalHead.findOne({
      setupTokenHash: tokenHash,
      setupTokenExpiresAt: { $gt: new Date() },
    }).select("+passwordHash +setupTokenHash +setupTokenExpiresAt");

    if (!account) {
      return res.status(400).json({
        success: false,
        message: "This activation/reset link is invalid or has expired.",
      });
    }

    if (account.status === "revoked" || account.status === "deactivated") {
      return res.status(403).json({
        success: false,
        message: "This account is deactivated or revoked. Contact the Super Admin.",
      });
    }

    const salt = await bcrypt.genSalt(10);
    account.passwordHash = await bcrypt.hash(password, salt);
    account.setupTokenHash = null;
    account.setupTokenExpiresAt = null;
    account.status = "active";
    account.tokenVersion = (account.tokenVersion || 0) + 1;
    await account.save();

    return res.status(200).json({
      success: true,
      message: "Password configured and account activated. You can now sign in.",
    });
  } catch (err) {
    return handleErr(res, err, "Failed to set password.");
  }
};

// =========================================================================
// PROTECTED ACCOUNT & PROFILE ENDPOINTS
// =========================================================================
exports.getMe = async (req, res) => {
  const acc = req.institutionHead;
  return res.status(200).json({
    success: true,
    representative: {
      id: acc._id,
      fullName: acc.fullName,
      email: acc.email,
      phone: acc.phone,
      title: acc.title,
      role: acc.role,
      status: acc.status,
      isPrimary: acc.isPrimary,
      lastLoginAt: acc.lastLoginAt,
      createdAt: acc.createdAt,
      institution: req.assignedInstitution,
    },
  });
};

exports.updateOwnProfile = async (req, res) => {
  try {
    const body = req.body || {};
    // Reject attempts to alter institution assignment, role, or status
    if (
      body.institutionId !== undefined ||
      body.institutionCode !== undefined ||
      body.institution !== undefined ||
      body.role !== undefined ||
      body.status !== undefined
    ) {
      return res.status(403).json({
        success: false,
        message: "Access denied. Institutional representatives cannot modify their institution assignment or role.",
      });
    }

    const acc = req.institutionHead;
    if (body.fullName && String(body.fullName).trim()) {
      acc.fullName = String(body.fullName).trim();
    }
    if (body.phone && String(body.phone).trim()) {
      acc.phone = String(body.phone).trim();
    }
    if (body.title && String(body.title).trim()) {
      acc.title = String(body.title).trim();
    }
    await acc.save();

    return res.status(200).json({
      success: true,
      message: "Profile updated successfully.",
      representative: {
        id: acc._id,
        fullName: acc.fullName,
        email: acc.email,
        phone: acc.phone,
        title: acc.title,
        institution: req.assignedInstitution,
      },
    });
  } catch (err) {
    return handleErr(res, err, "Failed to update profile.");
  }
};

exports.changeOwnPassword = async (req, res) => {
  try {
    const { currentPassword, newPassword } = req.body || {};
    if (!currentPassword || !newPassword) {
      return res.status(400).json({
        success: false,
        message: "Both current password and new password are required.",
      });
    }
    if (String(newPassword).length < 8) {
      return res.status(400).json({
        success: false,
        message: "New password must be at least 8 characters long.",
      });
    }

    const acc = await InstitutionalHead.findById(req.institutionHead._id).select("+passwordHash");
    if (!acc || !acc.passwordHash) {
      return res.status(400).json({ success: false, message: "Account password is not set." });
    }

    const isMatch = await bcrypt.compare(String(currentPassword), acc.passwordHash);
    if (!isMatch) {
      return res.status(400).json({ success: false, message: "Current password is incorrect." });
    }

    const salt = await bcrypt.genSalt(10);
    acc.passwordHash = await bcrypt.hash(String(newPassword), salt);
    await acc.save();

    return res.status(200).json({
      success: true,
      message: "Password changed successfully.",
    });
  } catch (err) {
    return handleErr(res, err, "Failed to change password.");
  }
};

// =========================================================================
// PROTECTED INSTITUTIONAL ANALYTICS & MONITORING ENDPOINTS
// =========================================================================
exports.getOverview = async (req, res) => {
  try {
    const data = await computeInstitutionalPortalAnalytics(
      req.assignedInstitution.code,
      req.query
    );
    return res.status(200).json({
      success: true,
      institution: req.assignedInstitution,
      data,
    });
  } catch (err) {
    return handleErr(res, err, "Failed to compute institutional overview.");
  }
};

exports.getCaptains = async (req, res) => {
  try {
    const data = await computeInstitutionalPortalAnalytics(
      req.assignedInstitution.code,
      req.query
    );
    return res.status(200).json({
      success: true,
      institution: req.assignedInstitution,
      data: {
        meta: data.meta,
        campusCaptains: data.campusCaptains,
        staffCaptains: data.staffCaptains,
        coordinators: data.coordinators,
        insights: data.insights,
      },
    });
  } catch (err) {
    return handleErr(res, err, "Failed to retrieve institutional captains.");
  }
};

exports.getCaptainDetail = async (req, res) => {
  try {
    const data = await computeCaptainDetailAnalytics(
      req.assignedInstitution.code,
      req.params.id,
      req.query
    );
    return res.status(200).json({
      success: true,
      institution: req.assignedInstitution,
      data,
    });
  } catch (err) {
    return handleErr(res, err, "Failed to retrieve captain details.");
  }
};

exports.getMembers = async (req, res) => {
  try {
    const data = await getInstitutionalMembersPaginated(
      req.assignedInstitution.code,
      req.query
    );
    return res.status(200).json({
      success: true,
      institution: req.assignedInstitution,
      data,
    });
  } catch (err) {
    return handleErr(res, err, "Failed to retrieve institution members.");
  }
};

exports.exportExcel = async (req, res) => {
  try {
    const inst = req.assignedInstitution;
    const exportQuery = {
      ...req.query,
      leaderId: req.query.captainId || req.query.staffCaptainId || req.query.leaderId || "ALL",
    };

    const [analytics, records] = await Promise.all([
      computeInstitutionalPortalAnalytics(inst.code, exportQuery),
      getInstitutionalRecordsForExport(inst.code, exportQuery),
    ]);

    const buffer = await generateInstitutionExcelWorkbook(analytics, records, inst);
    const filename = `PBAT_KOH_TEMA_${inst.code}_Report_${new Date().toISOString().slice(0, 10)}.xlsx`;

    res.setHeader(
      "Content-Type",
      "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
    );
    res.setHeader("Content-Disposition", `attachment; filename="${filename}"`);
    return res.status(200).send(Buffer.from(buffer));
  } catch (err) {
    return handleErr(res, err, "Failed to export institutional Excel report.");
  }
};

exports.exportPdf = async (req, res) => {
  try {
    const inst = req.assignedInstitution;
    const exportQuery = {
      ...req.query,
      leaderId: req.query.captainId || req.query.staffCaptainId || req.query.leaderId || "ALL",
    };

    const analytics = await computeInstitutionalPortalAnalytics(inst.code, exportQuery);
    const pdfBuffer = await generateInstitutionPdfReport(analytics, inst);
    const filename = `PBAT_KOH_TEMA_${inst.code}_Mobilization_Report_${new Date()
      .toISOString()
      .slice(0, 10)}.pdf`;

    res.setHeader("Content-Type", "application/pdf");
    res.setHeader("Content-Disposition", `attachment; filename="${filename}"`);
    return res.status(200).send(pdfBuffer);
  } catch (err) {
    return handleErr(res, err, "Failed to export institutional PDF report.");
  }
};
