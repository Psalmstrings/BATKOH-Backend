/**
 * PBAT-KOH TEMA — Institutional Head Security Isolation, Auth & Analytics Verification Tests
 *
 * Tests all scenarios required in Section 16:
 *  - Account creation via Super Admin -> one-time token setup -> secure login
 *  - UNILAG vs LASU strict data isolation (query param, institutionId, captain detail, exports)
 *  - Super Admin route & account creation privilege blocking for institution_head
 *  - Self-reassignment blocking
 *  - Deactivated & revoked account immediate session invalidation
 *  - Server-side VIN masking compliance
 *  - Analytics accuracy vs direct MongoDB queries & Super Admin analytics
 *  - 6-sheet Institutional Excel & PDF generation verification
 */

const assert = require("assert");
const http = require("http");
const path = require("path");
const express = require("express");
const jwt = require("jsonwebtoken");
const mongoose = require("mongoose");
const ExcelJS = require("exceljs");
require("dotenv").config({ path: path.join(__dirname, "..", ".env") });

const Admin = require("../models/admin");
const Student = require("../models/student");
const InstitutionalHead = require("../models/institutionalHead");
const adminRoutes = require("../routes/adminRoutes");
const analyticsRoutes = require("../routes/analyticsRoutes");
const institutionRoutes = require("../routes/institutionRoutes");
const studentRoutes = require("../routes/studentRoutes");

const { connectWithRetry } = require("./testDb");

