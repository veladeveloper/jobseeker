const mongoose = require('mongoose');

const fetchLogSchema = new mongoose.Schema(
  {
    triggeredBy: {
      type: String,
      enum: ['cron', 'manual'],
      default: 'manual',
    },
    status: {
      type: String,
      enum: ['success', 'partial', 'failed'],
      default: 'success',
    },
    tracksProcessed: {
      type: [String],
      default: [],
    },
    totalFound: {
      type: Number,
      default: 0,
    },
    newSaved: {
      type: Number,
      default: 0,
    },
    duplicatesSkipped: {
      type: Number,
      default: 0,
    },
    emailsExtracted: {
      type: Number,
      default: 0,
    },
    phonesExtracted: {
      type: Number,
      default: 0,
    },
    errorMessages: {
      type: [String],
      default: [],
    },
    durationMs: {
      type: Number,
      default: 0,
    },
  },
  { timestamps: true }
);

module.exports = mongoose.model('FetchLog', fetchLogSchema);
