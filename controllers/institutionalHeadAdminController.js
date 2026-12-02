/**
 * PBAT-KOH TEMA — Super Admin Management & Monitoring of Institutional Heads
 * All routes using this controller MUST pass `verifyAdmin`.
 */

const crypto = require("crypto");
const mongoose = require("mongoose");
const InstitutionalHead = require("../models/institutionalHead");
const {
  syncInstitutionsFromDb,
  resolveInstitutionByIdOrCode,
} = require("../models/institution");
const Student = require("../models/student");
const {
  FilterValidationError,
  normalizeInstitution,
  computeInstitutionalPortalAnalytics,
  computeCaptainDetailAnalytics,
  getInstitutionalMembersPaginated,
  getInstitutionalRecordsForExport,
} = require("../services/analyticsService");
const { generateInstitutionExcelWorkbook } = require("../services/excelReportService");
const { generateInstitutionPdfReport } = require("../services/pdfReportService");

const SETUP_TOKEN_TTL_MS = 48 * 60 * 60 * 1000; // 48 hours

function generateSetupTokenPair() {
  const rawToken = crypto.randomBytes(32).toString("hex");
  const tokenHash = crypto.createHash("sha256").update(rawToken).digest("hex");
  const expiresAt = new Date(Date.now() + SETUP_TOKEN_TTL_MS);
  return { rawToken, tokenHash, expiresAt };
}

function handleErr(res, err, fallback) {
  if (err instanceof FilterValidationError) {
    return res.status(err.statusCode).json({ success: false, message: err.message });
  }
  console.error("INSTITUTIONAL HEAD ADMIN ERROR:", err);
  return res.status(500).json({
    success: false,
    message: fallback || "Internal server error.",
    error: err.message,
  });
}

function serializeHead(doc) {
  const instObj =
    doc.institutionId && typeof doc.institutionId === "object" && doc.institutionId._id
      ? {
          id: doc.institutionId._id.toString(),
          code: doc.institutionId.code,
          name: doc.institutionId.name,
        }
      : {
          id: doc.institutionId ? doc.institutionId.toString() : null,
          code: doc.institutionCode,
          name: doc.institutionCode,
        };

  return {
    id: doc._id.toString(),
    fullName: doc.fullName,
    email: doc.email,
    phone: doc.phone,
    title: doc.title,
    role: doc.role,
    isPrimary: doc.isPrimary,
    status: doc.status,
    institution: instObj,
    lastLoginAt: doc.lastLoginAt || null,
    createdAt: doc.createdAt,
    updatedAt: doc.updatedAt,
  };
}

/**
 * GET /api/admin/institutions
 * Lists all canonical institutions with member counts and assigned primary representative.
 */
exports.listInstitutions = async (req, res) => {
  try {
    const institutions = await syncInstitutionsFromDb();

    // Aggregate member counts normalized by institution code
    const rawCounts = await Student.aggregate([
      {
        $group: {
          _id: {
            $let: {
              vars: {
                c: { $toUpper: { $trim: { input: { $ifNull: ["$institution", ""] } } } },
              },
              in: {
                $switch: {
                  branches: [
                    { case: { $eq: ["$$c", "UNIVERSITY"] }, then: "LASU" },
                    { case: { $eq: ["$$c", "COLLEGE"] }, then: "LASCON" },
                  ],
                  default: "$$c",
                },
              },
            },
          },
          count: { $sum: 1 },
        },
      },
    ]);
    const countMap = new Map(rawCounts.map((r) => [r._id, r.count]));

    const heads = await InstitutionalHead.find({ status: { $ne: "revoked" } })
      .select("fullName email status isPrimary institutionId institutionCode")
      .lean();
    const headByInstId = new Map();
    for (const h of heads) {
      const k = h.institutionId ? h.institutionId.toString() : "";
      if (!headByInstId.has(k) || h.isPrimary) {
        headByInstId.set(k, h);
      }
    }

    return res.status(200).json({
      success: true,
      institutions: institutions.map((inst) => {
        const assigned = headByInstId.get(inst._id.toString()) || null;
        return {
          id: inst._id.toString(),
          code: inst.code,
          name: inst.name,
          aliases: inst.aliases || [],
          memberCount: countMap.get(inst.code) || 0,
          assignedPrimaryHead: assigned
            ? {
                id: assigned._id.toString(),
                fullName: assigned.fullName,
                email: assigned.email,
                status: assigned.status,
              }
            : null,
        };
      }),
    });
  } catch (err) {
    return handleErr(res, err, "Failed to list participating institutions.");
  }
};

