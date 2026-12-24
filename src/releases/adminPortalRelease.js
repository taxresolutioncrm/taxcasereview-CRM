// Independent RomyLabs Admin Portal release line. Never import a CRM changelog.
const ADMIN_PORTAL_BASELINE = Object.freeze({
  version: '3.0.0',
  productionDate: null,
  title: 'Formal Versioning Baseline',
  changes: [
    'Formal semantic versioning begins with this release baseline.',
    'Independent Admin Portal release history introduced.',
    'What’s New / Release History dialog added to the Admin Portal.',
  ],
})

export const ADMIN_PORTAL_RELEASE = Object.freeze({
  version: '3.0.4',
  productionDate: null, // Set only on confirmed production deployment.
  title: 'Billing Accuracy and Morning Briefing',
  changes: [
    'Corrects the 7 AM briefing email delivery error and counts all billed monthly revenue.',
    'An office with an agreed monthly price keeps it when billing records are saved.',
    'Offices on automatic Stripe billing no longer get an unpaid reminder before their charge date.',
  ],
})

export const ADMIN_PORTAL_HISTORY = Object.freeze([ADMIN_PORTAL_RELEASE, ADMIN_PORTAL_BASELINE])
