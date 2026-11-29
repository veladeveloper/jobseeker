const Track = require('../models/Track');
const JobPost = require('../models/JobPost');
const FetchLog = require('../models/FetchLog');
const { searchGoogle, fetchLinkedInPostDetails } = require('./serperService');
const { extractPostContacts, normalizeText } = require('./extractor');

let activeFetchPromise = null;
const BATCH_SIZE = 4;

async function mapInBatches(items, batchSize, worker) {
  const results = [];
  for (let i = 0; i < items.length; i += batchSize) {
    const chunk = items.slice(i, i + batchSize);
    const chunkResults = await Promise.all(chunk.map(worker));
    results.push(...chunkResults);
  }
  return results;
}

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

      const enrichedItems = await mapInBatches(results, BATCH_SIZE, async (item) => {
        if (!item.link) return null;
        const details = await fetchLinkedInPostDetails(item.link);
        return { item, details };
      });

      for (const entry of enrichedItems) {
        if (!entry) continue;
        const { item, details } = entry;
        const finalUrl = details.finalUrl || item.link;

        const existingByUrl = await JobPost.exists({ postUrl: finalUrl });
        if (existingByUrl) {
          summary.duplicatesSkipped += 1;
          continue;
        }

        const displayTitle = normalizeText(details.headline || item.title || 'LinkedIn Hiring Post');
        const fullText = normalizeText(details.fullText || '');
        const textForExtraction = fullText || normalizeText(item.snippet);

        const contacts = extractPostContacts({
          title: displayTitle,
          snippet: textForExtraction,
          url: finalUrl,
        });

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

        const initialStatus = contacts.isJobSeeker ? 'rejected' : 'pending';
        const initialNotes = contacts.isJobSeeker
          ? 'Auto-skipped: Candidate / OpenToWork post'
          : '';

        try {
          await JobPost.create({
            track: track.slug,
            source: contacts.source,
            title: displayTitle,
            postUrl: finalUrl,
            snippet: normalizeText(item.snippet),
            fullText,
            authorName: details.authorName || '',
            isJobSeeker: contacts.isJobSeeker,
            postedAtText: item.date || details.publishedAtText || '',
            searchQuery: queryItem.label,
            emails: contacts.emails,
            primaryEmail: contacts.primaryEmail,
            phones: contacts.phones,
            primaryPhone: contacts.primaryPhone,
            experienceHint: contacts.experienceHint,
            status: initialStatus,
            notes: initialNotes,
          });

          summary.newSaved += 1;
          if (!contacts.isJobSeeker) {
            if (contacts.primaryEmail) summary.emailsExtracted += 1;
            if (contacts.primaryPhone) summary.phonesExtracted += 1;
          }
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

async function enrichExistingPosts({ limit = 60 } = {}) {
  const candidates = await JobPost.find({
    $or: [
      { fullText: { $in: ['', null] } },
      { postUrl: { $regex: 'google\\.com/goto', $options: 'i' } },
    ],
  })
    .sort({ createdAt: 1 })
    .limit(limit);

  const summary = {
    checked: candidates.length,
    updated: 0,
    duplicatesRemoved: 0,
    jobSeekersSkipped: 0,
    emailsNowPresent: 0,
    phonesNowPresent: 0,
  };

  const fetchedPairs = await mapInBatches(candidates, BATCH_SIZE, async (post) => ({
    post,
    details: await fetchLinkedInPostDetails(post.postUrl),
  }));

  for (const { post, details } of fetchedPairs) {
    const resolvedUrl = details.finalUrl || post.postUrl;

    // Remove duplicate entries that shared different google.com/goto redirect links
    if (resolvedUrl !== post.postUrl) {
      const duplicateTarget = await JobPost.findOne({
        postUrl: resolvedUrl,
        _id: { $ne: post._id },
      }).select('_id status');

      if (duplicateTarget) {
        await JobPost.deleteOne({ _id: post._id });
        summary.duplicatesRemoved += 1;
        continue;
      }
    }

    const nextTitle = normalizeText(details.headline || post.title);
    const nextFullText = normalizeText(details.fullText || post.fullText || '');
    const extractionText = nextFullText || normalizeText(post.snippet);

    const contacts = extractPostContacts({
      title: nextTitle,
      snippet: extractionText,
      url: resolvedUrl,
    });

    post.postUrl = resolvedUrl;
    post.source = contacts.source;
    post.title = nextTitle;
    if (nextFullText) post.fullText = nextFullText;
    if (details.authorName) post.authorName = details.authorName;
    if (!post.postedAtText && details.publishedAtText) {
      post.postedAtText = details.publishedAtText;
    }

    post.emails = contacts.emails;
    post.primaryEmail = contacts.primaryEmail;
    post.phones = contacts.phones;
    post.primaryPhone = contacts.primaryPhone;
    if (contacts.experienceHint) {
      post.experienceHint = contacts.experienceHint;
    }
    post.isJobSeeker = contacts.isJobSeeker;

    if (contacts.isJobSeeker && post.status === 'pending') {
      post.status = 'rejected';
      post.notes = post.notes || 'Auto-skipped: Candidate / OpenToWork post';
      summary.jobSeekersSkipped += 1;
    }

    try {
      await post.save();
      summary.updated += 1;
      if (post.primaryEmail) summary.emailsNowPresent += 1;
      if (post.primaryPhone) summary.phonesNowPresent += 1;
    } catch (err) {
      if (err.code === 11000) {
        await JobPost.deleteOne({ _id: post._id });
        summary.duplicatesRemoved += 1;
      } else {
        throw err;
      }
    }
  }

  return summary;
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
  enrichExistingPosts,
};