/**
 * GET /api/admin/institutional-heads
 */
exports.listInstitutionalHeads = async (req, res) => {
  try {
    await syncInstitutionsFromDb();
    const heads = await InstitutionalHead.find({})
      .populate("institutionId", "code name")
      .sort({ createdAt: -1 })
      .lean();

    return res.status(200).json({
      success: true,
      count: heads.length,
      institutionalHeads: heads.map(serializeHead),
    });
  } catch (err) {
    return handleErr(res, err, "Failed to list institutional representatives.");
  }
};

/**
 * POST /api/admin/institutional-heads
 * Creates an institutional_head account strictly linked to an existing Institution ID.
 */
exports.createInstitutionalHead = async (req, res) => {
  try {
    await syncInstitutionsFromDb();
    const { fullName, email, phone, institutionId, title, isPrimary = true } = req.body || {};

    if (!fullName || !email || !phone || !institutionId) {
      return res.status(400).json({
        success: false,
        message: "Full name, email address, phone number, and an existing institution are required.",
      });
    }

    if (!mongoose.Types.ObjectId.isValid(institutionId)) {
      return res.status(400).json({
        success: false,
        message: "Invalid institution identifier. Select an existing institution from the list.",
      });
    }

    const institution = await resolveInstitutionByIdOrCode(institutionId);
    if (!institution || !institution.isActive) {
      return res.status(404).json({
        success: false,
        message: "Selected institution does not exist in the platform.",
      });
    }

    const cleanEmail = String(email).trim().toLowerCase();
    const emailDup = await InstitutionalHead.findOne({ email: cleanEmail }).lean();
    if (emailDup) {
      return res.status(409).json({
        success: false,
        message: "An institutional representative with this email already exists.",
      });
    }

    // Enforce single primary representative per institution initially
    if (isPrimary) {
      const existingPrimary = await InstitutionalHead.findOne({
        institutionId: institution._id,
        isPrimary: true,
        status: { $in: ["pending_activation", "active"] },
      }).lean();

      if (existingPrimary) {
        return res.status(409).json({
          success: false,
          message: `${institution.code} already has a primary institutional representative (${existingPrimary.fullName}). Deactivate or revoke the existing representative before assigning a new primary head.`,
        });
      }
    }

    const { rawToken, tokenHash, expiresAt } = generateSetupTokenPair();

    const created = await InstitutionalHead.create({
      fullName: String(fullName).trim(),
      email: cleanEmail,
      phone: String(phone).trim(),
      role: "institution_head",
      institutionId: institution._id,
      institutionCode: institution.code,
      title: title ? String(title).trim() : "Institutional Representative",
      isPrimary: Boolean(isPrimary),
      status: "pending_activation",
      setupTokenHash: tokenHash,
      setupTokenExpiresAt: expiresAt,
      createdByAdminId: req.admin._id,
    });

    const populated = await InstitutionalHead.findById(created._id)
      .populate("institutionId", "code name")
      .lean();

    return res.status(201).json({
      success: true,
      message: "Institutional representative account created. Share the one-time activation link securely.",
      representative: serializeHead(populated),
      activation: {
        setupToken: rawToken,
        setupPath: `../institution/setup-password.html?token=${rawToken}`,
        expiresAt,
      },
    });
  } catch (err) {
    if (err.code === 11000) {
      return res.status(409).json({
        success: false,
        message: "An account with this email already exists.",
      });
    }
    return handleErr(res, err, "Failed to create institutional representative.");
  }
};

/**
 * PUT /api/admin/institutional-heads/:id
 * Edit representative details or reassign institution.
 */
