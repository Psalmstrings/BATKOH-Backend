/**
 * PBAT-KOH TEMA — Analytics Aggregation & Computation Service
 *
 * All metrics are computed directly from MongoDB using aggregation pipelines
 * and match the platform's existing definitions:
 *  - VIN Validated: /^[A-Z0-9]{17,20}$/ on trimmed uppercase `vin`
 *  - PVC Validated: `hasPvc === true`
 *  - Institution Normalization: trims/uppercases; maps generic "University" -> "LASU", "College" -> "LASCON"
 *  - Leader Attribution: `referredBy` ObjectId OR `usedCouponCode` matching leader's `couponCode` (deduplicated)
 *  - Timezone: Africa/Lagos (WAT, UTC+1)
 */

const mongoose = require("mongoose");
const Student = require("../models/student");

const LAGOS_OFFSET_MS = 60 * 60 * 1000; // Africa/Lagos is permanently UTC+1 (no DST)
const VIN_REGEX = /^[A-Z0-9]{17,20}$/;

const STUDENT_ROLES = ["Student", "Members", "NFSAN Member"];
const STAFF_ROLES = ["Staff"];
const COORDINATOR_ROLES = ["Campus Coordinators", "Staff Coordinator", "NFSAN Coordinator"];
const CAPTAIN_ROLES = ["Campus Captains", "Staff Captains"];
const LEADER_ROLES = [...COORDINATOR_ROLES, ...CAPTAIN_ROLES];

const ALLOWED_PERIODS = [
  "today",
  "last7days",
  "last30days",
  "thisMonth",
  "previousMonth",
  "custom",
  "allTime",
];
const ALLOWED_MEMBERSHIPS = ["combined", "student", "staff"];
const ALLOWED_REPORT_TYPES = [
  "comprehensive",
  "executive",
  "institution",
  "captain",
  "trends",
  "validation",
];

// ---------------------------------------------------------------------------
// Helpers: Date & Timezone (Africa/Lagos)
// ---------------------------------------------------------------------------
function getLagosYMD(date = new Date()) {
  const shifted = new Date(date.getTime() + LAGOS_OFFSET_MS);
  return {
    year: shifted.getUTCFullYear(),
    month: shifted.getUTCMonth(), // 0-indexed
    day: shifted.getUTCDate(),
  };
}

function lagosStartOfDay(year, month, day) {
  return new Date(Date.UTC(year, month, day, 0, 0, 0, 0) - LAGOS_OFFSET_MS);
}

function lagosEndOfDay(year, month, day) {
  return new Date(Date.UTC(year, month, day, 23, 59, 59, 999) - LAGOS_OFFSET_MS);
}

function parseYMD(str) {
  if (typeof str !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(str.trim())) {
    return null;
  }
  const [y, m, d] = str.trim().split("-").map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  if (
    dt.getUTCFullYear() !== y ||
    dt.getUTCMonth() !== m - 1 ||
    dt.getUTCDate() !== d
  ) {
    return null;
  }
  return { year: y, month: m - 1, day: d };
}

