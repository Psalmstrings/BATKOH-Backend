/**
 * PBAT-KOH TEMA — End-to-End HTTP API & Auth Integration Test
 *
 * Tests:
 *  - Unauthenticated requests rejected with 401
 *  - Captain/non-admin JWT rejected with 401
 *  - Verified Admin JWT succeeds on:
 *      GET /api/admin/analytics/filters
 *      GET /api/admin/analytics/overview
 *      GET /api/admin/analytics/executive
 *      GET /api/admin/analytics/institutions
 *      GET /api/admin/analytics/trends
 *      GET /api/admin/analytics/captains
 *      GET /api/admin/analytics/validation
 *      GET /api/admin/analytics/export/excel
 *      GET /api/admin/analytics/export/pdf
 *      POST /api/admin/analytics/jobs/export -> GET /jobs/:id -> GET /jobs/:id/download
 *  - Invalid filter inputs return 400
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
const analyticsRoutes = require("../routes/analyticsRoutes");

const { connectWithRetry } = require("./testDb");

async function runApiTests() {
  await connectWithRetry();

  const app = express();
  app.use(express.json());
  app.use("/api/admin/analytics", analyticsRoutes);

  const server = http.createServer(app);
  server.keepAliveTimeout = 60000;
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const port = server.address().port;
  const baseUrl = `http://127.0.0.1:${port}/api/admin/analytics`;

  try {
    const admin = await Admin.findOne().lean();
    assert(admin, "No admin record found in DB to test authentication");
    const adminToken = jwt.sign({ id: admin._id }, process.env.JWT_SECRET, { expiresIn: "1h" });

    // 1. Unauthenticated request must return 401
    const unauthRes = await fetch(`${baseUrl}/overview`);
    assert.strictEqual(unauthRes.status, 401, "Expected 401 when no token provided");

    // 2. Non-admin Student ID token must return 401
    const student = await Student.findOne().lean();
    const nonAdminToken = jwt.sign({ id: student._id }, process.env.JWT_SECRET, { expiresIn: "1h" });
    const nonAdminRes = await fetch(`${baseUrl}/overview`, {
      headers: { Authorization: `Bearer ${nonAdminToken}` },
    });
    assert.strictEqual(nonAdminRes.status, 401, "Expected 401 for non-admin token");
    console.log("[PASS] Auth middleware rejects unauthenticated and non-admin tokens (401)");

    // 3. Invalid filter inputs must return 400
    const badRes = await fetch(`${baseUrl}/overview?period=custom&startDate=2026-12-10&endDate=2026-12-01`, {
      headers: { Authorization: `Bearer ${adminToken}` },
    });
    assert.strictEqual(badRes.status, 400, "Expected 400 for invalid custom date range");
    console.log("[PASS] Invalid filter parameters return HTTP 400");

    // 4. All analytics JSON endpoints
    const authHdr = { Authorization: `Bearer ${adminToken}` };
    for (const ep of [
      "/filters",
      "/overview?period=last30days",
      "/executive?period=thisMonth",
      "/institutions?period=previousMonth",
      "/trends?period=last7days",
      "/captains?period=allTime",
      "/validation?period=today&membershipType=student",
    ]) {
      const r = await fetch(`${baseUrl}${ep}`, { headers: authHdr });
      assert.strictEqual(r.status, 200, `Expected 200 for ${ep}`);
      const j = await r.json();
      assert.strictEqual(j.success, true, `Expected success=true for ${ep}`);
    }
    console.log("[PASS] All 7 analytics JSON endpoints return 200 OK with valid data");

    // 5. Direct Excel download & verify cell match against overview API
    const overviewRes = await fetch(`${baseUrl}/overview?period=last30days`, { headers: authHdr });
    const overviewJson = await overviewRes.json();

    const excelRes = await fetch(`${baseUrl}/export/excel?period=last30days`, { headers: authHdr });
    assert.strictEqual(excelRes.status, 200);
    assert(
      excelRes.headers.get("content-type").includes("spreadsheetml.sheet"),
      "Invalid Excel content-type"
    );
    const excelBuf = Buffer.from(await excelRes.arrayBuffer());
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(excelBuf);
    assert.strictEqual(wb.worksheets.length, 6, "Expected 6 Excel sheets");
    assert.strictEqual(
      wb.getWorksheet("Executive Summary").getCell("B6").value,
      overviewJson.data.executive.totalRegistered,
      "Excel totalRegistered must match API overview totalRegistered"
    );
    console.log("[PASS] Direct Excel download matches API figures across sheets");

    // 6. Direct PDF download
    const pdfRes = await fetch(`${baseUrl}/export/pdf?period=last30days`, { headers: authHdr });
    assert.strictEqual(pdfRes.status, 200);
    assert.strictEqual(pdfRes.headers.get("content-type"), "application/pdf");
    const pdfBuf = Buffer.from(await pdfRes.arrayBuffer());
    assert.strictEqual(pdfBuf.slice(0, 5).toString("utf8"), "%PDF-");
    console.log("[PASS] Direct PDF download produces valid PDF document");

    // 7. Async Background Job Flow (POST /jobs/export -> poll -> download)
    const jobStart = await fetch(`${baseUrl}/jobs/export`, {
      method: "POST",
      headers: { ...authHdr, "Content-Type": "application/json" },
      body: JSON.stringify({ period: "last7days", format: "pdf" }),
    });
    assert.strictEqual(jobStart.status, 202);
    const { jobId } = await jobStart.json();
    assert(jobId, "Expected jobId");

    let statusJson;
    for (let i = 0; i < 30; i++) {
      await new Promise((r) => setTimeout(r, 150));
      const st = await fetch(`${baseUrl}/jobs/${jobId}`, { headers: authHdr });
      assert.strictEqual(st.status, 200);
      statusJson = await st.json();
      if (statusJson.status === "completed") break;
      assert.notStrictEqual(statusJson.status, "failed", `Job failed: ${statusJson.error}`);
    }
    assert.strictEqual(statusJson.status, "completed");

    const dlRes = await fetch(`${baseUrl}/jobs/${jobId}/download`, { headers: authHdr });
    assert.strictEqual(dlRes.status, 200);
    const dlBuf = Buffer.from(await dlRes.arrayBuffer());
    assert.strictEqual(dlBuf.slice(0, 5).toString("utf8"), "%PDF-");
    console.log("[PASS] Async background job flow (start -> poll -> download) verified");

    console.log("\nALL API INTEGRATION TESTS PASSED!");
  } finally {
    server.close();
    await mongoose.disconnect();
  }
}

runApiTests().catch((err) => {
  console.error("API INTEGRATION TEST FAILED:", err);
  process.exit(1);
});