exports.updateInstitutionalHead = async (req, res) => {
  try {
    const { id } = req.params;
    if (!mongoose.Types.ObjectId.isValid(id)) {
      return res.status(400).json({ success: false, message: "Invalid account ID." });
    }

    const account = await InstitutionalHead.findById(id);
    if (!account) {
      return res.status(404).json({ success: false, message: "Institutional representative not found." });
    }

    const { fullName, email, phone, title, institutionId } = req.body || {};

    if (email && String(email).trim().toLowerCase() !== account.email) {
      const cleanEmail = String(email).trim().toLowerCase();
      const dup = await InstitutionalHead.findOne({ _id: { $ne: account._id }, email: cleanEmail }).lean();
      if (dup) {
        return res.status(409).json({
          success: false,
          message: "Another institutional representative already uses this email address.",
        });
      }
      account.email = cleanEmail;
    }

    if (institutionId && String(institutionId) !== account.institutionId.toString()) {
      if (!mongoose.Types.ObjectId.isValid(institutionId)) {
        return res.status(400).json({ success: false, message: "Invalid institution ID." });
      }
      const targetInst = await resolveInstitutionByIdOrCode(institutionId);
      if (!targetInst || !targetInst.isActive) {
        return res.status(404).json({ success: false, message: "Selected institution not found." });
      }
      if (account.isPrimary && ["pending_activation", "active"].includes(account.status)) {
        const existingPrimary = await InstitutionalHead.findOne({
          _id: { $ne: account._id },
          institutionId: targetInst._id,
          isPrimary: true,
          status: { $in: ["pending_activation", "active"] },
        }).lean();
        if (existingPrimary) {
          return res.status(409).json({
            success: false,
            message: `${targetInst.code} already has an active primary representative (${existingPrimary.fullName}).`,
          });
        }
      }
      account.institutionId = targetInst._id;
      account.institutionCode = targetInst.code;
      account.tokenVersion = (account.tokenVersion || 0) + 1;
    }

    if (fullName && String(fullName).trim()) account.fullName = String(fullName).trim();
    if (phone && String(phone).trim()) account.phone = String(phone).trim();
    if (title !== undefined) account.title = String(title || "Institutional Representative").trim();

    await account.save();
    const updated = await InstitutionalHead.findById(account._id)
      .populate("institutionId", "code name")
      .lean();

    return res.status(200).json({
      success: true,
      message: "Institutional representative updated successfully.",
      representative: serializeHead(updated),
    });
  } catch (err) {
    return handleErr(res, err, "Failed to update institutional representative.");
  }
};

/**
 * PATCH /api/admin/institutional-heads/:id/status
 * Activate, deactivate, or revoke institutional access.
 */
exports.updateInstitutionalHeadStatus = async (req, res) => {
  try {
    const { id } = req.params;
    const { status } = req.body || {};
    const allowed = ["active", "deactivated", "revoked"];
    if (!allowed.includes(status)) {
      return res.status(400).json({
        success: false,
        message: `Invalid status. Allowed values: ${allowed.join(", ")}.`,
      });
    }

    if (!mongoose.Types.ObjectId.isValid(id)) {
      return res.status(400).json({ success: false, message: "Invalid account ID." });
    }

    const account = await InstitutionalHead.findById(id).select("+passwordHash");
    if (!account) {
      return res.status(404).json({ success: false, message: "Institutional representative not found." });
    }

    if (status === "active" && !account.passwordHash) {
      return res.status(400).json({
        success: false,
        message: "Account has not set a password yet. Use 'Reset Access' to generate an activation link.",
      });
    }

    if (status === "active" && account.isPrimary) {
      const conflict = await InstitutionalHead.findOne({
        _id: { $ne: account._id },
        institutionId: account.institutionId,
        isPrimary: true,
        status: { $in: ["pending_activation", "active"] },
      }).lean();
      if (conflict) {
        return res.status(409).json({
          success: false,
          message: `${account.institutionCode} already has another primary representative (${conflict.fullName}).`,
        });
      }
    }

    account.status = status;
    if (status === "deactivated" || status === "revoked") {
      account.tokenVersion = (account.tokenVersion || 0) + 1;
      account.setupTokenHash = null;
      account.setupTokenExpiresAt = null;
    }
    await account.save();

    const updated = await InstitutionalHead.findById(account._id)
      .populate("institutionId", "code name")
      .lean();

    return res.status(200).json({
      success: true,
      message: `Account status updated to '${status}'.`,
      representative: serializeHead(updated),
    });
  } catch (err) {
    return handleErr(res, err, "Failed to update account status.");
  }
};