function formatDateLagos(date) {
  if (!date) return "N/A";
  const shifted = new Date(date.getTime() + LAGOS_OFFSET_MS);
  const y = shifted.getUTCFullYear();
  const m = String(shifted.getUTCMonth() + 1).padStart(2, "0");
  const d = String(shifted.getUTCDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

function formatDisplayDateLagos(date) {
  if (!date) return "N/A";
  return new Intl.DateTimeFormat("en-GB", {
    timeZone: "Africa/Lagos",
    day: "2-digit",
    month: "short",
    year: "numeric",
  }).format(date);
}

function formatDisplayDateTimeLagos(date = new Date()) {
  return (
    new Intl.DateTimeFormat("en-GB", {
      timeZone: "Africa/Lagos",
      day: "2-digit",
      month: "short",
      year: "numeric",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
      hour12: false,
    }).format(date) + " WAT"
  );
}

function addLagosDays(ymd, deltaDays) {
  const dt = new Date(Date.UTC(ymd.year, ymd.month, ymd.day + deltaDays));
  return {
    year: dt.getUTCFullYear(),
    month: dt.getUTCMonth(),
    day: dt.getUTCDate(),
  };
}

function resolveDateRanges(period, startDateStr, endDateStr, now = new Date()) {
  const today = getLagosYMD(now);
  let currentStart = null;
  let currentEnd = null;
  let prevStart = null;
  let prevEnd = null;
  let periodTitle = "";

  if (period === "today") {
    currentStart = lagosStartOfDay(today.year, today.month, today.day);
    currentEnd = lagosEndOfDay(today.year, today.month, today.day);
    const yesterday = addLagosDays(today, -1);
    prevStart = lagosStartOfDay(yesterday.year, yesterday.month, yesterday.day);
    prevEnd = lagosEndOfDay(yesterday.year, yesterday.month, yesterday.day);
    periodTitle = `Today (${formatDisplayDateLagos(currentStart)})`;
  } else if (period === "last7days") {
    const startYmd = addLagosDays(today, -6);
    currentStart = lagosStartOfDay(startYmd.year, startYmd.month, startYmd.day);
    currentEnd = lagosEndOfDay(today.year, today.month, today.day);
    const prevEndYmd = addLagosDays(startYmd, -1);
    const prevStartYmd = addLagosDays(prevEndYmd, -6);
    prevStart = lagosStartOfDay(prevStartYmd.year, prevStartYmd.month, prevStartYmd.day);
    prevEnd = lagosEndOfDay(prevEndYmd.year, prevEndYmd.month, prevEndYmd.day);
    periodTitle = `Last 7 Days (${formatDisplayDateLagos(currentStart)} - ${formatDisplayDateLagos(currentEnd)})`;
  } else if (period === "last30days") {
    const startYmd = addLagosDays(today, -29);
    currentStart = lagosStartOfDay(startYmd.year, startYmd.month, startYmd.day);
    currentEnd = lagosEndOfDay(today.year, today.month, today.day);
    const prevEndYmd = addLagosDays(startYmd, -1);
    const prevStartYmd = addLagosDays(prevEndYmd, -29);
    prevStart = lagosStartOfDay(prevStartYmd.year, prevStartYmd.month, prevStartYmd.day);
    prevEnd = lagosEndOfDay(prevEndYmd.year, prevEndYmd.month, prevEndYmd.day);
    periodTitle = `Last 30 Days (${formatDisplayDateLagos(currentStart)} - ${formatDisplayDateLagos(currentEnd)})`;
  } else if (period === "thisMonth") {
    currentStart = lagosStartOfDay(today.year, today.month, 1);
    currentEnd = lagosEndOfDay(today.year, today.month, today.day);
    const durationMs = currentEnd.getTime() - currentStart.getTime() + 1;
    prevEnd = new Date(currentStart.getTime() - 1);
    prevStart = new Date(prevEnd.getTime() - durationMs + 1);
    periodTitle = `This Month (${formatDisplayDateLagos(currentStart)} - ${formatDisplayDateLagos(currentEnd)})`;
  } else if (period === "previousMonth") {
    const prevMonthEndUtc = new Date(Date.UTC(today.year, today.month, 0));
    const py = prevMonthEndUtc.getUTCFullYear();
    const pm = prevMonthEndUtc.getUTCMonth();
    const pd = prevMonthEndUtc.getUTCDate();
    currentStart = lagosStartOfDay(py, pm, 1);
    currentEnd = lagosEndOfDay(py, pm, pd);

    const twoMonthsAgoEndUtc = new Date(Date.UTC(py, pm, 0));
    prevStart = lagosStartOfDay(
      twoMonthsAgoEndUtc.getUTCFullYear(),
      twoMonthsAgoEndUtc.getUTCMonth(),
      1
    );
    prevEnd = lagosEndOfDay(
      twoMonthsAgoEndUtc.getUTCFullYear(),
      twoMonthsAgoEndUtc.getUTCMonth(),
      twoMonthsAgoEndUtc.getUTCDate()
    );
    periodTitle = `Previous Month (${formatDisplayDateLagos(currentStart)} - ${formatDisplayDateLagos(currentEnd)})`;
  } else if (period === "custom") {
    const s = parseYMD(startDateStr);
    const e = parseYMD(endDateStr);
    currentStart = lagosStartOfDay(s.year, s.month, s.day);
    currentEnd = lagosEndOfDay(e.year, e.month, e.day);
    const durationMs = currentEnd.getTime() - currentStart.getTime() + 1;
    prevEnd = new Date(currentStart.getTime() - 1);
    prevStart = new Date(prevEnd.getTime() - durationMs + 1);
    periodTitle = `Custom Range (${formatDisplayDateLagos(currentStart)} - ${formatDisplayDateLagos(currentEnd)})`;
  } else {
    // allTime
    currentStart = null;
    currentEnd = lagosEndOfDay(today.year, today.month, today.day);
    prevStart = null;
    prevEnd = null;
    periodTitle = "All-Time Report";
  }

  const comparisonLabel =
    prevStart && prevEnd
      ? `${formatDisplayDateLagos(prevStart)} - ${formatDisplayDateLagos(prevEnd)}`
      : "Not Applicable (All-Time Report)";

  return {
    period,
    periodTitle,
    comparisonLabel,
    timezone: "Africa/Lagos (WAT, UTC+1)",
    currentStart,
    currentEnd,
    prevStart,
    prevEnd,
  };
}

// ---------------------------------------------------------------------------
// Filter Validation & Normalization
// ---------------------------------------------------------------------------
function normalizeInstitution(inst) {
  if (!inst || typeof inst !== "string") return "UNSPECIFIED";
  const upper = inst.trim().toUpperCase();
  if (!upper) return "UNSPECIFIED";
  if (upper === "UNIVERSITY") return "LASU";
  if (upper === "COLLEGE") return "LASCON";
  return upper;
}

class FilterValidationError extends Error {
  constructor(message, statusCode = 400) {
    super(message);
    this.statusCode = statusCode;
  }
}

async function parseAndValidateFilters(rawQuery = {}, authContext = {}) {
  const period = (rawQuery.period || "last30days").trim();
  if (!ALLOWED_PERIODS.includes(period)) {
    throw new FilterValidationError(
      `Invalid period "${period}". Allowed values: ${ALLOWED_PERIODS.join(", ")}.`
    );
  }

  let startDate = rawQuery.startDate ? String(rawQuery.startDate).trim() : "";
  let endDate = rawQuery.endDate ? String(rawQuery.endDate).trim() : "";

  if (period === "custom") {
    const s = parseYMD(startDate);
    const e = parseYMD(endDate);
    if (!s || !e) {
      throw new FilterValidationError(
        "Custom date range requires valid startDate and endDate in YYYY-MM-DD format."
      );
    }
    if (
      lagosStartOfDay(s.year, s.month, s.day).getTime() >
      lagosEndOfDay(e.year, e.month, e.day).getTime()
    ) {
      throw new FilterValidationError("startDate cannot be later than endDate.");
    }
  }

  const membershipType = (rawQuery.membershipType || "combined").trim();
  if (!ALLOWED_MEMBERSHIPS.includes(membershipType)) {
    throw new FilterValidationError(
      `Invalid membershipType "${membershipType}". Allowed values: ${ALLOWED_MEMBERSHIPS.join(", ")}.`
    );
  }

  const reportType = (rawQuery.reportType || "comprehensive").trim();
  if (!ALLOWED_REPORT_TYPES.includes(reportType)) {
    throw new FilterValidationError(
      `Invalid reportType "${reportType}". Allowed values: ${ALLOWED_REPORT_TYPES.join(", ")}.`
    );
  }

  let institution = rawQuery.institution ? String(rawQuery.institution).trim().toUpperCase() : "ALL";
  if (!institution) institution = "ALL";
  if (institution !== "ALL") {
    institution = normalizeInstitution(institution);
  }

  // Optional defense-in-depth scope check if caller has restricted institution scope
  if (authContext.authorizedInstitution) {
    const allowedInst = normalizeInstitution(authContext.authorizedInstitution);
    if (institution === "ALL" || institution !== allowedInst) {
      throw new FilterValidationError(
        "Access denied. You are not authorized to access analytics for another institution.",
        403
      );
    }
  }

  let leaderId = rawQuery.leaderId ? String(rawQuery.leaderId).trim() : "ALL";
  let resolvedLeader = null;
  if (leaderId && leaderId.toUpperCase() !== "ALL") {
    if (!mongoose.Types.ObjectId.isValid(leaderId)) {
      throw new FilterValidationError("Invalid leaderId format.");
    }
    resolvedLeader = await Student.findById(leaderId)
      .select("_id fullName volunteerPost institution couponCode")
      .lean();
    if (!resolvedLeader) {
      throw new FilterValidationError("Selected captain or coordinator was not found.", 404);
    }
    if (
      institution !== "ALL" &&
      normalizeInstitution(resolvedLeader.institution) !== institution
    ) {
      // Allow query to continue cleanly (intersection will reflect empty or exact scope),
      // or note mismatch in filter metadata.
    }
  } else {
    leaderId = "ALL";
  }

  const dateRange = resolveDateRanges(period, startDate, endDate);

  return {
    period,
    startDate: startDate || null,
    endDate: endDate || null,
    institution,
    membershipType,
    leaderId,
    resolvedLeader,
    reportType,
    dateRange,
  };
}

// ---------------------------------------------------------------------------
// MongoDB Aggregation Expression Builders
// ---------------------------------------------------------------------------
const NORM_INSTITUTION_EXPR = {
  $let: {
    vars: {
      inst: { $toUpper: { $trim: { input: { $ifNull: ["$institution", ""] } } } },
    },
    in: {
      $switch: {
        branches: [
          { case: { $eq: ["$$inst", ""] }, then: "UNSPECIFIED" },
          { case: { $eq: ["$$inst", "UNIVERSITY"] }, then: "LASU" },
          { case: { $eq: ["$$inst", "COLLEGE"] }, then: "LASCON" },
        ],
        default: "$$inst",
      },
    },
  },
};

const IS_VIN_VALID_EXPR = {
  $regexMatch: {
    input: { $toUpper: { $trim: { input: { $ifNull: ["$vin", ""] } } } },
    regex: "^[A-Z0-9]{17,20}$",
  },
};

const IS_PVC_VALID_EXPR = { $eq: ["$hasPvc", true] };
const IS_STUDENT_EXPR = { $in: ["$volunteerPost", STUDENT_ROLES] };
const IS_STAFF_EXPR = { $in: ["$volunteerPost", STAFF_ROLES] };
const IS_CAMPUS_COORD_EXPR = { $eq: ["$volunteerPost", "Campus Coordinators"] };
const IS_ALL_COORD_EXPR = { $in: ["$volunteerPost", COORDINATOR_ROLES] };
const IS_CAMPUS_CAPTAIN_EXPR = { $eq: ["$volunteerPost", "Campus Captains"] };
const IS_STAFF_CAPTAIN_EXPR = { $eq: ["$volunteerPost", "Staff Captains"] };

function buildBaseMatchStage(filters) {
  const andConditions = [];

  if (filters.institution !== "ALL") {
    if (filters.institution === "LASU") {
      andConditions.push({
        institution: { $regex: /^\s*(LASU|UNIVERSITY)\s*$/i },
      });
    } else if (filters.institution === "LASCON") {
      andConditions.push({
        institution: { $regex: /^\s*(LASCON|COLLEGE)\s*$/i },
      });
    } else if (filters.institution === "UNSPECIFIED") {
      andConditions.push({
        $or: [
          { institution: { $exists: false } },
          { institution: null },
          { institution: "" },
        ],
      });
    } else {
      andConditions.push({
        institution: {
          $regex: new RegExp(`^\\s*${escapeRegex(filters.institution)}\\s*$`, "i"),
        },
      });
    }
  }

  if (filters.membershipType === "student") {
    andConditions.push({ volunteerPost: { $in: STUDENT_ROLES } });
  } else if (filters.membershipType === "staff") {
    andConditions.push({ volunteerPost: { $in: STAFF_ROLES } });
  }

  if (filters.resolvedLeader) {
    const leader = filters.resolvedLeader;
    const orConds = [{ referredBy: leader._id }];
    if (leader.couponCode && leader.couponCode.trim()) {
      const code = leader.couponCode.trim().toUpperCase();
      orConds.push({
        usedCouponCode: { $regex: new RegExp(`^\\s*${escapeRegex(code)}\\s*$`, "i") },
      });
    }
    andConditions.push({ $or: orConds });
  }

  if (andConditions.length === 0) return {};
  if (andConditions.length === 1) return andConditions[0];
  return { $and: andConditions };
}

function escapeRegex(str) {
  return String(str).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function buildPeriodCondExpr(start, end) {
  if (!start && !end) return true;
  const conds = [{ $ne: ["$createdAt", null] }];
  if (start) conds.push({ $gte: ["$createdAt", start] });
  if (end) conds.push({ $lte: ["$createdAt", end] });
  return { $and: conds };
}

function safePct(numerator, denominator, decimals = 1) {
  if (!denominator || denominator <= 0) return 0;
  const factor = Math.pow(10, decimals);
  return Math.round((numerator / denominator) * 100 * factor) / factor;
}

function computeGrowthPct(current, previous) {
  if (previous === null || previous === undefined) return null;
  if (previous <= 0) return null; // Avoid division by zero; UI/exports show "N/A (0 baseline)"
  return Math.round(((current - previous) / previous) * 1000) / 10;
}

function roundTo(val, decimals = 2) {
  if (val === null || val === undefined || Number.isNaN(val)) return null;
  const f = Math.pow(10, decimals);
  return Math.round(val * f) / f;
}

// ---------------------------------------------------------------------------
// Available Filter Options (Institutions & Leaders)
// ---------------------------------------------------------------------------
async function getFilterOptions() {
  const [rawInsts, leaders] = await Promise.all([
    Student.distinct("institution"),
    Student.find({ volunteerPost: { $in: LEADER_ROLES } })
      .select("_id fullName volunteerPost institution couponCode")
      .sort({ fullName: 1 })
      .lean(),
  ]);

  const instSet = new Set();
  for (const i of rawInsts) {
    instSet.add(normalizeInstitution(i));
  }

  return {
    institutions: [...instSet].sort(),
    leaders: leaders.map((l) => ({
      _id: l._id.toString(),
      fullName: l.fullName,
      role: l.volunteerPost,
      institution: normalizeInstitution(l.institution),
      couponCode: l.couponCode || null,
    })),
  };
}

// ---------------------------------------------------------------------------
// Main Comprehensive Analytics Query (MongoDB Aggregation Pipelines)
// ---------------------------------------------------------------------------
async function computeAnalytics(filters) {
  const baseMatch = buildBaseMatchStage(filters);
  const { currentStart, currentEnd, prevStart, prevEnd, period } = filters.dateRange;

  const inCurrentExpr =
    period === "allTime" ? true : buildPeriodCondExpr(currentStart, currentEnd);
  const inPrevExpr =
    prevStart && prevEnd ? buildPeriodCondExpr(prevStart, prevEnd) : false;

  // 1. Run Executive + Institution + Validation + Timestamp Metadata in ONE $facet aggregation
  const mainAgg = await Student.aggregate([
    { $match: baseMatch },
    {
      $addFields: {
        normInstitution: NORM_INSTITUTION_EXPR,
        isVinValid: IS_VIN_VALID_EXPR,
        isPvcValid: IS_PVC_VALID_EXPR,
        isStudent: IS_STUDENT_EXPR,
        isStaff: IS_STAFF_EXPR,
        isCampusCoord: IS_CAMPUS_COORD_EXPR,
        isAllCoord: IS_ALL_COORD_EXPR,
        isCampusCaptain: IS_CAMPUS_CAPTAIN_EXPR,
        isStaffCaptain: IS_STAFF_CAPTAIN_EXPR,
        inCurrentPeriod: inCurrentExpr,
        inPrevPeriod: inPrevExpr,
        hasTimestamp: {
          $and: [{ $ne: ["$createdAt", null] }, { $ifNull: ["$createdAt", false] }],
        },
        cleanCouponUsed: {
          $toUpper: { $trim: { input: { $ifNull: ["$usedCouponCode", ""] } } },
        },
      },
    },
    {
      $facet: {
        executive: [
          {
            $group: {
              _id: null,
              totalRegistered: { $sum: 1 },
              totalStudents: { $sum: { $cond: ["$isStudent", 1, 0] } },
              totalStaff: { $sum: { $cond: ["$isStaff", 1, 0] } },
              totalCampusCoordinators: { $sum: { $cond: ["$isCampusCoord", 1, 0] } },
              totalAllCoordinators: { $sum: { $cond: ["$isAllCoord", 1, 0] } },
              totalCampusCaptains: { $sum: { $cond: ["$isCampusCaptain", 1, 0] } },
              totalStaffCaptains: { $sum: { $cond: ["$isStaffCaptain", 1, 0] } },
              validatedVin: { $sum: { $cond: ["$isVinValid", 1, 0] } },
              validatedPvc: { $sum: { $cond: ["$isPvcValid", 1, 0] } },
              bothValidated: {
                $sum: { $cond: [{ $and: ["$isVinValid", "$isPvcValid"] }, 1, 0] },
              },
              vinOnly: {
                $sum: {
                  $cond: [{ $and: ["$isVinValid", { $not: ["$isPvcValid"] }] }, 1, 0],
                },
              },
              pvcOnly: {
                $sum: {
                  $cond: [{ $and: [{ $not: ["$isVinValid"] }, "$isPvcValid"] }, 1, 0],
                },
              },
              newInPeriod: { $sum: { $cond: ["$inCurrentPeriod", 1, 0] } },
              prevPeriodCount: { $sum: { $cond: ["$inPrevPeriod", 1, 0] } },
              recordsWithTimestamp: { $sum: { $cond: ["$hasTimestamp", 1, 0] } },
              recordsMissingTimestamp: { $sum: { $cond: ["$hasTimestamp", 0, 1] } },
              earliestTimestamp: { $min: "$createdAt" },
              latestTimestamp: { $max: "$createdAt" },
            },
          },
        ],
        roleBreakdown: [
          {
            $group: {
              _id: "$volunteerPost",
              total: { $sum: 1 },
              inPeriod: { $sum: { $cond: ["$inCurrentPeriod", 1, 0] } },
            },
          },
          { $sort: { total: -1 } },
        ],
        institutions: [
          {
            $group: {
              _id: "$normInstitution",
              totalMembers: { $sum: 1 },
              studentCount: { $sum: { $cond: ["$isStudent", 1, 0] } },
              staffCount: { $sum: { $cond: ["$isStaff", 1, 0] } },
              newInPeriod: { $sum: { $cond: ["$inCurrentPeriod", 1, 0] } },
              previousPeriodCount: { $sum: { $cond: ["$inPrevPeriod", 1, 0] } },
              assignedCampusCaptains: { $sum: { $cond: ["$isCampusCaptain", 1, 0] } },
              assignedStaffCaptains: { $sum: { $cond: ["$isStaffCaptain", 1, 0] } },
              coordinatorsCount: { $sum: { $cond: ["$isAllCoord", 1, 0] } },
              vinValidated: { $sum: { $cond: ["$isVinValid", 1, 0] } },
              pvcValidated: { $sum: { $cond: ["$isPvcValid", 1, 0] } },
              configuredTargets: {
                $sum: {
                  $cond: [
                    { $gt: [{ $ifNull: ["$registrationTarget", 0] }, 0] },
                    "$registrationTarget",
                    0,
                  ],
                },
              },
            },
          },
          { $sort: { totalMembers: -1, _id: 1 } },
        ],
        attributionBuckets: [
          {
            $group: {
              _id: {
                referredBy: "$referredBy",
                usedCouponCode: "$cleanCouponUsed",
              },
              totalAttributed: { $sum: 1 },
              periodAttributed: { $sum: { $cond: ["$inCurrentPeriod", 1, 0] } },
              prevPeriodAttributed: { $sum: { $cond: ["$inPrevPeriod", 1, 0] } },
              vinValidated: { $sum: { $cond: ["$isVinValid", 1, 0] } },
              pvcValidated: { $sum: { $cond: ["$isPvcValid", 1, 0] } },
              studentCount: { $sum: { $cond: ["$isStudent", 1, 0] } },
              staffCount: { $sum: { $cond: ["$isStaff", 1, 0] } },
            },
          },
        ],
      },
    },
  ]);

  const facetRes = mainAgg[0] || {};
  const rawExec = (facetRes.executive && facetRes.executive[0]) || {
    totalRegistered: 0,
    totalStudents: 0,
    totalStaff: 0,
    totalCampusCoordinators: 0,
    totalAllCoordinators: 0,
    totalCampusCaptains: 0,
    totalStaffCaptains: 0,
    validatedVin: 0,
    validatedPvc: 0,
    bothValidated: 0,
    vinOnly: 0,
    pvcOnly: 0,
    newInPeriod: 0,
    prevPeriodCount: 0,
    recordsWithTimestamp: 0,
    recordsMissingTimestamp: 0,
    earliestTimestamp: null,
    latestTimestamp: null,
  };

  const totalRegistered = rawExec.totalRegistered;
  const unvalidatedVin = Math.max(0, totalRegistered - rawExec.validatedVin);
  const unvalidatedPvc = Math.max(0, totalRegistered - rawExec.validatedPvc);
  const neitherValidated = Math.max(
    0,
    totalRegistered - (rawExec.bothValidated + rawExec.vinOnly + rawExec.pvcOnly)
  );
  const vinValidationPct = safePct(rawExec.validatedVin, totalRegistered);
  const pvcValidationPct = safePct(rawExec.validatedPvc, totalRegistered);

  const prevCountForExec = period === "allTime" ? null : rawExec.prevPeriodCount;
  const growthCountExec =
    prevCountForExec === null ? null : rawExec.newInPeriod - prevCountForExec;
  const growthPctExec = computeGrowthPct(rawExec.newInPeriod, prevCountForExec);

  const totalLeadershipAndOther = Math.max(
    0,
    totalRegistered - (rawExec.totalStudents + rawExec.totalStaff)
  );

  // 2. Leaders Lookup & Attribution Aggregation
  const leaderQuery = { volunteerPost: { $in: LEADER_ROLES } };
  if (filters.institution !== "ALL") {
    if (filters.institution === "LASU") {
      leaderQuery.institution = { $regex: /^\s*(LASU|UNIVERSITY)\s*$/i };
    } else if (filters.institution === "LASCON") {
      leaderQuery.institution = { $regex: /^\s*(LASCON|COLLEGE)\s*$/i };
    } else {
      leaderQuery.institution = {
        $regex: new RegExp(`^\\s*${escapeRegex(filters.institution)}\\s*$`, "i"),
      };
    }
  }
  if (filters.resolvedLeader) {
    leaderQuery._id = filters.resolvedLeader._id;
  }

  const leadersList = await Student.find(leaderQuery)
    .select("_id fullName volunteerPost institution couponCode createdAt target registrationTarget")
    .lean();

  const leaderMap = new Map();
  const leaderById = new Map();
  const leaderByCoupon = new Map();

  for (const l of leadersList) {
    const idStr = l._id.toString();
    const normInst = normalizeInstitution(l.institution);
    const code = l.couponCode ? l.couponCode.trim().toUpperCase() : null;
    const assignedTarget =
      typeof l.registrationTarget === "number" && l.registrationTarget > 0
        ? l.registrationTarget
        : typeof l.target === "number" && l.target > 0
        ? l.target
        : null;

    const entry = {
      _id: idStr,
      name: l.fullName,
      role: l.volunteerPost,
      institution: normInst,
      couponCode: code,
      assignedTarget,
      totalAttributed: 0,
      periodAttributed: 0,
      previousPeriodAttributed: 0,
      vinValidatedCount: 0,
      pvcValidatedCount: 0,
      studentCount: 0,
      staffCount: 0,
    };
    leaderMap.set(idStr, entry);
    leaderById.set(idStr, entry);
    if (code) leaderByCoupon.set(code, entry);
  }

  // Also load ALL leaders (even if institution filter is set) to resolve cross-institution referrals cleanly if needed
  const allLeadersForLookup =
    filters.institution === "ALL" && !filters.resolvedLeader
      ? leadersList
      : await Student.find({ volunteerPost: { $in: LEADER_ROLES } })
          .select("_id couponCode")
          .lean();

  const globalById = new Map();
  const globalByCoupon = new Map();
  for (const l of allLeadersForLookup) {
    const idStr = l._id.toString();
    globalById.set(idStr, idStr);
    if (l.couponCode) {
      globalByCoupon.set(l.couponCode.trim().toUpperCase(), idStr);
    }
  }

  let unattributedCount = 0;
  for (const bucket of facetRes.attributionBuckets || []) {
    const refId = bucket._id.referredBy ? bucket._id.referredBy.toString() : null;
    const code = bucket._id.usedCouponCode || "";
    let targetLeaderId = null;

    if (refId && globalById.has(refId)) {
      targetLeaderId = refId;
    } else if (code && globalByCoupon.has(code)) {
      targetLeaderId = globalByCoupon.get(code);
    }

    if (targetLeaderId && leaderMap.has(targetLeaderId)) {
      const cap = leaderMap.get(targetLeaderId);
      cap.totalAttributed += bucket.totalAttributed;
      cap.periodAttributed += bucket.periodAttributed;
      cap.previousPeriodAttributed += bucket.prevPeriodAttributed;
      cap.vinValidatedCount += bucket.vinValidated;
      cap.pvcValidatedCount += bucket.pvcValidated;
      cap.studentCount += bucket.studentCount;
      cap.staffCount += bucket.staffCount;
    } else if (!targetLeaderId) {
      unattributedCount += bucket.totalAttributed;
    }
  }

  // Count active captains per institution (based on attributed registrations in period & overall)
  const instActivePeriodCaptains = new Map();
  const instActiveOverallCaptains = new Map();
  for (const cap of leaderMap.values()) {
    if (cap.role === "Campus Captains") {
      if (cap.periodAttributed > 0) {
        instActivePeriodCaptains.set(
          cap.institution,
          (instActivePeriodCaptains.get(cap.institution) || 0) + 1
        );
      }
      if (cap.totalAttributed > 0) {
        instActiveOverallCaptains.set(
          cap.institution,
          (instActiveOverallCaptains.get(cap.institution) || 0) + 1
        );
      }
    }
  }

  // Build Captain Performance Rows
  let captainsTargetConfigured = false;
  const captainRows = [...leaderMap.values()].map((c) => {
    const prevAttr = period === "allTime" ? null : c.previousPeriodAttributed;
    const gCount = prevAttr === null ? null : c.periodAttributed - prevAttr;
    const gPct = computeGrowthPct(c.periodAttributed, prevAttr);
    const vinPct = safePct(c.vinValidatedCount, c.totalAttributed);
    const pvcPct = safePct(c.pvcValidatedCount, c.totalAttributed);
    if (c.assignedTarget !== null) captainsTargetConfigured = true;
    const targetAchievementPct =
      c.assignedTarget && c.assignedTarget > 0
        ? safePct(c.totalAttributed, c.assignedTarget)
        : null;

    return {
      ...c,
      previousPeriodAttributed: prevAttr,
      growthCount: gCount,
      growthPct: gPct,
      vinValidationPct: vinPct,
      pvcValidationPct: pvcPct,
      validationPct: vinPct, // Primary validation rate (VIN)
      targetAchievementPct,
      periodStatus:
        c.periodAttributed > 0
          ? "Active in Period"
          : "0 Attributed in Period (Assignment Date/Status Not Tracked)",
    };
  });

  // Sort & rank captains by totalAttributed desc, then periodAttributed desc
  captainRows.sort(
    (a, b) =>
      b.totalAttributed - a.totalAttributed ||
      b.periodAttributed - a.periodAttributed ||
      b.vinValidatedCount - a.vinValidatedCount ||
      a.name.localeCompare(b.name)
  );
  captainRows.forEach((c, idx) => {
    c.rank = idx + 1;
  });

  // Period ranking
  const byPeriodOrder = [...captainRows].sort(
    (a, b) =>
      b.periodAttributed - a.periodAttributed ||
      b.totalAttributed - a.totalAttributed ||
      a.name.localeCompare(b.name)
  );
  byPeriodOrder.forEach((c, idx) => {
    c.periodRank = idx + 1;
  });

  // 3. Build Institution Performance & Work-Rate Rows
  let institutionTargetsConfigured = false;
  const institutionRows = (facetRes.institutions || []).map((row) => {
    const inst = row._id;
    const prevCount = period === "allTime" ? null : row.previousPeriodCount;
    const gCount = prevCount === null ? null : row.newInPeriod - prevCount;
    const gPct = computeGrowthPct(row.newInPeriod, prevCount);
    const activeCaptainsInPeriod = instActivePeriodCaptains.get(inst) || 0;
    const activeCaptainsOverall = instActiveOverallCaptains.get(inst) || 0;

    // Note: registrationsPerActiveCaptain uses captains with attributed output in the period
    // (or overall if allTime / fallback clearly labeled)
    const regsPerActiveCaptainPeriod =
      activeCaptainsInPeriod > 0
        ? roundTo(row.newInPeriod / activeCaptainsInPeriod, 2)
        : null;
    const totalRegsPerActiveCaptain =
      activeCaptainsOverall > 0
        ? roundTo(row.totalMembers / activeCaptainsOverall, 2)
        : null;

    const regTarget = row.configuredTargets > 0 ? row.configuredTargets : null;
    if (regTarget !== null) institutionTargetsConfigured = true;
    const targetAchievementPct =
      regTarget !== null ? safePct(row.totalMembers, regTarget) : null;

    return {
      institution: inst,
      totalMembers: row.totalMembers,
      contributionPct: safePct(row.totalMembers, totalRegistered),
      studentCount: row.studentCount,
      staffCount: row.staffCount,
      newInPeriod: row.newInPeriod,
      previousPeriodCount: prevCount,
      growthCount: gCount,
      growthPct: gPct,
      assignedCampusCaptains: row.assignedCampusCaptains,
      activeCampusCaptains: activeCaptainsInPeriod,
      activeCampusCaptainsOverall: activeCaptainsOverall,
      staffCaptains: row.assignedStaffCaptains,
      coordinators: row.coordinatorsCount,
      registrationsPerActiveCaptain: regsPerActiveCaptainPeriod,
      totalRegistrationsPerActiveCaptain: totalRegsPerActiveCaptain,
      vinValidated: row.vinValidated,
      vinNotValidated: Math.max(0, row.totalMembers - row.vinValidated),
      vinValidationPct: safePct(row.vinValidated, row.totalMembers),
      pvcValidated: row.pvcValidated,
      pvcNotValidated: Math.max(0, row.totalMembers - row.pvcValidated),
      pvcValidationPct: safePct(row.pvcValidated, row.totalMembers),
      registrationTarget: regTarget,
      targetAchievementPct,
    };
  });

  // Assign rankings on institutionRows
  [...institutionRows]
    .sort((a, b) => b.totalMembers - a.totalMembers)
    .forEach((r, i) => {
      r.rankByTotal = i + 1;
    });
  [...institutionRows]
    .sort((a, b) => b.newInPeriod - a.newInPeriod || b.totalMembers - a.totalMembers)
    .forEach((r, i) => {
      r.rankByPeriodNew = i + 1;
    });
  [...institutionRows]
    .sort((a, b) => {
      if (period === "allTime") return b.totalMembers - a.totalMembers;
      const ga = a.growthCount ?? -Infinity;
      const gb = b.growthCount ?? -Infinity;
      if (gb !== ga) return gb - ga;
      return (b.growthPct ?? -Infinity) - (a.growthPct ?? -Infinity);
    })
    .forEach((r, i) => {
      r.rankByGrowth = period === "allTime" ? null : i + 1;
    });
  if (institutionTargetsConfigured) {
    [...institutionRows]
      .sort((a, b) => (b.targetAchievementPct ?? -1) - (a.targetAchievementPct ?? -1))
      .forEach((r, i) => {
        r.rankByTargetAchievement = r.targetAchievementPct !== null ? i + 1 : null;
      });
  } else {
    institutionRows.forEach((r) => {
      r.rankByTargetAchievement = null;
    });
  }

  // 4. Registration Trends (Daily, Weekly, Monthly + Baseline for Cumulative)
  const trends = await computeTrends(
    baseMatch,
    filters.dateRange,
    rawExec.earliestTimestamp,
    rawExec.latestTimestamp,
    institutionRows,
    captainRows
  );

  // 5. Insights & Highlights (Strictly Data-Backed)
  const highestTotalCaptains = captainRows.filter((c) => c.totalAttributed > 0).slice(0, 5);
  const highestRecentCaptains = [...captainRows]
    .filter((c) => c.periodAttributed > 0)
    .sort((a, b) => b.periodAttributed - a.periodAttributed || b.totalAttributed - a.totalAttributed)
    .slice(0, 5);
  const zeroPeriodCaptains = captainRows.filter((c) => c.periodAttributed === 0);

  const lowActivityInstitutions = [...institutionRows]
    .sort((a, b) => a.newInPeriod - b.newInPeriod || a.totalMembers - b.totalMembers)
    .slice(0, Math.min(4, institutionRows.length));
  const improvingInstitutions =
    period === "allTime"
      ? []
      : institutionRows
          .filter((i) => (i.growthCount || 0) > 0)
          .sort((a, b) => b.growthCount - a.growthCount);

  // 6. Statistical Summary (Generated strictly from computed numbers)
  const topInst = institutionRows[0] || null;
  const topPeriodInst =
    [...institutionRows].sort((a, b) => b.newInPeriod - a.newInPeriod)[0] || null;
  const topCaptain = highestTotalCaptains[0] || null;
  const topRecentCaptain = highestRecentCaptains[0] || null;

  const summaryBullets = [];
  summaryBullets.push(
    `Total database scope comprises ${totalRegistered.toLocaleString()} registered records across ${institutionRows.length} institution(s): ${rawExec.totalStudents.toLocaleString()} student/member registrations, ${rawExec.totalStaff.toLocaleString()} staff registrations, ${rawExec.totalCampusCoordinators.toLocaleString()} campus coordinators, ${rawExec.totalCampusCaptains.toLocaleString()} campus captains, and ${rawExec.totalStaffCaptains.toLocaleString()} staff captains.`
  );
  if (period === "allTime") {
    summaryBullets.push(
      `All-time registration timestamps span from ${formatDisplayDateLagos(rawExec.earliestTimestamp)} to ${formatDisplayDateLagos(rawExec.latestTimestamp)}.`
    );
  } else {
    const growthTxt =
      growthPctExec !== null
        ? `${growthCountExec >= 0 ? "+" : ""}${growthCountExec.toLocaleString()} (${growthPctExec >= 0 ? "+" : ""}${growthPctExec}%) vs. ${prevCountForExec.toLocaleString()} in ${filters.dateRange.comparisonLabel}`
        : prevCountForExec === 0 && rawExec.newInPeriod > 0
        ? `+${rawExec.newInPeriod.toLocaleString()} new registrations (up from 0 in ${filters.dateRange.comparisonLabel})`
        : `no change from 0 in ${filters.dateRange.comparisonLabel}`;
    summaryBullets.push(
      `During ${filters.dateRange.periodTitle}, ${rawExec.newInPeriod.toLocaleString()} new registrations were recorded — ${growthTxt}.`
    );
  }
  summaryBullets.push(
    `VIN format validation stands at ${vinValidationPct}% (${rawExec.validatedVin.toLocaleString()} validated, ${unvalidatedVin.toLocaleString()} unvalidated), while PVC confirmation (hasPvc = true) stands at ${pvcValidationPct}% (${rawExec.validatedPvc.toLocaleString()} validated, ${unvalidatedPvc.toLocaleString()} unvalidated).`
  );
  if (topInst) {
    summaryBullets.push(
      `By cumulative volume, ${topInst.institution} leads with ${topInst.totalMembers.toLocaleString()} members (${topInst.contributionPct}% of total).` +
        (topPeriodInst && period !== "allTime"
          ? ` In the selected period, ${topPeriodInst.institution} recorded the highest intake (${topPeriodInst.newInPeriod.toLocaleString()} new registrations).`
          : "")
    );
  }
  if (topCaptain) {
    summaryBullets.push(
      `Highest cumulative attribution belongs to ${topCaptain.name} (${topCaptain.role}, ${topCaptain.institution}) with ${topCaptain.totalAttributed.toLocaleString()} attributed registrations.` +
        (topRecentCaptain && period !== "allTime"
          ? ` Highest activity in the selected period is ${topRecentCaptain.name} with ${topRecentCaptain.periodAttributed.toLocaleString()} registrations.`
          : "")
    );
  }
  if (!institutionTargetsConfigured && !captainsTargetConfigured) {
    summaryBullets.push(
      `Target achievement metrics are currently unavailable because no registration targets are configured in the database; institution and captain rankings are based strictly on verified registration and validation output.`
    );
  }
  if (rawExec.recordsMissingTimestamp > 0) {
    summaryBullets.push(
      `Data limitation notice: ${rawExec.recordsMissingTimestamp.toLocaleString()} record(s) lack a createdAt timestamp and are excluded from time-bounded trend series while remaining included in cumulative totals.`
    );
  }

  return {
    meta: {
      generatedAt: new Date().toISOString(),
      generatedAtDisplay: formatDisplayDateTimeLagos(new Date()),
      filters: {
        period: filters.period,
        periodTitle: filters.dateRange.periodTitle,
        comparisonLabel: filters.dateRange.comparisonLabel,
        timezone: filters.dateRange.timezone,
        institution: filters.institution,
        membershipType: filters.membershipType,
        leaderId: filters.leaderId,
        leaderName: filters.resolvedLeader ? filters.resolvedLeader.fullName : "ALL",
        reportType: filters.reportType,
        startDate: filters.dateRange.currentStart
          ? formatDateLagos(filters.dateRange.currentStart)
          : null,
        endDate: filters.dateRange.currentEnd
          ? formatDateLagos(filters.dateRange.currentEnd)
          : null,
      },
      dataQuality: {
        totalRecordsInScope: totalRegistered,
        recordsWithTimestamp: rawExec.recordsWithTimestamp,
        recordsMissingTimestamp: rawExec.recordsMissingTimestamp,
        earliestTimestamp: rawExec.earliestTimestamp,
        latestTimestamp: rawExec.latestTimestamp,
        institutionTargetsConfigured,
        captainsTargetConfigured,
        unattributedRecordsCount: unattributedCount,
      },
    },
    executive: {
      totalRegistered,
      totalStudents: rawExec.totalStudents,
      totalStaff: rawExec.totalStaff,
      totalCampusCoordinators: rawExec.totalCampusCoordinators,
      totalAllCoordinators: rawExec.totalAllCoordinators,
      totalCampusCaptains: rawExec.totalCampusCaptains,
      totalStaffCaptains: rawExec.totalStaffCaptains,
      totalLeadershipAndOther,
      validatedVin: rawExec.validatedVin,
      unvalidatedVin,
      validatedPvc: rawExec.validatedPvc,
      unvalidatedPvc,
      vinValidationPct,
      pvcValidationPct,
      newInPeriod: rawExec.newInPeriod,
      previousPeriodRegistrations: prevCountForExec,
      registrationGrowthCount: growthCountExec,
      registrationGrowthPct: growthPctExec,
      roleBreakdown: (facetRes.roleBreakdown || []).map((r) => ({
        role: r._id || "Unspecified",
        total: r.total,
        inPeriod: r.inPeriod,
      })),
      statisticalSummary: summaryBullets,
    },
    institutions: institutionRows,
    workRate: {
      targetsConfigured: institutionTargetsConfigured,
      captainsTargetsConfigured: captainsTargetConfigured,
      note: institutionTargetsConfigured
        ? "Target achievement is calculated as (Total Registrations / Registration Target) x 100."
        : "Registration targets are not configured in the database; target achievement is marked Unavailable. Work-rate is evaluated via Registrations per Active Captain (output-based), Period Output, and Period Growth.",
      lowActivityInstitutions,
      improvingInstitutions,
    },
    captains: captainRows,
    captainInsights: {
      totalLeaders: captainRows.length,
      leadersWithPeriodOutput: captainRows.filter((c) => c.periodAttributed > 0).length,
      leadersWithZeroPeriodOutput: zeroPeriodCaptains.length,
      highestTotalOutput: highestTotalCaptains,
      highestRecentActivity: highestRecentCaptains,
      zeroInPeriod: zeroPeriodCaptains,
      zeroPeriodNote:
        "Leaders with 0 attributed registrations in the selected period are NOT classified as inactive because the database does not record assignment dates or an explicit active/inactive status flag.",
    },
    trends,
    validation: {
      overall: {
        totalMembers: totalRegistered,
        vinValidated: rawExec.validatedVin,
        vinNotValidated: unvalidatedVin,
        vinValidationPct,
        pvcValidated: rawExec.validatedPvc,
        pvcNotValidated: unvalidatedPvc,
        pvcValidationPct,
        bothValidated: rawExec.bothValidated,
        vinOnly: rawExec.vinOnly,
        pvcOnly: rawExec.pvcOnly,
        neitherValidated,
      },
      byInstitution: institutionRows.map((i) => ({
        institution: i.institution,
        totalMembers: i.totalMembers,
        vinValidated: i.vinValidated,
        vinNotValidated: i.vinNotValidated,
        vinValidationPct: i.vinValidationPct,
        pvcValidated: i.pvcValidated,
        pvcNotValidated: i.pvcNotValidated,
        pvcValidationPct: i.pvcValidationPct,
      })),
      byCaptain: captainRows.map((c) => ({
        name: c.name,
        role: c.role,
        institution: c.institution,
        couponCode: c.couponCode,
        totalAttributed: c.totalAttributed,
        vinValidatedCount: c.vinValidatedCount,
        vinValidationPct: c.vinValidationPct,
        pvcValidatedCount: c.pvcValidatedCount,
        pvcValidationPct: c.pvcValidationPct,
      })),
    },
  };
}

// ---------------------------------------------------------------------------
// Trends Pipeline (Daily, Weekly, Monthly, Cumulative)
// ---------------------------------------------------------------------------
async function computeTrends(
  baseMatch,
  dateRange,
  earliestTimestamp,
  latestTimestamp,
  institutionRows,
  captainRows
) {
  const { currentStart, currentEnd, prevStart, prevEnd, period } = dateRange;

  // Determine effective trend window
  const effectiveStart =
    period === "allTime"
      ? earliestTimestamp || new Date()
      : currentStart;
  const effectiveEnd = currentEnd || latestTimestamp || new Date();

  const trendMatch = {
    ...baseMatch,
    createdAt: { $ne: null },
  };
  if (period !== "allTime" && currentStart && currentEnd) {
    trendMatch.createdAt = { $gte: currentStart, $lte: currentEnd };
  }

  // Baseline count registered strictly BEFORE effectiveStart (so cumulative curve starts accurately)
  let baselineBeforeStart = 0;
  if (period !== "allTime" && currentStart) {
    baselineBeforeStart = await Student.countDocuments({
      ...baseMatch,
      createdAt: { $ne: null, $lt: currentStart },
    });
  }

  const trendAgg = await Student.aggregate([
    { $match: trendMatch },
    {
      $addFields: {
        isStudent: IS_STUDENT_EXPR,
        isStaff: IS_STAFF_EXPR,
        dayKey: {
          $dateToString: {
            format: "%Y-%m-%d",
            date: "$createdAt",
            timezone: "Africa/Lagos",
          },
        },
        weekKey: {
          $dateToString: {
            format: "%G-W%V",
            date: "$createdAt",
            timezone: "Africa/Lagos",
          },
        },
        monthKey: {
          $dateToString: {
            format: "%Y-%m",
            date: "$createdAt",
            timezone: "Africa/Lagos",
          },
        },
      },
    },
    {
      $facet: {
        daily: [
          {
            $group: {
              _id: "$dayKey",
              count: { $sum: 1 },
              studentCount: { $sum: { $cond: ["$isStudent", 1, 0] } },
              staffCount: { $sum: { $cond: ["$isStaff", 1, 0] } },
            },
          },
          { $sort: { _id: 1 } },
        ],
        weekly: [
          {
            $group: {
              _id: "$weekKey",
              count: { $sum: 1 },
              studentCount: { $sum: { $cond: ["$isStudent", 1, 0] } },
              staffCount: { $sum: { $cond: ["$isStaff", 1, 0] } },
              minDate: { $min: "$createdAt" },
            },
          },
          { $sort: { _id: 1 } },
        ],
        monthly: [
          {
            $group: {
              _id: "$monthKey",
              count: { $sum: 1 },
              studentCount: { $sum: { $cond: ["$isStudent", 1, 0] } },
              staffCount: { $sum: { $cond: ["$isStaff", 1, 0] } },
            },
          },
          { $sort: { _id: 1 } },
        ],
      },
    },
  ]);

  const raw = trendAgg[0] || { daily: [], weekly: [], monthly: [] };

  // Zero-fill daily sequence across bounded range (or between earliest and latest if allTime, capped safely at 730 days)
  const dailyMap = new Map(raw.daily.map((d) => [d._id, d]));
  const daily = [];
  if (effectiveStart && effectiveEnd) {
    let cursor = getLagosYMD(effectiveStart);
    const endYmd = getLagosYMD(effectiveEnd);
    let runningCum = baselineBeforeStart;
    let safety = 0;
    while (safety < 750) {
      safety++;
      const key = `${cursor.year}-${String(cursor.month + 1).padStart(2, "0")}-${String(
        cursor.day
      ).padStart(2, "0")}`;
      const hit = dailyMap.get(key);
      const count = hit ? hit.count : 0;
      const studentCount = hit ? hit.studentCount : 0;
      const staffCount = hit ? hit.staffCount : 0;
      runningCum += count;
      daily.push({
        date: key,
        count,
        studentCount,
        staffCount,
        cumulativeTotal: runningCum,
      });
      if (
        cursor.year === endYmd.year &&
        cursor.month === endYmd.month &&
        cursor.day === endYmd.day
      ) {
        break;
      }
      cursor = addLagosDays(cursor, 1);
    }
  }

  let weekCum = baselineBeforeStart;
  const weekly = (raw.weekly || []).map((w) => {
    weekCum += w.count;
    return {
      week: w._id,
      count: w.count,
      studentCount: w.studentCount,
      staffCount: w.staffCount,
      cumulativeTotal: weekCum,
    };
  });

  let monthCum = baselineBeforeStart;
  const monthly = (raw.monthly || []).map((m) => {
    monthCum += m.count;
    return {
      month: m._id,
      count: m.count,
      studentCount: m.studentCount,
      staffCount: m.staffCount,
      cumulativeTotal: monthCum,
    };
  });

  const periodTotal = daily.reduce((acc, d) => acc + d.count, 0);
  const activeDaysCount = daily.filter((d) => d.count > 0).length;
  const avgDaily = daily.length > 0 ? roundTo(periodTotal / daily.length, 2) : 0;
  const peakDay =
    daily.length > 0
      ? daily.reduce((best, cur) => (cur.count > best.count ? cur : best), daily[0])
      : null;

  return {
    baselineBeforeStart,
    periodTotal,
    daysInRange: daily.length,
    activeDaysCount,
    avgDailyRegistrations: avgDaily,
    peakDay: peakDay && peakDay.count > 0 ? peakDay : null,
    daily,
    weekly,
    monthly,
    byInstitution: institutionRows.map((i) => ({
      institution: i.institution,
      totalMembers: i.totalMembers,
      newInPeriod: i.newInPeriod,
      previousPeriodCount: i.previousPeriodCount,
      growthCount: i.growthCount,
      growthPct: i.growthPct,
    })),
    byCaptain: [...captainRows]
      .sort((a, b) => b.periodAttributed - a.periodAttributed || b.totalAttributed - a.totalAttributed)
      .slice(0, 25)
      .map((c) => ({
        name: c.name,
        role: c.role,
        institution: c.institution,
        couponCode: c.couponCode,
        totalAttributed: c.totalAttributed,
        periodAttributed: c.periodAttributed,
        previousPeriodAttributed: c.previousPeriodAttributed,
        growthCount: c.growthCount,
        growthPct: c.growthPct,
      })),
  };
}

// ---------------------------------------------------------------------------
// Export Stream/Query for Registration Data Sheet (Never Silent Truncation)
// ---------------------------------------------------------------------------
async function getRegistrationRecordsForExport(filters) {
  const baseMatch = buildBaseMatchStage(filters);
  const { currentStart, currentEnd, period } = filters.dateRange;

  const query = { ...baseMatch };
  if (period !== "allTime" && currentStart && currentEnd) {
    query.createdAt = { $gte: currentStart, $lte: currentEnd };
  }

  // Load leader lookup map so every record shows its resolved attributed leader name
  const leaders = await Student.find({ volunteerPost: { $in: LEADER_ROLES } })
    .select("_id fullName couponCode")
    .lean();
  const byId = new Map();
  const byCoupon = new Map();
  for (const l of leaders) {
    byId.set(l._id.toString(), l.fullName);
    if (l.couponCode) byCoupon.set(l.couponCode.trim().toUpperCase(), l.fullName);
  }

  const cursor = Student.find(query)
    .select(
      "fullName volunteerPost institution course phone email gender lgaOfRegistration stateOfRegistration stateResidence couponCode usedCouponCode referredBy hasPvc vin createdAt"
    )
    .sort({ createdAt: -1 })
    .lean()
    .cursor({ batchSize: 500 });

  const rows = [];
  for await (const doc of cursor) {
    const cleanVin = doc.vin ? String(doc.vin).trim().toUpperCase() : "";
    const isVinValid = Boolean(cleanVin && VIN_REGEX.test(cleanVin));
    const isPvcValid = doc.hasPvc === true;
    const normInst = normalizeInstitution(doc.institution);
    const refId = doc.referredBy ? doc.referredBy.toString() : null;
    const usedCode = doc.usedCouponCode ? doc.usedCouponCode.trim().toUpperCase() : "";
    const attributedLeader =
      (refId && byId.get(refId)) || (usedCode && byCoupon.get(usedCode)) || "";

    let category = "Leadership / Other";
    if (STUDENT_ROLES.includes(doc.volunteerPost)) category = "Student";
    else if (STAFF_ROLES.includes(doc.volunteerPost)) category = "Staff";

    rows.push({
      fullName: doc.fullName || "",
      volunteerPost: doc.volunteerPost || "",
      category,
      institution: normInst,
      course: doc.course || "",
      phone: doc.phone || "",
      email: doc.email || "",
      gender: doc.gender || "",
      lgaOfRegistration: doc.lgaOfRegistration || "",
      stateOfRegistration: doc.stateOfRegistration || "",
      couponCode: doc.couponCode || "",
      usedCouponCode: usedCode,
      attributedLeader,
      hasPvc: isPvcValid ? "Yes" : "No",
      vinValidated: isVinValid ? "Valid" : "Not Validated",
      vin: cleanVin,
      createdAt: doc.createdAt ? new Date(doc.createdAt) : null,
      createdAtDisplay: doc.createdAt ? formatDateLagos(new Date(doc.createdAt)) : "Missing",
    });
  }

  return rows;
}

// ---------------------------------------------------------------------------
// Privacy & Institutional Portal Helpers
// ---------------------------------------------------------------------------
function maskVin(vin) {
  if (!vin || typeof vin !== "string") return "—";
  const clean = vin.trim().toUpperCase();
  if (!clean) return "—";
  if (clean.length < 8) return "****";
  const first4 = clean.slice(0, 4);
  const last4 = clean.slice(-4);
  const maskLen = Math.max(clean.length - 8, 4);
  return `${first4}${"•".repeat(maskLen)}${last4}`;
}

function buildInstitutionMongoMatch(institutionCode) {
  const code = normalizeInstitution(institutionCode);
  if (code === "LASU") {
    return { institution: { $regex: /^\s*(LASU|UNIVERSITY)\s*$/i } };
  }
  if (code === "LASCON") {
    return { institution: { $regex: /^\s*(LASCON|COLLEGE)\s*$/i } };
  }
  return {
    institution: {
      $regex: new RegExp(`^\\s*${escapeRegex(code)}\\s*$`, "i"),
    },
  };
}

function assignCaptainMultiRankings(list) {
  const rankBy = (arr, cmp, field) => {
    [...arr].sort(cmp).forEach((item, idx) => {
      item[field] = idx + 1;
    });
  };
  rankBy(
    list,
    (a, b) => b.totalAttributed - a.totalAttributed || b.periodAttributed - a.periodAttributed || a.name.localeCompare(b.name),
    "rankByTotal"
  );
  rankBy(
    list,
    (a, b) => b.periodAttributed - a.periodAttributed || b.totalAttributed - a.totalAttributed || a.name.localeCompare(b.name),
    "rankByPeriod"
  );
  rankBy(
    list,
    (a, b) => b.pvcValidationPct - a.pvcValidationPct || b.pvcValidatedCount - a.pvcValidatedCount || a.name.localeCompare(b.name),
    "rankByPvcRate"
  );
  rankBy(
    list,
    (a, b) => b.vinValidationPct - a.vinValidationPct || b.vinValidatedCount - a.vinValidatedCount || a.name.localeCompare(b.name),
    "rankByVinRate"
  );
  rankBy(
    list,
    (a, b) => (b.growthCount ?? -Infinity) - (a.growthCount ?? -Infinity) || b.totalAttributed - a.totalAttributed,
    "rankByGrowth"
  );
}

/**
 * Full Institutional Dashboard Analytics scoped strictly to `institutionCode`.
 * Reuses `computeAnalytics` so all counts/definitions match Super Admin 100%.
 */
async function computeInstitutionalPortalAnalytics(institutionCode, rawQuery = {}) {
  const normCode = normalizeInstitution(institutionCode);
  const filters = await parseAndValidateFilters(
    {
      ...rawQuery,
      institution: normCode,
    },
    { authorizedInstitution: normCode }
  );

  const base = await computeAnalytics(filters);

  // Enrich captain entries with contact phone & separate Campus vs Staff Captains
  const captainDocs = await Student.find({
    ...buildInstitutionMongoMatch(normCode),
    volunteerPost: { $in: LEADER_ROLES },
  })
    .select("_id phone email createdAt")
    .lean();
  const contactMap = new Map(captainDocs.map((d) => [d._id.toString(), d]));

  const enrichedLeaders = base.captains.map((c) => {
    const contact = contactMap.get(c._id) || {};
    return {
      ...c,
      phone: contact.phone || "—",
      email: contact.email || "—",
      pvcNotValidatedCount: Math.max(0, c.totalAttributed - c.pvcValidatedCount),
      vinNotValidatedCount: Math.max(0, c.totalAttributed - c.vinValidatedCount),
    };
  });

  const campusCaptains = enrichedLeaders.filter((c) => c.role === "Campus Captains");
  const staffCaptains = enrichedLeaders.filter((c) => c.role === "Staff Captains");
  const coordinators = enrichedLeaders.filter((c) => COORDINATOR_ROLES.includes(c.role));

  assignCaptainMultiRankings(campusCaptains);
  assignCaptainMultiRankings(staffCaptains);

  const allCaptains = [...campusCaptains, ...staffCaptains];
  const activeCaptainsInPeriod = allCaptains.filter((c) => c.periodAttributed > 0).length;

  const highestCampusCaptain =
    campusCaptains.find((c) => c.totalAttributed > 0) || null;
  const highestStaffCaptain =
    staffCaptains.find((c) => c.totalAttributed > 0) || null;
  const highestRecentActivity = [...allCaptains]
    .filter((c) => c.periodAttributed > 0)
    .sort((a, b) => b.periodAttributed - a.periodAttributed || b.totalAttributed - a.totalAttributed)
    .slice(0, 5);
  const zeroInPeriod = allCaptains.filter((c) => c.periodAttributed === 0);
  const lowPvcCaptains = allCaptains
    .filter((c) => c.totalAttributed > 0 && c.pvcValidationPct < 70)
    .sort((a, b) => a.pvcValidationPct - b.pvcValidationPct);
  const lowVinCaptains = allCaptains
    .filter((c) => c.totalAttributed > 0 && c.vinValidationPct < 70)
    .sort((a, b) => a.vinValidationPct - b.vinValidationPct);

  return {
    meta: base.meta,
    executive: {
      ...base.executive,
      activeCaptainsInPeriod,
      totalAssignedCaptains: allCaptains.length,
    },
    campusCaptains,
    staffCaptains,
    coordinators,
    insights: {
      highestCampusCaptain,
      highestStaffCaptain,
      highestRecentActivity,
      zeroInPeriod,
      lowPvcCaptains,
      lowVinCaptains,
      zeroPeriodNote:
        "Captains with 0 attributed registrations during the selected period are flagged from registration timestamps; assignment date is not tracked separately.",
    },
    trends: base.trends,
    validation: base.validation,
  };
}

/**
 * Detailed Captain Profile Analytics + Paginated Attributed Members (Masked VIN).
 * Enforces strict institution boundary (`403` if captain belongs to another institution).
 */
async function computeCaptainDetailAnalytics(institutionCode, captainId, rawQuery = {}) {
  if (!mongoose.Types.ObjectId.isValid(captainId)) {
    throw new FilterValidationError("Invalid captain ID format.", 400);
  }

  const captain = await Student.findById(captainId)
    .select("_id fullName volunteerPost institution couponCode phone email createdAt")
    .lean();

  if (!captain) {
    throw new FilterValidationError("Captain not found.", 404);
  }
  if (!CAPTAIN_ROLES.includes(captain.volunteerPost)) {
    throw new FilterValidationError("Requested account is not a Campus Captain or Staff Captain.", 404);
  }

  const normInst = normalizeInstitution(institutionCode);
  if (normalizeInstitution(captain.institution) !== normInst) {
    throw new FilterValidationError(
      "Access denied. This captain does not belong to your assigned institution.",
      403
    );
  }

  const filters = await parseAndValidateFilters(
    {
      ...rawQuery,
      institution: normInst,
      leaderId: captain._id.toString(),
    },
    { authorizedInstitution: normInst }
  );

  const analytics = await computeAnalytics(filters);
  const capSummary = analytics.captains.find((c) => c._id === captain._id.toString()) || {
    totalAttributed: 0,
    periodAttributed: 0,
    previousPeriodAttributed: null,
    growthCount: null,
    growthPct: null,
    vinValidatedCount: 0,
    pvcValidatedCount: 0,
    vinValidationPct: 0,
    pvcValidationPct: 0,
  };

  // Paginated attributed members for this captain within institution scope
  const page = Math.max(1, parseInt(rawQuery.page, 10) || 1);
  const limit = Math.min(100, Math.max(1, parseInt(rawQuery.limit, 10) || 20));
  const skip = (page - 1) * limit;

  const orConds = [{ referredBy: captain._id }];
  if (captain.couponCode && captain.couponCode.trim()) {
    const code = captain.couponCode.trim().toUpperCase();
    orConds.push({ usedCouponCode: { $regex: new RegExp(`^\\s*${escapeRegex(code)}\\s*$`, "i") } });
  }

  const memberQuery = {
    ...buildInstitutionMongoMatch(normInst),
    $or: orConds,
  };
  if (filters.dateRange.period !== "allTime" && filters.dateRange.currentStart && filters.dateRange.currentEnd) {
    memberQuery.createdAt = {
      $gte: filters.dateRange.currentStart,
      $lte: filters.dateRange.currentEnd,
    };
  }

  const [totalMembers, docs] = await Promise.all([
    Student.countDocuments(memberQuery),
    Student.find(memberQuery)
      .select("fullName volunteerPost gender phone email hasPvc vin createdAt lgaOfRegistration")
      .sort({ createdAt: -1 })
      .skip(skip)
      .limit(limit)
      .lean(),
  ]);

  const members = docs.map((d) => {
    const cleanVin = d.vin ? String(d.vin).trim().toUpperCase() : "";
    const vinValidated = Boolean(cleanVin && VIN_REGEX.test(cleanVin));
    return {
      _id: d._id.toString(),
      fullName: d.fullName,
      volunteerPost: d.volunteerPost,
      category: STUDENT_ROLES.includes(d.volunteerPost)
        ? "Student"
        : STAFF_ROLES.includes(d.volunteerPost)
        ? "Staff"
        : d.volunteerPost,
      gender: d.gender || "—",
      phone: d.phone || "—",
      email: d.email || "—",
      lgaOfRegistration: d.lgaOfRegistration || "—",
      pvcValidated: d.hasPvc === true,
      vinValidated,
      maskedVin: maskVin(cleanVin),
      createdAt: d.createdAt,
      createdAtDisplay: d.createdAt ? formatDisplayDateLagos(new Date(d.createdAt)) : "Missing",
    };
  });

  return {
    meta: analytics.meta,
    captain: {
      _id: captain._id.toString(),
      fullName: captain.fullName,
      role: captain.volunteerPost,
      institution: normInst,
      couponCode: captain.couponCode || null,
      phone: captain.phone || "—",
      email: captain.email || "—",
      joinedAt: captain.createdAt || null,
      totalAttributed: capSummary.totalAttributed,
      periodAttributed: capSummary.periodAttributed,
      previousPeriodAttributed: capSummary.previousPeriodAttributed,
      growthCount: capSummary.growthCount,
      growthPct: capSummary.growthPct,
      pvcValidated: capSummary.pvcValidatedCount,
      pvcNotValidated: Math.max(0, capSummary.totalAttributed - capSummary.pvcValidatedCount),
      pvcValidationPct: capSummary.pvcValidationPct,
      vinValidated: capSummary.vinValidatedCount,
      vinNotValidated: Math.max(0, capSummary.totalAttributed - capSummary.vinValidatedCount),
      vinValidationPct: capSummary.vinValidationPct,
    },
    trends: {
      daily: analytics.trends.daily,
      weekly: analytics.trends.weekly,
      monthly: analytics.trends.monthly,
    },
    members: {
      page,
      limit,
      total: totalMembers,
      totalPages: Math.max(1, Math.ceil(totalMembers / limit)),
      items: members,
    },
  };
}

/**
 * Paginated, filtered, privacy-safe member records strictly for `institutionCode`.
 * Never returns raw complete VINs.
 */
async function getInstitutionalMembersPaginated(institutionCode, rawQuery = {}) {
  const normInst = normalizeInstitution(institutionCode);
  const filters = await parseAndValidateFilters(
    {
      period: rawQuery.period || "allTime",
      startDate: rawQuery.startDate,
      endDate: rawQuery.endDate,
      institution: normInst,
      membershipType: rawQuery.category === "student" || rawQuery.category === "staff" ? rawQuery.category : "combined",
    },
    { authorizedInstitution: normInst }
  );

  const andConds = [buildInstitutionMongoMatch(normInst)];

  if (rawQuery.category === "student") {
    andConds.push({ volunteerPost: { $in: STUDENT_ROLES } });
  } else if (rawQuery.category === "staff") {
    andConds.push({ volunteerPost: { $in: STAFF_ROLES } });
  }

  // Filter by Campus Captain or Staff Captain (must belong to same institution!)
  const captainFilterId = rawQuery.campusCaptainId || rawQuery.staffCaptainId || rawQuery.captainId;
  if (captainFilterId && captainFilterId !== "ALL") {
    if (!mongoose.Types.ObjectId.isValid(captainFilterId)) {
      throw new FilterValidationError("Invalid captain filter ID.", 400);
    }
    const cap = await Student.findById(captainFilterId).select("_id institution couponCode").lean();
    if (!cap) {
      throw new FilterValidationError("Selected captain not found.", 404);
    }
    if (normalizeInstitution(cap.institution) !== normInst) {
      throw new FilterValidationError(
        "Access denied. Cannot filter by a captain from another institution.",
        403
      );
    }
    const capOr = [{ referredBy: cap._id }];
    if (cap.couponCode && cap.couponCode.trim()) {
      capOr.push({
        usedCouponCode: { $regex: new RegExp(`^\\s*${escapeRegex(cap.couponCode.trim())}\\s*$`, "i") },
      });
    }
    andConds.push({ $or: capOr });
  }

  if (rawQuery.pvcStatus === "validated") {
    andConds.push({ hasPvc: true });
  } else if (rawQuery.pvcStatus === "unvalidated") {
    andConds.push({ hasPvc: { $ne: true } });
  }

  if (rawQuery.vinStatus === "validated") {
    andConds.push({ vin: { $regex: /^[A-Z0-9]{17,20}$/i } });
  } else if (rawQuery.vinStatus === "unvalidated") {
    andConds.push({
      $or: [
        { vin: { $exists: false } },
        { vin: null },
        { vin: "" },
        { vin: { $not: /^[A-Z0-9]{17,20}$/i } },
      ],
    });
  }

  if (filters.dateRange.period !== "allTime" && filters.dateRange.currentStart && filters.dateRange.currentEnd) {
    andConds.push({
      createdAt: {
        $gte: filters.dateRange.currentStart,
        $lte: filters.dateRange.currentEnd,
      },
    });
  }

  if (rawQuery.search && String(rawQuery.search).trim()) {
    const rx = new RegExp(escapeRegex(String(rawQuery.search).trim()), "i");
    andConds.push({
      $or: [{ fullName: rx }, { email: rx }, { phone: rx }, { usedCouponCode: rx }],
    });
  }

  const finalQuery = andConds.length === 1 ? andConds[0] : { $and: andConds };

  const ALLOWED_SORT = ["createdAt", "fullName", "volunteerPost", "lgaOfRegistration"];
  const sortBy = ALLOWED_SORT.includes(rawQuery.sortBy) ? rawQuery.sortBy : "createdAt";
  const sortDir = rawQuery.sortDir === "asc" ? 1 : -1;

  const page = Math.max(1, parseInt(rawQuery.page, 10) || 1);
  const limit = Math.min(100, Math.max(1, parseInt(rawQuery.limit, 10) || 25));
  const skip = (page - 1) * limit;

  // Load leaders in this institution to resolve recruiting captain name
  const instLeaders = await Student.find({
    ...buildInstitutionMongoMatch(normInst),
    volunteerPost: { $in: LEADER_ROLES },
  })
    .select("_id fullName volunteerPost couponCode")
    .lean();

  const leaderById = new Map();
  const leaderByCoupon = new Map();
  for (const l of instLeaders) {
    leaderById.set(l._id.toString(), l);
    if (l.couponCode) leaderByCoupon.set(l.couponCode.trim().toUpperCase(), l);
  }

  const [total, docs] = await Promise.all([
    Student.countDocuments(finalQuery),
    Student.find(finalQuery)
      .select(
        "fullName volunteerPost gender phone email lgaOfRegistration usedCouponCode couponCode referredBy hasPvc vin createdAt"
      )
      .sort({ [sortBy]: sortDir, _id: -1 })
      .skip(skip)
      .limit(limit)
      .lean(),
  ]);

  const items = docs.map((d) => {
    const cleanVin = d.vin ? String(d.vin).trim().toUpperCase() : "";
    const vinValidated = Boolean(cleanVin && VIN_REGEX.test(cleanVin));
    const refId = d.referredBy ? d.referredBy.toString() : null;
    const usedCode = d.usedCouponCode ? d.usedCouponCode.trim().toUpperCase() : "";
    const leader = (refId && leaderById.get(refId)) || (usedCode && leaderByCoupon.get(usedCode)) || null;

    let category = "Leadership";
    if (STUDENT_ROLES.includes(d.volunteerPost)) category = "Student";
    else if (STAFF_ROLES.includes(d.volunteerPost)) category = "Staff";

    return {
      _id: d._id.toString(),
      fullName: d.fullName,
      volunteerPost: d.volunteerPost,
      category,
      gender: d.gender || "—",
      phone: d.phone || "—",
      email: d.email || "—",
      lgaOfRegistration: d.lgaOfRegistration || "—",
      attributedCaptainName: leader ? leader.fullName : "—",
      attributedCaptainRole: leader ? leader.volunteerPost : "—",
      usedCouponCode: usedCode || "—",
      pvcValidated: d.hasPvc === true,
      vinValidated,
      maskedVin: maskVin(cleanVin),
      createdAt: d.createdAt,
      createdAtDisplay: d.createdAt ? formatDisplayDateLagos(new Date(d.createdAt)) : "Missing",
    };
  });

  return {
    page,
    limit,
    total,
    totalPages: Math.max(1, Math.ceil(total / limit)),
    items,
  };
}

/**
 * Export-ready filtered registration rows strictly scoped to `institutionCode`
 * with server-side masked VINs and zero silent truncation.
 */
async function getInstitutionalRecordsForExport(institutionCode, rawQuery = {}) {
  const normInst = normalizeInstitution(institutionCode);
  const filters = await parseAndValidateFilters(
    {
      ...rawQuery,
      institution: normInst,
    },
    { authorizedInstitution: normInst }
  );

  // Validate captainId if provided belongs strictly to this institution
  if (filters.resolvedLeader && normalizeInstitution(filters.resolvedLeader.institution) !== normInst) {
    throw new FilterValidationError(
      "Access denied. Cannot export records for a captain from another institution.",
      403
    );
  }

  let rows = await getRegistrationRecordsForExport(filters);

  if (rawQuery.validationStatus === "pvc_valid") {
    rows = rows.filter((r) => r.hasPvc === "Yes");
  } else if (rawQuery.validationStatus === "pvc_unvalidated") {
    rows = rows.filter((r) => r.hasPvc !== "Yes");
  } else if (rawQuery.validationStatus === "vin_valid") {
    rows = rows.filter((r) => r.vinValidated === "Valid");
  } else if (rawQuery.validationStatus === "vin_unvalidated") {
    rows = rows.filter((r) => r.vinValidated !== "Valid");
  }

  // Mask VINs for institutional privacy compliance
  return rows.map((r) => ({
    ...r,
    vin: maskVin(r.vin),
  }));
}

module.exports = {
  VIN_REGEX,
  STUDENT_ROLES,
  STAFF_ROLES,
  COORDINATOR_ROLES,
  CAPTAIN_ROLES,
  LEADER_ROLES,
  FilterValidationError,
  normalizeInstitution,
  maskVin,
  parseAndValidateFilters,
  getFilterOptions,
  computeAnalytics,
  getRegistrationRecordsForExport,
  computeInstitutionalPortalAnalytics,
  computeCaptainDetailAnalytics,
  getInstitutionalMembersPaginated,
  getInstitutionalRecordsForExport,
  formatDisplayDateLagos,
  formatDisplayDateTimeLagos,
  formatDateLagos,
  safePct,
};
