const Track = require('../models/Track');
const JobPost = require('../models/JobPost');
const FetchLog = require('../models/FetchLog');

async function loadSidebarStats() {
  const [tracks, grouped, lastFetch] = await Promise.all([
    Track.find({})
      .select('slug name subtitle enabled timeRange countryCode resume.filename resume.size resume.uploadedAt')
      .lean(),
    JobPost.aggregate([
      {
        $group: {
          _id: { track: '$track', status: '$status' },
          count: { $sum: 1 },
          withEmail: {
            $sum: {
              $cond: [{ $gt: [{ $strLenCP: { $ifNull: ['$primaryEmail', ''] } }, 0] }, 1, 0],
            },
          },
          withPhone: {
            $sum: {
              $cond: [{ $gt: [{ $strLenCP: { $ifNull: ['$primaryPhone', ''] } }, 0] }, 1, 0],
            },
          },
        },
      },
    ]),
    FetchLog.findOne({}).sort({ createdAt: -1 }).lean(),
  ]);

  const emptyTrackStats = () => ({
    total: 0,
    pending: 0,
    sent: 0,
    rejected: 0,
    emails: 0,
    phones: 0,
  });

  const byTrack = {
    laravel: emptyTrackStats(),
    java: emptyTrackStats(),
  };

  const totals = emptyTrackStats();

  for (const row of grouped) {
    const trackKey = row._id.track;
    const statusKey = row._id.status;
    if (!byTrack[trackKey]) {
      byTrack[trackKey] = emptyTrackStats();
    }

    byTrack[trackKey].total += row.count;
    byTrack[trackKey][statusKey] = (byTrack[trackKey][statusKey] || 0) + row.count;
    byTrack[trackKey].emails += row.withEmail;
    byTrack[trackKey].phones += row.withPhone;

    totals.total += row.count;
    totals[statusKey] = (totals[statusKey] || 0) + row.count;
    totals.emails += row.withEmail;
    totals.phones += row.withPhone;
  }

  const trackMeta = {};
  for (const t of tracks) {
    trackMeta[t.slug] = {
      ...t,
      hasResume: Boolean(t.resume && t.resume.filename && t.resume.size > 0),
    };
  }

  return {
    totals,
    byTrack,
    trackMeta,
    lastFetch,
  };
}

module.exports = {
  loadSidebarStats,
};
