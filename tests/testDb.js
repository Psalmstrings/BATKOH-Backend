const dns = require("dns");
const mongoose = require("mongoose");

if (typeof dns.setDefaultResultOrder === "function") {
  dns.setDefaultResultOrder("ipv4first");
}

/**
 * Connect to MongoDB with short exponential backoff for transient Atlas SRV/DNS lookups.
 */
async function connectWithRetry(uri = process.env.MONGO_URI, maxAttempts = 5) {
  let lastErr;
  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    try {
      await mongoose.connect(uri);
      return;
    } catch (err) {
      lastErr = err;
      const msg = String(err?.message || "");
      const code = String(err?.code || "");
      const transient =
        code === "ENODATA" ||
        code === "ENOTFOUND" ||
        code === "ETIMEOUT" ||
        msg.includes("ENODATA") ||
        msg.includes("ENOTFOUND") ||
        msg.includes("ETIMEOUT") ||
        err?.name === "MongooseServerSelectionError";
      if (!transient || attempt === maxAttempts) {
        throw err;
      }
      const waitMs = attempt * 1500;
      console.warn(
        `MongoDB connection attempt ${attempt}/${maxAttempts} failed (${msg}); retrying in ${waitMs}ms...`
      );
      await new Promise((resolve) => setTimeout(resolve, waitMs));
    }
  }
  throw lastErr;
}

module.exports = { connectWithRetry };
