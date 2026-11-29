const Track = require('../models/Track');
const User = require('../models/User');

let seededOnce = false;

const DEFAULT_TRACKS = [
  {
    slug: 'laravel',
    name: 'PHP / Laravel',
    subtitle: '1–4 Years Experience',
    timeRange: 'qdr:w',
    countryCode: 'in',
    queries: [
      {
        label: 'LinkedIn PHP/Laravel Hiring + Years + Gmail',
        query: 'site:linkedin.com/posts php laravel years hiring "@gmail.com"',
        enabled: true,
      },
      {
        label: 'LinkedIn Laravel + Direct Gmail',
        query: 'site:linkedin.com/posts laravel "@gmail.com"',
        enabled: true,
      },
    ],
    emailSubject: 'Application for PHP / Laravel Backend Developer (2.6+ Years) - Anshul Saini',
    emailBody: [
      "Dear Ma'am / Sir,",
      '',
      'I have 2.6+ years of experience in PHP Backend Development (Laravel, Yii2) with a strong understanding of OOP, MVC, and RESTful APIs for web and mobile applications.',
      '',
      'I also have experience with React.js, Node.js, Generative AI, Git, Docker, Linux, payment gateway integration, and deployment.',
      '',
      'Kindly find my attached resume for your consideration. I would be grateful for the opportunity to contribute to your team.',
      '',
      'Thank you for your time and consideration.',
      '',
      'Best regards,',
      'Anshul Saini',
      '+916397853536',
    ].join('\n'),
    enabled: true,
  },
  {
    slug: 'java',
    name: 'Java Developer',
    subtitle: '1–4 Years Experience',
    timeRange: 'qdr:w',
    countryCode: 'in',
    queries: [
      {
        label: 'LinkedIn Java / Spring Boot Hiring + Years + Gmail',
        query: 'site:linkedin.com/posts java spring boot years hiring "@gmail.com"',
        enabled: true,
      },
      {
        label: 'LinkedIn Java Developer + Direct Gmail',
        query: 'site:linkedin.com/posts java developer "@gmail.com"',
        enabled: true,
      },
    ],
    emailSubject: 'Application for Java / Spring Boot Developer Role',
    emailBody: [
      'Hi Hiring Team,',
      '',
      'I came across your LinkedIn hiring post for the Java Developer role and am very interested in applying.',
      '',
      'I have strong experience developing backend services, RESTful APIs, and production systems using Core Java, Spring Boot, Hibernate/JPA, and SQL databases.',
      '',
      'Please find my updated resume attached. I look forward to hearing from you.',
      '',
      'Best regards,',
      '{{SENDER_NAME}}',
    ].join('\n'),
    enabled: true,
  },
];

async function seedInitialData() {
  if (seededOnce) return;

  for (const trackDef of DEFAULT_TRACKS) {
    const exists = await Track.exists({ slug: trackDef.slug });
    if (!exists) {
      await Track.create(trackDef);
      console.log(`[Bootstrap] Seeded default track: ${trackDef.slug}`);
    }
  }

  const userCount = await User.countDocuments();
  const seedPassword = (process.env.ADMIN_PASSWORD || '').trim();
  const seedUsername = (process.env.ADMIN_USERNAME || 'admin').trim().toLowerCase();

  if (userCount === 0 && seedPassword) {
    const passwordHash = await User.hashPassword(seedPassword);
    await User.create({
      username: seedUsername,
      passwordHash,
    });
    console.log(`[Bootstrap] Seeded initial MongoDB admin user: "${seedUsername}"`);
  }

  seededOnce = true;
}

module.exports = {
  seedInitialData,
};
