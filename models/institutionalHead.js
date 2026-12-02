/**
 * PBAT-KOH TEMA — Institutional Head / Vice-Chancellor Representative Model
 *
 * Represents authorized institutional representatives (`institution_head`).
 * Bound strictly to a canonical Institution document (`institutionId` + `institutionCode`).
 */

const mongoose = require("mongoose");

const institutionalHeadSchema = new mongoose.Schema(
  {
    fullName: {
      type: String,
      required: true,
      trim: true,
    },
    email: {
      type: String,
      required: true,
      unique: true,
      lowercase: true,
      trim: true,
    },
    phone: {
      type: String,
      required: true,
      trim: true,
    },
    role: {
      type: String,
      enum: ["institution_head"],
      default: "institution_head",
      immutable: true,
    },
    institutionId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Institution",
      required: true,
      index: true,
    },
    institutionCode: {
      type: String,
      required: true,
      uppercase: true,
      trim: true,
      index: true,
    },
    title: {
      type: String,
      trim: true,
      default: "Institutional Representative",
    },
    isPrimary: {
      type: Boolean,
      default: true,
    },
    status: {
      type: String,
      enum: ["pending_activation", "active", "deactivated", "revoked"],
      default: "pending_activation",
      index: true,
    },
    passwordHash: {
      type: String,
      default: null,
      select: false,
    },
    setupTokenHash: {
      type: String,
      default: null,
      select: false,
    },
    setupTokenExpiresAt: {
      type: Date,
      default: null,
      select: false,
    },
    tokenVersion: {
      type: Number,
      default: 0,
    },
    lastLoginAt: {
      type: Date,
      default: null,
    },
    createdByAdminId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Admin",
      default: null,
    },
  },
  { timestamps: true }
);

const InstitutionalHead =
  mongoose.models.InstitutionalHead ||
  mongoose.model("InstitutionalHead", institutionalHeadSchema);

module.exports = InstitutionalHead;