/**
 * POST /api/admin/institutional-heads/:id/reset-access
 * Invalidates active JWT sessions and generates a fresh one-time password setup link.
 */
exports.resetInstitutionalHeadAccess = async (req, res) => {
  try {
    const { id } = req.params;
    if (!mongoose.Types.ObjectId.isValid(id)) {
      return res.status(400).json({ success: false, message: "Invalid account ID." });
    }

    const account = await InstitutionalHead.findById(id);
    if (!account) {
      return res.status(404).json({ success: false, message: "Institutional representative not found." });
    }
    if (account.status === "revoked") {
      return res.status(400).json({
        success: false,
        message: "Cannot reset access for a revoked account. Create or reactivate the account instead.",
      });
    }

    const { rawToken, tokenHash, expiresAt } = generateSetupTokenPair();
    account.setupTokenHash = tokenHash;
    account.setupTokenExpiresAt = expiresAt;
    account.tokenVersion = (account.tokenVersion || 0) + 1;
    if (account.status === "deactivated") {
      account.status = "pending_activation";
    }
    await account.save();

    const updated = await InstitutionalHead.findById(account._id)
      .populate("institutionId", "code name")
      .lean();

    return res.status(200).json({
      success: true,
      message: "Access reset successfully. Previous sessions have been invalidated.",
      representative: serializeHead(updated),
      activation: {
        setupToken: rawToken,
        setupPath: `../institution/setup-password.html?token=${rawToken}`,
        expiresAt,
      },
    });
  } catch (err) {
    return handleErr(res, err, "Failed to reset institutional access.");
  }
};

// =========================================================================
// SUPER ADMIN INSTITUTION DASHBOARD MONITORING ENDPOINTS
// Allows Super Admin to view and switch between any institution dashboard
// =========================================================================
async function resolveTargetInstitution(req) {
  await syncInstitutionsFromDb();
  const inst = await resolveInstitutionByIdOrCode(req.params.institutionId);
  if (!inst) {
    throw new FilterValidationError("Institution not found.", 404);
  }
  return {
    id: inst._id.toString(),
    code: normalizeInstitution(inst.code),
    name: inst.name,
  };
}

exports.monitorInstitutionOverview = async (req, res) => {
  try {
    const inst = await resolveTargetInstitution(req);
    const data = await computeInstitutionalPortalAnalytics(inst.code, req.query);
    return res.status(200).json({ success: true, institution: inst, data });
  } catch (err) {
    return handleErr(res, err, "Failed to load institution monitoring overview.");
  }
};

exports.monitorInstitutionCaptainDetail = async (req, res) => {
  try {
    const inst = await resolveTargetInstitution(req);
    const data = await computeCaptainDetailAnalytics(inst.code, req.params.captainId, req.query);
    return res.status(200).json({ success: true, institution: inst, data });
  } catch (err) {
    return handleErr(res, err, "Failed to load institution captain detail.");
  }
};

exports.monitorInstitutionMembers = async (req, res) => {
  try {
    const inst = await resolveTargetInstitution(req);
    const data = await getInstitutionalMembersPaginated(inst.code, req.query);
    return res.status(200).json({ success: true, institution: inst, data });
  } catch (err) {
    return handleErr(res, err, "Failed to load institution members.");
  }
};

exports.monitorInstitutionExportExcel = async (req, res) => {
  try {
    const inst = await resolveTargetInstitution(req);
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
    return handleErr(res, err, "Failed to export monitored institution Excel.");
  }
};

exports.monitorInstitutionExportPdf = async (req, res) => {
  try {
    const inst = await resolveTargetInstitution(req);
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
    return handleErr(res, err, "Failed to export monitored institution PDF.");
  }
};
