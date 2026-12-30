const mongoose = require("mongoose");
const addAuditTrail = require("./audits/auditLeadTrail");

const remarkSchema = new mongoose.Schema(
    {
        content: { type: String }, // remark text
        type: { type: String, enum: ["text", "voice", "file"], default: "text" },
        fileUrl: { type: String }, // if type=file
        voiceUrl: { type: String }, // if type=voice
        created_at: { type: Date, default: Date.now },
        profile: {
            id: { type: mongoose.Schema.Types.ObjectId, ref: "users" }, // user who added remark
            name: { type: String, required: true }, // snapshot of user name
        },
        poc_id: { type: mongoose.Schema.Types.ObjectId }, // optional link to a specific POC
    },
    { _id: true }
);

const PointOfContactSchema = new mongoose.Schema({
    tags: [String],
    name: { type: String, },
    designation: { type: String },
    phone: { type: String, },
    alternate_phone: { type: String, default: "" },
    email: { type: String },
    linkedin_url: { type: String },
    requirementId: { type: String },
    decisionMaker: { type: Boolean, default: false },
    primaryContact: { type: Boolean, default: false },
    stakeholderTier: { type: String, enum: ['Unmapped', 'Executive Sponsor', 'Primary Buyer', 'Hiring & Operations'], default: 'Unmapped' },
    stakeholderRole: { type: String, maxlength: 150 },
    stakeholderNote: { type: String, maxlength: 2000 },

    stage: {
        type: String,
        enum: ["New", "Contacted", "Busy", "No Answer", "Wrong Number"],
        default: "New",
    },
    latest_remark_id: { type: mongoose.Schema.Types.ObjectId },
    approvalStatus: {
        type: String,
        enum: ["pending", "approved", "rejected"],
    },
    rejectedBy: { type: mongoose.Schema.Types.ObjectId, ref: "users" },
    rejectedAt: { type: Date },
    rejectionReason: { type: String, trim: true, maxlength: 500 },
    createdAt: { type: Date, default: Date.now },
    createdBy: {
        type: mongoose.Schema.Types.ObjectId,
        ref: "users",
    },
});

const LeadSchema = new mongoose.Schema(
    {
        tags: [String],
        company_name: { type: String, required: false },
        company_email: { type: String },
        company_info: { type: String },
        company_size: { type: String },
        hiringReport: {
            type: new mongoose.Schema({
                status: { type: String, required: true, enum: ["active", "planned", "none", "unknown", "hold"] },
                role: String, location: String, source: String,
                vacancies: Number, verifiedAt: String,
            }, { _id: false }),
        },
        companyProfile: {
            headquarters: { type: String, maxlength: 300 },
            businessModel: { type: String, maxlength: 300 },
            footprint: { type: String, maxlength: 500 },
            territory: { type: String, maxlength: 300 },
            priority: { type: String, enum: ['Low', 'Normal', 'High'], default: 'Normal' },
            tier: { type: String, maxlength: 100 },
        },
        website_url: { type: String, sparse: true },
        status: {
            type: String,
            enum: ["incomplete", "approved", "rejected"],
            default: "approved",
        },
        rejectedBy: { type: mongoose.Schema.Types.ObjectId, ref: "users" },
        rejectedAt: { type: Date },
        hiring_needs: [{ type: String }],
        points_of_contact: [PointOfContactSchema],
        lead_source: { type: String },

        linkedin_link: { type: String },
        industry_name: { type: String },
        no_of_designations: { type: Number, default: null },
        no_of_positions: { type: Number, default: null },
        stageProposalUpd: { type: Date, default: null },
        bdPlanning: {
            qualifiedForProposal: { type: Boolean, default: false },
            expectedOnboardingAt: { type: Date },
            note: { type: String },
            openRequirements: { type: Number, min: 0, max: 100000 },
            probability: { type: Number, min: 0, max: 100 },
            updatedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'users' },
            updatedAt: { type: Date },
        },
        stage: {
            type: String,
            enum: [
                "New",
                "Contacted",
                "Proposal Sent",
                "Negotiation",
                "Won",
                "Lost",
                "Onboarded",
                "No vendor",
                "Future Reference"
            ],
            default: "New",
        },
        assignedBy: {
            type: mongoose.Schema.Types.ObjectId,
            ref: "users",
            required: true,
        },
        createdBy: {
            type: mongoose.Schema.Types.ObjectId,
            ref: "users",

        },
        assignedTo: [{
            type: mongoose.Schema.Types.ObjectId,
            ref: "users",
        }],
        remarks: [remarkSchema],
        isDuplicate: { type: Boolean, default: false },
        duplicateOf: { type: mongoose.Schema.Types.ObjectId, ref: 'Lead', default: null },
    },
    { timestamps: true }
);

// Add indexes for better query performance
LeadSchema.index({ assignedBy: 1 });
LeadSchema.index({ assignedTo: 1 });
LeadSchema.index({ stage: 1 });
LeadSchema.index({ createdAt: -1 });
LeadSchema.index({ company_name: 1 });
LeadSchema.index({ assignedBy: 1, stage: 1 });

// Attach audit logging
addAuditTrail(LeadSchema, "Leads");

module.exports = mongoose.model("Lead", LeadSchema);
