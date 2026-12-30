const Student = require("../models/student");

const checkExistingStudent = async (req, res, next) => {
  try {
    const email = typeof req.body?.email === "string" ? req.body.email.trim().toLowerCase() : "";
    const phone = typeof req.body?.phone === "string" ? req.body.phone.trim() : "";

    const orConditions = [];
    if (email) orConditions.push({ email });
    if (phone) orConditions.push({ phone });

    if (orConditions.length > 0) {
      const existing = await Student.findOne({ $or: orConditions })
        .select("email phone")
        .lean();

      if (existing) {
        if (email && existing.email === email) {
          return res.status(400).json({
            success: false,
            status: "error",
            msg: "Email already exists",
            message: "This email address is already registered.",
          });
        }
        if (phone && existing.phone === phone) {
          return res.status(400).json({
            success: false,
            status: "error",
            msg: "Phone number already exists",
            message: "This phone number is already registered.",
          });
        }
      }
    }

    next(); // Continue to controller
  } catch (err) {
    res.status(500).json({
      success: false,
      status: "error",
      msg: "Server Error",
      message: "Server error while checking registration details.",
    });
  }
};

module.exports = checkExistingStudent;
