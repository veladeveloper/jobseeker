const Track = require('../models/Track');
const JobPost = require('../models/JobPost');
const FetchLog = require('../models/FetchLog');
const { searchGoogle, tryFetchPublicMetaDescription } = require('./serperService');
const { extractPostContacts } = require('./extractor');

let activeFetchPromise = null;

async function executeFetch({ triggeredBy = 'manual', trackSlug = 'all' }) {
  const startedAt = Date.now();
  const trackFilter = { enabled: true };
  if (trackSlug && trackSlug !== 'all') {
    trackFilter.slug = trackSlug;
  }

  const tracks = await Track.find(trackFilter).lean();
  const summary = {
    triggeredBy,
    tracksProcessed: [],
    totalFound: 0,
    newSaved: 0,
    duplicatesSkipped: 0,
    emailsExtracted: 0,
    phonesExtracted: 0,
    errorMessages: [],
  };

  if (!tracks.length) {
    summary.errorMessages.push('No enabled tracks found.');
  }

  const recentCutoff = new Date(Date.now() - 14 * 24 * 60 * 60 * 1000);

  for (const track of tracks) {
    summary.tracksProcessed.push(track.slug);
    const enabledQueries = (track.queries || []).filter((q) => q.enabled && q.query.trim());

    for (const queryItem of enabledQueries) {
      let results = [];
      try {
        results = await searchGoogle({
          query: queryItem.query,
          tbs: track.timeRange || 'qdr:w',
          gl: track.countryCode || 'in',
          num: Number(process.env.SERPER_NUM_RESULTS) || 10,
        });
      } catch (err) {
        summary.errorMessages.push(`[${track.slug}] ${queryItem.label}: ${err.message}`);
        continue;
      }

      summary.totalFound += results.length;
      let metaChecksForQuery = 0;

      for (const item of results) {
        if (!item.link) continue;

        const existingByUrl = await JobPost.exists({ postUrl: item.link });
        if (existingByUrl) {
          summary.duplicatesSkipped += 1;
          continue;
        }

        let contacts = extractPostContacts({
          title: item.title,
          snippet: item.snippet,
          url: item.link,
        });

        // Cap public meta lookups per query so cron/manual fetch remains fast
        if (!contacts.primaryEmail && metaChecksForQuery < 4) {
          metaChecksForQuery += 1;
          const metaDesc = await tryFetchPublicMetaDescription(item.link);
          if (metaDesc) {
            contacts = extractPostContacts({
              title: item.title,
              snippet: `${item.snippet}\n${metaDesc}`,
              url: item.link,
            });
          }
        }

        if (contacts.primaryEmail) {
          const existingByEmail = await JobPost.exists({
            track: track.slug,
            primaryEmail: contacts.primaryEmail,
            status: { $in: ['pending', 'sent'] },
            createdAt: { $gte: recentCutoff },
          });

          if (existingByEmail) {
            summary.duplicatesSkipped += 1;
            continue;
          }
        }

        try {
          await JobPost.create({
            track: track.slug,
            source: contacts.source,
            title: item.title || 'LinkedIn Hiring Post',
            postUrl: item.link,
            snippet: item.snippet,
            postedAtText: item.date,
            searchQuery: queryItem.label,
            emails: contacts.emails,
            primaryEmail: contacts.primaryEmail,
            phones: contacts.phones,
            primaryPhone: contacts.primaryPhone,
            experienceHint: contacts.experienceHint,
            status: 'pending',
          });

          summary.newSaved += 1;
          if (contacts.primaryEmail) summary.emailsExtracted += 1;
          if (contacts.primaryPhone) summary.phonesExtracted += 1;
        } catch (err) {
          if (err.code === 11000) {
            summary.duplicatesSkipped += 1;
          } else {
            summary.errorMessages.push(`[${track.slug}] Save error: ${err.message}`);
          }
        }
      }
    }
  }

  const durationMs = Date.now() - startedAt;
  const status =
    summary.errorMessages.length === 0
      ? 'success'
      : summary.newSaved > 0 || summary.totalFound > 0
      ? 'partial'
      : 'failed';

  const log = await FetchLog.create({
    ...summary,
    status,
    durationMs,
  });

  return { ...summary, status, durationMs, logId: log._id };
}

async function runFetch(options = {}) {
  if (activeFetchPromise) {
    return activeFetchPromise;
  }
  activeFetchPromise = executeFetch(options).finally(() => {
    activeFetchPromise = null;
  });
  return activeFetchPromise;
}

module.exports = {
  runFetch,
};
