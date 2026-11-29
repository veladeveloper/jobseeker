const mongoose = require('mongoose');

const jobPostSchema = new mongoose.Schema(
  {
    track: {
      type: String,
      enum: ['laravel', 'java'],
      required: true,
      index: true,
    },
    source: {
      type: String,
      enum: ['linkedin', 'web', 'manual'],
      default: 'linkedin',
    },
    title: {
      type: String,
      required: true,
      trim: true,
    },
    postUrl: {
      type: String,
      required: true,
      unique: true,
      trim: true,
    },
    snippet: {
      type: String,
      default: '',
    },
    fullText: {
      type: String,
      default: '',
    },
    authorName: {
      type: String,
      default: '',
      trim: true,
    },
    isJobSeeker: {
      type: Boolean,
      default: false,
      index: true,
    },
    postedAtText: {
      type: String,
      default: '',
    },
    searchQuery: {
      type: String,
      default: '',
    },
    emails: {
      type: [String],
      default: [],
    },
    primaryEmail: {
      type: String,
      default: '',
      trim: true,
      lowercase: true,
      index: true,
    },
    phones: {
      type: [String],
      default: [],
    },
    primaryPhone: {
      type: String,
      default: '',
      trim: true,
    },
    experienceHint: {
      type: String,
      default: '',
    },
    status: {
      type: String,
      enum: ['pending', 'sent', 'rejected'],
      default: 'pending',
      index: true,
    },
    approvedAt: {
      type: Date,
      default: null,
    },
    sentAt: {
      type: Date,
      default: null,
    },
    emailProvider: {
      type: String,
      default: '',
    },
    emailMessageId: {
      type: String,
      default: '',
    },
    lastError: {
      type: String,
      default: '',
    },
    notes: {
      type: String,
      default: '',
    },
  },
  { timestamps: true }
);

jobPostSchema.index({ track: 1, status: 1, createdAt: -1 });

module.exports = mongoose.model('JobPost', jobPostSchema);