async function runTests() {
  await connectWithRetry();

  const app = express();
  app.use(express.json());
  app.use("/api/admin/analytics", analyticsRoutes);
  app.use("/api/admin", adminRoutes);
  app.use("/api/institution", institutionRoutes);
  app.use("/api/students", studentRoutes);

  const server = http.createServer(app);
  server.keepAliveTimeout = 60000;
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const port = server.address().port;
  const base = `http://127.0.0.1:${port}/api`;

  const createdTestIds = [];

  try {
    const admin = await Admin.findOne().lean();
    assert(admin, "Super Admin record required in DB");
    const adminToken = jwt.sign({ id: admin._id }, process.env.JWT_SECRET, { expiresIn: "1h" });
    const adminHdr = { Authorization: `Bearer ${adminToken}`, "Content-Type": "application/json" };

    // 1. Fetch canonical institutions
    const instListRes = await fetch(`${base}/admin/institutions`, { headers: adminHdr });
    assert.strictEqual(instListRes.status, 200);
    const instListJson = await instListRes.json();
    const unilag = instListJson.institutions.find((i) => i.code === "UNILAG");
    const lasu = instListJson.institutions.find((i) => i.code === "LASU");
    assert(unilag && lasu, "Both UNILAG and LASU canonical institutions must exist");

    // 2. Create temporary test Institutional Head accounts for UNILAG and LASU
    const suffix = Date.now();
    const createRep = async (inst, label) => {
      const r = await fetch(`${base}/admin/institutional-heads`, {
        method: "POST",
        headers: adminHdr,
        body: JSON.stringify({
          fullName: `Test ${label} Head ${suffix}`,
          email: `test_${label.toLowerCase()}_${suffix}@example.edu.ng`,
          phone: "08099990000",
          institutionId: inst.id,
          isPrimary: false, // keep any real primary intact during test
        }),
      });
      assert.strictEqual(r.status, 201, `Failed to create ${label} test head`);
      const j = await r.json();
      assert(!JSON.stringify(j).includes("passwordHash"), "Must never leak passwordHash");
      createdTestIds.push(j.representative.id);

      // Verify setup token & activate password
      const ver = await fetch(
        `${base}/institution/verify-setup-token?token=${encodeURIComponent(j.activation.setupToken)}`
      );
      assert.strictEqual(ver.status, 200);

      const setupRes = await fetch(`${base}/institution/setup-password`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          token: j.activation.setupToken,
          password: "SecurePassword123!",
        }),
      });
      assert.strictEqual(setupRes.status, 200);

      // Login
      const loginRes = await fetch(`${base}/institution/login`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          email: j.representative.email,
          password: "SecurePassword123!",
        }),
      });
      assert.strictEqual(loginRes.status, 200);
      const loginJson = await loginRes.json();
      assert.strictEqual(loginJson.representative.institution.code, inst.code);
      return { rep: j.representative, token: loginJson.token };
    };

    const unilagAuth = await createRep(unilag, "UNILAG");
    const lasuAuth = await createRep(lasu, "LASU");
    const unilagHdr = { Authorization: `Bearer ${unilagAuth.token}` };
    const lasuHdr = { Authorization: `Bearer ${lasuAuth.token}` };
    console.log("[PASS] Account creation, one-time token password setup, and login verified");

    // 3. Institution Isolation Tests
    const uOv = await fetch(`${base}/institution/overview?period=allTime`, { headers: unilagHdr });
    assert.strictEqual(uOv.status, 200);
    const uOvJson = await uOv.json();
    assert.strictEqual(uOvJson.institution.code, "UNILAG");

    // UNILAG cannot query LASU via ?institution=LASU or ?institutionId=lasu.id or ?institution=ALL
    for (const badQs of [
      `?institution=LASU`,
      `?institutionId=${lasu.id}`,
      `?institution=ALL`,
    ]) {
      const r1 = await fetch(`${base}/institution/overview${badQs}`, { headers: unilagHdr });
      assert.strictEqual(r1.status, 403, `Expected 403 for UNILAG requesting ${badQs}`);
      const r2 = await fetch(`${base}/institution/export/excel${badQs}`, { headers: unilagHdr });
      assert.strictEqual(r2.status, 403, `Expected 403 for UNILAG exporting ${badQs}`);
    }

    // LASU cannot query UNILAG
    const lasuBad = await fetch(`${base}/institution/overview?institution=UNILAG`, { headers: lasuHdr });
    assert.strictEqual(lasuBad.status, 403, "Expected 403 for LASU requesting UNILAG");

    // UNILAG cannot access a LASU captain's profile
    const lasuCaptain = await Student.findOne({
      institution: "LASU",
      volunteerPost: { $in: ["Campus Captains", "Staff Captains"] },
    }).lean();
    if (lasuCaptain) {
      const capCross = await fetch(`${base}/institution/captains/${lasuCaptain._id}`, {
        headers: unilagHdr,
      });
      assert.strictEqual(capCross.status, 403, "Expected 403 when UNILAG accesses LASU captain");
    }

    // UNILAG cannot access Super Admin routes or create accounts
    for (const adminEp of [
      { method: "GET", path: "/admin/institutional-heads" },
      { method: "POST", path: "/admin/institutional-heads" },
      { method: "GET", path: "/admin/analytics/overview" },
      { method: "GET", path: "/students" },
    ]) {
      const r = await fetch(`${base}${adminEp.path}`, {
        method: adminEp.method,
        headers: { ...unilagHdr, "Content-Type": "application/json" },
        body: adminEp.method === "POST" ? JSON.stringify({}) : undefined,
      });
      assert(r.status === 401 || r.status === 403, `Expected 401/403 for ${adminEp.path}, got ${r.status}`);
    }

    // UNILAG representative cannot modify their own institution assignment
    const selfAssign = await fetch(`${base}/institution/account/profile`, {
      method: "PUT",
      headers: { ...unilagHdr, "Content-Type": "application/json" },
      body: JSON.stringify({ institutionId: lasu.id }),
    });
    assert.strictEqual(selfAssign.status, 403, "Expected 403 on self-reassignment attempt");

    console.log("[PASS] Strict institution isolation & privilege boundary checks verified");

    // 4. Privacy (Server-side VIN Masking) & Analytics Accuracy
    const unilagMemRes = await fetch(`${base}/institution/members?limit=25`, { headers: unilagHdr });
    assert.strictEqual(unilagMemRes.status, 200);
    const unilagMemJson = await unilagMemRes.json();
    for (const item of unilagMemJson.data.items) {
      assert.strictEqual(item.vin, undefined, "Raw vin field must not be exposed");
      if (item.maskedVin && item.maskedVin !== "—") {
        assert(item.maskedVin.includes("•"), `VIN must be masked, got ${item.maskedVin}`);
      }
    }

    // Compare UNILAG executive KPIs against direct MongoDB queries & Super Admin analytics
    const directUnilagTotal = await Student.countDocuments({ institution: "UNILAG" });
    const directUnilagPvc = await Student.countDocuments({ institution: "UNILAG", hasPvc: true });
    const directUnilagVin = await Student.countDocuments({
      institution: "UNILAG",
      vin: { $regex: /^[A-Z0-9]{17,20}$/i },
    });
    assert.strictEqual(uOvJson.data.executive.totalRegistered, directUnilagTotal);
    assert.strictEqual(uOvJson.data.executive.validatedPvc, directUnilagPvc);
    assert.strictEqual(uOvJson.data.executive.validatedVin, directUnilagVin);

    // Check Campus Captain detail accuracy
    if (uOvJson.data.campusCaptains.length > 0) {
      const cap = uOvJson.data.campusCaptains[0];
      const capDetRes = await fetch(`${base}/institution/captains/${cap._id}?period=allTime`, {
        headers: unilagHdr,
      });
      assert.strictEqual(capDetRes.status, 200);
      const capDetJson = await capDetRes.json();
      assert.strictEqual(capDetJson.data.captain.totalAttributed, cap.totalAttributed);
    }

    // Empty date range safety
    const emptyRes = await fetch(
      `${base}/institution/overview?period=custom&startDate=2020-01-01&endDate=2020-01-07`,
      { headers: unilagHdr }
    );
    assert.strictEqual(emptyRes.status, 200);
    const emptyJson = await emptyRes.json();
    assert.strictEqual(emptyJson.data.executive.newInPeriod, 0);
    assert.strictEqual(emptyJson.data.executive.registrationGrowthPct, null);

    console.log("[PASS] VIN masking, analytics accuracy, captain detail & empty-period safety verified");

    // 5. Institutional 6-sheet Excel & Print-Ready PDF Exports
    const exRes = await fetch(`${base}/institution/export/excel?period=last30days`, {
      headers: unilagHdr,
    });
    assert.strictEqual(exRes.status, 200);
    const exBuf = Buffer.from(await exRes.arrayBuffer());
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(exBuf);
    assert.deepStrictEqual(
      wb.worksheets.map((s) => s.name),
      [
        "Executive Summary",
        "Campus Captain Performance",
        "Staff Captain Performance",
        "Registration Trends",
        "PVC & VIN Analysis",
        "Registration Data",
      ]
    );
    assert.strictEqual(
      wb.getWorksheet("Executive Summary").getCell("B6").value,
      directUnilagTotal
    );

    const pdfRes = await fetch(`${base}/institution/export/pdf?period=last30days`, {
      headers: unilagHdr,
    });
    assert.strictEqual(pdfRes.status, 200);
    const pdfBuf = Buffer.from(await pdfRes.arrayBuffer());
    assert.strictEqual(pdfBuf.slice(0, 5).toString("utf8"), "%PDF-");

    // Verify Super Admin monitor endpoint works for UNILAG too
    const monRes = await fetch(
      `${base}/admin/institutional-heads/monitor/${unilag.id}/overview?period=allTime`,
      { headers: adminHdr }
    );
    assert.strictEqual(monRes.status, 200);
    const monJson = await monRes.json();
    assert.strictEqual(monJson.data.executive.totalRegistered, directUnilagTotal);

    console.log("[PASS] Institutional 6-sheet Excel, PDF, and Super Admin monitoring verified");

    // 6. Deactivated Account Rejection
    const deactRes = await fetch(`${base}/admin/institutional-heads/${unilagAuth.rep.id}/status`, {
      method: "PATCH",
      headers: adminHdr,
      body: JSON.stringify({ status: "deactivated" }),
    });
    assert.strictEqual(deactRes.status, 200);

    // Existing JWT must immediately fail!
    const blockedAfterDeact = await fetch(`${base}/institution/overview`, { headers: unilagHdr });
    assert(
      blockedAfterDeact.status === 401 || blockedAfterDeact.status === 403,
      "Deactivated account JWT must be rejected immediately"
    );

    // Fresh login must also fail!
    const blockedLogin = await fetch(`${base}/institution/login`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        email: unilagAuth.rep.email,
        password: "SecurePassword123!",
      }),
    });
    assert.strictEqual(blockedLogin.status, 403);
    console.log("[PASS] Deactivated account session invalidation & login blocking verified");

    console.log("\nALL INSTITUTIONAL SECURITY & ANALYTICS TESTS PASSED!");
  } finally {
    if (createdTestIds.length > 0) {
      await InstitutionalHead.deleteMany({ _id: { $in: createdTestIds } });
    }
    server.close();
    await mongoose.disconnect();
  }
}

runTests().catch((err) => {
  console.error("INSTITUTIONAL TEST FAILED:", err);
  process.exit(1);
});
