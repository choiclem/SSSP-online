// The Supabase project behind the SSSP Generator.
// The publishable key is meant to be in the browser: it can only do what the
// access rules in supabase/schema.sql allow (logged-in users, admin checks).
// Never put the secret (service_role) key in this app.
// The scheduler (the Portal site, next to this one on choiclem.github.io).
// PM accounts get a "Scheduler" link at the top. Empty: no link.
export const SCHEDULER_URL = '../Portal/';

export const SUPABASE_URL = 'https://jmqfcpjaqtdmcyevxulr.supabase.co';
export const SUPABASE_KEY = 'sb_publishable_YqWwBUXR4ljRRDu41E27yQ_r4-upJkX';
