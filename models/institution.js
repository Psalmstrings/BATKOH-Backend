/**
 * PBAT-KOH TEMA — Canonical Institution Model
 * Provides a stable MongoDB ObjectId and canonical code for every participating
 * institution without duplicating member registration records.
 */

const mongoose = require("mongoose");
const Student = require("./student");

const INSTITUTION_CATALOG = [
  { code: "UNILAG", name: "University of Lagos", aliases: ["UNIVERSITY OF LAGOS", "UNILAG"] },
  { code: "LASU", name: "Lagos State University", aliases: ["LAGOS STATE UNIVERSITY", "UNIVERSITY", "LASU"] },
  { code: "YABATECH", name: "Yaba College of Technology", aliases: ["YABA COLLEGE OF TECHNOLOGY", "YABATECH"] },
  { code: "LASUSTECH", name: "Lagos State University of Science and Technology", aliases: ["LASUSTECH"] },
  { code: "LASUED", name: "Lagos State University of Education", aliases: ["LASUED"] },
  { code: "FCE", name: "Federal College of Education (Technical), Akoka", aliases: ["FEDERAL COLLEGE OF EDUCATION", "FCET", "FCE"] },
  { code: "OCEANOGRAPHY", name: "Nigerian Institute for Oceanography and Marine Research", aliases: ["NIOMR", "OCEANOGRAPHY"] },
  { code: "SACOED", name: "St. Augustine's College of Education", aliases: ["SACOED"] },
  { code: "LASCON", name: "Lagos State College of Nursing", aliases: ["COLLEGE", "LAGOS STATE COLLEGE OF NURSING", "LASCON"] },
  { code: "LASCOETH", name: "Lagos State College of Health Technology", aliases: ["LASCOHET", "LASCOETH"] },
  { code: "LASCOHET", name: "Lagos State College of Health Technology (LASCOHET)", aliases: ["LASCOHET"] },
  { code: "FCFMT", name: "Federal College of Fisheries and Marine Technology", aliases: ["FCFMT"] },
  { code: "LASCOCO", name: "Lagos State Cooperative College", aliases: ["LASCOCO"] },
  { code: "COOP-COLLEGE", name: "Cooperative College", aliases: ["COOP-COLLEGE"] },
];

const institutionSchema = new mongoose.Schema(
  {
    code: {
      type: String,
      required: true,
      unique: true,
      uppercase: true,
      trim: true,
    },
    name: {
      type: String,
      required: true,
      trim: true,
    },
    aliases: {
      type: [String],
      default: [],
    },
    isActive: {
      type: Boolean,
      default: true,
    },
  },
  { timestamps: true }
);

const Institution =
  mongoose.models.Institution || mongoose.model("Institution", institutionSchema);

function normalizeInstCode(raw) {
  if (!raw || typeof raw !== "string") return "";
  const upper = raw.trim().toUpperCase();
  if (!upper) return "";
  if (upper === "UNIVERSITY") return "LASU";
  if (upper === "COLLEGE") return "LASCON";
  return upper;
}

/**
 * Ensures canonical Institution documents exist for all catalogued institutions
 * and any existing distinct institutions in the students collection.
 */
async function syncInstitutionsFromDb() {
  const existing = await Institution.find({}).lean();
  const byCode = new Map(existing.map((i) => [i.code.toUpperCase(), i]));

  for (const item of INSTITUTION_CATALOG) {
    if (!byCode.has(item.code)) {
      try {
        const created = await Institution.create({
          code: item.code,
          name: item.name,
          aliases: item.aliases,
          isActive: true,
        });
        byCode.set(item.code, created.toObject());
      } catch (err) {
        if (err.code !== 11000) throw err;
      }
    }
  }

  // Also ensure any distinct institution present in Student records has a canonical entry
  const distinctInsts = await Student.distinct("institution");
  for (const raw of distinctInsts) {
    const code = normalizeInstCode(raw);
    if (!code || byCode.has(code)) continue;
    try {
      const created = await Institution.create({
        code,
        name: code,
        aliases: [code],
        isActive: true,
      });
      byCode.set(code, created.toObject());
    } catch (err) {
      if (err.code !== 11000) throw err;
    }
  }

  return Institution.find({ isActive: true }).sort({ code: 1 }).lean();
}

async function resolveInstitutionByIdOrCode(identifier) {
  if (!identifier) return null;
  if (mongoose.Types.ObjectId.isValid(identifier)) {
    const byId = await Institution.findById(identifier).lean();
    if (byId) return byId;
  }
  const code = normalizeInstCode(String(identifier));
  if (!code) return null;
  return Institution.findOne({
    $or: [{ code }, { aliases: code }],
  }).lean();
}

module.exports = {
  Institution,
  INSTITUTION_CATALOG,
  normalizeInstCode,
  syncInstitutionsFromDb,
  resolveInstitutionByIdOrCode,
};
