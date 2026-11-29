const mongoose = require('mongoose');

const queryItemSchema = new mongoose.Schema(
  {
    label: { type: String, required: true, trim: true },
    query: { type: String, required: true, trim: true },
    enabled: { type: Boolean, default: true },
  },
  { _id: false }
);

const resumeSchema = new mongoose.Schema(
  {
    filename: { type: String, default: '' },
    contentType: { type: String, default: 'application/pdf' },
    size: { type: Number, default: 0 },
    data: { type: Buffer, default: null },
    uploadedAt: { type: Date, default: null },
  },
  { _id: false }
);

const trackSchema = new mongoose.Schema(
  {
    slug: {
      type: String,
      required: true,
      unique: true,
      enum: ['laravel', 'java'],
    },
    name: {
      type: String,
      required: true,
      trim: true,
    },
    subtitle: {
      type: String,
      default: '1–4 Years Experience',
    },
    queries: {
      type: [queryItemSchema],
      default: [],
    },
    timeRange: {
      type: String,
      enum: ['qdr:d', 'qdr:w', 'qdr:m'],
      default: 'qdr:w',
    },
    countryCode: {
      type: String,
      default: 'in',
      trim: true,
      lowercase: true,
    },
    emailSubject: {
      type: String,
      default: '',
    },
    emailBody: {
      type: String,
      default: '',
    },
    resume: {
      type: resumeSchema,
      default: () => ({}),
    },
    enabled: {
      type: Boolean,
      default: true,
    },
  },
  { timestamps: true }
);

module.exports = mongoose.model('Track', trackSchema);
